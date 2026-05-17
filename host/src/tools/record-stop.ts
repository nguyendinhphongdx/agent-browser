import type { RecordStopOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const recordStop = defineTool({
  name: "record_stop",
  description: "Dừng record, trả về list events đã capture. Caller chuyển thành skill.",
  inputSchema: {
    type: "object",
    properties: { tab_id: { type: "number" } },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<RecordStopOutput>({
      tool: "record_stop",
      args: {},
      tab_id: input.tab_id,
    });
  },
});
