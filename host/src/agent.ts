import Anthropic from "@anthropic-ai/sdk";
import type { ControlContext, Bridge } from "./bridge";
import type { ErasedToolDef } from "./tools/_define";
import { log } from "./log";
import { randomUUID } from "node:crypto";
import { appendMessage, createSession } from "./sessions";
import { getModelDefaults } from "./model-config";
const TOOL_PREFIX = "browser_";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}
interface PageContext {
  url: string;
  title: string;
  content: string;
}

export interface AgentStartParams {
  messages: ChatMessage[];
  page_context?: PageContext;
  include_page_context?: boolean;
  tab_id?: number;
  model?: string;
  max_tokens?: number;
  max_iterations?: number;
  /** true = emit "agent/plan" and await "agent/respond" before each tool call. */
  dry_run?: boolean;
  /** Auto-approve these tool names even in dry-run (skill_* often verified). */
  auto_approve?: string[];
  /** Continue existing session id, or omit to create new. */
  session_id?: string;
}

export interface AgentDeps {
  bridge: Bridge;
  getTool: (name: string) => ErasedToolDef | null;
  listTools: () => readonly ErasedToolDef[];
}

export interface AgentResult {
  message: string;
  iterations: number;
  stop_reason: string;
  session_id: string;
  cancelled: boolean;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
}

// ─────────────────────────────────────────────────────────────────────
// Cross-call state: approvals + per-session cancellation.

interface Deferred<T> {
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

const pendingApprovals = new Map<string, Deferred<{ approve: boolean; reason?: string }>>();
const activeSessions = new Map<string /* clientId */, AbortController>();

export function respondApproval(plan_id: string, approve: boolean, reason?: string): boolean {
  const def = pendingApprovals.get(plan_id);
  if (!def) return false;
  pendingApprovals.delete(plan_id);
  def.resolve({ approve, reason });
  return true;
}

export function cancelAgent(clientId: string): boolean {
  const ctrl = activeSessions.get(clientId);
  if (!ctrl) return false;
  ctrl.abort();
  return true;
}

// ─────────────────────────────────────────────────────────────────────

let _client: Anthropic | null = null;
function client(): Anthropic {
  if (_client) return _client;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw { code: "no_api_key", message: "ANTHROPIC_API_KEY env var not set." };
  }
  _client = new Anthropic({ apiKey });
  return _client;
}

/**
 * M4 — agent loop with tool use, approval gate, and cancellable session.
 */
