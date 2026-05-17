# F5 — Sidebar co-pilot (passive)

## Mục đích

Daily-use feature, mở bằng hotkey, hỏi đáp về trang hiện tại — **không tự click**. Đây là cái user sẽ mở nhiều nhất, giữ chân quay lại app. Khác với F1 (agent có thể thao tác) ở chỗ co-pilot chỉ đọc và trả lời.

Giống Arc Max ask-the-page, Dia Browser, NotebookLM cho 1 trang.

## User flow

```
User đang đọc 1 bài blog dài → nhấn Cmd+J
  ↓
Sidebar mở, đã tự inject context của trang
  Title: "How to design a queue system"
  URL: ...
  Selection (nếu có highlight): "FIFO with priority lanes"
  ↓
User gõ: "Tóm tắt + lý do tác giả thích priority lanes hơn round-robin"
  ↓
Stream response. Có nguồn (đoạn nào trong trang được trích).
  ↓
User follow-up: "Còn drawback nào của priority lanes?"
  ↓
Stream tiếp, giữ context của trang + lịch sử chat.
```

**Không có tool call. Không click. Chỉ đọc + trả lời.**

## Trigger

| Cách | Hành vi |
|---|---|
| `Cmd+J` (default) | Toggle side panel |
| Click extension icon | Mở side panel + focus input |
| Right-click → "Hỏi agent về trang này" | Mở side panel với câu hỏi gợi ý |
| Right-click trên text đã highlight | Mở side panel với selection làm context primary |

## Context injection — tự động

Mỗi khi user gửi message mới, native host tự build context từ trang hiện tại:

```typescript
{
  url: string,
  title: string,
  selection?: string,           // text user đã highlight
  page_content: string,         // simplified markdown của trang
  page_meta: {
    word_count: number,
    type: "article" | "docs" | "social" | "form" | "app" | "unknown",
    lang: string
  },
  open_tabs?: TabSummary[]      // chỉ khi user @ mention "all tabs"
}
```

`page_content`: dùng Readability.js (như Firefox Reader Mode) để extract main content, fallback `innerText` của `<main>` / `<article>` / `body`.

Nếu page >50k token: chunk + RAG. Native host build embedding (local model qua `onnxruntime-node`, hoặc OpenAI embedding API) → retrieve top-k chunk theo query.

## Context controls

User có thể custom context cho mỗi message:

```
┌─ Chat input area ──────────────────────┐
│ Context: ☑ Page  ☐ Selection  ☐ Screenshot │
│         ☐ All tabs                     │
│─────────────────────────────────────────│
│ [Type message...]                       │
└─────────────────────────────────────────┘
```

- `Page` (default on): full simplified content
- `Selection`: chỉ phần text đã highlight
- `Screenshot`: capture viewport, gửi kèm (cho LLM multi-modal)
- `All tabs`: list title + URL của tất cả tab đang mở

## Slash commands trong chat

| Command | Hành vi |
|---|---|
| `/summary` | Tóm tắt trang trong 5 bullet |
| `/translate vi` | Dịch sang tiếng Việt |
| `/explain` | Giải thích đoạn user đang highlight |
| `/critique` | Review trang như reviewer: logic flaws, weak claims, missing context |
| `/quote N` | Lấy N quote hay nhất từ bài |
| `/skill_name` | Trigger skill từ F4 |
| `/agent <task>` | Switch sang F1 mode (agent có quyền click) |

User gõ `/` thì hiện autocomplete.

## Memory & history

- Mỗi tab có 1 "session" riêng. Đóng tab → session đóng. Mở lại URL cũ → option "tiếp tục cuộc cũ" hoặc "session mới"
- History list cross-tab ở sidebar (scrollable)
- Session lưu vào SQLite mãi mãi (user xoá thủ công)

## Cost & latency

- Default model: Claude Haiku (rẻ, nhanh) cho `/summary`, `/translate` đơn giản
- Sonnet cho `/critique`, follow-up phức tạp
- User override per-message bằng `@model:sonnet` prefix
- Cost hiển thị footer (live)

## UI

```
┌─ Side Panel — Tab "Chat" ──────────────┐
│ ▼ Conversation: "queue design"  [+ new]│
│ Model: Haiku  Cost: $0.003             │
│─────────────────────────────────────────│
│ 📄 Context: example.com/queue-design    │
│    [☑ Page] [☐ Selection] [☐ Screenshot]│
│─────────────────────────────────────────│
│ 🧑 Tóm tắt + lý do thích priority      │
│    lanes hơn round-robin                │
│                                         │
│ 🤖 **Tóm tắt** (3 điểm):                │
│    1. Queue cần ưu tiên latency cho... │
│    2. ...                              │
│    [📎 source §2.1]                    │
│                                         │
│    **Tại sao priority > round-robin:**  │
│    ...                                  │
│                                         │
│ 🧑 Còn drawback?                        │
│                                         │
│ 🤖 [streaming...]                      │
│─────────────────────────────────────────│
│ [/]                              [↗]    │
└─────────────────────────────────────────┘
```

## Edge case

| Edge case | Cách xử lý |
|---|---|
| Trang là SPA chưa render xong khi user mở sidebar | Đợi `DOMContentLoaded` + 500ms, hoặc user manual refresh context |
| Trang là PDF | Extract text qua PDF.js trong extension |
| Trang là video (YouTube) | Lấy transcript nếu có, fallback metadata |
| Trang là Gmail / app web | DOM phức tạp, simplify mạnh — chỉ lấy text visible |
| Iframe cross-origin chứa nội dung chính | Báo user "không đọc được iframe này" |
| Trang >100k token | RAG mặc định; user có thể `@full` để force gửi all (tốn $) |
| Tab đóng giữa stream | Cancel request, session giữ lại để continue khi mở lại |

## Khi nào dùng F5 vs F1?

| Tình huống | Feature |
|---|---|
| Hỏi đáp, đọc hiểu, dịch | F5 |
| Yêu cầu thao tác (click, đặt hàng, gửi mail) | F1 (gõ `/agent` hoặc switch mode) |
| Lặp lại workflow đã biết | F4 skill |

UI có thể là 1 input duy nhất; native host phân loại intent (chat vs action) bằng:
1. User gõ `/agent` prefix → F1
2. Có động từ thao tác mạnh ("đặt", "mua", "gửi", "click") → suggest switch mode

## Open question (cần quyết khi build M3)

1. Có cần embedding local hay dùng API? → MVP API (OpenAI / Voyage). Local là phase 2.
2. Multimodal screenshot mặc định on hay off? → Off, opt-in, vì tốn $
3. Session retention: forever hay TTL? → Forever, user xoá thủ công, có "Clear all" nút
4. F5 và F1 share history hay tách? → Share — cùng 1 session có thể chuyển giữa 2 mode
5. Có cần Reading Mode UI riêng (hiển thị nội dung clean cạnh chat)? → Không trong MVP
