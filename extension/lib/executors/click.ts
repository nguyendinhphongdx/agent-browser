import type { ClickInput, ClickOutput, ElementTarget } from "@agent-browser/shared";
import { resolveTab, requireTabId } from "./_tab";
import { cdpClick } from "./_cdp";

export async function click(
  args: unknown,
  tabId: number | undefined,
): Promise<ClickOutput> {
  const input = args as ClickInput;
  const tab = await resolveTab(tabId);
  const id = requireTabId(tab);

  // First try chrome.scripting (cheap, no debugger banner).
  let scriptingFailed = false;
  let reason = "";
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: clickInPage,
      args: [input.target, input.button ?? "left"],
    });
    const ok = result?.result as { ok: boolean; reason?: string } | undefined;
    if (ok?.ok) return { clicked: true };
    scriptingFailed = true;
    reason = ok?.reason ?? "no result";
  } catch (e) {
    scriptingFailed = true;
    reason = (e as { message?: string }).message ?? String(e);
  }

  // Fallback to CDP for selector-based targets. mark/coords need different path
  // — for mark we still need DOM access, so try resolving selector via [data-ab-mark].
  if (scriptingFailed && "mark" in input.target) {
    await cdpClick(id, `[data-ab-mark="${input.target.mark}"]`, input.button ?? "left");
    return { clicked: true };
  }
  if (scriptingFailed && "selector" in input.target) {
    await cdpClick(id, input.target.selector, input.button ?? "left");
    return { clicked: true };
  }

  throw { code: "click_failed", message: reason };
}

// Runs in page context. Self-contained.
function clickInPage(target: ElementTarget, button: "left" | "right" | "middle") {
  function pickElement(): Element | null {
    if ("mark" in target) {
      return document.querySelector(`[data-ab-mark="${target.mark}"]`);
    }
    if ("selector" in target) {
      return document.querySelector(target.selector);
    }
    if ("coords" in target) {
      const [x, y] = target.coords;
      return document.elementFromPoint(x, y);
    }
    return null;
  }

  const el = pickElement();
  if (!el) return { ok: false, reason: "element not found" };

  if (!(el instanceof HTMLElement)) {
    return { ok: false, reason: "element is not HTMLElement" };
  }

  el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });

  if (button === "left") {
    el.click();
    return { ok: true };
  }

  const btn = button === "right" ? 2 : 1;
  const evt = new MouseEvent(button === "right" ? "contextmenu" : "auxclick", {
    bubbles: true,
    cancelable: true,
    button: btn,
    view: window,
  });
  el.dispatchEvent(evt);
  return { ok: true };
}
