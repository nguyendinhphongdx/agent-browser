// JSON-RPC 2.0 inspired envelope giữa host và extension.
// Cố tình KHÔNG follow strict JSON-RPC spec — đủ dùng, dễ debug.

export type RpcId = string;

export interface RpcRequest<M extends string = string, P = unknown> {
  id: RpcId;
  method: M;
  params: P;
}

export interface RpcResponseSuccess<R = unknown> {
  id: RpcId;
  result: R;
}

export interface RpcResponseError {
  id: RpcId;
  error: {
    code: string;
    message: string;
    data?: unknown;
  };
}

export type RpcResponse<R = unknown> = RpcResponseSuccess<R> | RpcResponseError;

export interface RpcEvent<M extends string = string, P = unknown> {
  method: M;
  params: P;
}

export type RpcMessage = RpcRequest | RpcResponse | RpcEvent;

export function isRequest(m: RpcMessage): m is RpcRequest {
  return "id" in m && "method" in m && "params" in m;
}

export function isResponse(m: RpcMessage): m is RpcResponse {
  return "id" in m && ("result" in m || "error" in m);
}

export function isEvent(m: RpcMessage): m is RpcEvent {
  return !("id" in m) && "method" in m;
}

export function isError(m: RpcResponse): m is RpcResponseError {
  return "error" in m;
}

// Direction: host → extension (request "execute" a tool)
export interface ExecuteParams {
  tool: string; // e.g. "read_page" (no "browser." prefix in bridge layer)
  args: Record<string, unknown>;
  tab_id?: number;
}

export type ExecuteResult = unknown; // tool-specific, shape defined per tool

// Direction: extension → host (event when tab state changes)
export interface TabEventParams {
  type: "tab_opened" | "tab_closed" | "tab_navigated";
  tab_id: number;
  url?: string;
  title?: string;
}

// Bridge-level errors
export const ErrorCodes = {
  ToolNotFound: "tool_not_found",
  ToolError: "tool_error",
  InvalidParams: "invalid_params",
  Timeout: "timeout",
  ExtensionNotConnected: "extension_not_connected",
  Unauthorized: "unauthorized",
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

export function makeId(): RpcId {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}
