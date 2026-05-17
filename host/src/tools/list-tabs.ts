import type { ListTabsOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const listTabs = defineTool({
  name: "list_tabs",
  description:
    "Liệt kê tất cả tab Chrome đang mở. Trả mảng tab với id, url, title, active, window_id, status.",
  inputSchema: {
    type: "object",
    properties: {
      current_window_only: {
        type: "boolean",
        default: false,
        description: "Chỉ list tab trong window đang focus.",
      },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<ListTabsOutput>({
      tool: "list_tabs",
      args: { current_window_only: input.current_window_only ?? false },
    });
  },
});
