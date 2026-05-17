import type { ExecuteJsInput, ExecuteJsOutput } from "@agent-browser/shared";
import { resolveTab, requireTabId } from "./_tab";

export async function executeJs(
  args: unknown,
  tabId: number | undefined,
): Promise<ExecuteJsOutput> {
  const input = args as ExecuteJsInput;
  const tab = await resolveTab(tabId);
  const id = requireTabId(tab);

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: id },
    func: evalInPage,
    args: [input.code, input.args ?? []],
    world: "MAIN",
  });
  return { result: result?.result };
}

function evalInPage(code: string, args: unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const fn = new Function(...args.map((_, i) => `arg${i}`), code);
  return fn(...args);
}
