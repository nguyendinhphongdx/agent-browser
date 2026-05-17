import type { ExecuteJsOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const executeJs = defineTool({
  name: "execute_js",
  description:
    "Escape hatch: eval JS arbitrary trong page context. Code phải là 1 expression hoặc IIFE return value. Args truyền vào page nếu cần.",
  inputSchema: {
    type: "object",
    required: ["code"],
    properties: {
      code: { type: "string" },
      tab_id: { type: "number" },
      args: { type: "array" },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<ExecuteJsOutput>({
      tool: "execute_js",
      args: { code: input.code, args: input.args ?? [] },
      tab_id: input.tab_id,
    });
  },
});
