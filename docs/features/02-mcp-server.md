# F2 — Browser là MCP tool server

## Mục đích

Native host expose toàn bộ tool registry qua MCP protocol để Claude Desktop, Cursor, Cline, hoặc bất kỳ MCP client nào điều khiển được **Chrome cá nhân** của user (với session đã đăng nhập).

Khác biệt vs Playwright MCP / Chrome DevTools MCP: chạy trên browser thật của user, không phải sandbox.

## Transport

| Transport | Client | Khi nào dùng |
|---|---|---|
| **stdio** | Claude Desktop | Default cho personal use, đơn giản nhất |
| **HTTP (SSE)** | Cursor, Cline, web client | Khi MCP client không support stdio hoặc cần remote |

Native host start cả hai cùng lúc, user chọn cấu hình tương ứng.

### stdio config (Claude Desktop)

`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "agent-browser": {
      "command": "npx",
      "args": ["tsx", "/path/to/agent-browser/host/src/mcp-stdio.ts"],
      "env": {
        "AB_BRIDGE_URL": "ws://127.0.0.1:8421",
        "AB_BRIDGE_TOKEN": "<token-gen-by-setup>"
      }
    }
  }
}
```

`mcp-stdio.ts` là entry mỏng, không chạy bridge — nó connect vào bridge đã chạy sẵn ở `8421`. Có thể compile sang JS để giảm dependency `tsx` ở runtime production.

### HTTP config (Cursor)

Native host expose `http://127.0.0.1:8422/mcp` với SSE. Auth qua header `Authorization: Bearer <token>`.

## Tool naming

Prefix `browser.` cho mọi tool browser. Skill (F4) prefix `skill.`:

- `browser.list_tabs`, `browser.open_tab`, `browser.click`, ...
- `skill.search_youtube`, `skill.morning_routine`, ...

Tool description viết cho LLM, không cho human. Format:

```
browser.click — Click vào 1 element trên tab đang active.

Args:
- target: 1 trong 3 dạng:
  - {mark: number} — index từ browser.mark_elements gọi trước đó
  - {selector: string} — CSS selector
  - {coords: [x, y]} — pixel viewport
- tab_id?: nếu không phải tab active

Trả về: {success, error?, screenshot?}
Lỗi thường gặp: element bị che, không clickable, tab đã đóng.
```

## Architectural — MCP tool gọi sao đến extension?

```
Claude Desktop                           Native host (MCP stdio)
     │                                          │
     │ tool call: browser.open_tab              │
     ├──── stdio JSON-RPC ────────────────────▶│
     │                                          │ forward via internal bridge
     │                                          ├──── WS to extension ─▶
     │                                          │
     │                                          │◀─── result ─────────
     │◀──── stdio response ────────────────────│
     │                                          │
```

Native host có **2 cổng vào** cho tool registry (MCP stdio + HTTP), **1 cổng ra** (WS bridge xuống extension). Mỗi MCP request → 1 tool call → 1 message qua bridge.

## Trường hợp extension chưa connect

MCP server có thể start trước khi user mở Chrome. Khi đó:

- `browser.list_tabs` returns: `{error: "extension_not_connected", hint: "Mở Chrome và đảm bảo extension agent-browser đã enable. Đang đợi connection tại 127.0.0.1:8421"}`
- Native host queue tool call với timeout 30s, nếu extension connect trong khi đó thì execute. Hết timeout return lỗi.

Claude Desktop sẽ thấy error message rõ ràng, user có thể fix.

## Concurrent tool call

- 1 MCP client gọi nhiều tool song song → native host serialize per-tab (1 tab chỉ chạy 1 action 1 lúc)
- Cross-tab thì parallel OK
- Race condition: nếu Claude Desktop và user chat ở sidebar đồng thời → priority FIFO ở bridge, có cảnh báo trong sidebar "đang có tool call từ MCP, agent đợi"

## Tool allowlist cho MCP

Default cho phép **tất cả** tool browser (vì local). Config cho phép disable:

`~/.agent-browser/config.json`:

```json
{
  "mcp": {
    "enabled": true,
    "stdio": true,
    "http": { "enabled": true, "port": 8422 },
    "tools_disabled": ["browser.execute_js"],
    "tabs_blacklist": ["*.vietcombank.com.vn"]
  }
}
```

`tools_disabled`: tool không expose qua MCP (vd ngăn `execute_js` từ MCP client lạ).
`tabs_blacklist`: domain nào không cho MCP touch (kể cả `read_page`).

## Skill (F4) tự register thành MCP tool

Khi F4 ready: mỗi skill = 1 MCP tool động. Native host:

1. Đọc skill từ SQLite khi MCP server start
2. Generate tool definition với params từ skill metadata
3. Watch SQLite changes → notify MCP client refresh tool list (MCP `notifications/tools/list_changed`)

Claude Desktop tự refresh tool list → user nói "dùng search_youtube tìm 'lo-fi study'" → tool gọi đúng skill.

## Logging

Mọi MCP request log vào `audit_log`:

```
event_type: "mcp_tool_call"
data: {
  client_id: "claude-desktop" | "cursor" | ...,
  tool: "browser.open_tab",
  args: {...},
  result_status: "success" | "error",
  duration_ms: 423
}
```

Sidebar có tab "MCP activity" để user xem realtime MCP đang gọi gì.

## Edge case

| Edge case | Cách xử lý |
|---|---|
| MCP client gửi tool không tồn tại | Return MCP error code `-32601` (method not found) |
| Tool args sai schema | Return `-32602` (invalid params), kèm validation message |
| Extension disconnect giữa lúc tool đang chạy | Tool returns error, native host buffer pending response để client thấy |
| MCP client crash giữa SSE stream | Native host detect closed connection, cancel pending tool call |
| User tắt MCP trong config khi đang chạy | Hot reload — native host disconnect MCP client lịch sự, log event |

## UI ở sidebar (MCP tab)

```
┌─ Side Panel — Tab "MCP" ───────────────┐
│ Status: ● Connected (stdio + http)     │
│ Clients: Claude Desktop, Cursor (2)    │
│─────────────────────────────────────────│
│ Recent calls:                          │
│ • 2s   [Claude] browser.open_tab       │
│        url=linear.app/team/INGEST  ✓   │
│ • 8s   [Cursor] browser.read_page  ✓   │
│ • 1m   [Claude] browser.click(mark=3)✓ │
│                                         │
│ [Pause MCP]  [Open config]             │
└─────────────────────────────────────────┘
```

## Open question (cần quyết khi build M2)

1. HTTP transport có cần auth chặt hơn bearer token? → Phase 2 thêm OAuth nếu cần
2. Tool definition cho `browser.*` viết bằng tiếng Anh hay Việt? → Tiếng Anh (LLM hiểu tốt hơn), description thêm Vietnamese keywords
3. Có expose tool `browser.screenshot` ra MCP không? Risk: client lạ chụp màn hình → Có expose, nhưng có thể disable qua config
4. Bao nhiêu MCP client cùng connect cùng lúc? → Unlimited về kỹ thuật; thực tế 1-2
