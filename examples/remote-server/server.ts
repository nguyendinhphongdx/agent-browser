// Reference remote server: WS endpoint for agent-browser host + HTTP webhooks.
//
// Run: AGENT_TOKEN=secret npm run dev
// Then in agent-browser sidebar → Remote tab: URL=ws://localhost:7777/agent, token=secret
//
// To trigger a tool call from anywhere:
//   curl -X POST http://localhost:7777/trigger \
//     -H "Content-Type: application/json" \
//     -d '{"tool":"read_page","args":{}}'

import { Hono } from "hono";
import { serve, type ServerType } from "@hono/node-server";
import { WebSocketServer, type WebSocket } from "ws";
import { createHmac, randomUUID } from "node:crypto";

const REQUIRE_HMAC = process.env.REQUIRE_HMAC === "1";

const PORT = Number(process.env.PORT ?? 7777);
const TOKEN = process.env.AGENT_TOKEN ?? "dev-token";

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

let agentWs: WebSocket | null = null;
const pending = new Map<string, Pending>();

function callAgent<R = unknown>(method: string, params: unknown): Promise<R> {
  return new Promise<R>((resolve, reject) => {
    if (!agentWs || agentWs.readyState !== WebSocket.OPEN) {
      reject({ code: "agent_offline", message: "agent-browser host not connected" });
      return;
    }
    const id = randomUUID();
    const timer = setTimeout(() => {
      pending.delete(id);
      reject({ code: "timeout", message: `${method} timed out` });
    }, 90_000);
    pending.set(id, { resolve: (v) => resolve(v as R), reject, timer });
    agentWs.send(JSON.stringify({ id, method, params }));
  });
}

const app = new Hono();

app.get("/", (c) =>
  c.json({
    name: "agent-browser-remote-server",
    agent_connected: !!agentWs && agentWs.readyState === WebSocket.OPEN,
  }),
);

app.post("/trigger", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const tool = body.tool as string | undefined;
  const args = body.args ?? {};
  if (!tool) return c.json({ error: "tool required" }, 400);
  try {
    const result = await callAgent("tools/call", { name: tool, args });
    return c.json({ ok: true, result });
  } catch (e) {
    return c.json({ ok: false, error: e }, 500);
  }
});

app.get("/tools", async (c) => {
  try {
    const result = await callAgent("tools/list", {});
    return c.json(result);
  } catch (e) {
    return c.json({ error: e }, 500);
  }
});

const server: ServerType = serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`[remote-server] HTTP on http://localhost:${info.port}`);
});

// Mount a WS server on the same HTTP port.
const wss = new WebSocketServer({ noServer: true });

server.on?.("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  if (url.pathname !== "/agent") {
    socket.destroy();
    return;
  }
  // Auth: Authorization: Bearer <token>
  const auth = req.headers.authorization;
  if (auth !== `Bearer ${TOKEN}`) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (agentWs) {
      ws.close(1008, "another_agent_connected");
      return;
    }
    agentWs = ws;
    console.log("[remote-server] agent-browser host connected");

    // Optional HMAC challenge — verify the host holds the shared secret.
    let challengeNonce: string | null = null;
    let verified = !REQUIRE_HMAC;
    if (REQUIRE_HMAC) {
      challengeNonce = randomUUID();
      ws.send(JSON.stringify({ method: "challenge", params: { nonce: challengeNonce } }));
      setTimeout(() => {
        if (!verified) {
          console.warn("[remote-server] HMAC challenge timeout, closing");
          ws.close(4001, "challenge_timeout");
        }
      }, 5_000);
    }

    ws.on("message", (raw) => {
      let msg: {
        id?: string;
        method?: string;
        params?: { signature?: string };
        result?: unknown;
        error?: unknown;
      };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      // Verify HMAC challenge_response.
      if (msg.method === "challenge_response" && REQUIRE_HMAC && challengeNonce) {
        const expected = createHmac("sha256", TOKEN).update(challengeNonce).digest("hex");
        if (msg.params?.signature === expected) {
          verified = true;
          console.log("[remote-server] HMAC verified");
        } else {
          console.warn("[remote-server] HMAC mismatch, closing");
          ws.close(4002, "hmac_invalid");
        }
        return;
      }

      if (!verified) {
        console.warn("[remote-server] message before HMAC verify, dropping");
        return;
      }

      if (msg.id) {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(msg.error);
        else p.resolve(msg.result);
      } else if (msg.method === "hello") {
        console.log("[remote-server] hello", msg);
      }
    });

    ws.on("close", () => {
      if (ws === agentWs) {
        agentWs = null;
        console.log("[remote-server] agent disconnected");
      }
      for (const [, p] of pending) {
        clearTimeout(p.timer);
        p.reject({ code: "disconnected", message: "agent disconnected" });
      }
      pending.clear();
    });
  });
});

console.log(`[remote-server] WS upgrade at ws://localhost:${PORT}/agent (token: ${TOKEN})`);
console.log(`[remote-server] Try: curl http://localhost:${PORT}/`);
console.log(`[remote-server] Try: curl -X POST http://localhost:${PORT}/trigger -H 'Content-Type: application/json' -d '{"tool":"read_page","args":{}}'`);
