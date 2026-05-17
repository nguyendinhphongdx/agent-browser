# agent-browser

> Personal browser agent — Chrome extension + local Node helper. Chat with your tabs, let an agent click for you, expose your browser as MCP tools, trigger from a remote server.

**Status:** MVP complete (6 milestones + polish shipped). Not for production / multi-user.

## Why this exists

Existing browser agents (Operator, Browser Use, Playwright MCP) launch a fresh browser sandbox without your logged-in sessions. agent-browser instead drives **the Chrome you already have open** — your Gmail, Linear, GitHub, banking, all signed in. One tool, four entry points:

1. Chat from a side panel about the current tab (passive co-pilot)
2. Tell an agent to do a task with click/type/navigate
3. Expose your browser as MCP tools to Claude Desktop / Cursor
4. Let your own server (cron, Telegram bot, webhook) push commands to your browser

Plus: record-and-replay workflows that turn into MCP tools.

## Prerequisites

- macOS or Linux (Windows untested)
- Chrome 116+
- Node.js 20.10+
- `ANTHROPIC_API_KEY` for chat/agent features (free tier works for testing)

## Quick start

```bash
# 1. Install
git clone <repo> agent-browser
cd agent-browser
npm install

# 2. Generate auth token + config
npm run setup

# 3. Export your API key (or put in shell rc)
export ANTHROPIC_API_KEY=sk-ant-...

# 4. Run native host (terminal 1, leave running)
npm run host

# 5. Build the extension in dev mode (terminal 2, leave running)
npm run extension

# 6. Load the extension into Chrome
#    chrome://extensions → enable "Developer mode"
#    → Load unpacked → select extension/.output/chrome-mv3-dev

# 7. Open the side panel
#    Press Cmd+J (Mac) or Ctrl+Shift+J (Win/Linux),
#    or click the agent-browser icon in the toolbar.
#    Config tab → paste token from step 2 → Save & reconnect
#    → status dot turns green.
```

## Sidebar tabs

| Tab | Purpose |
|---|---|
| **chat** | Streaming Q&A about the current page (passive — no clicks) |
| **agent** | Agent loop that can click/type. Dry-run default; approve each step inline |
| **sessions** | History of past chat/agent runs, open or delete |
| **record** | Record a workflow → mark parameters inline → save as skill |
| **remote** | Outbound WS config to your own server, allowlist + per-call approval |
| **config** | Bridge token + model picker (Haiku/Sonnet/Opus) |

## Integrate with Claude Desktop (MCP stdio)

Edit `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "agent-browser": {
      "command": "npx",
      "args": ["tsx", "/ABSOLUTE/PATH/TO/agent-browser/host/src/mcp-stdio.ts"]
    }
  }
}
```

Restart Claude Desktop. Tools `browser_read_page`, `browser_click`, etc. become available. `npm run host` must be running.

## Integrate with Cursor (MCP HTTP)

```json
{
  "mcpServers": {
    "agent-browser": { "url": "http://127.0.0.1:8421/mcp" }
  }
}
```

The host serves MCP over HTTP (Streamable transport) at `/mcp` on the same port as the WS bridge.

## Integrate with your server (remote trigger)

```bash
cd examples/remote-server
npm install
AGENT_TOKEN=mysecret npm run dev
# WS at ws://localhost:7777/agent, HTTP at http://localhost:7777
```

In sidebar **Remote** tab: enable, paste URL + token, set allowlist, Save. Trigger from anywhere:

```bash
curl -X POST http://localhost:7777/trigger \
  -H 'Content-Type: application/json' \
  -d '{"tool":"read_page","args":{}}'
```

Tools in `require_user_approval_for` (default: click/type/navigate/open_tab/close_tab) show a modal in the sidebar waiting for Approve/Deny.

## Architecture, one paragraph

A Node host runs a WebSocket server on `127.0.0.1:8421`. The extension connects as the single `/bridge` client (executes DOM actions); the side panel, MCP stdio process, and outbound remote bridge connect as `/control` clients (issue tool calls, chat, agent loops). The host owns the tool registry — built-in browser tools plus user-recorded skills — and exposes it identically across all four surfaces: agent loop, MCP stdio, MCP HTTP, and remote bridge. See [docs/architecture.md](./docs/architecture.md).

