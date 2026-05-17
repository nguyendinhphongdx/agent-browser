import type { ScrollInput, ScrollOutput, ElementTarget } from "@agent-browser/shared";
import { resolveTab, requireTabId } from "./_tab";

export async function scroll(
  args: unknown,
  tabId: number | undefined,
): Promise<ScrollOutput> {
  const input = (args ?? {}) as ScrollInput;
  const tab = await resolveTab(tabId);
  const id = requireTabId(tab);

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: id },
    func: scrollInPage,
    args: [
      input.target ?? null,
      input.direction ?? "down",
      input.amount ?? "page",
      input.to ?? null,
    ],
  });
  const out = result?.result as { ok: boolean; x: number; y: number; reason?: string } | undefined;
  if (!out?.ok) {
    throw { code: "scroll_failed", message: out?.reason ?? "scroll returned no result" };
  }
  return { scrolled: true, position: { x: out.x, y: out.y } };
}

function scrollInPage(
  target: ElementTarget | null,
  direction: "up" | "down" | "left" | "right",
  amount: "page" | "half_page" | number,
  to: "top" | "bottom" | null,
) {
  let container: Element | Window = window;
  let containerHeight = window.innerHeight;
  let containerWidth = window.innerWidth;

  if (target) {
    let el: Element | null = null;
    if ("mark" in target) el = document.querySelector(`[data-ab-mark="${target.mark}"]`);
    else if ("selector" in target) el = document.querySelector(target.selector);
    else if ("coords" in target) {
      const [x, y] = target.coords;
      el = document.elementFromPoint(x, y);
    }
    if (!el) return { ok: false, x: 0, y: 0, reason: "element not found" };
    container = el;
    containerHeight = (el as HTMLElement).clientHeight;
    containerWidth = (el as HTMLElement).clientWidth;
  }

  if (to === "top") {
    if (container === window) window.scrollTo(0, 0);
    else (container as HTMLElement).scrollTop = 0;
  } else if (to === "bottom") {
    if (container === window) window.scrollTo(0, document.body.scrollHeight);
    else (container as HTMLElement).scrollTop = (container as HTMLElement).scrollHeight;
  } else {
    let dx = 0, dy = 0;
    const px = typeof amount === "number"
      ? amount
      : amount === "page"
        ? (direction === "up" || direction === "down" ? containerHeight : containerWidth)
        : (direction === "up" || direction === "down" ? containerHeight : containerWidth) / 2;
    if (direction === "down") dy = px;
    else if (direction === "up") dy = -px;
    else if (direction === "right") dx = px;
    else dx = -px;

    if (container === window) window.scrollBy(dx, dy);
    else {
      (container as HTMLElement).scrollLeft += dx;
      (container as HTMLElement).scrollTop += dy;
    }
  }

  const x = container === window ? window.scrollX : (container as HTMLElement).scrollLeft;
  const y = container === window ? window.scrollY : (container as HTMLElement).scrollTop;
  return { ok: true, x, y };
}
