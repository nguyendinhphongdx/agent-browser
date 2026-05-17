# Architecture — agent-browser

## Tổng quan 3 tầng

```
┌─────────────────────────────────────────────────────────────┐
│  CHROME EXTENSION (MV3)                                     │
│  • Side panel UI (chat, status, controls)                   │
│  • Service worker (chrome.tabs, chrome.debugger, alarms)    │
│  • Content scripts (DOM access, click, type, observe)       │
└──────────────────────────┬──────────────────────────────────┘
                           │  WebSocket localhost
                           │  (hoặc Native Messaging)
┌──────────────────────────▼──────────────────────────────────┐
│  LOCAL NATIVE HOST  (Node + tsx)  ─ "cái não" chạy nền      │
│  • Tool registry (single source of truth)                   │
│  • Agent loop (Claude API + tool use)                       │
│  • MCP server (stdio + HTTP transport)                      │
│  • Remote bridge (outbound WS đến server user)              │
│  • Skill store (record & replay artifacts)                  │
└──┬───────────────┬───────────────────┬──────────────────────┘
   │               │                   │
   ▼               ▼                   ▼
Claude         Agent loop          Server từ xa
Desktop /      nội bộ (user        do user host
Cursor         chat từ sidebar)    (Telegram bot,
(MCP client)                       cron, webhook)
```

## Tại sao 3 tầng

1. **Tách "executor" khỏi "brain"**: extension chỉ làm việc bẩn với DOM. Mọi logic (LLM call, planning, retry, skill management) ở native host. Đổi model / sửa logic không cần reload extension.
2. **Single tool registry**: tool browser định nghĩa **một lần** ở native host, expose qua 3 cửa (agent loop, MCP, remote bridge). Tránh trùng code và lệch hành vi.
3. **MV3 hạn chế**: service worker chết sau 30s idle, không có module dài hơi. Native host là nơi duy nhất chạy được long-running agent loop ổn định.

## Component chi tiết

### Chrome Extension

| Phần | Trách nhiệm |
|---|---|
| Side panel (React) | UI chat, hiển thị plan, approve/reject, lịch sử |
| Service worker | Giữ WS đến native host, dispatch lệnh xuống content script đúng tab, gọi `chrome.tabs`/`chrome.debugger`/`chrome.downloads` API |
| Content script | Thực thi DOM action (click, type, scroll), observe (read DOM, capture events khi record), inject helper UI (set-of-mark overlay) |
| Offscreen document | Khi cần `DOMParser`, audio, hoặc API không có trong service worker |

### Native host

| Module | Trách nhiệm |
|---|---|
| `tool-registry` | Định nghĩa tool browser (open_tab, click, type, read_page, screenshot, ...). Mỗi tool là 1 function gửi JSON-RPC sang extension và chờ kết quả. |
| `agent-loop` | Nhận message từ side panel → gọi Claude API với `tools=tool-registry` → khi LLM tool-call thì execute → loop tới khi xong |
| `mcp-server` | Wrap tool-registry thành MCP server. stdio transport cho Claude Desktop, HTTP transport cho Cursor/web client |
| `remote-bridge` | Outbound WS đến URL user config. Auth bằng token. Nhận JSON-RPC từ server, execute via tool-registry |
| `skill-store` | CRUD skill (record/edit/list/delete). Skill = sequence of tool calls với placeholder cho tham số. Mỗi skill auto-register thành 1 MCP tool động. |
| `bridge` | WebSocket server `127.0.0.1:<port>`, mỗi extension session 1 connection. Auth bằng token sinh ra lúc setup. |

### Remote server (user tự host)

- Project có thể cung cấp 1 reference implementation (FastAPI hoặc Hono) làm ví dụ
- Khả năng tối thiểu: nhận trigger (HTTP webhook, Telegram bot, cron) → đẩy lệnh xuống native host qua WS
- Không cốt lõi cho MVP; user có thể tự viết

## Tool registry — schema

Mỗi tool có shape chuẩn để expose ra cả 3 cửa:

```typescript
{
  name: "browser.click",
  description: "Click element bằng selector hoặc set-of-mark index",
  inputSchema: { /* JSON Schema */ },
  handler: async (params) => {
    // gửi JSON-RPC sang extension, chờ kết quả
    return await bridge.call("execute", { tool: "click", params });
  }
}
```

