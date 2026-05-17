# Roadmap — agent-browser

Thứ tự build theo nguyên tắc **giảm phụ thuộc**: mỗi milestone xong là demo được, milestone sau xây trên cái trước.

## M0 — Foundation (1 tuần)

**Mục tiêu:** Pipe end-to-end từ extension ↔ native host, 1 tool round-trip.

- [x] Monorepo workspace (`extension/`, `host/`, `shared/`) — npm workspaces
- [x] WXT extension skeleton, side panel, service worker
- [x] Node + tsx native host skeleton, WS server `127.0.0.1:8421` + auth token
- [x] Shared protocol types (JSON-RPC request/response)
- [x] Tool đầu tiên: `browser.read_page` (markdown extract)
- [x] Setup script: gen token, in lệnh cài extension unpacked
- [ ] User smoke test cả 2 path (A: direct executor, B: host CLI round-trip)

**Demo "xong":** Mở side panel → click "ping" → log "got page title: ..." từ native host.

## M1 — Tool registry đầy đủ (1 tuần)

**Mục tiêu:** Có đủ tool browser cho mọi feature sau.

- [x] `list_tabs`, `open_tab`, `close_tab`, `navigate`
- [x] `click`, `type`, `scroll`, `wait_for`
- [x] `screenshot` viewport (full_page stitching → defer)
- [x] `execute_js` (escape hatch)
- [x] `mark_elements` (set-of-mark overlay, badge + outline + bbox)
- [ ] CDP fallback path cho `click`/`type` khi content script fail — defer until needed
- [x] Audit log mọi tool call vào JSONL (`~/.agent-browser/audit.log`). SQLite migration khi M3+ cần query.

**Demo "xong":** Test script Node gọi từng tool qua bridge, screenshot khớp với ảnh user thấy trên Chrome.

## M2 — MCP server (3-4 ngày)

**Mục tiêu:** Claude Desktop xài được browser của user qua MCP.

- [x] `@modelcontextprotocol/sdk` stdio transport (`host/src/mcp-stdio.ts`)
- [x] Expose toàn bộ tool registry qua MCP (qua control client)
- [x] Multi-client bridge `/control` cho stdio, sidepanel, remote
- [x] Config snippet `claude_desktop_config.json` (xem README/M2-demo)
- [x] HTTP transport cho Cursor (`host/src/mcp-http.ts`, mount /mcp via StreamableHTTPServerTransport)

**Demo "xong":** Claude Desktop config xong → gõ "đọc tab Gmail hiện tại tóm tắt" → trả về tóm tắt đúng.

## M3 — Sidebar co-pilot passive (1 tuần)

**Mục tiêu:** Daily-use feature đầu tiên. Hỏi đáp về trang hiện tại, **chưa cho tự click**.

- [x] Chat UI (custom CSS), streaming response
- [x] Side panel gọi native host qua WS (/control), host gọi Claude API
- [x] Context auto-inject: page title, URL, simplified DOM (qua read_page tool)
- [x] Prompt caching: page content + tool list cached (ephemeral)
- [x] Hotkey `Cmd+J` (Mac) / `Ctrl+Shift+J` (Win/Linux) qua manifest commands
- [x] History persistence — JSONL per session, Sessions tab list/load/delete/rename

**Demo "xong":** Mở 1 trang dài, hỏi "tóm tắt + chỉ ra điểm sai trong logic" → trả lời chính xác.

## M4 — Agent loop có quyền click (2 tuần)

**Mục tiêu:** Feature đắt giá nhất — agent thật sự làm task.

- [x] Agent loop: Claude API + tool use + multi-turn (`host/src/agent.ts`)
- [x] Tool use events streamed (`agent/tool_use_start`, `agent/tool_use_end`)
- [x] Set-of-mark grounding tool (`mark_elements`) — agent prompted to use it
- [x] Dry-run mode: emit `agent/plan` event, user Approve/Deny inline trong sidebar
- [x] Cancel button trong sidebar (`agent/cancel` route + per-session AbortController)
- [x] Safe read-only tools (`read_page, list_tabs, screenshot, mark_elements, wait_for`) skip approval
- [x] Cost tracking via usage in `agent/done` event
- [x] CDP fallback cho click/type khi chrome.scripting fail (`extension/lib/executors/_cdp.ts`)
- [x] Full-page screenshot via CDP (`chrome.debugger Page.captureScreenshot captureBeyondViewport`)

