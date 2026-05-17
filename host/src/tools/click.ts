import type { ClickOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const click = defineTool({
  name: "click",
  description:
    "Click 1 element. Ưu tiên target.mark (index từ mark_elements gọi trước) hơn selector. Coords fallback cuối.",
  inputSchema: {
    type: "object",
    required: ["target"],
    properties: {
      target: {
        oneOf: [
          { type: "object", required: ["mark"], properties: { mark: { type: "number" } } },
          { type: "object", required: ["selector"], properties: { selector: { type: "string" } } },
          {
            type: "object",
            required: ["coords"],
            properties: {
              coords: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
            },
          },
        ],
      },
      tab_id: { type: "number" },
      button: { type: "string", enum: ["left", "right", "middle"], default: "left" },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<ClickOutput>({
      tool: "click",
      args: { target: input.target, button: input.button ?? "left" },
      tab_id: input.tab_id,
    });
  },
});
