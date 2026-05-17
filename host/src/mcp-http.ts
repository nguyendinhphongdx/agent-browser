// HTTP MCP transport — in-process, mounted on the bridge's HTTP server at /mcp.
// Uses StreamableHTTPServerTransport from the MCP SDK.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { BridgeHandlers } from "./bridge";
import { log } from "./log";

const TOOL_PREFIX = "browser_";

interface MountResult {
  /** Call from HTTP server's `request` handler when url starts with /mcp. */
  handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void>;
}

export async function mountMcpHttp(handlers: BridgeHandlers): Promise<MountResult> {
  const server = new Server(
    { name: "agent-browser", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: handlers.listTools().map((t) => ({
        name: `${TOOL_PREFIX}${t.name}`,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const rawName = req.params.name;
    const toolName = rawName.startsWith(TOOL_PREFIX)
      ? rawName.slice(TOOL_PREFIX.length)
      : rawName;
    try {
      const result = await handlers.callTool(toolName, req.params.arguments ?? {}, "control", {
        clientId: "mcp-http",
        role: "mcp-http",
      });
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    } catch (e) {
      const msg =
        typeof e === "object" && e && "message" in e
          ? String((e as { message: unknown }).message)
          : String(e);
      return {
        isError: true,
        content: [{ type: "text" as const, text: `Tool '${toolName}' failed: ${msg}` }],
      };
    }
  });

  // Stateful transport: one session per Mcp-Session-Id header. SDK manages it.
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });
  await server.connect(transport);
  log.info("mcp-http: ready (mount at /mcp)");

  return {
    async handleRequest(req, res) {
      // Read body for POST (JSON).
      let body: unknown = undefined;
      if (req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(chunk as Buffer);
        }
        const raw = Buffer.concat(chunks).toString("utf8");
        if (raw) {
          try {
            body = JSON.parse(raw);
          } catch {
            res.writeHead(400, { "content-type": "text/plain" });
            res.end("invalid JSON");
            return;
          }
        }
      }
      await transport.handleRequest(req, res, body);
    },
  };
}
