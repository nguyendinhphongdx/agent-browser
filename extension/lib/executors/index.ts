import type { ExecuteParams } from "@agent-browser/shared";
import { readPage } from "./read-page";
import { listTabs } from "./list-tabs";
import { openTab } from "./open-tab";
import { closeTab } from "./close-tab";
import { navigate } from "./navigate";
import { click } from "./click";
import { typeText } from "./type-text";
import { scroll } from "./scroll";
import { waitFor } from "./wait-for";
import { screenshot } from "./screenshot";
import { executeJs } from "./execute-js";
import { markElements } from "./mark-elements";
import { recordStart } from "./record-start";
import { recordStop } from "./record-stop";
import { recorderState } from "./_recorder-state";
import type { RecordedEvent } from "@agent-browser/shared";

type Executor = (args: unknown, tabId: number | undefined) => Promise<unknown>;

const executors: Record<string, Executor> = {
  read_page: readPage as Executor,
  list_tabs: listTabs as Executor,
  open_tab: openTab as Executor,
  close_tab: closeTab as Executor,
  navigate: navigate as Executor,
  click: click as Executor,
  type: typeText as Executor,
  scroll: scroll as Executor,
  wait_for: waitFor as Executor,
  screenshot: screenshot as Executor,
  execute_js: executeJs as Executor,
  mark_elements: markElements as Executor,
  record_start: recordStart as Executor,
  record_stop: recordStop as Executor,
};

// Background message hook: collect recorder events posted from page scripts.
chrome.runtime?.onMessage.addListener((msg) => {
  if (msg?.type !== "record_event" || !msg.event) return;
  if (!recorderState.active) return;
  recorderState.events.push(msg.event as RecordedEvent);
});

export async function executeTool(params: ExecuteParams): Promise<unknown> {
  const fn = executors[params.tool];
  if (!fn) {
    throw {
      code: "tool_not_implemented",
      message: `Tool '${params.tool}' has no executor in extension`,
    };
  }
  return await fn(params.args, params.tab_id);
}

export function listExecutors(): string[] {
  return Object.keys(executors);
}
