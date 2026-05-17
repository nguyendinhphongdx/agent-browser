import type { OpenTabInput, OpenTabOutput } from "@agent-browser/shared";

export async function openTab(args: unknown): Promise<OpenTabOutput> {
  const input = args as OpenTabInput;
  const tab = await chrome.tabs.create({
    url: input.url,
    active: input.active ?? true,
    windowId: input.window_id,
  });
  if (typeof tab.id !== "number" || typeof tab.windowId !== "number") {
    throw { code: "tab_create_failed", message: "Tab created without id" };
  }
  return { tab_id: tab.id, window_id: tab.windowId };
}
