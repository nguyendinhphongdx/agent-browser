// Resolve target tab. tabId !== undefined → fetch by id; otherwise active in last focused window.

export async function resolveTab(tabId: number | undefined): Promise<chrome.tabs.Tab> {
  if (tabId !== undefined) {
    return await chrome.tabs.get(tabId);
  }
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!active) {
    throw { code: "no_active_tab", message: "No active tab in last focused window" };
  }
  return active;
}

export function requireTabId(tab: chrome.tabs.Tab): number {
  if (typeof tab.id !== "number") {
    throw { code: "tab_id_missing", message: "Resolved tab has no id" };
  }
  return tab.id;
}
