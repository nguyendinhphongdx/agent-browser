# Development guide

Mọi thứ cần biết để mở repo lên, hiểu code, và extend project.

## 1. Dev environment

### Required

```bash
node --version   # >= 20.10
npm --version    # >= 10
chrome --version # >= 116 (cài Chrome dev nếu muốn channel mới hơn)
```

Optional:
- `tsx` global (đã có trong devDependencies, không cần cài global)
- VS Code với TypeScript SDK = repo's TS version (Cmd+Shift+P → "TypeScript: Select TypeScript Version" → use workspace)

### First-time setup

```bash
npm install                  # workspaces: shared, host, extension
npm run setup                # gen ~/.agent-browser/config.json + token
export ANTHROPIC_API_KEY=... # bắt buộc cho chat/agent/adaptive
```

### Hot reload dev loop

Mở 2 terminal:

```bash
# Terminal 1 — host (tsx watch, restart khi save file .ts)
npm run host

# Terminal 2 — extension (WXT dev, HMR vào Chrome)
npm run extension
```

Lần đầu cài extension: `chrome://extensions` → Developer mode → Load unpacked → `extension/.output/chrome-mv3-dev/`. Sau đó WXT auto-reload khi save.

## 2. Repo map

Workspaces (npm):

| Workspace | Role |
|---|---|
| `shared/` | Type definitions (JSON-RPC envelopes, tool input/output schemas). Cả host và extension cùng import. |
| `host/` | Node + tsx. Bridge WS server, MCP, chat, agent loop, skills, remote bridge, audit. |
| `extension/` | WXT MV3 extension. Service worker, side panel React UI, executors. |

Standalone:
- `examples/remote-server/` — Hono server demo cho F3, có `package.json` riêng.
- `scripts/setup.ts` — one-off CLI, chạy bằng tsx.

### `shared/src/`

- `protocol.ts` — RpcRequest/Response/Event types, `ExecuteParams`, `ErrorCodes`, `makeId()`.
- `tools.ts` — `ToolSpec` discriminated union (mỗi tool có `name`, `input`, `output`).

### `host/src/`

| File | Trách nhiệm |
|---|---|
| `index.ts` | Entry point. Compose handlers, start bridge, register routes. |
| `bridge.ts` | HTTP+WS server. Routes `/bridge` (1 extension), `/control` (n clients), HTTP custom routes. |
| `config.ts` | Load/save `~/.agent-browser/config.json` (bridge token). |
| `log.ts` | Tiny colored logger. |
| `audit.ts` | JSONL append-only audit. Redact secret-looking keys. |
| `chat.ts` | F5 chat — Claude streaming, page context auto-inject, session persistence. |
| `agent.ts` | F1 agent loop — tool use, approval gate (`pendingApprovals` map), per-session abort (`activeSessions` map). |
| `mcp-stdio.ts` | F2 stdio entry. Spawned by Claude Desktop. Connects to bridge as control client, runs MCP over stdin/stdout. |
| `mcp-http.ts` | F2 HTTP MCP server, mounted at `/mcp` of bridge's HTTP server. |
| `remote-bridge.ts` | F3 outbound WS to user's server. Auto-reconnect, HMAC challenge, per-call approval. |
| `skills.ts` | F4 skill store. Load from disk, fs.watch, save, register as dynamic tools. |
| `adaptive-find.ts` | LLM fallback for failed skill selectors. |
| `sessions.ts` | JSONL session persistence (chat & agent history). |
| `model-config.ts` | Persisted model defaults. |
| `control-client.ts` | WS client used by `mcp-stdio.ts`. |
| `tools/` | One file per built-in tool. `_define.ts` is the helper with audit wrapping. |

### `extension/`

