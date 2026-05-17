import Anthropic from "@anthropic-ai/sdk";
import type { ControlContext, Bridge } from "./bridge";
import type { ReadPageOutput } from "@agent-browser/shared";
import { log } from "./log";
import { appendMessage, createSession } from "./sessions";
import { getModelDefaults } from "./model-config";


let _client: Anthropic | null = null;
function client(): Anthropic {
  if (_client) return _client;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw {
      code: "no_api_key",
      message:
        "ANTHROPIC_API_KEY env var not set. Export it before running the host: " +
        "`export ANTHROPIC_API_KEY=sk-ant-...`",
    };
  }
  _client = new Anthropic({ apiKey });
  return _client;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface PageContext {
  url: string;
  title: string;
  content: string;
}

export interface ChatStartParams {
  messages: ChatMessage[];
  page_context?: PageContext;
  /** If true and no explicit page_context, host fetches it via read_page tool. */
  include_page_context?: boolean;
  tab_id?: number;
  model?: string;
  max_tokens?: number;
  system?: string;
  /** Continue existing session id, or omit to create new. */
  session_id?: string;
}

export interface ChatResult {
  message: string;
  session_id: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
  model: string;
  stop_reason: string;
}

/**
 * F5 — sidebar co-pilot. Passive Q&A about current page.
 * Streams text deltas via ctx.emit("chat/delta", {chunk}).
 */
export async function chatStart(
  params: ChatStartParams,
  ctx: ControlContext,
  bridge?: Bridge,
): Promise<ChatResult> {
  const defaults = getModelDefaults();
  const model = params.model ?? defaults.chat_model;
  const maxTokens = params.max_tokens ?? 4096;

  // Resolve/create session.
  let sessionId = params.session_id;
  if (!sessionId) {
    const firstUser = [...params.messages].reverse().find((m) => m.role === "user");
    sessionId = await createSession({
      mode: "chat",
      title: firstUser?.content.slice(0, 60) ?? "Chat",
      model,
    });
  }
  ctx.emit("chat/session", { session_id: sessionId });

  // Persist the latest user message (only the one not yet in disk — heuristic:
  // record last user turn if any).
  const lastUser = [...params.messages].reverse().find((m) => m.role === "user");
  if (lastUser) await appendMessage(sessionId, lastUser);
  const baseSystem =
    params.system ??
    "Bạn là agent-browser, trợ lý duyệt web. Trả lời bằng tiếng Việt khi user dùng tiếng Việt. " +
      "Ngắn gọn, đi thẳng vấn đề. Khi có page context, ưu tiên thông tin từ đó.";

  // Auto-fetch page context if requested and not provided.
  let pageCtx = params.page_context;
  if (!pageCtx && params.include_page_context && bridge) {
    try {
      const out = await bridge.execute<ReadPageOutput>({
        tool: "read_page",
        args: { format: "markdown", max_chars: 20_000 },
        tab_id: params.tab_id,
      });
      pageCtx = { url: out.url, title: out.title, content: out.content };
      ctx.emit("chat/context_loaded", {
        url: out.url,
        title: out.title,
        truncated: out.truncated,
        chars: out.content.length,
      });
    } catch (e) {
      log.warn("chat: failed to auto-fetch page context", { error: String(e) });
      ctx.emit("chat/context_error", {
        error: typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e),
      });
    }
  }

  const systemBlocks: Anthropic.TextBlockParam[] = [
    { type: "text", text: baseSystem },
  ];
  if (pageCtx) {
    const ctxText =
      `Người dùng đang xem trang:\n` +
      `URL: ${pageCtx.url}\n` +
      `Title: ${pageCtx.title}\n\n` +
      `<page_content>\n${pageCtx.content}\n</page_content>`;
    systemBlocks.push({
      type: "text",
      text: ctxText,
      cache_control: { type: "ephemeral" },
    });
  }

  const messages: Anthropic.MessageParam[] = params.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  log.info("chat: start", {
    model,
    messages: messages.length,
    has_context: !!pageCtx,
  });

  const stream = client().messages.stream({
    model,
    max_tokens: maxTokens,
    system: systemBlocks,
    messages,
  });

  let fullText = "";
  for await (const event of stream) {
    if (ctx.signal.aborted) break;
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      fullText += event.delta.text;
      ctx.emit("chat/delta", { chunk: event.delta.text });
    }
  }

  const final = await stream.finalMessage();
  const result: ChatResult = {
    message: fullText,
    session_id: sessionId,
    usage: {
      input_tokens: final.usage.input_tokens,
      output_tokens: final.usage.output_tokens,
      cache_read_input_tokens: final.usage.cache_read_input_tokens ?? 0,
      cache_creation_input_tokens: final.usage.cache_creation_input_tokens ?? 0,
    },
    model: final.model,
    stop_reason: final.stop_reason ?? "end_turn",
  };

  if (fullText) await appendMessage(sessionId, { role: "assistant", content: fullText });
  ctx.emit("chat/done", result);
  return result;
}
