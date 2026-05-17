import type { ReadPageOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const readPage = defineTool({
  name: "read_page",
  description:
    "Đọc nội dung trang web đang mở. Trả về title + URL + content (markdown hoặc text). " +
    "Default đọc tab active. Có thể truncate khi page rất dài.",
  inputSchema: {
    type: "object",
    properties: {
      tab_id: {
        type: "number",
        description: "Tab id cụ thể. Bỏ trống để dùng tab active.",
      },
      format: {
        type: "string",
        enum: ["markdown", "text", "dom_snapshot"],
        default: "markdown",
      },
      max_chars: {
        type: "number",
        default: 50_000,
        description: "Cắt content khi vượt quá. Trả về cờ truncated=true nếu cắt.",
      },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<ReadPageOutput>({
      tool: "read_page",
      args: {
        format: input.format ?? "markdown",
        max_chars: input.max_chars ?? 50_000,
      },
      tab_id: input.tab_id,
    });
  },
});