| File | Trách nhiệm |
|---|---|
| `wxt.config.ts` | Manifest. Permissions (sidePanel, debugger, all_urls), `commands.open-sidepanel`. |
| `entrypoints/background.ts` | Service worker. Owns WS to `/bridge`, hotkey, message router. |
| `entrypoints/sidepanel/App.tsx` | Tabbed React UI: chat, agent, sessions, record, remote, config. |
| `lib/ws-client.ts` | Background's WS client to `/bridge` (auto-reconnect, RPC dispatch). |
| `lib/control-ws.ts` | Sidepanel's WS client to `/control` (streaming events). |
| `lib/bridge-config.ts` | `chrome.storage.local` config helpers. |
| `lib/executors/` | One file per tool executor. `_tab.ts`, `_cdp.ts`, `_recorder-state.ts` are helpers. |

## 3. Common workflows

### Add a new built-in browser tool

Following the convention every tool needs **5 file touches** + 1 doc:

1. **Add to `ToolSpec` union** in `shared/src/tools.ts`:
   ```typescript
   export interface MyToolInput { /* ... */ }
   export interface MyToolOutput { /* ... */ }
   // append to ToolSpec:
   | { name: "my_tool"; input: MyToolInput; output: MyToolOutput }
   ```

2. **Host tool definition** in `host/src/tools/my-tool.ts`:
   ```typescript
   import type { MyToolOutput } from "@agent-browser/shared";
   import { defineTool } from "./_define";

   export const myTool = defineTool({
     name: "my_tool",
     description: "What this does. Write for LLMs, not humans.",
     inputSchema: { type: "object", properties: { /* JSON Schema */ } },
     handler: async (input, ctx) => {
       return await ctx.bridge.execute<MyToolOutput>({
         tool: "my_tool",
         args: { /* normalized args */ },
         tab_id: input.tab_id,
       });
     },
   });
   ```

3. **Register in registry** `host/src/tools/index.ts`:
   ```typescript
   import { myTool } from "./my-tool";
   const builtins: readonly ErasedToolDef[] = [
     // ...
     erase(myTool),
   ];
   ```

4. **Executor in extension** `extension/lib/executors/my-tool.ts`:
   ```typescript
   import type { MyToolInput, MyToolOutput } from "@agent-browser/shared";
   import { resolveTab, requireTabId } from "./_tab";

   export async function myTool(args: unknown, tabId: number | undefined): Promise<MyToolOutput> {
     const input = args as MyToolInput;
     const tab = await resolveTab(tabId);
     const id = requireTabId(tab);
     // Do work via chrome.scripting / chrome.tabs / etc.
     return { /* output */ };
   }
   ```

5. **Wire executor** `extension/lib/executors/index.ts`:
   ```typescript
   import { myTool } from "./my-tool";
   const executors: Record<string, Executor> = {
     // ...
     my_tool: myTool as Executor,
   };
   ```

6. **Document** in `docs/architecture.md` "Danh sách tool MVP" table (optional, but helpful).

Test via host CLI: `npm run host` then type `my_tool {"arg":"value"}` Enter.

Tip: Có sẵn subagent `browser-tool-author` (`.claude/agents/`) làm hết các bước trên nếu bạn dùng Claude Code.

### Add a new control endpoint (chat/agent/skills/remote/sessions)

1. Add handler signature to `BridgeHandlers` interface in `host/src/bridge.ts`.
2. Add a `case` in `routeControlRequest` switch.
3. Implement the handler in your module (`host/src/chat.ts`, `agent.ts`, etc.).
4. Wire it in `host/src/index.ts` when building the `handlers` object.
5. Sidebar: call via `control.call("your/method", params)` and/or subscribe events via `control.onEvent`.

### Modify the agent loop

`host/src/agent.ts` is the loop. Read it top-to-bottom; structure is:

1. Resolve session id, register `AbortController` in `activeSessions`.
2. Fetch page context (if requested).
3. Build system + tool list with cache_control.
4. Loop iteration:
   - Stream from Anthropic.
   - For each `tool_use` block: check dry_run + autoApprove + isSafeReadOnly → if needs approval, `await waitApproval()` (emits event, awaits `agent/respond`).
   - Execute tool via registry, append result.
   - Stop if `stop_reason !== "tool_use"`.
