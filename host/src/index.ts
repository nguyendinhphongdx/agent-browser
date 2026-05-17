import { loadConfig } from "./config";
import { Bridge, type BridgeHandlers } from "./bridge";
import { getTool, listTools } from "./tools";
import { log } from "./log";
import { loadSkills, watchSkills, saveSkill, eventsToSteps, type Skill } from "./skills";
import { readdir, readFile } from "node:fs/promises";
import { SKILLS_DIR } from "./skills";
import { join } from "node:path";
import { configureRemote, loadRemoteConfig, startRemoteIfEnabled } from "./remote-bridge";
import { chatStart } from "./chat";
import { agentStart, respondApproval, cancelAgent } from "./agent";
import { mountMcpHttp } from "./mcp-http";
import {
  listSessions,
  loadSession,
  deleteSession,
  renameSession,
} from "./sessions";
import { loadModelConfig, saveModelConfig, getModelDefaults } from "./model-config";
import { unlink } from "node:fs/promises";
import { respondRemoteApproval } from "./remote-bridge";

async function main() {
  const cfg = await loadConfig();

  // Skills (M5): load from disk, available alongside built-in tools.
  await loadSkills();
  // Remote bridge config (M6): load (no auto-connect until configureRemote wires bridge).
  await loadRemoteConfig();
  // Model defaults.
  await loadModelConfig();

  const handlers: BridgeHandlers = {
    listTools: () =>
      listTools().map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    callTool: async (name, args, source) => {
      const tool = getTool(name);
      if (!tool) throw { code: "tool_not_found", message: `Unknown tool: ${name}` };
      return await tool.handler(args, { bridge, source });
    },
    chat: async (params, ctx) => {
      return await chatStart(params as Parameters<typeof chatStart>[0], ctx, bridge);
    },
    agent: async (params, ctx) => {
      return await agentStart(params as Parameters<typeof agentStart>[0], ctx, {
        bridge,
        getTool: (n) => getTool(n) ?? null,
        listTools: () => listTools(),
      });
    },
    agentRespond: async (params) => {
      const p = (params ?? {}) as { plan_id?: string; approve?: boolean; reason?: string };
      if (!p.plan_id) throw { code: "invalid_params", message: "plan_id required" };
      const ok = respondApproval(p.plan_id, p.approve ?? false, p.reason);
      return { acknowledged: ok };
    },
    agentCancel: async (_params, ctx) => {
      const ok = cancelAgent(ctx.clientId);
      return { cancelled: ok };
    },
    skillsDelete: async (params) => {
      const p = (params ?? {}) as { id?: string };
      if (!p.id) throw { code: "invalid_params", message: "id required" };
      try {
        await unlink(join(SKILLS_DIR, `${p.id}.json`));
        await loadSkills();
        return { deleted: true };
      } catch (e) {
        throw { code: "delete_failed", message: String(e) };
      }
    },
    remoteRespond: async (params) => {
      const p = (params ?? {}) as { request_id?: string; approve?: boolean };
      if (!p.request_id) throw { code: "invalid_params", message: "request_id required" };
      const ok = respondRemoteApproval(p.request_id, p.approve ?? false);
      return { acknowledged: ok };
    },
    skillsSave: async (params) => {
      const p = params as {
        skill?: Partial<Skill> & { name: string; description: string };
        events?: import("@agent-browser/shared").RecordedEvent[];
      };
      if (!p?.skill?.name) throw { code: "invalid_params", message: "skill.name required" };

      const now = Date.now();
      const id = p.skill.id ?? `${p.skill.name}-${now}`;
      const steps = p.skill.steps ?? (p.events ? eventsToSteps(p.events) : []);
      const skill: Skill = {
        id,
        name: p.skill.name,
        display_name: p.skill.display_name,
        description: p.skill.description,
        tags: p.skill.tags ?? [],
        params: p.skill.params ?? [],
        steps,
        created_at: p.skill.created_at ?? now,
        updated_at: now,
        enabled: p.skill.enabled ?? true,
        verified: p.skill.verified ?? false,
      };
      await saveSkill(skill);
      return { saved: true, skill };
    },
    skillsList: async () => {
      try {
        const files = await readdir(SKILLS_DIR);
        const out: Skill[] = [];
        for (const f of files) {
          if (!f.endsWith(".json")) continue;
          try {
            const raw = await readFile(join(SKILLS_DIR, f), "utf8");
            out.push(JSON.parse(raw) as Skill);
          } catch {}
        }
        return { skills: out };
      } catch {
        return { skills: [] };
      }
    },
    remoteConfig: async (params) => {
      return await configureRemote(params as Parameters<typeof configureRemote>[0], bridge, handlers);
    },
    sessionsList: async () => ({ sessions: await listSessions() }),
    sessionsLoad: async (params) => {
      const p = (params ?? {}) as { id?: string };
      if (!p.id) throw { code: "invalid_params", message: "id required" };
      const data = await loadSession(p.id);
      if (!data) throw { code: "not_found", message: `Session ${p.id} not found` };
      return data;
    },
    sessionsDelete: async (params) => {
      const p = (params ?? {}) as { id?: string };
      if (!p.id) throw { code: "invalid_params", message: "id required" };
      return { deleted: await deleteSession(p.id) };
    },
    sessionsRename: async (params) => {
      const p = (params ?? {}) as { id?: string; title?: string };
      if (!p.id || !p.title) throw { code: "invalid_params", message: "id + title required" };
      return { renamed: await renameSession(p.id, p.title) };
    },
    modelsGet: async () => getModelDefaults(),
    modelsSet: async (params) => {
      const p = (params ?? {}) as { chat_model?: string; agent_model?: string };
      return await saveModelConfig(p);
    },
  };

  const mcpHttp = await mountMcpHttp(handlers);
  const bridge = new Bridge({
    ...cfg.bridge,
    handlers,
    httpRoutes: [{ prefix: "/mcp", handler: (req, res) => mcpHttp.handleRequest(req, res) }],
  });
  bridge.start();

  // Watch skills directory for changes → reload registry → notify controls.
  watchSkills(() => log.info("skills: reloaded"));

  // Connect remote bridge if user already enabled it before.
  startRemoteIfEnabled(bridge, handlers);

  log.info(`host: registered ${listTools().length} tool(s)`, {
    tools: listTools().map((t) => t.name),
  });

  // CLI smoke test: type "<tool_name> <json_args>" to invoke locally.
  process.stdin.setEncoding("utf8");
  log.info('host: ready. Type "<tool_name> <json_args>" to test (e.g. read_page {}).');

  let buffer = "";
  process.stdin.on("data", async (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      await runFromCli(bridge, handlers, trimmed);
    }
  });

  const shutdown = () => {
    log.info("host: shutting down");
    bridge.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function runFromCli(_bridge: Bridge, handlers: BridgeHandlers, line: string) {
  const spaceIdx = line.indexOf(" ");
  const toolName = spaceIdx === -1 ? line : line.slice(0, spaceIdx);
  const argsRaw = spaceIdx === -1 ? "{}" : line.slice(spaceIdx + 1);

  let args: unknown;
  try {
    args = JSON.parse(argsRaw);
  } catch (e) {
    log.warn("cli: invalid JSON args", { error: String(e), input: argsRaw });
    return;
  }

  try {
    const out = await handlers.callTool(toolName, args, "cli");
    log.info(`cli: ${toolName} result`, out);
  } catch (e) {
    log.error(`cli: ${toolName} error`, e);
  }
}

main().catch((e) => {
  log.error("host: fatal", { error: String(e) });
  process.exit(1);
});
