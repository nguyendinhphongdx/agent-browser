import type { NavigateInput, NavigateOutput } from "@agent-browser/shared";
import { resolveTab, requireTabId } from "./_tab";

export async function navigate(
  args: unknown,
  tabId: number | undefined,
): Promise<NavigateOutput> {
  const input = args as NavigateInput;
  const tab = await resolveTab(tabId);
  const id = requireTabId(tab);

  await chrome.tabs.update(id, { url: input.url });

  if (input.wait_for_load !== false) {
    await waitTabComplete(id, input.timeout_ms ?? 30_000);
  }

  const final = await chrome.tabs.get(id);
  return { tab_id: id, url: final.url ?? input.url };
}

function waitTabComplete(tabId: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject({ code: "navigate_timeout", message: `Tab ${tabId} did not finish loading within ${timeoutMs}ms` });
    }, timeoutMs);

    const listener = (
      updatedTabId: number,
      info: chrome.tabs.TabChangeInfo,
    ) => {
      if (updatedTabId === tabId && info.status === "complete") {
        clearTimeout(timeoutId);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}
