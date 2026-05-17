import type { RecordedEvent } from "@agent-browser/shared";

// Module-level state for recording. Single tab at a time.
export const recorderState = {
  active: false,
  tabId: null as number | null,
  events: [] as RecordedEvent[],
};

// URL change tracking — service worker subscribes once, appends nav events.
chrome.tabs?.onUpdated.addListener((tabId, info, tab) => {
  if (!recorderState.active || recorderState.tabId !== tabId) return;
  if (info.status === "complete" && tab.url) {
    recorderState.events.push({
      type: "navigate",
      selector: "",
      selector_fallbacks: [],
      url: tab.url,
      text_snapshot: tab.title ?? "",
      ts: Date.now(),
    });
  }
});
