import type { WaitForInput, WaitForOutput } from "@agent-browser/shared";
import { resolveTab, requireTabId } from "./_tab";

export async function waitFor(
  args: unknown,
  tabId: number | undefined,
): Promise<WaitForOutput> {
  const input = args as WaitForInput;
  const cond = input.condition;
  const timeout = input.timeout_ms ?? 30_000;
  const start = performance.now();

  // ms condition is host-side.
  if ("ms" in cond) {
    await new Promise((r) => setTimeout(r, Math.min(cond.ms, timeout)));
    return { matched: true, duration_ms: Math.round(performance.now() - start) };
  }

  // url_matches is host-side (polls chrome.tabs).
  if ("url_matches" in cond) {
    const tab = await resolveTab(tabId);
    const id = requireTabId(tab);
    const re = new RegExp(cond.url_matches);
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const t = await chrome.tabs.get(id);
      if (t.url && re.test(t.url)) {
        return { matched: true, duration_ms: Math.round(performance.now() - start) };
      }
      await sleep(200);
    }
    throw { code: "wait_timeout", message: `url did not match within ${timeout}ms` };
  }

  // Otherwise (selector / text) — poll in page.
  const tab = await resolveTab(tabId);
  const id = requireTabId(tab);
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: checkInPage,
      args: [cond],
    });
    if (result?.result === true) {
      return { matched: true, duration_ms: Math.round(performance.now() - start) };
    }
    await sleep(250);
  }
  throw { code: "wait_timeout", message: `condition not met within ${timeout}ms` };
}

function checkInPage(cond: WaitForInput["condition"]): boolean {
  if ("selector" in cond) {
    const el = document.querySelector(cond.selector);
    if (!el) return false;
    if (cond.visible) {
      const r = (el as HTMLElement).getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }
    return true;
  }
  if ("text" in cond) {
    return document.body.innerText.includes(cond.text);
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
