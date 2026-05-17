import type { OpenTabOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const openTab = defineTool({
  name: "open_tab",
  description: "Mở URL ở tab mới. Trả về tab_id và window_id.",
  inputSchema: {
    type: "object",
    required: ["url"],
    properties: {
      url: { type: "string" },
      active: { type: "boolean", default: true },
      window_id: { type: "number" },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<OpenTabOutput>({
      tool: "open_tab",
      args: {
        url: input.url,
        active: input.active ?? true,
        window_id: input.window_id,
      },
    });
  },
});
