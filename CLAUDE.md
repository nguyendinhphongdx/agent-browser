# agent-browser

Extension Chrome + native helper biến trình duyệt cá nhân thành agent. Tool **cá nhân, không thương mại** — ưu tiên power & flexibility, không tối ưu cho mass adoption.

## Đọc trước khi làm bất cứ thay đổi nào

- `docs/scope.md` — 5 tính năng MVP đã chốt, cái gì KHÔNG làm
- `docs/architecture.md` — kiến trúc 3 tầng + tool registry
- `docs/roadmap.md` — thứ tự build M0 → M7
- `docs/features/0[1-5]-*.md` — spec từng feature

## 5 tính năng cốt lõi (không loang scope)

1. Agent thao tác tab Chrome đang đăng nhập
2. Browser là MCP server cho Claude Desktop / Cursor
3. Remote trigger từ server user tự host
4. Record & replay workflow → tự thành MCP tool
5. Sidebar co-pilot hiểu trang hiện tại

## Convention

- **Mono repo workspace**: `extension/`, `host/`, `shared/`, `examples/`, `docs/` (npm workspaces)
- **TypeScript everywhere** — Node 20 + tsx cho native host, WXT + React cho extension, `ws` cho WebSocket
- **Tool registry là single source of truth** — feature mới phải đi qua tool registry, expose tự động ra agent loop + MCP + remote bridge
- **Default dry-run** — agent không click thật nếu user chưa approve, trừ skill đã verified
- **Audit log** mọi tool call vào SQLite (`~/.agent-browser/db.sqlite`)
- **Không evasion / anti-detect** — không phải mục tiêu, user tự chịu rủi ro
- **Test trên trang thật** (Gmail, Linear, GitHub), không phải example.com

## Khi cần extend feature

Hỏi 3 câu trước khi code:
1. Feature này nằm trong 5 cái cốt lõi không? Nếu không → confirm với user trước
2. Có thể implement chỉ bằng tool registry hiện có không? Nếu phải thêm tool → thêm vào registry, đừng làm tắt
3. Có cần dry-run + audit log không? Default: có

## Harness Claude Code (`.claude/`)

**Slash commands** (`.claude/commands/`):
- `/scope` — in `docs/scope.md`
- `/arch` — in `docs/architecture.md`
- `/feature <N>` — in spec feature N (1-5), hoặc list tên 5 feature
- `/roadmap` — tóm tắt milestone hiện tại
- `/milestone <N>` — vào chế độ làm việc cho milestone M_N (M0 → M7)
- `/status` — snapshot 30 giây về trạng thái project
- `/add-tool <name>` — delegate sang subagent `browser-tool-author` để thêm `browser.<name>` vào registry

**Subagents** (`.claude/agents/`):
- `browser-tool-author` — chuyên thêm `browser.*` tool mới đúng convention 5-file (host tool def, registry, extension executor, shared type, doc + test)

**Settings**:
- `.claude/settings.json` — committed, permissions/deny cho team
- `.claude/settings.local.json` — local override (gitignored). Copy từ `settings.local.json.example`. Đặt `ANTHROPIC_API_KEY` ở đây.

## Bước hiện tại

- 2026-05-16: Chốt scope 5 feature
- 2026-05-17: Hoàn thành spec từng feature + harness Claude Code
- Bước tiếp: M0 — Foundation skeleton

## Tránh

- Đừng tạo doc/file phụ trợ ngoài `docs/` mà user chưa yêu cầu
- Đừng thêm "tính năng hay" ngoài 5 cái cốt lõi
- Đừng dùng comment giải thích "what" — chỉ comment "why" khi không hiển nhiên
- Đừng dùng emoji trong code/doc trừ khi user yêu cầu
- Đừng tạo folder `hooks/`, `skills/` trong `.claude/` nếu chưa có nội dung — không tạo folder rỗng
