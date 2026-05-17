// Session persistence — append-only JSONL files per chat/agent conversation.
// Storage: ~/.agent-browser/sessions/<id>.jsonl
//
// Each line is either:
//   {type: "meta", id, title, mode, model, created_at, updated_at}
//   {type: "message", role, content, ts}
//   {type: "tool_call", id, name, args, result?, error?, ts}
//
// First line is always meta. Updates append a new meta line; latest wins.

import { homedir } from "node:os";
import { join } from "node:path";
import {
  mkdir,
  readFile,
  readdir,
  writeFile,
  unlink,
  appendFile,
  stat,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { log } from "./log";

const SESSIONS_DIR = join(homedir(), ".agent-browser", "sessions");

export type SessionMode = "chat" | "agent";

export interface SessionMeta {
  id: string;
  title: string;
  mode: SessionMode;
  model?: string;
  created_at: number;
  updated_at: number;
  message_count: number;
}

export interface SessionMessage {
  role: "user" | "assistant";
  content: string;
  ts: number;
}

interface MetaLine {
  type: "meta";
  id: string;
  title: string;
  mode: SessionMode;
  model?: string;
  created_at: number;
  updated_at: number;
}
interface MessageLine {
  type: "message";
  role: "user" | "assistant";
  content: string;
  ts: number;
}
type Line = MetaLine | MessageLine;

async function ensureDir(): Promise<void> {
  await mkdir(SESSIONS_DIR, { recursive: true });
}

function sessionPath(id: string): string {
  return join(SESSIONS_DIR, `${id}.jsonl`);
}

export async function createSession(opts: {
  mode: SessionMode;
  title: string;
  model?: string;
}): Promise<string> {
  await ensureDir();
  const id = randomUUID();
  const now = Date.now();
  const meta: MetaLine = {
    type: "meta",
    id,
    title: opts.title.slice(0, 100),
    mode: opts.mode,
    model: opts.model,
    created_at: now,
    updated_at: now,
  };
  await writeFile(sessionPath(id), JSON.stringify(meta) + "\n");
  return id;
}

export async function appendMessage(
  id: string,
  msg: { role: "user" | "assistant"; content: string },
): Promise<void> {
  try {
    const line: MessageLine = {
      type: "message",
      role: msg.role,
      content: msg.content,
      ts: Date.now(),
    };
    await appendFile(sessionPath(id), JSON.stringify(line) + "\n");
    await touchMeta(id);
  } catch (e) {
    log.warn("sessions: append failed", { id, error: String(e) });
  }
}

async function touchMeta(id: string): Promise<void> {
  const cur = await loadMeta(id);
  if (!cur) return;
  const next: MetaLine = {
    type: "meta",
    id: cur.id,
    title: cur.title,
    mode: cur.mode,
    model: cur.model,
    created_at: cur.created_at,
    updated_at: Date.now(),
  };
  await appendFile(sessionPath(id), JSON.stringify(next) + "\n");
}

async function loadMeta(id: string): Promise<MetaLine | null> {
  try {
    const raw = await readFile(sessionPath(id), "utf8");
    let latest: MetaLine | null = null;
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as Line;
        if (obj.type === "meta") latest = obj;
      } catch {}
    }
    return latest;
  } catch {
    return null;
  }
}

export async function loadSession(id: string): Promise<{
  meta: SessionMeta;
  messages: SessionMessage[];
} | null> {
  try {
    const raw = await readFile(sessionPath(id), "utf8");
    let meta: MetaLine | null = null;
    const messages: SessionMessage[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as Line;
        if (obj.type === "meta") meta = obj;
        else if (obj.type === "message") {
          messages.push({ role: obj.role, content: obj.content, ts: obj.ts });
        }
      } catch {}
    }
    if (!meta) return null;
    return {
      meta: { ...meta, message_count: messages.length },
      messages,
    };
  } catch {
    return null;
  }
}

export async function listSessions(): Promise<SessionMeta[]> {
  try {
    await ensureDir();
    const files = await readdir(SESSIONS_DIR);
    const metas: SessionMeta[] = [];
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      const id = f.replace(/\.jsonl$/, "");
      const data = await loadSession(id);
      if (data) metas.push(data.meta);
    }
    metas.sort((a, b) => b.updated_at - a.updated_at);
    return metas;
  } catch {
    return [];
  }
}

export async function deleteSession(id: string): Promise<boolean> {
  try {
    await unlink(sessionPath(id));
    return true;
  } catch {
    return false;
  }
}

export async function renameSession(id: string, title: string): Promise<boolean> {
  const cur = await loadMeta(id);
  if (!cur) return false;
  const next: MetaLine = { ...cur, title: title.slice(0, 100), updated_at: Date.now() };
  await appendFile(sessionPath(id), JSON.stringify(next) + "\n");
  return true;
}

export { SESSIONS_DIR };
