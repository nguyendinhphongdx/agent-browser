// Minimal control client for talking to the bridge from a child process
// (e.g. MCP stdio entrypoint spawned by Claude Desktop).

import WebSocket from "ws";
import { type RpcRequest, type RpcResponse, makeId } from "@agent-browser/shared";

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class ControlClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private connectPromise: Promise<void> | null = null;
  private callTimeoutMs = 60_000;

  constructor(
    private readonly opts: {
      host: string;
      port: number;
      token: string;
      role: string;
    },
  ) {}

  connect(): Promise<void> {
    if (this.connectPromise) return this.connectPromise;
    const url = `ws://${this.opts.host}:${this.opts.port}/control?token=${encodeURIComponent(
      this.opts.token,
    )}&role=${encodeURIComponent(this.opts.role)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    this.connectPromise = new Promise((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", (e) => reject(e));
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as RpcResponse;
        if (!("id" in msg)) return;
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if ("error" in msg) p.reject(msg.error);
        else p.resolve(msg.result);
      } catch {}
    });

    ws.on("close", () => {
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject({ code: "control_disconnected", message: "Bridge connection closed" });
      }
      this.pending.clear();
    });

    return this.connectPromise;
  }

  async call<R = unknown>(method: string, params: unknown): Promise<R> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw { code: "control_disconnected", message: "Not connected to bridge" };
    }
    const id = makeId();
    const req: RpcRequest = { id, method, params };
    return new Promise<R>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject({ code: "timeout", message: `Call '${method}' timed out` });
      }, this.callTimeoutMs);
      this.pending.set(id, {
        resolve: (v) => resolve(v as R),
        reject,
        timer,
      });
      this.ws!.send(JSON.stringify(req));
    });
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }
}
