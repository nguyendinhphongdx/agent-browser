# F3 — Remote trigger qua server user tự host

## Mục đích

Cho phép server từ xa (do user tự host) đẩy lệnh xuống browser của user, biến Chrome ở nhà thành "executor" cho automation cloud: Telegram bot, cron job, webhook từ Zapier/n8n/Make, mobile app.

## Tại sao outbound (không inbound)

- Máy user thường ở sau NAT / firewall, không expose được port cho server gọi vào
- Outbound WS từ native host → server: server có public URL, user dial ra → mọi thông tin đi ngược chiều
- Pattern này giống Cloudflare Tunnel, Ngrok, IRC bot — đã chứng minh hoạt động tốt

## Kiến trúc

```
┌─────────────────────┐         ┌──────────────────────┐
│  User server        │         │  User machine        │
│  (Hono/CF Workers,  │◀────────┤  Native host         │
│   FastAPI, ...)     │  WS     │  (outbound WS)       │
│                     │  upgrade│                      │
│  • HTTP webhook IN  │         │  • bridge → ext      │
│  • Telegram bot     │         │  • MCP server local  │
│  • Cron             │         └──────────────────────┘
│  • Web UI           │
└─────────────────────┘
```

Server đóng vai trò "broker":
- Nhận trigger từ user (Telegram message, HTTP webhook, cron tick)
- Forward command qua WS xuống native host
- Nhận result từ native host, gửi response về user

## Protocol

Cùng JSON-RPC như bridge nội bộ (extension ↔ host), khác auth layer.

### Connection handshake

```
Native host → Server: WS upgrade với header
  Authorization: Bearer <token>
  X-Client-Id: <machine-uuid>
  X-Client-Version: 0.1.0

Server → Host: 101 Switching Protocols, hoặc 401 reject

Server → Host: {"method": "hello", "params": {"server_version": "..."}}
Host   → Server: {"result": {"capabilities": ["browser.*", "skill.*"]}}
```

Sau handshake, server có thể gửi tool call bất cứ lúc nào:

```
Server → Host: {"id": "req-1", "method": "tools/call", "params": {
  "name": "browser.open_tab",
  "args": {"url": "https://gmail.com"}
}}

Host → Server: {"id": "req-1", "result": {"tab_id": 5}}
```

### Reverse calls (host → server)

Host có thể chủ động gửi event:

```
Host → Server: {"method": "event", "params": {
  "type": "session_started",
  "session_id": "s-123"
}}
```

Dùng cho: gửi thông báo về Telegram, log progress, ...

## Auth

- **Token gen lúc setup**: native host CLI `agent-browser-host setup-remote --url=wss://my.server.com` → in token, user paste vào server config
- **Rotation**: command `rotate-remote-token` sinh token mới, invalidate cũ
- **HMAC challenge (optional)**: với deployment nhiều client, server gửi challenge mỗi reconnect, host ký bằng shared secret

## Allowlist & safety

Default config:

```json
{
  "remote": {
    "enabled": false,
    "url": null,
    "token": null,
    "tools_allowed": ["browser.read_page", "browser.list_tabs", "browser.screenshot"],
    "tools_denied": ["browser.execute_js"],
    "require_user_approval_for": ["browser.click", "browser.type", "browser.navigate"]
  }
}
```

- Default chỉ cho read-only tool. User opt-in cho write tool.
- `require_user_approval_for`: tool nguy hiểm gửi notification về sidebar, user approve mới chạy. Mặc định click/type/navigate.
- `auto_approve_skills`: skill đã verify thì skip approval.

## Use case demo

### 1. Telegram bot "morning routine"

```
User: gửi /morning vào bot
  ↓
Bot (CF Workers): receive update → forward command đến native host
  Command: skill.morning_routine()
  ↓
Native host: gọi skill (mở Gmail, Linear, Calendar, tổng hợp)
  ↓
Result text về bot
  ↓
Bot reply Telegram: "Sáng nay 3 email quan trọng, 5 issue priority high, lịch họp 10h..."
```

### 2. Webhook từ Zapier

```
Trigger: GitHub PR opened
  ↓
Zapier POST → user.server.com/webhook/pr-opened
  ↓
Server: forward "browser.open_tab(url=<pr_url>)" + "skill.review_pr"
  ↓
Browser ở nhà tự mở PR, chạy review skill, comment kết quả
```

### 3. Cron "check Shopee giá iPhone"

```
Server cron mỗi 1h:
  → skill.check_price(product="iPhone 15", target_price=20000000)
  → nếu giá <= target: gửi Telegram alert
```

## Reference server

Project sẽ ship 1 server mẫu trong `examples/remote-server/`:

- **Hono trên Cloudflare Workers** (default) — deploy `wrangler deploy`, free tier đủ cá nhân
- Hoặc **FastAPI** cho người quen Python

Tính năng tối thiểu:
- WS upgrade endpoint cho native host
- HTTP `/webhook/:name` nhận trigger
- Telegram webhook handler
- Simple cron qua CF Cron Triggers
- Web UI minimal (chat box → trigger command)

## Edge case

| Edge case | Cách xử lý |
|---|---|
| Native host mất kết nối Internet | Reconnect exponential backoff (1s, 2s, 4s, ... max 60s) |
| Server crash / restart | Native host detect close → reconnect |
| Token bị compromise | User rotate token → server reject cũ ngay |
| Server gửi tool không trong allowlist | Host reject với error `tool_not_allowed`, log audit |
| User đóng laptop khi đang có pending command từ server | Server timeout 5min → return error cho original trigger source |
| Race: user dùng sidebar + server gửi command cùng lúc | Serialize per-tab như F2 |
| Server gửi DDoS spam command | Host rate-limit 60 req/min, drop overflow với error |

## Privacy & trust

- Native host KHÔNG gửi raw cookie / password / token người dùng lên server
- Tool result có thể chứa nội dung trang — user phải hiểu server đọc được
- Audit log với prefix `remote_` để filter dễ
- Sidebar có tab "Remote" hiển thị mọi command đến từ server

## UI sidebar (Remote tab)

```
┌─ Side Panel — Tab "Remote" ────────────┐
│ Status: ● Connected to my.server.com  │
│ Last ping: 0.8s                        │
│ Commands today: 12                     │
│─────────────────────────────────────────│
│ Recent commands:                       │
│ • 5m  skill.morning_routine ✓ (12s)    │
│ • 1h  browser.read_page (gmail) ✓      │
│ • 2h  skill.check_price ✓              │
│                                         │
│ Pending approval (1):                  │
│ ⚠ browser.click on shopee.vn (cart)    │
│   [Approve] [Deny]                     │
│                                         │
│ [Pause remote]  [Open config]          │
└─────────────────────────────────────────┘
```

## Open question (cần quyết khi build M6)

1. Có hỗ trợ multi-server không (1 host connect nhiều server)? → Phase 2; MVP 1 server
2. Có cần encryption thêm trên top của WSS? → WSS đủ; opt-in E2E qua libsodium nếu user paranoid
3. Server nên stateful hay stateless? → Stateless, mọi state ở host
4. Reference server: Hono CF Workers default, hay khuyến nghị self-host Hono trên VPS? → CF Workers free, demo default; doc cách self-host
