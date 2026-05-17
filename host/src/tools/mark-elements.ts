import type { MarkElementsOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const markElements = defineTool({
  name: "mark_elements",
  description:
    "Vẽ overlay đánh số trên các element interactive trên trang. Dùng cho LLM grounding — sau khi gọi, click/type có thể reference target.mark=<index> thay vì selector. Tuỳ chọn trả về kèm screenshot.",
  inputSchema: {
    type: "object",
    properties: {
      tab_id: { type: "number" },
      only: {
        type: "array",
        items: {
          type: "string",
          enum: ["button", "link", "input", "select", "textarea", "clickable"],
        },
        description: "Lọc loại element. Bỏ trống = tất cả interactive.",
      },
      max: { type: "number", default: 100, description: "Số mark tối đa." },
      with_screenshot: { type: "boolean", default: false },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<MarkElementsOutput>({
      tool: "mark_elements",
      args: {
        only: input.only,
        max: input.max ?? 100,
        with_screenshot: input.with_screenshot ?? false,
      },
      tab_id: input.tab_id,
    });
  },
});
