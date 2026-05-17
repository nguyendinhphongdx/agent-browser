import type {
  MarkElementsInput,
  MarkElementsOutput,
  MarkInfo,
} from "@agent-browser/shared";
import { resolveTab, requireTabId } from "./_tab";
import { screenshot } from "./screenshot";

export async function markElements(
  args: unknown,
  tabId: number | undefined,
): Promise<MarkElementsOutput> {
  const input = (args ?? {}) as MarkElementsInput;
  const tab = await resolveTab(tabId);
  const id = requireTabId(tab);

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: id },
    func: markInPage,
    args: [input.only ?? null, input.max ?? 100],
  });
  const marks = (result?.result as MarkInfo[] | undefined) ?? [];

  let ss: string | undefined;
  if (input.with_screenshot) {
    const out = await screenshot({ format: "png" }, id);
    ss = out.data_url;
  }

  return { marks, screenshot: ss };
}

function markInPage(
  only: Array<"button" | "link" | "input" | "select" | "textarea" | "clickable"> | null,
  max: number,
): MarkInfo[] {
  // Clean previous marks.
  document.querySelectorAll("[data-ab-mark]").forEach((el) => {
    el.removeAttribute("data-ab-mark");
  });
  document.querySelectorAll("[data-ab-overlay]").forEach((el) => el.remove());

  const filters = new Set(only ?? ["button", "link", "input", "select", "textarea", "clickable"]);
  const candidates: Element[] = [];

  function isClickable(el: Element): boolean {
    if (!(el instanceof HTMLElement)) return false;
    const tag = el.tagName.toLowerCase();
    if (filters.has("button") && (tag === "button" || el.getAttribute("role") === "button")) return true;
    if (filters.has("link") && (tag === "a" || el.getAttribute("role") === "link")) return true;
    if (filters.has("input") && tag === "input") return true;
    if (filters.has("select") && tag === "select") return true;
    if (filters.has("textarea") && tag === "textarea") return true;
    if (filters.has("clickable")) {
      const style = window.getComputedStyle(el);
      if (style.cursor === "pointer") return true;
      if (el.hasAttribute("onclick") || el.getAttribute("tabindex") !== null) return true;
    }
    return false;
  }

  const all = document.querySelectorAll("*");
  for (const el of all) {
    if (candidates.length >= max) break;
    if (!isClickable(el)) continue;
    const r = (el as HTMLElement).getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.bottom < 0 || r.top > window.innerHeight) continue;
    if (r.right < 0 || r.left > window.innerWidth) continue;
    candidates.push(el);
  }

  // Overlay container.
  const overlay = document.createElement("div");
  overlay.setAttribute("data-ab-overlay", "container");
  overlay.style.cssText =
    "position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:2147483646;";
  document.body.appendChild(overlay);

  const marks: MarkInfo[] = [];
  candidates.forEach((el, i) => {
    const index = i + 1;
    el.setAttribute("data-ab-mark", String(index));
    const r = (el as HTMLElement).getBoundingClientRect();

    const badge = document.createElement("div");
    badge.setAttribute("data-ab-overlay", "badge");
    badge.textContent = String(index);
    badge.style.cssText = [
      "position:fixed",
      `top:${Math.max(0, r.top - 14)}px`,
      `left:${Math.max(0, r.left)}px`,
      "background:#ff4081",
      "color:#fff",
      "font:bold 11px/1 monospace",
      "padding:2px 4px",
      "border-radius:3px",
      "box-shadow:0 1px 3px rgba(0,0,0,.35)",
      "pointer-events:none",
      "z-index:2147483647",
    ].join(";");
    overlay.appendChild(badge);

    const box = document.createElement("div");
    box.setAttribute("data-ab-overlay", "box");
    box.style.cssText = [
      "position:fixed",
      `top:${r.top}px`,
      `left:${r.left}px`,
      `width:${r.width}px`,
      `height:${r.height}px`,
      "outline:2px solid #ff4081",
      "outline-offset:-1px",
      "pointer-events:none",
      "z-index:2147483646",
    ].join(";");
    overlay.appendChild(box);

    marks.push({
      index,
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role") ?? undefined,
      text: ((el as HTMLElement).innerText || (el as HTMLInputElement).value || "")
        .trim()
        .slice(0, 80),
      bbox: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    });
  });

  return marks;
}