5. Persist final assistant message, return result.

Common extension points:
- New approval policy: edit `SAFE_READONLY` set or extend `dryRun` predicate.
- Different prompt: edit `systemBlocks` text.
- New tool gate (e.g. domain blocklist): add a check before `tool.handler(...)`.

### Add a new sidebar tab

In `extension/entrypoints/sidepanel/App.tsx`:

1. Add to `type Tab = ...` union.
2. Add to the `tabs` array map.
3. Add `{tab === "yours" && <YourPanel />}` to the body.
4. Implement `YourPanel` as a React component.
5. Use `control.call(...)` for RPC, `control.onEvent(...)` for streaming.

Style helpers in `style.css`: `.card`, `.form`, `.muted`, `.err`, `button.primary`. Avoid bringing in heavier UI libraries — current style is tiny and fast.

### Record + tweak a skill manually

1. Sidebar Record tab → Start → do stuff → Stop.
2. Either save via UI (with param marking) OR edit JSON directly:
   ```bash
   open ~/.agent-browser/skills/
   ```
3. JSON schema: see `Skill` interface in `host/src/skills.ts`. Replace literal values with `{{param_name}}` and add to the `params` array.
4. Save the file — fs.watch picks it up, registers `skill_<name>` immediately (visible in Claude Desktop after `tools/list_changed` notify).

## 4. Storage & runtime data

Everything user-writeable is under `~/.agent-browser/`:

