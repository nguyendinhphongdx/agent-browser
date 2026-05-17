# F4 — Record & replay workflow → MCP tool

## Mục đích

User bấm "Record", thao tác bình thường trên trang, bấm "Stop". Hệ thống lưu thành "skill" có tham số, replay được qua:
- Chat trong sidebar (`/skill_name`)
- Hotkey
- MCP tool động (Claude Desktop gọi `skill.skill_name`)
- Remote trigger (server gọi `skill.skill_name`)

Đây là cầu nối giữa "tự làm thủ công" và "agent tự làm" — không cần LLM cho mỗi lần chạy lại.

## User flow

```
[User bấm "Record" trong sidebar, đặt tên "đặt grab về nhà"]
  ↓
Record mode bật:
  • Content script lắng nghe click, input, navigate
  • Mỗi event capture: target selector, value, screenshot trước+sau, timing
  ↓
User thao tác bình thường trên grab.com / app
  ↓
User bấm "Stop"
  ↓
Skill editor mở:
  Steps:
    1. navigate → grab.com/booking
    2. type "Nhà của tôi" → input[name=destination]   [⟳ make param]
    3. click → button.confirm
    4. wait → .price-shown
    5. click → button.book-now
  
  User mark step 2 là param: {{destination}}
  User đặt tên skill: order_grab
  User thêm description: "Đặt Grab về địa điểm cho trước"
  ↓
Skill lưu vào SQLite, tự register thành MCP tool skill.order_grab(destination)
```

## Recording — capture gì

Content script attach listener và lưu event:

| Event type | Capture |
|---|---|
| `click` | selector path (DOM tree), bounding box, screenshot before+after, page URL |
| `input`/`change` | selector, value (redact nếu type=password), label gần đó |
| `keydown` (Enter, Tab, Esc) | key code |
| `navigate` | URL trước → URL sau, trigger (click vs manual) |
| `scroll` | tới element (selector) hoặc absolute Y |
| `wait` | tự động chèn khi có gap >500ms giữa 2 events |

Mỗi step có:
```typescript
{
  type: "click" | "input" | "navigate" | "scroll" | "wait" | "keydown",
  selector: string,           // CSS selector ổn định (data-testid > role > text > tag)
  selector_fallbacks: string[], // các selector dự phòng nếu chính fail
  value?: string,             // cho input
  is_param?: boolean,         // user đánh dấu cần param
  param_name?: string,
  screenshot_id?: string,     // pointer vào file ảnh
  expected_url?: string,      // nếu type=navigate
  timing_ms: number           // delay trước step này
}
```

## Selector strategy (ổn định)

Khi capture, ưu tiên theo thứ tự:

1. `data-testid`, `data-test`, `data-cy` — ổn định nhất
2. `aria-label`, `[role=X]`
3. Visible text (cho button, link): `button:has-text("Đặt xe")`
4. Class + position trong parent: `.product-card:nth-child(3) button`
5. Full CSS path (cuối cùng)

Lưu 3 selector tốt nhất, replay thử từ trên xuống. Nếu cả 3 fail → fallback LLM.

## Editor UI

```
┌─ Side Panel — Skill Editor ────────────┐
│ Name: [order_grab            ]         │
│ Description:                           │
│ [Đặt Grab về địa điểm cho trước    ]   │
│ Tags: [grab] [transport]               │
│─────────────────────────────────────────│
│ Steps:                                 │
│                                         │
│ ⠿ 1. navigate → grab.com/booking       │
│      [edit] [delete] [insert wait]     │
│                                         │
│ ⠿ 2. type "Nhà" → #destination         │
│      Param: {{destination}} ✓          │
│      Default: "Nhà của tôi"            │
│      [edit] [delete]                   │
│                                         │
│ ⠿ 3. click → button.confirm            │
│      [edit] [delete]                   │
│                                         │
│ + Add step manually                    │
│─────────────────────────────────────────│
│ Test replay:                           │
│ destination: [Văn phòng]               │
│ [▶ Run]   [💾 Save]   [✗ Cancel]      │
└─────────────────────────────────────────┘
```

- Drag-drop reorder
- Edit step: đổi selector, đổi value, insert wait/screenshot
- Test trước khi save: chạy trên trang hiện tại, hiện kết quả từng step

