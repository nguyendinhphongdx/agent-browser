import type { RecordStartOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const recordStart = defineTool({
  name: "record_start",
  description:
    "Bắt đầu record actions trên tab. Mỗi click/input/navigate sẽ được capture cho đến khi record_stop. " +
    "Chỉ 1 tab record cùng lúc.",
  inputSchema: {
    type: "object",
    properties: { tab_id: { type: "number" } },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<RecordStartOutput>({
      tool: "record_start",
      args: {},
      tab_id: input.tab_id,
    });
  },
});
