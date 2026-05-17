import type { ScreenshotInput, ScreenshotOutput } from "@agent-browser/shared";
import { resolveTab } from "./_tab";

export async function screenshot(
  args: unknown,
  tabId: number | undefined,
): Promise<ScreenshotOutput> {
  const input = (args ?? {}) as ScreenshotInput;
  const tab = await resolveTab(tabId);
  if (typeof tab.windowId !== "number") {
    throw { code: "tab_window_missing", message: "Tab has no window" };
  }
  if (typeof tab.id !== "number") {
    throw { code: "tab_id_missing", message: "Tab has no id" };
  }

  const format: "png" | "jpeg" = input.format ?? "png";
  const quality = input.quality ?? 80;

  if (input.full_page) {
    return await fullPageViaCdp(tab.id, format, quality);
  }

  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
    format,
    quality: format === "jpeg" ? quality : undefined,
  });
  const [r] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => [window.innerWidth, window.innerHeight] as [number, number],
  });
  const dims = r?.result as [number, number] | undefined;
  const [width = 0, height = 0] = dims ?? [];
  return { data_url: dataUrl, width, height, format };
}

/**
 * Full-page capture via Chrome DevTools Protocol (chrome.debugger).
 * Shows "is being debugged" banner; OK for personal tool.
 */
async function fullPageViaCdp(
  tabId: number,
  format: "png" | "jpeg",
  quality: number,
): Promise<ScreenshotOutput> {
  const target = { tabId };
  await chrome.debugger.attach(target, "1.3");
  try {
    const metrics = (await chrome.debugger.sendCommand(target, "Page.getLayoutMetrics", {})) as {
      cssContentSize?: { width: number; height: number };
    };
    const w = Math.ceil(metrics.cssContentSize?.width ?? 0);
    const h = Math.ceil(metrics.cssContentSize?.height ?? 0);

    const shot = (await chrome.debugger.sendCommand(target, "Page.captureScreenshot", {
      format,
      quality: format === "jpeg" ? quality : undefined,
      captureBeyondViewport: true,
      clip: w && h ? { x: 0, y: 0, width: w, height: h, scale: 1 } : undefined,
    })) as { data: string };

    const dataUrl = `data:image/${format};base64,${shot.data}`;
    return { data_url: dataUrl, width: w, height: h, format };
  } finally {
    try {
      await chrome.debugger.detach(target);
    } catch {}
  }
}