**Danh sách tool MVP:**

| Tool | Mô tả |
|---|---|
| `browser.list_tabs` | Liệt kê tab đang mở |
| `browser.open_tab` | Mở URL ở tab mới |
| `browser.close_tab` | Đóng tab |
| `browser.navigate` | Đi đến URL trong tab |
| `browser.read_page` | Đọc content trang (markdown hoặc DOM snapshot rút gọn) |
| `browser.screenshot` | Chụp viewport, optional full page |
| `browser.click` | Click element (selector / mark index / coordinate) |
| `browser.type` | Type text vào input |
| `browser.scroll` | Scroll element hoặc viewport |
| `browser.wait_for` | Chờ selector xuất hiện hoặc điều kiện |
| `browser.execute_js` | Eval JS trong page context (escape hatch) |
| `browser.mark_elements` | Vẽ overlay đánh số element clickable (cho LLM grounding) |

## Quyết định kiến trúc quan trọng

### Tại sao WebSocket localhost thay vì Native Messaging?

- Native Messaging buộc native host chạy như subprocess của Chrome → khó debug, log lẫn lộn, không restart độc lập được
- WebSocket localhost: native host chạy riêng (terminal, systemd, launchd), extension connect khi mở Chrome. Debug, log, restart đều dễ.
- Trade-off: user phải start native host tay (hoặc setup auto-start). Với tool cá nhân, OK.

### Tại sao Node + tsx cho native host?

- Ecosystem lớn nhất, MCP SDK official có nhiều example native
- `tsx` chạy TypeScript trực tiếp, không cần build step trong dev
- `ws` package stable, không cần lib WebSocket custom
- Share type với extension qua npm workspaces (cùng TypeScript)
- Bun có thể nhanh hơn nhưng maturity và example MCP ít hơn — chọn Node để an toàn

### Content script vs CDP (chrome.debugger)

- Default content script: nhanh, không hiện banner "đang được debug"
- Fallback CDP: cho chrome://, cross-origin iframe, network interception, screenshot binary chuẩn
- Tool registry chọn đường tự động dựa trên trang & action

### Grounding cho LLM click chính xác

- Selector từ LLM hay sai vì site dynamic
- Giải pháp: trước khi LLM quyết định, gọi `browser.mark_elements` → vẽ số 1,2,3 lên các element interactive → screenshot → LLM trả về "click số 7"
- Mapping số → element giữ trong native host, gửi DOM action chính xác xuống extension
- Tham khảo: Set-of-Mark prompting (Browser Use)

### Persistence

- Native host SQLite local (`~/.agent-browser/db.sqlite`)
- Tables: `sessions`, `messages`, `skills`, `skill_steps`, `audit_log`
- Audit log mọi tool call để debug / replay

## Risk & mitigation

| Risk | Mitigation |
|---|---|
| MV3 service worker chết → mất WS connection | `chrome.alarms` keep-alive + auto-reconnect ở native host |
| Site phát hiện automation (CF, hCaptcha) | Default không evasion; user chấp nhận. Có thể fallback "thao tác thủ công, agent observe" |
| LLM hallucination → click bừa | Default dry-run mode: show plan, user approve. Cấu hình bỏ qua approve cho skill đã verified |
| Token leak từ native host (cookie, password) | Native host KHÔNG bao giờ đọc/log raw cookie. Audit log redact PII. |
| Remote server bị compromise → điều khiển browser user | Auth token rotate, allowlist tool cho remote (vd: chỉ `read_*`, không cho `execute_js`) |

## Layout repo (đề xuất)

```
agent-browser/
├── extension/           # WXT extension
│   ├── entrypoints/
│   ├── components/
│   └── lib/
├── host/                # Node + tsx native host
│   ├── src/
│   │   ├── bridge.ts
│   │   ├── tools/
│   │   ├── agent.ts
│   │   ├── mcp.ts
│   │   └── remote.ts
│   └── package.json
├── shared/              # Type chung extension ↔ host
│   └── protocol.ts
├── examples/
│   └── remote-server/   # Hono/CF Workers demo (xem features/03)
├── docs/
└── package.json         # monorepo workspaces
```
