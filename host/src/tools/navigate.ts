import type { NavigateOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const navigate = defineTool({
  name: "navigate",
  description:
    "Điều hướng tab tới URL. Default đợi load hoàn tất trước khi return (timeout 30s).",
  inputSchema: {
    type: "object",
    required: ["url"],
    properties: {
      url: { type: "string" },
      tab_id: { type: "number" },
      wait_for_load: { type: "boolean", default: true },
      timeout_ms: { type: "number", default: 30_000 },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<NavigateOutput>({
      tool: "navigate",
      args: {
        url: input.url,
        wait_for_load: input.wait_for_load ?? true,
        timeout_ms: input.timeout_ms ?? 30_000,
      },
      tab_id: input.tab_id,
    });
  },
});
