import type { ScreenshotOutput } from "@agent-browser/shared";
import { defineTool } from "./_define";

export const screenshot = defineTool({
  name: "screenshot",
  description:
    "Capture screenshot tab. Default chỉ viewport, full_page=true sẽ stitch toàn page (chậm hơn). Trả về data URL.",
  inputSchema: {
    type: "object",
    properties: {
      tab_id: { type: "number" },
      full_page: { type: "boolean", default: false },
      format: { type: "string", enum: ["png", "jpeg"], default: "png" },
      quality: { type: "number", minimum: 1, maximum: 100, default: 80 },
    },
  },
  handler: async (input, ctx) => {
    return await ctx.bridge.execute<ScreenshotOutput>({
      tool: "screenshot",
      args: {
        full_page: input.full_page ?? false,
        format: input.format ?? "png",
        quality: input.quality ?? 80,
      },
      tab_id: input.tab_id,
    });
  },
});
