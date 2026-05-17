// Tool input/output schemas shared between host and extension.
// Add a new tool → extend ToolSpec union + create files in host/src/tools/
// and extension/lib/executors/.

// ────────────────────────────────────────────────────────────────────
// Common types

export interface TabInfo {
  id: number;
  window_id: number;
  index: number;
  url: string;
  title: string;
  active: boolean;
  pinned: boolean;
  status: "loading" | "complete" | "unloaded";
}

/** Where to target an element. Pick exactly one of mark / selector / coords. */
export type ElementTarget =
  | { mark: number }
  | { selector: string }
  | { coords: [number, number] };

// ────────────────────────────────────────────────────────────────────
// Tool inputs / outputs

// read_page
export interface ReadPageInput {
  tab_id?: number;
  format?: "markdown" | "text" | "dom_snapshot";
  max_chars?: number;
}
export interface ReadPageOutput {
  tab_id: number;
  url: string;
  title: string;
  content: string;
  truncated: boolean;
}

// list_tabs
export interface ListTabsInput {
  current_window_only?: boolean;
}
export interface ListTabsOutput {
  tabs: TabInfo[];
}

// open_tab
export interface OpenTabInput {
  url: string;
  active?: boolean;
  window_id?: number;
}
export interface OpenTabOutput {
  tab_id: number;
  window_id: number;
}

// close_tab
export interface CloseTabInput {
  tab_id: number;
}
export interface CloseTabOutput {
  closed: true;
}

// navigate
export interface NavigateInput {
  url: string;
  tab_id?: number;
  wait_for_load?: boolean;
  timeout_ms?: number;
}
export interface NavigateOutput {
  tab_id: number;
  url: string;
}

// click
export interface ClickInput {
  target: ElementTarget;
  tab_id?: number;
  button?: "left" | "right" | "middle";
}
export interface ClickOutput {
  clicked: true;
}

// type_text  (name "type" reserved; bridge tool name is still "type")
export interface TypeInput {
  text: string;
  target?: ElementTarget;
  tab_id?: number;
  clear?: boolean;
  submit?: boolean;
}
export interface TypeOutput {
  typed: true;
}

// scroll
export interface ScrollInput {
  tab_id?: number;
  target?: ElementTarget;
  direction?: "up" | "down" | "left" | "right";
  amount?: "page" | "half_page" | number;
  to?: "top" | "bottom";
}
export interface ScrollOutput {
  scrolled: true;
  position: { x: number; y: number };
}

// wait_for
export interface WaitForInput {
  tab_id?: number;
  condition:
    | { selector: string; visible?: boolean }
    | { text: string }
    | { url_matches: string }
    | { ms: number };
  timeout_ms?: number;
}
export interface WaitForOutput {
  matched: true;
  duration_ms: number;
}

// screenshot
export interface ScreenshotInput {
  tab_id?: number;
  full_page?: boolean;
  format?: "png" | "jpeg";
  quality?: number;
}
export interface ScreenshotOutput {
  data_url: string;
  width: number;
  height: number;
  format: "png" | "jpeg";
}

// execute_js
export interface ExecuteJsInput {
  code: string;
  tab_id?: number;
  args?: unknown[];
}
export interface ExecuteJsOutput {
  result: unknown;
}

// mark_elements
export interface MarkElementsInput {
  tab_id?: number;
  only?: Array<"button" | "link" | "input" | "select" | "textarea" | "clickable">;
  max?: number;
  with_screenshot?: boolean;
}
export interface MarkInfo {
  index: number;
  tag: string;
  role?: string;
  text: string;
  bbox: [number, number, number, number]; // x, y, w, h
}
export interface MarkElementsOutput {
  marks: MarkInfo[];
  screenshot?: string; // data URL when with_screenshot
}

// record_start
export interface RecordStartInput {
  tab_id?: number;
}
export interface RecordStartOutput {
  recording: true;
  tab_id: number;
}

// record_stop
export interface RecordStopInput {
  tab_id?: number;
}
export interface RecordedEvent {
  type: "click" | "input" | "submit" | "navigate" | "keydown";
  selector: string;
  selector_fallbacks: string[];
  value?: string;
  url?: string;
  text_snapshot?: string;
  key?: string;
  ts: number;
}
export interface RecordStopOutput {
  events: RecordedEvent[];
}

// ────────────────────────────────────────────────────────────────────
// Discriminated union

export type ToolSpec =
  | { name: "read_page"; input: ReadPageInput; output: ReadPageOutput }
  | { name: "list_tabs"; input: ListTabsInput; output: ListTabsOutput }
  | { name: "open_tab"; input: OpenTabInput; output: OpenTabOutput }
  | { name: "close_tab"; input: CloseTabInput; output: CloseTabOutput }
  | { name: "navigate"; input: NavigateInput; output: NavigateOutput }
  | { name: "click"; input: ClickInput; output: ClickOutput }
  | { name: "type"; input: TypeInput; output: TypeOutput }
  | { name: "scroll"; input: ScrollInput; output: ScrollOutput }
  | { name: "wait_for"; input: WaitForInput; output: WaitForOutput }
  | { name: "screenshot"; input: ScreenshotInput; output: ScreenshotOutput }
  | { name: "execute_js"; input: ExecuteJsInput; output: ExecuteJsOutput }
  | { name: "mark_elements"; input: MarkElementsInput; output: MarkElementsOutput }
  | { name: "record_start"; input: RecordStartInput; output: RecordStartOutput }
  | { name: "record_stop"; input: RecordStopInput; output: RecordStopOutput };

export type ToolName = ToolSpec["name"];
export type ToolInput<T extends ToolName> = Extract<ToolSpec, { name: T }>["input"];
export type ToolOutput<T extends ToolName> = Extract<ToolSpec, { name: T }>["output"];
