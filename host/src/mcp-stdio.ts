// MCP stdio entrypoint, spawned by Claude Desktop (or any MCP stdio client).
//
// This process connects to the running agent-browser host (which owns the WS
// bridge to Chrome) as a *control client*. Each MCP tool call is forwarded to
// the bridge, which dispatches to the extension. Result is returned to Claude.
//
// IMPORTANT: stdout is reserved for MCP protocol — all logging goes to stderr.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { loadConfig } from "./config";
import { ControlClient } from "./control-client";

const TOOL_PREFIX = "browser_";

function err(msg: string, data?: unknown) {
  if (data !== undefined) process.stderr.write(`[mcp-stdio] ${msg} ${JSON.stringify(data)}\n`);
  else process.stderr.write(`[mcp-stdio] ${msg}\n`);
}

async function main() {
  const cfg = await loadConfig();
  const control = new ControlClient({
    host: cfg.bridge.host,
    port: cfg.bridge.port,
    token: cfg.bridge.token,
    role: "mcp-stdio",
  });

  try {
    await control.connect();
    err(`connected to bridge ws://${cfg.bridge.host}:${cfg.bridge.port}`);
  } catch (e) {
    err("failed to connect to bridge — is `npm run host` running?", { error: String(e) });
    process.exit(1);
  }

  const server = new Server(
    { name: "agent-browser", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { tools } = await control.call<{
      tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
    }>("tools/list", {});
    return {
      tools: tools.map((t) => ({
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
      const result = await control.call("tools/call", {
        name: toolName,
        args: req.params.arguments ?? {},
      });
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
      };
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

  const transport = new StdioServerTransport();
  await server.connect(transport);
  err("ready on stdio");
}

main().catch((e) => {
  err("fatal", { error: String(e) });
  process.exit(1);
});
