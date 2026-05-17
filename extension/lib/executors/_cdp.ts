// CDP (chrome.debugger) helpers — used as fallback when content scripts can't
// run (chrome://, CSP-strict sites). Shows the "is being debugged" banner.

export async function withDebugger<T>(
  tabId: number,
  fn: (target: chrome.debugger.Debuggee) => Promise<T>,
): Promise<T> {
  const target = { tabId };
  await chrome.debugger.attach(target, "1.3");
  try {
    return await fn(target);
  } finally {
    try {
      await chrome.debugger.detach(target);
    } catch {}
  }
}

interface NodeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Find an element via JS eval, return its viewport bounding rect or null. */
export async function getRectBySelector(
  target: chrome.debugger.Debuggee,
  selector: string,
): Promise<NodeRect | null> {
  const r = (await chrome.debugger.sendCommand(target, "Runtime.evaluate", {
    expression: `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      el.scrollIntoView({block:'center', inline:'center'});
      const r2 = el.getBoundingClientRect();
      return { x: r2.left, y: r2.top, width: r2.width, height: r2.height };
    })()`,
    returnByValue: true,
  })) as { result?: { value?: NodeRect | null } };
  return r.result?.value ?? null;
}

export async function cdpClick(
  tabId: number,
  selector: string,
  button: "left" | "right" | "middle" = "left",
): Promise<void> {
  await withDebugger(tabId, async (t) => {
    const rect = await getRectBySelector(t, selector);
    if (!rect) {
      throw { code: "element_not_found", message: `CDP: no element for selector ${selector}` };
    }
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    await chrome.debugger.sendCommand(t, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      button: "none",
    });
    await chrome.debugger.sendCommand(t, "Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button,
      clickCount: 1,
    });
    await chrome.debugger.sendCommand(t, "Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button,
      clickCount: 1,
    });
  });
}

export async function cdpType(
  tabId: number,
  selector: string,
  text: string,
  opts: { clear?: boolean; submit?: boolean } = {},
): Promise<void> {
  await withDebugger(tabId, async (t) => {
    const rect = await getRectBySelector(t, selector);
    if (!rect) {
      throw { code: "element_not_found", message: `CDP: no element for selector ${selector}` };
    }
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    // Focus the element via click.
    await chrome.debugger.sendCommand(t, "Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await chrome.debugger.sendCommand(t, "Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    if (opts.clear) {
      // Select all then delete.
      await chrome.debugger.sendCommand(t, "Input.dispatchKeyEvent", {
        type: "keyDown",
        modifiers: 4, // Ctrl / Cmd handled differently per OS — best-effort
        key: "a",
        code: "KeyA",
      });
      await chrome.debugger.sendCommand(t, "Input.dispatchKeyEvent", {
        type: "keyUp",
        modifiers: 4,
        key: "a",
        code: "KeyA",
      });
      await chrome.debugger.sendCommand(t, "Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Delete",
        code: "Delete",
      });
      await chrome.debugger.sendCommand(t, "Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Delete",
        code: "Delete",
      });
    }
    await chrome.debugger.sendCommand(t, "Input.insertText", { text });
    if (opts.submit) {
      await chrome.debugger.sendCommand(t, "Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
      await chrome.debugger.sendCommand(t, "Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
    }
  });
}