## Replay engine

```
1. Validate input params có đủ
2. For each step:
   a. Apply param substitution vào value/selector
   b. Wait step.timing_ms (mặc định clamp 100-2000ms)
   c. Try selector chính, fallback 1, fallback 2
   d. Nếu tất cả fail:
      - Mode strict: throw error
      - Mode adaptive (default): gọi LLM "trên trang này tìm element giống mô tả X, screenshot kèm theo"
   e. Execute action qua tool registry (click/type/navigate/...)
   f. Verify post-condition nếu có (expected_url, expected_text)
3. Trả về result
```

Replay status streaming về sidebar/MCP client như tool call thường.

## Auto register thành MCP tool

Mỗi skill = 1 MCP tool động:

```typescript
{
  name: `skill.${skill.name}`,
  description: skill.description,
  inputSchema: {
    type: "object",
    properties: {
      [param1]: { type: "string", description: "..." },
      [param2]: { type: "string", description: "..." }
    },
    required: [...]
  },
  handler: async (args) => replaySkill(skill.id, args)
}
```

Khi skill mới được save / sửa / xoá:
- Native host emit `tools/list_changed` notification qua MCP
- Claude Desktop refresh, user thấy tool mới mà không cần restart

## Storage

```sql
CREATE TABLE skills (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE,        -- snake_case, dùng làm MCP tool name
  display_name TEXT,       -- human-readable
  description TEXT,
  tags TEXT,               -- JSON array
  params TEXT,             -- JSON array of {name, type, default, required}
  created_at INTEGER,
  updated_at INTEGER,
  enabled INTEGER DEFAULT 1,
  verified INTEGER DEFAULT 0  -- skill đã test ok, auto-approve trong F1/F3
);

CREATE TABLE skill_steps (
  id TEXT PRIMARY KEY,
  skill_id TEXT,
  order_index INTEGER,
  step_json TEXT,          -- toàn bộ data của step
  FOREIGN KEY (skill_id) REFERENCES skills(id) ON DELETE CASCADE
);

CREATE TABLE skill_runs (
  id TEXT PRIMARY KEY,
  skill_id TEXT,
  trigger TEXT,            -- 'sidebar' | 'mcp' | 'remote' | 'hotkey'
  args_json TEXT,
  status TEXT,             -- 'success' | 'partial' | 'failed'
  error TEXT,
  duration_ms INTEGER,
  ts INTEGER
);
```

## Edge case

| Edge case | Cách xử lý |
|---|---|
| Site update DOM, selector cũ fail | Fallback chain → LLM adaptive mode |
| Element xuất hiện chậm (animation, lazy load) | Auto-wait đến khi visible, timeout 10s |
| Modal/dialog ngẫu nhiên xuất hiện | Skill có "cleanup steps" optional: dismiss known modals trước mỗi action |
| Step navigate dẫn tới redirect (login expired) | Detect URL ngoài expected → pause, hỏi user fix |
| Param chứa ký tự đặc biệt | Escape khi type, encode khi vào URL |
| 2 skill chạy song song trên cùng tab | Lock per-tab, skill thứ 2 queue hoặc error |
| Record bắt phải password | Auto redact field `type=password`, không lưu value |
| Skill name trùng | Save fail, gợi ý tên khác |

## Verified flag

Skill có cờ `verified` (default false). Sau khi run thành công X lần (mặc định 3), prompt user "Skill này đã chạy ổn 3 lần, mark verified để auto-approve?". Verified skill skip approval trong F1/F3 auto mode.

## Open question (cần quyết khi build M5)

1. Record có capture được iframe cross-origin không? → Khó, content script không vào được. Báo user khi gặp, đề xuất CDP fallback.
2. Skill versioning? → Phase 2. MVP overwrite, có audit log thay đổi.
3. Share skill: export JSON, import? → Có, đơn giản. Risk: import skill từ nguồn không tin → check & confirm trước khi enable.
4. Skill compose (skill A gọi skill B)? → Phase 2. MVP flat.
5. UI ghi macro tương tự Selenium IDE / Bardeen — có học theo? → Tham khảo, không copy. Ưu tiên đơn giản.
