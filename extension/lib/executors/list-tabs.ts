import type { ListTabsInput, ListTabsOutput, TabInfo } from "@agent-browser/shared";

export async function listTabs(args: unknown): Promise<ListTabsOutput> {
  const input = (args ?? {}) as ListTabsInput;
  const query: chrome.tabs.QueryInfo = {};
  if (input.current_window_only) query.lastFocusedWindow = true;
  const tabs = await chrome.tabs.query(query);
  return {
    tabs: tabs.map(toTabInfo).filter((t): t is TabInfo => t !== null),
  };
}

function toTabInfo(t: chrome.tabs.Tab): TabInfo | null {
  if (typeof t.id !== "number" || typeof t.windowId !== "number") return null;
  return {
    id: t.id,
    window_id: t.windowId,
    index: t.index,
    url: t.url ?? "",
    title: t.title ?? "",
    active: t.active,
    pinned: t.pinned,
    status: (t.status as TabInfo["status"]) ?? "complete",
  };
}
