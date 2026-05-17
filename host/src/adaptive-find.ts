// When a skill step's selector fails at replay time, ask Claude to find
// an equivalent element by description (using mark_elements + screenshot).

import Anthropic from "@anthropic-ai/sdk";
import type { Bridge } from "./bridge";
import type { MarkElementsOutput, ScreenshotOutput } from "@agent-browser/shared";
import { log } from "./log";

let _client: Anthropic | null = null;
function client(): Anthropic {
  if (_client) return _client;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw { code: "no_api_key", message: "ANTHROPIC_API_KEY required for adaptive fallback" };
  }
  _client = new Anthropic({ apiKey });
  return _client;
}

/**
 * Try to find an element matching the given description on the active tab.
 * Returns the mark index (1-based) suitable for `target: {mark: N}`, or null
 * if no match.
 */
export async function findElementByDescription(
  description: string,
  bridge: Bridge,
  tabId?: number,
): Promise<number | null> {
  // Capture marked elements + screenshot.
  const marks = await bridge.execute<MarkElementsOutput>({
    tool: "mark_elements",
    args: { max: 60, with_screenshot: true },
    tab_id: tabId,
  });
  if (marks.marks.length === 0) {
    log.warn("adaptive: no interactive elements on page");
    return null;
  }

  // If no screenshot returned (with_screenshot=false fallback), grab one.
  let screenshot = marks.screenshot;
  if (!screenshot) {
    const ss = await bridge.execute<ScreenshotOutput>({
      tool: "screenshot",
      args: { format: "png" },
      tab_id: tabId,
    });
    screenshot = ss.data_url;
  }

  // Strip the "data:image/png;base64," prefix for Anthropic API.
  const base64 = screenshot.replace(/^data:image\/[^;]+;base64,/, "");
  const mediaType = screenshot.startsWith("data:image/jpeg")
    ? "image/jpeg"
    : "image/png";

  // Brief list of marks as text fallback for the model.
  const markText = marks.marks
    .map((m) => `${m.index}: <${m.tag}> "${m.text}"`)
    .slice(0, 40)
    .join("\n");

  const response = await client().messages.create({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 100,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: mediaType,
              data: base64,
            },
          },
          {
            type: "text",
            text:
              `Tôi đang tìm element trên trang web khớp với mô tả: "${description}".\n` +
              `Mỗi element interactive đã được đánh số (badge hồng) trên screenshot.\n\n` +
              `Danh sách marks:\n${markText}\n\n` +
              `Trả lời CHÍNH XÁC một dòng theo format:\n` +
              `MARK: <số>\n` +
              `Hoặc nếu không tìm thấy:\n` +
              `MARK: none`,
          },
        ],
      },
    ],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  if (!textBlock || textBlock.type !== "text") return null;
  const m = textBlock.text.match(/MARK:\s*(\d+)/i);
  if (!m) return null;
  const num = parseInt(m[1]!, 10);
  if (!Number.isFinite(num) || num < 1 || num > marks.marks.length) return null;
  log.info("adaptive: matched", { description, mark: num });
  return num;
}