**Demo "xong":** "Vào Linear lấy 3 issue priority cao nhất, mở mỗi cái 1 tab" → chạy thành công.

## M5 — Record & replay skill (2 tuần)

**Mục tiêu:** Skill tái dùng, tự thành MCP tool.

- [x] Record mode: content script ghi click/input/keydown events qua chrome.scripting injection
- [x] `record_start` / `record_stop` tools, recorder state buffer ở background
- [x] Sidebar UI: review events + edit selector/value/url inline, save skill
- [x] Skill replay engine (`skill-runner` in `skills.ts`): substitute `{{param}}`, dispatch tools
- [x] Auto-register skill thành tool động (`skill_<name>`) — fs.watch reload trên save
- [x] Inline param marking trong UI: tick "Param" → tự gen `{{param_N}}`, edit name
- [x] Skill list + delete trong Record tab
- [x] Adaptive LLM fallback khi selector fail (`host/src/adaptive-find.ts` — Haiku 4.5 picks mark from screenshot)

**Demo "xong":** Record skill `search_youtube({query})` → gọi từ Claude Desktop với query khác nhau, chạy đúng.

## M6 — Remote bridge (1 tuần)

**Mục tiêu:** Server từ xa đẩy lệnh xuống.

- [x] Native host config remote endpoint qua `~/.agent-browser/remote.json` + sidebar Remote tab
- [x] Outbound WS, auto-reconnect exponential backoff (1s → 60s max)
- [x] Auth bằng bearer token (header)
- [x] Allowlist tool (wildcard support `read_*`) + denylist
- [x] Per-call user approval cho write tools — modal popup ở sidebar, 60s timeout
- [x] Reference Hono server (`examples/remote-server/`): WS endpoint `/agent` + HTTP `/trigger` + `/tools`
- [x] HMAC challenge auth (HMAC-SHA256 nonce signing, opt-in qua `REQUIRE_HMAC=1`)

**Demo "xong":** Telegram bot `/morning` → server forward → Chrome ở nhà mở Gmail + Calendar, gửi tóm tắt về Telegram.

## M7 — Polish & QoL

Đã làm:
- [x] Multi-model UI selector (Haiku/Sonnet/Opus, persisted ở `~/.agent-browser/models.json`)
- [x] Session list + load/delete/rename trong sidebar Sessions tab
- [x] HMAC challenge auth cho remote bridge
- [x] CDP fallback cho click/type
- [x] Adaptive LLM fallback skill replay

Chưa làm (truly nice-to-have):
- [ ] Permission UI: whitelist/blacklist domain per tool
- [ ] Multi-profile Chrome support
- [ ] Skill share export/import JSON
- [ ] Non-Anthropic models (Gemini, GPT, local)
- [ ] Voice input (Web Speech API)
- [ ] Onboarding flow / first-run guide

## Timeline tổng

~8-9 tuần cho MVP đủ 6 milestone, làm part-time. Có thể chậm hơn vì M4 (agent loop) và M5 (record/replay) thường nhiều edge case hơn ước lượng.

## Nguyên tắc khi build

1. **Mỗi milestone phải demo được** — không xếp chồng feature chưa hoạt động
2. **Tool registry là single source of truth** — feature mới phải đi qua tool đã có, hoặc thêm tool mới rõ ràng
3. **Default dry-run** — agent không click nếu user chưa approve, trừ skill đã verify
4. **Audit log mọi tool call** — để debug khi agent làm bậy
5. **Test trên trang user dùng thật** (Gmail, Linear, GitHub) — không phải example.com
