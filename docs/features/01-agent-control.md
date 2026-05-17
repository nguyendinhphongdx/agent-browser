# F1 — Agent thao tác tab Chrome đang đăng nhập

## Mục đích

User chat trong sidebar bằng tiếng Việt. Agent (Claude) đọc trang, lập kế hoạch, gọi tool browser để click/type/navigate, hoàn thành task. **Dùng session đã đăng nhập sẵn** — đây là khác biệt cốt lõi vs Operator / Browser Use.

## User flow

```
User mở sidebar (Cmd+J)
  ↓
Gõ task: "Đặt cốc cà phê size M, ship Highlands gần nhất"
  ↓
[Mode = dry-run mặc định]
Agent reply: plan dạng bullet
  • Mở app.highlandscoffee.vn
  • Chọn size M cho [tên món gần đây nhất]
  • ... (8 bước)
  [Approve] [Edit] [Cancel]
  ↓
User bấm Approve
  ↓
Agent execute tuần tự:
  • [Tool 1/8] browser.open_tab(url=...) ✓ 0.4s
  • [Tool 2/8] browser.mark_elements() ✓ 0.2s
  • [Tool 3/8] browser.click(mark=5) ✓
  • ...
  ↓
Trả về: "Đã đặt thành công, mã đơn #ABC123. Tab vẫn mở để bạn check."
```

## States của 1 session

```
idle → planning → awaiting_approval → executing → done
                                    ↘ paused ↘
                                    ↘ error  ↘
                                    ↘ cancelled
```

- `paused`: user bấm pause giữa chừng, có thể resume hoặc cancel
- `error`: tool call fail không retry được, agent dừng và báo cho user
- Mọi state transition log vào `audit_log` (SQLite)

## Modes

| Mode | Mô tả | Khi nào dùng |
|---|---|---|
| `dry-run` (default) | Lập plan, chờ user approve, execute từng bước | Task mới, lần đầu |
| `auto` | Skip approve, execute luôn | Task đơn giản, không ảnh hưởng tài chính/email |
| `guided` | Approve từng tool call | Task nhạy cảm (thanh toán, gửi email quan trọng) |
| `skill-replay` | Chạy 1 skill đã record với param | Workflow đã verified, F4 expose ra |

Mode đổi qua dropdown trong sidebar, lưu per-conversation.

## Input / Output

**Input từ user (mỗi turn):**
- Text message (multiline)
- Optional: attach screenshot từ tab khác, file từ máy (drag-drop)
- Optional: highlight selection trên trang để focus agent attention

**Output streaming về sidebar:**
- Text response (markdown)
- Tool call cards (tool name, args rút gọn, status, kết quả thu gọn)
- Screenshot inline khi agent dùng `mark_elements` hoặc `screenshot`
- Cost tracking ở footer (tokens + USD)

## Tool grounding — Set-of-Mark

Trước mỗi action cần selector chính xác, agent **bắt buộc** gọi `browser.mark_elements` trước:

1. Content script tìm element interactive (button, a, input, [role=button], [onclick])
2. Vẽ overlay số 1, 2, 3... trên từng element
3. Screenshot toàn viewport
4. Agent nhận screenshot, trả về `click(mark=7)` thay vì `click(selector=".btn-x")`
5. Native host map mark→element thật, gửi action xuống extension

Lý do: selector từ LLM hallucinate rất nhiều trên site dynamic. Mark grounding ổn định hơn.

## Edge case

| Edge case | Cách xử lý |
|---|---|
| Tab user đang xem bị đóng giữa chừng | Pause session, hỏi user "tab đã đóng, mở lại hay cancel?" |
| User navigate manual sang trang khác | Pause, agent re-plan dựa trên trang mới |
| Captcha xuất hiện | Tool call return `needs_human`, agent pause, sidebar hiện "có captcha, làm hộ rồi bấm Continue" |
| Login prompt (đã logout) | Tương tự captcha — pause, đợi user login lại |
| Modal / dialog overlay che element | Agent tự dismiss nếu có thể, hoặc pause |
| Infinite scroll cần load thêm | Tool `scroll` có option `until_new_content` |
| Site phát hiện automation, redirect | Báo lỗi, không retry, log domain vào blocklist gợi ý |
| Tool call timeout (>30s) | Cancel, agent quyết định retry / pause / fail |
| 2FA challenge | Tương tự captcha — pause chờ user |

## Permissions & safety

- **Whitelist domain cho `auto` mode**: chỉ chạy auto trên domain đã đánh dấu safe (vd: `app.linear.app`, `github.com`)
- **Blacklist tuyệt đối**: domain ngân hàng, payment gateway — luôn dry-run kể cả khi `auto`. Default blacklist:
  - `*.vietcombank.com.vn`, `*.techcombank.com.vn`, ... (Vietnamese banks)
  - `*.paypal.com`, `*.stripe.com`, `checkout.*`
- **Sensitive actions cần re-confirm**: nhập password field, "Confirm payment", "Delete account" — agent phải hỏi lại kể cả trong `auto`
- **Audit log redact**: password, OTP, credit card, cookie không bao giờ log raw

## UI sketch (text)

```
┌─ Side Panel ────────────────────────────┐
│ ▼ Conversation: "Đặt Highlands"         │
│ Mode: [dry-run ▾]   Cost: $0.012        │
│─────────────────────────────────────────│
│ 🧑 User: Đặt cốc cà phê size M ship    │
│         Highlands gần nhất              │
│                                         │
│ 🤖 Plan (8 bước):                       │
│   1. Mở app.highlandscoffee.vn          │
│   2. Search "phin sữa đá"               │
│   3. Chọn size M                        │
│   ... [show more]                       │
│   [✓ Approve]  [✎ Edit]  [✗ Cancel]    │
│                                         │
│ ─── (sau khi approve) ───               │
│ 🛠 browser.open_tab(...)         ✓ 0.4s │
│    → Tab #5 opened                      │
│ 🛠 browser.mark_elements()       ✓ 0.2s │
│    [screenshot inline]                  │
│ 🛠 browser.click(mark=5)         ⏳     │
│                                         │
│ [⏸ Pause]                               │
│─────────────────────────────────────────│
│ [Type message...]                  [↗]  │
└─────────────────────────────────────────┘
```

## Tool registry dùng cho F1

Tất cả tool ở `docs/architecture.md` § "Danh sách tool MVP". F1 không thêm tool mới, chỉ orchestrate.

## Persistence

Bảng SQLite liên quan:
- `sessions(id, title, mode, created_at, ended_at, status)`
- `messages(id, session_id, role, content_json, created_at)`
- `tool_calls(id, message_id, tool, args_json, result_json, duration_ms, status)`
- `audit_log(id, session_id, event_type, data_json, ts)`

## Open question (cần quyết khi build M4)

1. Agent có được mở tab mới tự động hay phải xin phép? → Default: được mở, blacklist domain để chặn
2. Multi-tab task — agent có "see" được tab khác trong cùng session không? → Có, qua `list_tabs` + `read_page(tab_id=...)`
3. Streaming tool result hay đợi xong mới gửi? → Streaming với progress event mỗi 1s
4. Cancel giữa chừng có rollback action đã làm không? → KHÔNG (không thể uncancel mua hàng). Chỉ stop, để user clean tay.
