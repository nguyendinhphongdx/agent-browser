import type { TypeInput, TypeOutput, ElementTarget } from "@agent-browser/shared";
import { resolveTab, requireTabId } from "./_tab";
import { cdpType } from "./_cdp";

export async function typeText(
  args: unknown,
  tabId: number | undefined,
): Promise<TypeOutput> {
  const input = args as TypeInput;
  const tab = await resolveTab(tabId);
  const id = requireTabId(tab);

  let scriptingFailed = false;
  let reason = "";
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: typeInPage,
      args: [input.text, input.target ?? null, input.clear ?? false, input.submit ?? false],
    });
    const ok = result?.result as { ok: boolean; reason?: string } | undefined;
    if (ok?.ok) return { typed: true };
    scriptingFailed = true;
    reason = ok?.reason ?? "no result";
  } catch (e) {
    scriptingFailed = true;
    reason = (e as { message?: string }).message ?? String(e);
  }

  if (scriptingFailed && input.target) {
    const selector =
      "mark" in input.target
        ? `[data-ab-mark="${input.target.mark}"]`
        : "selector" in input.target
          ? input.target.selector
          : null;
    if (selector) {
      await cdpType(id, selector, input.text, {
        clear: input.clear ?? false,
        submit: input.submit ?? false,
      });
      return { typed: true };
    }
  }

  throw { code: "type_failed", message: reason };
}

function typeInPage(
  text: string,
  target: ElementTarget | null,
  clear: boolean,
  submit: boolean,
) {
  function pickElement(): Element | null {
    if (!target) return document.activeElement;
    if ("mark" in target) return document.querySelector(`[data-ab-mark="${target.mark}"]`);
    if ("selector" in target) return document.querySelector(target.selector);
    if ("coords" in target) {
      const [x, y] = target.coords;
      return document.elementFromPoint(x, y);
    }
    return null;
  }

  const el = pickElement();
  if (!el) return { ok: false, reason: "no target element" };
  if (!(el instanceof HTMLElement)) return { ok: false, reason: "not HTMLElement" };

  el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
  el.focus();

  const isField =
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
  const isContentEditable = (el as HTMLElement).isContentEditable;

  if (clear) {
    if (isField) (el as HTMLInputElement).value = "";
    else if (isContentEditable) el.textContent = "";
  }

  if (isField) {
    const current = (el as HTMLInputElement).value;
    (el as HTMLInputElement).value = current + text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (isContentEditable) {
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    document.execCommand("insertText", false, text);
  } else {
    return { ok: false, reason: "element is not an input / textarea / contenteditable" };
  }

  if (submit) {
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }),
    );
    el.dispatchEvent(
      new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }),
    );
    const form = (el as HTMLInputElement).form;
    if (form) form.requestSubmit?.();
  }

  return { ok: true };
}
