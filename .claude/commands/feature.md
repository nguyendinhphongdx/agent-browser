---
description: Đọc spec của 1 feature (vd /feature 2 đọc F2 — MCP server)
argument-hint: <1|2|3|4|5>
---

Đọc file `docs/features/0$ARGUMENTS-*.md` (file tương ứng với số $ARGUMENTS, có thể glob).

Nếu $ARGUMENTS rỗng hoặc không phải số 1-5, list ra cả 5 feature từ `docs/features/` với tên ngắn:
- F1 — Agent control
- F2 — MCP server
- F3 — Remote trigger
- F4 — Record & replay
- F5 — Sidebar copilot

Sau khi đọc, KHÔNG tự tóm tắt — chỉ in nguyên nội dung.
