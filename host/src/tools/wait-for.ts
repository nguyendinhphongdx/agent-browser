import type { WaitForOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const waitFor = defineTool({
  name: "wait_for",
  description:
    "Đợi 1 điều kiện trên trang. condition là 1 trong: {selector, visible?}, {text}, {url_matches}, {ms}. Timeout default 30s.",
  inputSchema: {
    type: "object",
    required: ["condition"],
    properties: {
      tab_id: { type: "number" },
      condition: {
        oneOf: [
          {
            type: "object",
            required: ["selector"],
            properties: { selector: { type: "string" }, visible: { type: "boolean" } },
          },
          { type: "object", required: ["text"], properties: { text: { type: "string" } } },
          { type: "object", required: ["url_matches"], properties: { url_matches: { type: "string" } } },
          { type: "object", required: ["ms"], properties: { ms: { type: "number" } } },
        ],
      },
      timeout_ms: { type: "number", default: 30_000 },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<WaitForOutput>({
      tool: "wait_for",
      args: { condition: input.condition, timeout_ms: input.timeout_ms ?? 30_000 },
      tab_id: input.tab_id,
    });
  },
});
