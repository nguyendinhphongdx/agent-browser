// Direct WebSocket client from sidepanel to host /control endpoint.
// Used for chat (M3) and agent (M4) streaming where we receive server-pushed events.

import { type BridgeConfig } from "./bridge-config";

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type EventListener = (method: string, params: unknown) => void;

export interface ControlMessage {
  id?: string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: string; message: string };
}

export class SidepanelControl {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private listeners = new Set<EventListener>();
  private stateFns = new Set<(s: "disconnected" | "connecting" | "connected") => void>();
  private state: "disconnected" | "connecting" | "connected" = "disconnected";
  private callTimeoutMs = 180_000;

  connect(cfg: BridgeConfig): Promise<void> {
    return new Promise((resolve, reject) => {
      this.setState("connecting");
      const url = `ws://${cfg.host}:${cfg.port}/control?token=${encodeURIComponent(
        cfg.token,
      )}&role=sidepanel`;
      const ws = new WebSocket(url);
      this.ws = ws;

      const openTimer = setTimeout(() => {
        reject(new Error("connect timeout"));
        ws.close();
      }, 5000);

      ws.addEventListener("open", () => {
        clearTimeout(openTimer);
        this.setState("connected");
        resolve();
      });
      ws.addEventListener("error", () => {
        clearTimeout(openTimer);
        reject(new Error("connect failed"));
      });
      ws.addEventListener("close", () => {
        this.setState("disconnected");
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject({ code: "control_disconnected", message: "Connection closed" });
        }
        this.pending.clear();
      });
      ws.addEventListener("message", (ev) => {
        let msg: ControlMessage;
        try {
          msg = JSON.parse(typeof ev.data === "string" ? ev.data : "");
        } catch {
          return;
        }
        if (msg.id) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(msg.error);
          else p.resolve(msg.result);
        } else if (msg.method) {
          for (const l of this.listeners) {
            try {
              l(msg.method, msg.params);
            } catch (e) {
              console.warn("[control] listener threw", e);
            }
          }
        }
      });
    });
  }

  disconnect() {
    this.ws?.close();
    this.ws = null;
  }

  isConnected(): boolean {
    return this.state === "connected";
  }

  onState(fn: (s: "disconnected" | "connecting" | "connected") => void): () => void {
    this.stateFns.add(fn);
    return () => this.stateFns.delete(fn);
  }

  onEvent(fn: EventListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async call<R = unknown>(method: string, params: unknown): Promise<R> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw { code: "control_disconnected", message: "Not connected" };
    }
    const id = makeId();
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
      this.ws!.send(JSON.stringify({ id, method, params }));
    });
  }

  private setState(s: typeof this.state) {
    this.state = s;
    for (const fn of this.stateFns) fn(s);
  }
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}