export async function agentStart(
  params: AgentStartParams,
  ctx: ControlContext,
  deps: AgentDeps,
): Promise<AgentResult> {
  const defaults = getModelDefaults();
  const model = params.model ?? defaults.agent_model;
  const maxTokens = params.max_tokens ?? 4096;
  const maxIter = params.max_iterations ?? 12;
  const dryRun = params.dry_run ?? true;
  const autoApprove = new Set(params.auto_approve ?? []);

  // Resolve/create session.
  let sessionId = params.session_id;
  if (!sessionId) {
    const firstUser = [...params.messages].reverse().find((m) => m.role === "user");
    sessionId = await createSession({
      mode: "agent",
      title: firstUser?.content.slice(0, 60) ?? "Agent task",
      model,
    });
  }
  const lastUser = [...params.messages].reverse().find((m) => m.role === "user");
  if (lastUser) await appendMessage(sessionId, lastUser);

  const sessionAbort = new AbortController();
  activeSessions.set(ctx.clientId, sessionAbort);

  // Bubble client disconnect → session abort.
  const onClientAbort = () => sessionAbort.abort();
  ctx.signal.addEventListener("abort", onClientAbort);

  let pageCtx = params.page_context;
  if (!pageCtx && params.include_page_context) {
    try {
      const out = await deps.bridge.execute<import("@agent-browser/shared").ReadPageOutput>({
        tool: "read_page",
        args: { format: "markdown", max_chars: 20_000 },
        tab_id: params.tab_id,
      });
      pageCtx = { url: out.url, title: out.title, content: out.content };
    } catch (e) {
      log.warn("agent: failed to auto-fetch page context", { error: String(e) });
    }
  }

  const systemBlocks: Anthropic.TextBlockParam[] = [
    {
      type: "text",
      text:
        "Bạn là agent-browser. Điều khiển Chrome qua tool browser_*. " +
        "Trước khi click/type bằng selector, gọi browser_mark_elements rồi tham chiếu {mark: N}. " +
        "Báo cáo ngắn (1-2 câu) lý do trước mỗi tool call. " +
        "Dừng và báo user nếu gặp captcha/2FA/login prompt.",
    },
  ];
  if (pageCtx) {
    systemBlocks.push({
      type: "text",
      text:
        `User đang ở tab:\nURL: ${pageCtx.url}\nTitle: ${pageCtx.title}\n` +
        `<page_content>\n${pageCtx.content.slice(0, 8000)}\n</page_content>`,
      cache_control: { type: "ephemeral" },
    });
  }

  const tools: Anthropic.Tool[] = deps.listTools().map((t) => ({
    name: `${TOOL_PREFIX}${t.name}`,
    description: t.description,
    input_schema: t.inputSchema as Anthropic.Tool["input_schema"],
  }));
  if (tools.length > 0) {
    (tools[tools.length - 1] as Anthropic.Tool & {
      cache_control?: { type: "ephemeral" };
    }).cache_control = { type: "ephemeral" };
  }

  ctx.emit("agent/session", { session_id: sessionId });
  ctx.emit("agent/start", { session_id: sessionId, model, dry_run: dryRun });

  let messages: Anthropic.MessageParam[] = params.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));
  let totalText = "";
  const totalUsage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };
  let lastStopReason = "end_turn";
  let cancelled = false;
  let iter = 0;

  try {
    for (iter = 0; iter < maxIter; iter++) {
      if (sessionAbort.signal.aborted) {
        cancelled = true;
        break;
      }
      ctx.emit("agent/iteration", { session_id: sessionId, iteration: iter });

      const stream = client().messages.stream({
        model,
        max_tokens: maxTokens,
        system: systemBlocks,
        messages,
        tools,
      });

      for await (const event of stream) {
        if (sessionAbort.signal.aborted) break;
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          totalText += event.delta.text;
          ctx.emit("agent/delta", { chunk: event.delta.text });
        } else if (
          event.type === "content_block_start" &&
          event.content_block.type === "tool_use"
        ) {
          ctx.emit("agent/tool_use_start", {
            id: event.content_block.id,
            name: event.content_block.name,
          });
        }
      }

      if (sessionAbort.signal.aborted) {
        cancelled = true;
        break;
      }

      const final = await stream.finalMessage();
      totalUsage.input_tokens += final.usage.input_tokens;
      totalUsage.output_tokens += final.usage.output_tokens;
      totalUsage.cache_read_input_tokens += final.usage.cache_read_input_tokens ?? 0;
      totalUsage.cache_creation_input_tokens +=
        final.usage.cache_creation_input_tokens ?? 0;
      lastStopReason = final.stop_reason ?? "end_turn";

      messages.push({ role: "assistant", content: final.content });
      if (final.stop_reason !== "tool_use") break;

      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const block of final.content) {
        if (block.type !== "tool_use") continue;
        const toolName = block.name.startsWith(TOOL_PREFIX)
          ? block.name.slice(TOOL_PREFIX.length)
          : block.name;
        const args = block.input as Record<string, unknown>;

        // Approval gate.
        if (dryRun && !autoApprove.has(toolName) && !isSafeReadOnly(toolName)) {
          const plan_id = randomUUID();
          const decision = await waitApproval(plan_id, ctx, sessionAbort.signal, {
            tool: toolName,
            args,
          });
          if (!decision.approve) {
            ctx.emit("agent/denied", { plan_id, tool: toolName, reason: decision.reason });
            toolResults.push({
              type: "tool_result",
              tool_use_id: block.id,
              is_error: true,
              content: [
                {
                  type: "text",
                  text: `User denied execution of ${toolName}. ${decision.reason ?? ""}`,
                },
              ],
            });
            continue;
          }
        }

        if (sessionAbort.signal.aborted) {
          cancelled = true;
          break;
        }

        const tool = deps.getTool(toolName);
        if (!tool) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: block.id,
            is_error: true,
            content: [{ type: "text", text: `Unknown tool: ${toolName}` }],
          });
          continue;
        }

        try {
          const result = await tool.handler(args, {
            bridge: deps.bridge,
            source: "agent",
          });
          ctx.emit("agent/tool_use_end", {
            id: block.id,
            name: toolName,
            status: "ok",
          });
          toolResults.push({
            type: "tool_result",
            tool_use_id: block.id,
            content: [{ type: "text", text: stringifyShort(result) }],
          });
        } catch (e) {
          const errMsg =
            typeof e === "object" && e && "message" in e
              ? String((e as { message: unknown }).message)
              : String(e);
          ctx.emit("agent/tool_use_end", {
            id: block.id,
            name: toolName,
            status: "error",
            error: errMsg,
          });
          toolResults.push({
            type: "tool_result",
            tool_use_id: block.id,
            is_error: true,
            content: [{ type: "text", text: errMsg }],
          });
        }
      }

      if (cancelled) break;
      messages.push({ role: "user", content: toolResults });
    }
  } finally {
    ctx.signal.removeEventListener("abort", onClientAbort);
    activeSessions.delete(ctx.clientId);
  }

  if (totalText) await appendMessage(sessionId, { role: "assistant", content: totalText });

  const result: AgentResult = {
    message: totalText,
    iterations: iter,
    stop_reason: lastStopReason,
    session_id: sessionId,
    cancelled,
    usage: totalUsage,
  };
  ctx.emit("agent/done", result);
  return result;
}

async function waitApproval(
  plan_id: string,
  ctx: ControlContext,
  abort: AbortSignal,
  plan: { tool: string; args: unknown },
): Promise<{ approve: boolean; reason?: string }> {
  return new Promise((resolve, reject) => {
    pendingApprovals.set(plan_id, { resolve, reject });
    ctx.emit("agent/plan", { plan_id, tool: plan.tool, args: plan.args });
    const onAbort = () => {
      if (pendingApprovals.delete(plan_id)) {
        resolve({ approve: false, reason: "cancelled" });
      }
    };
    if (abort.aborted) onAbort();
    else abort.addEventListener("abort", onAbort, { once: true });
  });
}

const SAFE_READONLY = new Set([
  "read_page",
  "list_tabs",
  "screenshot",
  "mark_elements",
  "wait_for",
]);
function isSafeReadOnly(name: string): boolean {
  return SAFE_READONLY.has(name);
}

function stringifyShort(v: unknown): string {
  try {
    const s = JSON.stringify(v);
    if (s.length > 4000) return s.slice(0, 4000) + `…[truncated, ${s.length} chars]`;
    return s;
  } catch {
    return String(v);
  }
}
