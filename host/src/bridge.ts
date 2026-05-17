import { createServer, type Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  type RpcMessage,
  type RpcRequest,
  type RpcResponse,
  type RpcEvent,
  type ExecuteParams,
  ErrorCodes,
  isRequest,
  isResponse,
  isEvent,
  makeId,
} from "@agent-browser/shared";
import { log } from "./log";

interface PendingCall {
  resolve: (result: unknown) => void;
  reject: (err: { code: string; message: string; data?: unknown }) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

export type EventHandler = (event: RpcEvent) => void;

export interface ControlContext {
  clientId: string;
  role: string;
  emit(method: string, params: unknown): void;
  signal: AbortSignal;
}

export interface BridgeHandlers {
  listTools(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
  callTool(
    name: string,
    args: unknown,
    source: "control" | "agent" | "cli",
    controlMeta?: { clientId: string; role: string },
  ): Promise<unknown>;
  chat?(params: unknown, ctx: ControlContext): Promise<unknown>;
  agent?(params: unknown, ctx: ControlContext): Promise<unknown>;
  agentRespond?(params: unknown, ctx: ControlContext): Promise<unknown>;
  agentCancel?(params: unknown, ctx: ControlContext): Promise<unknown>;
  skillsSave?(params: unknown): Promise<unknown>;
  skillsList?(): Promise<unknown>;
  skillsDelete?(params: unknown): Promise<unknown>;
  remoteConfig?(params: unknown): Promise<unknown>;
  remoteRespond?(params: unknown, ctx: ControlContext): Promise<unknown>;
  sessionsList?(): Promise<unknown>;
  sessionsLoad?(params: unknown): Promise<unknown>;
  sessionsDelete?(params: unknown): Promise<unknown>;
  sessionsRename?(params: unknown): Promise<unknown>;
  modelsGet?(): Promise<unknown>;
  modelsSet?(params: unknown): Promise<unknown>;
}

export interface HttpRoute {
  prefix: string;
  handler: (
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
  ) => Promise<void>;
}

interface BridgeOpts {
  host: string;
  port: number;
  token: string;
  handlers: BridgeHandlers;
  httpRoutes?: HttpRoute[];
}

/**
 * Bridge: HTTP+WebSocket server on 127.0.0.1.
 *
 * Two endpoints:
 *   /bridge   — extension connects (single instance), receives execute requests
 *   /control  — control clients connect (many): MCP stdio, MCP HTTP, sidepanel,
 *               remote-bridge proxy. They invoke tools via JSON-RPC.
 */
export class Bridge {
  private httpServer: Server | null = null;
  private wss: WebSocketServer | null = null;
  private extensionSocket: WebSocket | null = null;
  private controlClients = new Map<
    string,
    { ws: WebSocket; role: string; abort: AbortController }
  >();
  private pending = new Map<string, PendingCall>();
  private eventHandlers = new Set<EventHandler>();
  private callTimeoutMs = 30_000;

  constructor(private readonly opts: BridgeOpts) {}

  start(): void {
    this.wss = new WebSocketServer({ noServer: true });
    this.httpServer = createServer(async (req, res) => {
      const url = req.url ?? "/";
      // Match registered HTTP routes by prefix.
      for (const route of this.opts.httpRoutes ?? []) {
        if (url.startsWith(route.prefix)) {
          try {
            await route.handler(req, res);
          } catch (e) {
            log.warn("bridge: http route threw", { error: String(e), prefix: route.prefix });
            if (!res.headersSent) {
              res.writeHead(500, { "content-type": "text/plain" });
              res.end("internal_error");
            }
          }
          return;
        }
      }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("agent-browser host");
    });

    this.httpServer.on("upgrade", (req, socket, head) => {
      const url = new URL(
        req.url ?? "/",
        `http://${req.headers.host ?? "localhost"}`,
      );
      const token = url.searchParams.get("token");
      if (token !== this.opts.token) {
        log.warn("bridge: unauthorized connection attempt", { path: url.pathname });
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }

      const path = url.pathname;
      const role = url.searchParams.get("role") ?? "control";

      if (path === "/bridge") {
        this.wss!.handleUpgrade(req, socket, head, (ws) => {
          this.attachExtension(ws);
        });
      } else if (path === "/control") {
        this.wss!.handleUpgrade(req, socket, head, (ws) => {
          this.attachControl(ws, role);
        });
      } else {
        socket.destroy();
      }
    });

    this.httpServer.listen(this.opts.port, this.opts.host, () => {
      log.info(
        `bridge: listening on ws://${this.opts.host}:${this.opts.port} (extension: /bridge, control: /control)`,
      );
    });
  }

