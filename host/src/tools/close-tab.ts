import type { CloseTabOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const closeTab = defineTool({
  name: "close_tab",
  description: "Đóng tab theo tab_id. Không khôi phục được nếu user chưa save.",
  inputSchema: {
    type: "object",
    required: ["tab_id"],
    properties: { tab_id: { type: "number" } },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<CloseTabOutput>({
      tool: "close_tab",
      args: { tab_id: input.tab_id },
      tab_id: input.tab_id,
    });
  },
});
