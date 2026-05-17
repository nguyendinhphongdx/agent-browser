// Outbound WebSocket from host to a remote server controlled by the user.
// Server dials the user via this connection to push tool calls.

import WebSocket from "ws";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHmac, randomUUID } from "node:crypto";
import type { Bridge, BridgeHandlers } from "./bridge";
import { log } from "./log";

interface Deferred<T> {
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
const pendingApprovals = new Map<string, Deferred<{ approve: boolean }>>();

export function respondRemoteApproval(request_id: string, approve: boolean): boolean {
  const def = pendingApprovals.get(request_id);
  if (!def) return false;
  pendingApprovals.delete(request_id);
  def.resolve({ approve });
  return true;
}

const CONFIG_PATH = join(homedir(), ".agent-browser", "remote.json");

export interface RemoteConfig {
  enabled: boolean;
  url: string | null;                  // e.g. wss://my.server.com/agent
  token: string | null;
  tools_allowed: string[];              // empty = none allowed
  tools_denied: string[];
  require_user_approval_for: string[];  // tool names that prompt sidebar
}

const DEFAULTS: RemoteConfig = {
  enabled: false,
  url: null,
  token: null,
  tools_allowed: ["read_page", "list_tabs", "screenshot"],
  tools_denied: ["execute_js"],
  require_user_approval_for: ["click", "type", "navigate", "open_tab", "close_tab"],
};

let current: RemoteConfig = { ...DEFAULTS };
let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectMs = 1_000;

export async function loadRemoteConfig(): Promise<RemoteConfig> {
  try {
    const raw = await readFile(CONFIG_PATH, "utf8");
    current = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<RemoteConfig>) };
  } catch {
    current = { ...DEFAULTS };
  }
  return current;
}

async function saveRemoteConfig(cfg: RemoteConfig): Promise<void> {
  await mkdir(join(homedir(), ".agent-browser"), { recursive: true });
  await writeFile(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

/**
 * Called from control endpoint (sidebar / config UI). Updates config + restarts
 * the outbound connection.
 */
export async function configureRemote(
  params: Partial<RemoteConfig>,
  bridge: Bridge,
  handlers: BridgeHandlers,
): Promise<{ ok: true; config: RemoteConfig; connected: boolean }> {
  current = { ...current, ...params };
  await saveRemoteConfig(current);

  disconnect();
  if (current.enabled && current.url && current.token) {
    connect(bridge, handlers);
  }
  return { ok: true, config: current, connected: !!ws && ws.readyState === WebSocket.OPEN };
}

export function startRemoteIfEnabled(bridge: Bridge, handlers: BridgeHandlers): void {
  if (current.enabled && current.url && current.token) connect(bridge, handlers);
}

function connect(bridge: Bridge, handlers: BridgeHandlers): void {
  if (!current.url || !current.token) return;
  log.info("remote: connecting", { url: current.url });

  const headers = { Authorization: `Bearer ${current.token}` };
  const next = new WebSocket(current.url, { headers });
  ws = next;

  next.on("open", () => {
    reconnectMs = 1_000;
    log.info("remote: connected");
    next.send(
      JSON.stringify({
        method: "hello",
        params: { client_version: "0.1.0", capabilities: ["tools/call"] },
      }),
    );
  });

  next.on("message", async (raw) => {
    let msg: { id?: string; method?: string; params?: unknown };
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    // HMAC challenge from server (optional). Server sends {method: "challenge",
    // params: {nonce}}, we reply HMAC-SHA256(token, nonce) hex.
    if (msg.method === "challenge" && msg.params && !msg.id) {
      const p = msg.params as { nonce?: string };
      if (!p.nonce || !current.token) return;
      const sig = createHmac("sha256", current.token).update(p.nonce).digest("hex");
      next.send(
        JSON.stringify({
          method: "challenge_response",
          params: { signature: sig },
        }),
      );
      log.info("remote: answered HMAC challenge");
      return;
    }

    if (!msg.id || !msg.method) return;

    try {
      const result = await routeRemote(msg.method, msg.params, bridge, handlers);
      next.send(JSON.stringify({ id: msg.id, result }));
    } catch (e) {
      const err =
        typeof e === "object" && e && "code" in e && "message" in e
          ? e
          : { code: "internal_error", message: String(e) };
      next.send(JSON.stringify({ id: msg.id, error: err }));
    }
  });

  next.on("close", (code, reason) => {
    log.warn("remote: disconnected", { code, reason: reason.toString() });
    if (next === ws) ws = null;
    scheduleReconnect(bridge, handlers);
  });

  next.on("error", (e) => {
    log.warn("remote: socket error", { error: String(e) });
  });
}

function scheduleReconnect(bridge: Bridge, handlers: BridgeHandlers): void {
  if (!current.enabled) return;
  if (reconnectTimer) return;
  const delay = reconnectMs;
  reconnectMs = Math.min(reconnectMs * 2, 60_000);
  log.info("remote: reconnect in", { delay });
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect(bridge, handlers);
  }, delay);
}

function disconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws) {
    ws.close(1000, "reconfigure");
    ws = null;
  }
  reconnectMs = 1_000;
}

async function routeRemote(
  method: string,
  params: unknown,
  bridge: Bridge,
  handlers: BridgeHandlers,
): Promise<unknown> {
  switch (method) {
    case "tools/list": {
      const list = handlers.listTools();
      const allowed = list.filter((t) => isAllowed(t.name));
      return { tools: allowed };
    }
    case "tools/call": {
      const p = (params ?? {}) as { name?: string; args?: unknown };
      if (!p.name) throw { code: "invalid_params", message: "name required" };
      if (!isAllowed(p.name)) {
        throw {
          code: "tool_not_allowed",
          message: `Tool '${p.name}' is not in remote allowlist`,
        };
      }
      if (needsApproval(p.name)) {
        const request_id = randomUUID();
        const sent = bridge.broadcast("sidepanel", "remote/approval_needed", {
          request_id,
          tool: p.name,
          args: p.args,
        });
        if (sent === 0) {
          throw {
            code: "no_approver",
            message: `Tool '${p.name}' needs user approval but no sidebar is connected`,
          };
        }
        const decision = await new Promise<{ approve: boolean }>((resolve) => {
          pendingApprovals.set(request_id, { resolve, reject: () => {} });
          setTimeout(() => {
            if (pendingApprovals.delete(request_id)) {
              resolve({ approve: false });
            }
          }, 60_000);
        });
        if (!decision.approve) {
          throw {
            code: "user_denied",
            message: `User denied tool '${p.name}'`,
          };
        }
      }
      return await handlers.callTool(p.name, p.args ?? {}, "control", {
        clientId: "remote",
        role: "remote",
      });
    }
    default:
      throw { code: "method_not_found", message: method };
  }
}

function isAllowed(name: string): boolean {
  if (current.tools_denied.includes(name)) return false;
  if (current.tools_allowed.length === 0) return false;
  // Wildcard support (e.g. "read_*")
  for (const allow of current.tools_allowed) {
    if (allow === name) return true;
    if (allow.endsWith("*") && name.startsWith(allow.slice(0, -1))) return true;
  }
  return false;
}

function needsApproval(name: string): boolean {
  for (const pat of current.require_user_approval_for) {
    if (pat === name) return true;
    if (pat.endsWith("*") && name.startsWith(pat.slice(0, -1))) return true;
  }
  return false;
}

export function getRemoteConfig(): RemoteConfig {
  return current;
}