## Tech stack

- **Host:** Node 20 + tsx + `ws` + `@modelcontextprotocol/sdk` + `@anthropic-ai/sdk`
- **Extension:** WXT (MV3) + React + TypeScript
- **Storage:** JSONL audit log + skill JSON files + session JSONL + config JSON, all under `~/.agent-browser/`
- **Models:** Anthropic Claude (Haiku 4.5 / Sonnet 4.6 / Opus 4.7)

## Repo layout

```
agent-browser/
├── shared/                       # TypeScript types shared host ↔ extension
├── host/                         # Node native host
│   └── src/
│       ├── bridge.ts             # WS server: /bridge + /control + HTTP routes
│       ├── chat.ts               # F5 — passive chat
│       ├── agent.ts              # F1 — agent loop, approval gate, cancel
│       ├── mcp-stdio.ts          # F2 — stdio MCP entry (for Claude Desktop)
│       ├── mcp-http.ts           # F2 — HTTP MCP (for Cursor)
│       ├── remote-bridge.ts      # F3 — outbound WS, allowlist, HMAC
│       ├── skills.ts             # F4 — skill store + runner
│       ├── adaptive-find.ts      # LLM fallback for failed skill selectors
│       ├── sessions.ts           # JSONL session persistence
│       ├── model-config.ts       # Persisted model defaults
│       ├── audit.ts              # JSONL audit log
│       ├── control-client.ts     # WS client (used by mcp-stdio.ts)
│       └── tools/                # 14 built-in browser.* tool defs
├── extension/                    # WXT MV3 extension
│   ├── wxt.config.ts             # Manifest: sidePanel, debugger, all_urls, hotkey
│   ├── entrypoints/
│   │   ├── background.ts         # Service worker: WS, hotkey, message router
│   │   └── sidepanel/            # React UI (App.tsx, style.css)
│   └── lib/
│       ├── control-ws.ts         # Sidepanel → /control client
│       ├── ws-client.ts          # Background → /bridge client
│       ├── bridge-config.ts      # chrome.storage token/host/port
│       └── executors/            # 14 executors + _cdp helper + recorder
├── examples/remote-server/       # Hono reference server for F3
├── scripts/setup.ts              # Token gen
└── docs/                         # Spec, architecture, dev guide
```

## Documentation

Inside `docs/`:

- [scope.md](./docs/scope.md) — the 5 MVP features, what's out of scope
- [architecture.md](./docs/architecture.md) — three-tier architecture, tool registry, design decisions
- [development.md](./docs/development.md) — dev setup, common workflows, debugging, common errors
- [protocols.md](./docs/protocols.md) — JSON-RPC schemas for bridge/control/remote endpoints
- [roadmap.md](./docs/roadmap.md) — M0–M7 milestones with done/deferred flags
- [features/](./docs/features/) — detailed spec per feature

## Storage

Everything is in `~/.agent-browser/`:

```
~/.agent-browser/
├── config.json       # bridge host/port/token
├── models.json       # default chat_model + agent_model
├── remote.json       # outbound bridge config (url, token, allowlist)
├── audit.log         # JSONL — every tool call (PII-redacted)
├── skills/<id>.json  # recorded skills
└── sessions/<id>.jsonl  # chat & agent history
```

## Status & limitations

Shipped: all of M0–M6 + M7 polish (dry-run approval, cancel, hotkey, sessions, multi-model, HMAC, CDP fallback, adaptive replay, full-page screenshot). See [docs/roadmap.md](./docs/roadmap.md).

Known limits:
- Single-user, single-Chrome (the bridge accepts one extension client at a time)
- No anti-detection or fingerprint masking — sites with strong bot protection (Cloudflare, hCaptcha) will detect automation
- Stop-loss patterns (captcha/2FA detection) rely on Claude noticing — not foolproof
- No formal test suite — smoke tests via host CLI (`read_page {}` etc.)

Not goals:
- Mass distribution / Chrome Web Store
- Multi-tenant / shared deployments
- Non-Anthropic models (could be added; not done)
