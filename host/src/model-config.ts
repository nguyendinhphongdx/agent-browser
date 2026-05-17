// Model selection config — persisted at ~/.agent-browser/models.json.
// Sidebar Config tab can change these without restart.

import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const PATH = join(homedir(), ".agent-browser", "models.json");

export interface ModelDefaults {
  chat_model: string;
  agent_model: string;
}

const DEFAULTS: ModelDefaults = {
  chat_model: "claude-haiku-4-5-20251001",
  agent_model: "claude-opus-4-7",
};

let current: ModelDefaults = { ...DEFAULTS };

export async function loadModelConfig(): Promise<ModelDefaults> {
  try {
    const raw = await readFile(PATH, "utf8");
    current = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<ModelDefaults>) };
  } catch {
    current = { ...DEFAULTS };
  }
  return current;
}

export async function saveModelConfig(patch: Partial<ModelDefaults>): Promise<ModelDefaults> {
  current = { ...current, ...patch };
  await mkdir(join(homedir(), ".agent-browser"), { recursive: true });
  await writeFile(PATH, JSON.stringify(current, null, 2), { mode: 0o600 });
  return current;
}

export function getModelDefaults(): ModelDefaults {
  return current;
}

export const KNOWN_MODELS = {
  haiku_4_5: "claude-haiku-4-5-20251001",
  sonnet_4_6: "claude-sonnet-4-6",
  opus_4_7: "claude-opus-4-7",
} as const;
