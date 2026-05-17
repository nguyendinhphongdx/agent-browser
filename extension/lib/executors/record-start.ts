import type { RecordStartOutput } from "@agent-browser/shared";
import { resolveTab, requireTabId } from "./_tab";
import { recorderState } from "./_recorder-state";

export async function recordStart(
  _args: unknown,
  tabId: number | undefined,
): Promise<RecordStartOutput> {
  if (recorderState.active) {
    throw {
      code: "already_recording",
      message: `Already recording tab ${recorderState.tabId}. Stop first.`,
    };
  }
  const tab = await resolveTab(tabId);
  const id = requireTabId(tab);

  recorderState.active = true;
  recorderState.tabId = id;
  recorderState.events = [];

  // Inject the in-page recorder. It posts events to chrome.runtime which the
  // background receives and appends to recorderState.events.
  await chrome.scripting.executeScript({
    target: { tabId: id, allFrames: false },
    func: installRecorder,
  });

  return { recording: true, tab_id: id };
}

// Runs in page context. Listens to clicks/inputs/keydowns and posts events.
function installRecorder() {
  // Idempotent: skip if already installed in this frame.
  const W = window as unknown as { __abRecorderInstalled?: boolean };
  if (W.__abRecorderInstalled) return;
  W.__abRecorderInstalled = true;

  function stableSelector(el: Element): { primary: string; fallbacks: string[] } {
    const candidates: string[] = [];
    const tid = el.getAttribute("data-testid") || el.getAttribute("data-test");
    if (tid) candidates.push(`[data-testid="${cssEscape(tid)}"]`);
    const aria = el.getAttribute("aria-label");
    if (aria) candidates.push(`[aria-label="${cssEscape(aria)}"]`);
    const role = el.getAttribute("role");
    const text = (el.textContent || "").trim().slice(0, 40);
    if (role && text) {
      candidates.push(`[role="${cssEscape(role)}"]:has-text("${text.replace(/"/g, '\\"')}")`);
    }
    if (el.id) candidates.push(`#${cssEscape(el.id)}`);
    candidates.push(domPath(el));
    return { primary: candidates[0] ?? "*", fallbacks: candidates.slice(1) };
  }

  function cssEscape(s: string): string {
    return s.replace(/(["\\])/g, "\\$1");
  }

  function domPath(el: Element): string {
    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== document.body) {
      const tag = cur.tagName.toLowerCase();
      const parent: Element | null = cur.parentElement;
      if (parent) {
        const node: Element = cur;
        const same = Array.from(parent.children).filter(
          (c: Element) => c.tagName === node.tagName,
        );
        const idx = same.indexOf(node);
        parts.unshift(`${tag}:nth-of-type(${idx + 1})`);
      } else {
        parts.unshift(tag);
      }
      cur = parent;
    }
    return parts.join(" > ");
  }

  function send(event: Record<string, unknown>) {
    try {
      chrome.runtime.sendMessage({ type: "record_event", event });
    } catch {}
  }

  document.addEventListener(
    "click",
    (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const sel = stableSelector(target);
      send({
        type: "click",
        selector: sel.primary,
        selector_fallbacks: sel.fallbacks,
        text_snapshot: (target.textContent || "").trim().slice(0, 80),
        ts: Date.now(),
      });
    },
    true,
  );

  document.addEventListener(
    "change",
    (e) => {
      const target = e.target;
      if (
        !(target instanceof HTMLInputElement) &&
        !(target instanceof HTMLTextAreaElement) &&
        !(target instanceof HTMLSelectElement)
      )
        return;
      // Skip password fields entirely.
      if ("type" in target && target.type === "password") return;
      const sel = stableSelector(target);
      send({
        type: "input",
        selector: sel.primary,
        selector_fallbacks: sel.fallbacks,
        value: target.value,
        ts: Date.now(),
      });
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Enter") return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      const sel = stableSelector(target);
      send({
        type: "keydown",
        selector: sel.primary,
        selector_fallbacks: sel.fallbacks,
        key: "Enter",
        ts: Date.now(),
      });
    },
    true,
  );
}
