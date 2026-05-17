import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, readFile, readdir, watch, writeFile } from "node:fs/promises";
import { log } from "./log";
import { addSkillTool, clearSkillTools, getTool } from "./tools";
import type { ErasedToolDef } from "./tools/_define";
import type { RecordedEvent } from "@agent-browser/shared";
import { findElementByDescription } from "./adaptive-find";

const SKILLS_DIR = join(homedir(), ".agent-browser", "skills");

export interface SkillStep {
  type: "navigate" | "click" | "type" | "scroll" | "wait";
  args: Record<string, unknown>;
  note?: string;
}

export interface SkillParam {
  name: string;
  type: "string" | "number" | "boolean";
  description?: string;
  default?: unknown;
  required?: boolean;
}

export interface Skill {
  id: string;
  name: string;          // snake_case → tool name skill_<name>
  display_name?: string;
  description: string;
  tags?: string[];
  params: SkillParam[];
  steps: SkillStep[];
  created_at: number;
  updated_at: number;
  enabled: boolean;
  verified: boolean;
}

export async function loadSkills(): Promise<void> {
  await mkdir(SKILLS_DIR, { recursive: true });
  clearSkillTools();
  let files: string[];
  try {
    files = await readdir(SKILLS_DIR);
  } catch {
    return;
  }
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const raw = await readFile(join(SKILLS_DIR, file), "utf8");
      const skill = JSON.parse(raw) as Skill;
      if (skill.enabled === false) continue;
      addSkillTool(skillToToolDef(skill));
      log.info(`skills: registered skill_${skill.name}`);
    } catch (e) {
      log.warn(`skills: failed to load ${file}`, { error: String(e) });
    }
  }
}

export function watchSkills(onChange: () => void): void {
  void (async () => {
    try {
      const watcher = watch(SKILLS_DIR);
      for await (const _event of watcher) {
        await loadSkills();
        onChange();
      }
    } catch (e) {
      log.warn("skills: watcher stopped", { error: String(e) });
    }
  })();
}

export async function saveSkill(skill: Skill): Promise<void> {
  await mkdir(SKILLS_DIR, { recursive: true });
  const path = join(SKILLS_DIR, `${skill.id}.json`);
  await writeFile(path, JSON.stringify(skill, null, 2));
  await loadSkills();
}

/**
 * Convert recorded events → SkillStep array. No parameterization yet — user
 * edits the JSON file to mark placeholders.
 */
export function eventsToSteps(events: RecordedEvent[]): SkillStep[] {
  const steps: SkillStep[] = [];
  for (const ev of events) {
    if (ev.type === "navigate" && ev.url) {
      steps.push({ type: "navigate", args: { url: ev.url }, note: ev.text_snapshot });
    } else if (ev.type === "click") {
      steps.push({
        type: "click",
        args: { target: { selector: ev.selector } },
        note: ev.text_snapshot,
      });
    } else if (ev.type === "input") {
      steps.push({
        type: "type",
        args: { target: { selector: ev.selector }, text: ev.value ?? "", clear: true },
        note: ev.text_snapshot,
      });
    } else if (ev.type === "submit") {
      steps.push({
        type: "click",
        args: { target: { selector: ev.selector } },
        note: "submit",
      });
    } else if (ev.type === "keydown" && ev.key === "Enter") {
      steps.push({
        type: "type",
        args: { target: { selector: ev.selector }, text: "", submit: true },
        note: "press Enter",
      });
    }
  }
  return steps;
}

function skillToToolDef(skill: Skill): ErasedToolDef {
  return {
    name: `skill_${skill.name}`,
    description: `[Skill] ${skill.description}`,
    inputSchema: paramsToSchema(skill.params),
    handler: async (input, ctx) => {
      return await runSkill(skill, (input ?? {}) as Record<string, unknown>, ctx);
    },
  };
}

function paramsToSchema(params: SkillParam[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const p of params) {
    properties[p.name] = {
      type: p.type,
      description: p.description,
      default: p.default,
    };
    if (p.required) required.push(p.name);
  }
  return { type: "object", properties, required };
}

/**
 * Execute a skill: substitute params into step args, dispatch via tool registry.
 * On failure for click/type, try adaptive LLM fallback using the step.note as
 * description.
 */
async function runSkill(
  skill: Skill,
  input: Record<string, unknown>,
  ctx: Parameters<ErasedToolDef["handler"]>[1],
): Promise<{ ok: true; ran: number; took_ms: number; adaptive_hits: number }> {
  const start = performance.now();
  let ran = 0;
  let adaptiveHits = 0;

  for (const step of skill.steps) {
    const resolvedArgs = substituteParams(step.args, input);
    const tool = getTool(step.type);
    if (!tool) {
      throw {
        code: "skill_step_failed",
        message: `Step #${ran} references unknown tool '${step.type}'`,
      };
    }
    try {
      await tool.handler(resolvedArgs, ctx);
      ran++;
    } catch (e) {
      const errCode = (e as { code?: string }).code;
      const isRecoverable =
        (errCode === "element_not_found" ||
          errCode === "click_failed" ||
          errCode === "type_failed") &&
        (step.type === "click" || step.type === "type") &&
        !!step.note;

      if (isRecoverable) {
        try {
          const mark = await findElementByDescription(step.note!, ctx.bridge);
          if (mark !== null) {
            const tabId = (resolvedArgs as { tab_id?: number }).tab_id;
            const newArgs = { ...resolvedArgs, target: { mark } };
            await tool.handler(newArgs, ctx);
            adaptiveHits++;
            ran++;
            continue;
          }
        } catch (fallbackErr) {
          // fall through to throw original
          log.warn("skills: adaptive fallback failed", {
            error: String(fallbackErr),
          });
        }
      }

      throw {
        code: "skill_step_failed",
        message: `Step #${ran} (${step.type}) failed: ${
          (e as { message?: string }).message ?? String(e)
        }`,
      };
    }
  }

  return {
    ok: true,
    ran,
    took_ms: Math.round(performance.now() - start),
    adaptive_hits: adaptiveHits,
  };
}

function substituteParams(
  obj: unknown,
  params: Record<string, unknown>,
): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify(obj, (_k, v) => {
      if (typeof v !== "string") return v;
      // Replace {{name}} placeholders with param value.
      return v.replace(/\{\{(\w+)\}\}/g, (_, name) => {
        const val = params[name];
        return val === undefined ? `{{${name}}}` : String(val);
      });
    }),
  );
}

export { SKILLS_DIR };