| Path | Format | Contents |
|---|---|---|
| `config.json` | JSON | `bridge.host`, `bridge.port`, `bridge.token` (gen'd by setup) |
| `models.json` | JSON | `chat_model`, `agent_model` defaults |
| `remote.json` | JSON | Outbound bridge: url, token, allowlist, denylist, approval list |
| `audit.log` | JSONL | One line per tool call (ts, source, tool, duration, status, redacted args) |
| `skills/<id>.json` | JSON | Recorded skills with steps + params |
| `sessions/<id>.jsonl` | JSONL | Chat / agent history. First line is meta, then messages. |

Reset everything: `rm -rf ~/.agent-browser && npm run setup`.

## 5. Debugging

### Host (Node)

Host runs under `tsx watch`. Most issues show as colored log lines. To attach a debugger:

```bash
node --inspect-brk --import tsx host/src/index.ts
# Open chrome://inspect → click "Open dedicated DevTools for Node"
```

For just verbose tracing, edit `log.ts` to print `debug` level, or sprinkle `console.error` (stderr is safe; stdout is reserved for MCP stdio).

Quick smoke from CLI without Chrome:

```bash
npm run host
# Then type: read_page {}
# Or:        list_tabs {}
```

### Service worker (background.ts)

`chrome://extensions` → agent-browser → **"Service worker"** link (under "Inspect views") → DevTools. Console shows `[agent-browser]` and `[host-bridge]` logs. WS disconnects show as `closed (code=...)` lines.

Common pitfall: MV3 service workers idle out after 30s. We keep-alive via `chrome.alarms` every 24s. If you see `WebSocket disconnected` periodically, that's the SW dying — check the alarm code.

### Side panel (React)

Open the side panel, right-click → **Inspect**. Standard React DevTools work (install the browser extension separately). Console shows panel logs.

### MCP stdio

Claude Desktop spawns `mcp-stdio.ts` as a subprocess. Its stderr lands in Claude Desktop's log:

```bash
# macOS
tail -f ~/Library/Logs/Claude/mcp-server-agent-browser.log
```

Stdout is reserved for MCP protocol — never `console.log` in `mcp-stdio.ts` (use `process.stderr.write`).

### Remote bridge

Host log lines `remote: connected | disconnected | reconnect in {delay}`. If config'd but never connecting, check:
- `npm run host` is running
- `remote.enabled === true` in `~/.agent-browser/remote.json`
- Server reachable (`curl <url>` HTTP endpoint)
- Token matches both sides

## 6. Testing

No formal test suite yet. Strategy in MVP is **smoke via host CLI** and manual side-panel testing.

If adding tests:

```bash
# Suggested: tsx-compatible test runner
npm install -D vitest -w @agent-browser/host
# Add to host/package.json scripts: "test": "vitest run"
```

A useful unit test would mock `Bridge.execute` and verify each tool's `handler()` builds the right `ExecuteParams`. End-to-end testing requires a real Chrome + extension load, harder to automate.

## 7. Build & ship

For personal use you don't need a "ship" step — `npm run host` + `npm run extension` is the runtime. But if you want a portable extension:

```bash
cd extension
npx wxt build              # → extension/.output/chrome-mv3/
npx wxt zip                # → extension/.output/chrome-mv3.zip
```

Host has no build step; tsx runs TS directly. For deployment to a server (uncommon), `tsc --build` produces JS in `host/dist/` (you'd need to add `outDir` to `host/tsconfig.json`).

## 8. Common errors

| Symptom | Likely cause | Fix |
|---|---|---|
| Sidebar dot stays red | Host not running, or wrong token | Run `npm run host`; Config tab → paste token from `npm run setup` |
| `ANTHROPIC_API_KEY env var not set` in host log | Forgot `export` | `export ANTHROPIC_API_KEY=...` before `npm run host` |
| `extension_not_connected` in tool error | Extension WS closed (SW died, Chrome crashed) | Open side panel — that wakes the SW and triggers reconnect |
| MCP tools not appearing in Claude Desktop | `mcp-stdio.ts` couldn't connect to bridge | Check stderr log; ensure host is running BEFORE Claude Desktop spawns the subprocess |
| `another_extension_connected` close code | Two Chrome profiles both loaded the extension | Bridge accepts one extension. Disable in one profile. |
| Skill replay fails with `element_not_found` | Site changed DOM | Adaptive LLM fallback kicks in if `step.note` exists; otherwise re-record the skill |
| CDP fallback shows "is being debugged" banner | Expected — `chrome.debugger.attach` always does this | Detach happens automatically on tool completion |
| `Cannot find package 'X'` after edit | Workspace dep not installed | `npm install` from repo root |
| Type errors after pulling | `shared/` types changed, need rebuild | TS resolves directly via path-mapping, just re-run `npm run typecheck` |
| WXT command not found | Workspace install incomplete | `npm install` and ensure `extension/node_modules/.bin/wxt` exists |

## 9. Style & conventions

- TypeScript strict. `noUncheckedIndexedAccess` enabled.
- No comments explaining "what"; only "why" when non-obvious.
- No emojis in code or doc unless user-facing UI requires.
- Don't add backwards-compat shims for unused vars — delete them.
- Tool registry is single source of truth — new feature goes through a tool, not a side-channel.
- Default to dry-run for any write action.
- Audit every tool call. Redact obvious secrets in args.
- Each tool is one file. Don't group "small" tools.

## 10. Extending model support (non-Anthropic)

Currently `chat.ts`, `agent.ts`, `adaptive-find.ts` use `@anthropic-ai/sdk` directly. To support Gemini / GPT / local:

1. Wrap each module's `client()` call in an abstraction (e.g. `host/src/llm.ts` with `streamText({model, messages, tools, system}) → AsyncIterable<...>`).
2. Implement adapters per provider.
3. Extend `model-config.ts` with a `provider` field.
4. Sidebar model dropdown reads provider+model pairs.

Not done in MVP — was deferred as out-of-scope for "personal tool, Claude focused".

## 11. Releasing changes

For personal use: just commit + push. No versioning.

If you fork for others:
- Bump version in root `package.json` AND each workspace.
- Update `docs/roadmap.md` with what changed.
- `wxt zip` the extension for distribution outside the Web Store.
- Bridge token rotation: `npm run setup --force` regenerates; users re-paste.
