import type { CloseTabInput, CloseTabOutput } from "@agent-browser/shared";

export async function closeTab(args: unknown): Promise<CloseTabOutput> {
  const input = args as CloseTabInput;
  await chrome.tabs.remove(input.tab_id);
  return { closed: true };
}
