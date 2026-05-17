import type { ToolName, ToolInput, ToolOutput } from "@agent-browser/shared";
import type { Bridge } from "../bridge";
import { log } from "../log";
import { writeAudit, summarizeArgs, type AuditSource } from "../audit";

export interface ToolContext {
  bridge: Bridge;
  source?: AuditSource; // defaults to "agent" when omitted
}

export interface ToolDef<N extends ToolName> {
  name: N;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (input: ToolInput<N>, ctx: ToolContext) => Promise<ToolOutput<N>>;
}

// Erased version used by the registry — runtime treats input/output as unknown,
// strong types live with the original definition for IDE help. `name` is
// widened to string here so dynamic skills (skill_<name>) fit alongside.
export interface ErasedToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (input: unknown, ctx: ToolContext) => Promise<unknown>;
}

export function defineTool<N extends ToolName>(def: ToolDef<N>): ToolDef<N> {
  const original = def.handler;
  def.handler = async (input, ctx) => {
    const start = performance.now();
    const source: AuditSource = ctx.source ?? "agent";
    try {
      const out = await original(input, ctx);
      const dur = Math.round(performance.now() - start);
      log.info(`tool: ${def.name} ok`, { duration_ms: dur });
      void writeAudit({
        ts: new Date().toISOString(),
        source,
        tool: def.name,
        duration_ms: dur,
        status: "ok",
        args_summary: summarizeArgs(input),
      });
      return out;
    } catch (e) {
      const dur = Math.round(performance.now() - start);
      log.warn(`tool: ${def.name} failed`, { duration_ms: dur, error: String(e) });
      const err = isErrObj(e)
        ? { code: e.code, message: e.message }
        : { code: "tool_error", message: String(e) };
      void writeAudit({
        ts: new Date().toISOString(),
        source,
        tool: def.name,
        duration_ms: dur,
        status: "error",
        args_summary: summarizeArgs(input),
        error: err,
      });
      throw e;
    }
  };
  return def;
}

function isErrObj(e: unknown): e is { code: string; message: string } {
  return (
    typeof e === "object" &&
    e !== null &&
    typeof (e as { code?: unknown }).code === "string" &&
    typeof (e as { message?: unknown }).message === "string"
  );
}

export function erase<N extends ToolName>(def: ToolDef<N>): ErasedToolDef {
  return def as unknown as ErasedToolDef;
}
