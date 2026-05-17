import { type ErasedToolDef, erase } from "./_define";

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

// Built-in tools — single source of truth.
const builtins: readonly ErasedToolDef[] = [
  erase(readPage),
  erase(listTabs),
  erase(openTab),
  erase(closeTab),
  erase(navigate),
  erase(click),
  erase(typeText),
  erase(scroll),
  erase(waitFor),
  erase(screenshot),
  erase(executeJs),
  erase(markElements),
  erase(recordStart),
  erase(recordStop),
];

// Dynamic skill tools, registered at runtime by skills.ts.
const skillTools = new Map<string, ErasedToolDef>();

const builtinMap = new Map<string, ErasedToolDef>();
for (const t of builtins) builtinMap.set(t.name, t);

export function getTool(name: string): ErasedToolDef | undefined {
  return builtinMap.get(name) ?? skillTools.get(name);
}

export function listTools(): readonly ErasedToolDef[] {
  return [...builtins, ...skillTools.values()];
}

export function addSkillTool(def: ErasedToolDef): void {
  skillTools.set(def.name, def);
}

export function removeSkillTool(name: string): void {
  skillTools.delete(name);
}

export function clearSkillTools(): void {
  skillTools.clear();
}
