import type { TypeOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const typeText = defineTool({
  name: "type",
  description:
    "Type text vào input. Default focus element hiện tại nếu không cho target. clear=true xoá nội dung cũ. submit=true bấm Enter sau khi type.",
  inputSchema: {
    type: "object",
    required: ["text"],
    properties: {
      text: { type: "string" },
      target: {
        oneOf: [
          { type: "object", required: ["mark"], properties: { mark: { type: "number" } } },
          { type: "object", required: ["selector"], properties: { selector: { type: "string" } } },
        ],
      },
      tab_id: { type: "number" },
      clear: { type: "boolean", default: false },
      submit: { type: "boolean", default: false },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<TypeOutput>({
      tool: "type",
      args: {
        text: input.text,
        target: input.target,
        clear: input.clear ?? false,
        submit: input.submit ?? false,
      },
      tab_id: input.tab_id,
    });
  },
});
