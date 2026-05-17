import { appendFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { log } from "./log";

const AUDIT_DIR = join(homedir(), ".agent-browser");
const AUDIT_FILE = join(AUDIT_DIR, "audit.log");

export type AuditSource = "cli" | "agent" | "control" | "mcp" | "remote" | "sidepanel";

export interface AuditEntry {
  ts: string;            // ISO timestamp
  source: AuditSource;   // who triggered this call
  tool: string;
  duration_ms: number;
  status: "ok" | "error";
  args_summary?: string; // ~120 chars max, redacted
  error?: { code: string; message: string };
}

let ready = false;

async function ensureReady() {
  if (ready) return;
  await mkdir(AUDIT_DIR, { recursive: true });
  ready = true;
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    await ensureReady();
    await appendFile(AUDIT_FILE, JSON.stringify(entry) + "\n");
  } catch (e) {
    log.warn("audit: write failed", { error: String(e) });
  }
}

// Redact obvious secret-looking values before logging args.
const SECRET_KEYS = /password|token|secret|api[_-]?key|cookie|otp|cc[_-]?num/i;

export function summarizeArgs(args: unknown, maxLen = 120): string {
  try {
    const seen = new WeakSet<object>();
    const redacted = JSON.stringify(args, (k, v) => {
      if (typeof v === "string" && SECRET_KEYS.test(k)) return "[redacted]";
      if (typeof v === "object" && v !== null) {
        if (seen.has(v as object)) return "[circular]";
        seen.add(v as object);
      }
      return v;
    });
    if (!redacted) return "";
    return redacted.length > maxLen ? redacted.slice(0, maxLen - 1) + "…" : redacted;
  } catch {
    return "[unserializable]";
  }
}

export { AUDIT_FILE };