  stop(): void {
    if (this.extensionSocket) this.extensionSocket.close(1000, "shutdown");
    for (const c of this.controlClients.values()) {
      c.abort.abort();
      c.ws.close(1000, "shutdown");
    }
    this.wss?.close();
    this.httpServer?.close();
  }

  isConnected(): boolean {
    return this.extensionSocket !== null;
  }

  controlCount(): number {
    return this.controlClients.size;
  }

  /** Push event to all control clients matching role (e.g. "sidepanel"). */
  broadcast(role: string, method: string, params: unknown): number {
    const evt: RpcEvent = { method, params };
    const payload = JSON.stringify(evt);
    let n = 0;
    for (const c of this.controlClients.values()) {
      if (c.role !== role) continue;
      if (c.ws.readyState !== c.ws.OPEN) continue;
      c.ws.send(payload);
      n++;
    }
    return n;
  }

  onEvent(handler: EventHandler): () => void {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }

  async execute<R = unknown>(params: ExecuteParams): Promise<R> {
    return this.call<R>("execute", params);
  }

  async call<R = unknown>(method: string, params: unknown): Promise<R> {
    if (!this.extensionSocket) {
      throw {
        code: ErrorCodes.ExtensionNotConnected,
        message:
          "Extension is not connected. Open Chrome and ensure the agent-browser extension is enabled.",
      };
    }
    const id = makeId();
    const req: RpcRequest = { id, method, params };
    const promise = new Promise<R>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.pending.delete(id);
        reject({
          code: ErrorCodes.Timeout,
          message: `Call '${method}' timed out after ${this.callTimeoutMs}ms`,
        });
      }, this.callTimeoutMs);
      this.pending.set(id, {
        resolve: (r) => resolve(r as R),
        reject,
        timeoutId,
      });
    });
    this.extensionSocket.send(JSON.stringify(req));
    return promise;
  }

  // ────────────────────────────────────────────────────────────────
  // Extension client

  private attachExtension(ws: WebSocket): void {
    if (this.extensionSocket) {
      log.warn("bridge: another extension already connected, rejecting");
      ws.close(1008, "another_extension_connected");
      return;
    }
    this.extensionSocket = ws;
    log.info("bridge: extension connected");

    ws.on("message", (raw) => {
      let msg: RpcMessage;
      try {
        msg = JSON.parse(raw.toString()) as RpcMessage;
      } catch (e) {
        log.warn("bridge: invalid JSON from extension", { error: String(e) });
        return;
      }
      this.handleExtensionMessage(msg);
    });

    ws.on("close", () => {
      if (this.extensionSocket === ws) {
        this.extensionSocket = null;
        log.info("bridge: extension disconnected");
        for (const [, p] of this.pending) {
          clearTimeout(p.timeoutId);
          p.reject({
            code: ErrorCodes.ExtensionNotConnected,
            message: "Extension disconnected mid-call",
          });
        }
        this.pending.clear();
      }
    });
  }

  private handleExtensionMessage(msg: RpcMessage): void {
    if (isResponse(msg)) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      clearTimeout(pending.timeoutId);
      if ("error" in msg) pending.reject(msg.error);
      else pending.resolve(msg.result);
      return;
    }
    if (isEvent(msg)) {
      for (const h of this.eventHandlers) {
        try {
          h(msg);
        } catch (e) {
          log.warn("bridge: event handler threw", { error: String(e) });
        }
      }
      return;
    }
    // Remaining: extension sent an unsolicited request (we don't accept those).
    const req = msg as RpcRequest;
    if (isRequest(req)) {
      log.warn("bridge: extension sent unsolicited request (ignored)", {
        method: req.method,
      });
    }
  }

  // ────────────────────────────────────────────────────────────────
  // Control clients

  private attachControl(ws: WebSocket, role: string): void {
    const clientId = makeId();
    const abort = new AbortController();
    this.controlClients.set(clientId, { ws, role, abort });
    log.info("bridge: control client connected", { clientId, role });

    ws.on("message", (raw) => {
      let msg: RpcMessage;
      try {
        msg = JSON.parse(raw.toString()) as RpcMessage;
      } catch {
        return;
      }
      void this.handleControlMessage(ws, clientId, role, msg);
    });

    ws.on("close", () => {
      abort.abort();
      this.controlClients.delete(clientId);
      log.info("bridge: control client disconnected", { clientId });
    });
  }

  private async handleControlMessage(
    ws: WebSocket,
    clientId: string,
    role: string,
    msg: RpcMessage,
  ): Promise<void> {
    if (!isRequest(msg)) return; // control clients only send requests

    const client = this.controlClients.get(clientId);
    if (!client) return;

    const ctx: ControlContext = {
      clientId,
      role,
      emit: (method, params) => {
        if (ws.readyState !== ws.OPEN) return;
        const evt: RpcEvent = { method, params };
        ws.send(JSON.stringify(evt));
      },
      signal: client.abort.signal,
    };

    try {
      const result = await this.routeControlRequest(msg.method, msg.params, ctx);
      const resp: RpcResponse = { id: msg.id, result };
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(resp));
    } catch (e) {
      const err = isErrObj(e)
        ? { code: e.code, message: e.message }
        : { code: "internal_error", message: String(e) };
      const resp: RpcResponse = { id: msg.id, error: err };
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(resp));
    }
  }

  private async routeControlRequest(
    method: string,
    params: unknown,
    ctx: ControlContext,
  ): Promise<unknown> {
    switch (method) {
      case "tools/list":
        return { tools: this.opts.handlers.listTools() };

      case "tools/call": {
        const p = (params ?? {}) as { name?: string; args?: unknown };
        if (!p.name) {
          throw { code: "invalid_params", message: "tools/call requires 'name'" };
        }
        return await this.opts.handlers.callTool(p.name, p.args ?? {}, "control", {
          clientId: ctx.clientId,
          role: ctx.role,
        });
      }

      case "chat/start": {
        if (!this.opts.handlers.chat) {
          throw { code: "not_implemented", message: "Chat handler not configured" };
        }
        return await this.opts.handlers.chat(params, ctx);
      }

      case "agent/start": {
        if (!this.opts.handlers.agent) {
          throw { code: "not_implemented", message: "Agent handler not configured" };
        }
        return await this.opts.handlers.agent(params, ctx);
      }

      case "agent/respond": {
        if (!this.opts.handlers.agentRespond) {
          throw { code: "not_implemented", message: "agent/respond not configured" };
        }
        return await this.opts.handlers.agentRespond(params, ctx);
      }

      case "agent/cancel": {
        if (!this.opts.handlers.agentCancel) {
          throw { code: "not_implemented", message: "agent/cancel not configured" };
        }
        return await this.opts.handlers.agentCancel(params, ctx);
      }

      case "skills/delete": {
        if (!this.opts.handlers.skillsDelete) {
          throw { code: "not_implemented", message: "skills/delete not configured" };
        }
        return await this.opts.handlers.skillsDelete(params);
      }

      case "remote/respond": {
        if (!this.opts.handlers.remoteRespond) {
          throw { code: "not_implemented", message: "remote/respond not configured" };
        }
        return await this.opts.handlers.remoteRespond(params, ctx);
      }

      case "skills/save": {
        if (!this.opts.handlers.skillsSave) {
          throw { code: "not_implemented", message: "skills/save not configured" };
        }
        return await this.opts.handlers.skillsSave(params);
      }

      case "skills/list": {
        if (!this.opts.handlers.skillsList) {
          throw { code: "not_implemented", message: "skills/list not configured" };
        }
        return await this.opts.handlers.skillsList();
      }

      case "remote/config": {
        if (!this.opts.handlers.remoteConfig) {
          throw { code: "not_implemented", message: "remote/config not configured" };
        }
        return await this.opts.handlers.remoteConfig(params);
      }

      case "sessions/list":
        if (!this.opts.handlers.sessionsList) throw { code: "not_implemented", message: method };
        return await this.opts.handlers.sessionsList();
      case "sessions/load":
        if (!this.opts.handlers.sessionsLoad) throw { code: "not_implemented", message: method };
        return await this.opts.handlers.sessionsLoad(params);
      case "sessions/delete":
        if (!this.opts.handlers.sessionsDelete) throw { code: "not_implemented", message: method };
        return await this.opts.handlers.sessionsDelete(params);
      case "sessions/rename":
        if (!this.opts.handlers.sessionsRename) throw { code: "not_implemented", message: method };
        return await this.opts.handlers.sessionsRename(params);

      case "models/get":
        if (!this.opts.handlers.modelsGet) throw { code: "not_implemented", message: method };
        return await this.opts.handlers.modelsGet();
      case "models/set":
        if (!this.opts.handlers.modelsSet) throw { code: "not_implemented", message: method };
        return await this.opts.handlers.modelsSet(params);

      case "ping":
        return { pong: true };

      default:
        throw { code: "method_not_found", message: `Unknown method: ${method}` };
    }
  }
}

function isErrObj(e: unknown): e is { code: string; message: string } {
  return (
    typeof e === "object" &&
    e !== null &&
    typeof (e as { code?: unknown }).code === "string" &&
    typeof (e as { message?: unknown }).message === "string"
  );
}
