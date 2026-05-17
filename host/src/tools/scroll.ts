import type { ScrollOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const scroll = defineTool({
  name: "scroll",
  description:
    'Scroll viewport (mặc định) hoặc 1 element. Có thể chỉ "to: top|bottom" hoặc direction+amount.',
  inputSchema: {
    type: "object",
    properties: {
      tab_id: { type: "number" },
      target: {
        oneOf: [
          { type: "object", required: ["mark"], properties: { mark: { type: "number" } } },
          { type: "object", required: ["selector"], properties: { selector: { type: "string" } } },
        ],
      },
      direction: { type: "string", enum: ["up", "down", "left", "right"], default: "down" },
      amount: {
        description: "'page', 'half_page' hoặc số pixel.",
        oneOf: [{ type: "string", enum: ["page", "half_page"] }, { type: "number" }],
        default: "page",
      },
      to: { type: "string", enum: ["top", "bottom"] },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<ScrollOutput>({
      tool: "scroll",
      args: {
        target: input.target,
        direction: input.direction ?? "down",
        amount: input.amount ?? "page",
        to: input.to,
      },
      tab_id: input.tab_id,
    });
  },
});
