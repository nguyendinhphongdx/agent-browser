import {
  type RpcMessage,
  type RpcRequest,
  type RpcResponse,
  type ExecuteParams,
  isRequest,
  ErrorCodes,
} from "@agent-browser/shared";
import { type BridgeConfig, bridgeUrl } from "./bridge-config";

export type ConnState = "disconnected" | "connecting" | "connected";
export type RequestHandler = (req: RpcRequest) => Promise<unknown>;

interface ListenerMap {
  state: (s: ConnState) => void;
  log: (msg: string) => void;
}

/**
 * WebSocket client living in the service worker.
 * Auto-reconnects with exponential backoff.
 * Receives `execute` requests from host and dispatches to a handler.
 */
export class HostClient {
  private ws: WebSocket | null = null;
  private state: ConnState = "disconnected";
  private retryMs = 1_000;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners: { [K in keyof ListenerMap]: Set<ListenerMap[K]> } = {
    state: new Set(),
    log: new Set(),
  };
  private requestHandler: RequestHandler | null = null;
  private shouldReconnect = false;

  setRequestHandler(h: RequestHandler) {
    this.requestHandler = h;
  }

  on<K extends keyof ListenerMap>(event: K, fn: ListenerMap[K]): () => void {
    this.listeners[event].add(fn as never);
    return () => this.listeners[event].delete(fn as never);
  }

  getState(): ConnState {
    return this.state;
  }

  connect(cfg: BridgeConfig) {
    this.shouldReconnect = true;
    this.openSocket(cfg);
  }

  disconnect() {
    this.shouldReconnect = false;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, "client_disconnect");
      this.ws = null;
    }
    this.setState("disconnected");
  }

  sendEvent(method: string, params: unknown) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ method, params }));
  }

  private openSocket(cfg: BridgeConfig) {
    this.setState("connecting");
    this.log(`connecting to ${cfg.host}:${cfg.port}...`);
    const url = bridgeUrl(cfg);
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener("open", () => {
      this.retryMs = 1_000;
      this.setState("connected");
      this.log("connected");
    });

    ws.addEventListener("message", (ev) => {
      let msg: RpcMessage;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : "") as RpcMessage;
      } catch {
        return;
      }
      if (isRequest(msg)) this.handleRequest(msg);
    });

    ws.addEventListener("close", (ev) => {
      this.ws = null;
      this.setState("disconnected");
      this.log(`closed (code=${ev.code} reason=${ev.reason || "?"})`);
      if (this.shouldReconnect && ev.code !== 1008) this.scheduleReconnect(cfg);
    });

    ws.addEventListener("error", () => {
      this.log("socket error");
    });
  }

  private scheduleReconnect(cfg: BridgeConfig) {
    if (this.retryTimer) return;
    const delay = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, 60_000);
    this.log(`reconnecting in ${Math.round(delay / 1000)}s...`);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.openSocket(cfg);
    }, delay);
  }

  private async handleRequest(req: RpcRequest) {
    if (!this.requestHandler) {
      this.respond(req.id, {
        code: ErrorCodes.ToolNotFound,
        message: "Extension has no request handler",
      });
      return;
    }
    try {
      const result = await this.requestHandler(req);
      this.respondSuccess(req.id, result);
    } catch (e) {
      const err = isErrObj(e)
        ? e
        : { code: ErrorCodes.ToolError, message: String(e) };
      this.respond(req.id, err);
    }
  }

  private respondSuccess(id: string, result: unknown) {
    if (!this.ws) return;
    const resp: RpcResponse = { id, result };
    this.ws.send(JSON.stringify(resp));
  }

  private respond(id: string, error: { code: string; message: string; data?: unknown }) {
    if (!this.ws) return;
    const resp: RpcResponse = { id, error };
    this.ws.send(JSON.stringify(resp));
  }

  private setState(s: ConnState) {
    this.state = s;
    for (const fn of this.listeners.state) fn(s);
  }

  private log(msg: string) {
    for (const fn of this.listeners.log) fn(msg);
  }
}

function isErrObj(e: unknown): e is { code: string; message: string; data?: unknown } {
  return (
    typeof e === "object" &&
    e !== null &&
    typeof (e as { code?: unknown }).code === "string" &&
    typeof (e as { message?: unknown }).message === "string"
  );
}

// Singleton instance for service worker.
export const hostClient = new HostClient();

// Helper for typed execute params (we accept exec params from host).
export type { ExecuteParams };
