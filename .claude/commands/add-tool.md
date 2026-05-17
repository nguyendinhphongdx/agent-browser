---
description: Thêm 1 browser tool mới vào tool registry (delegate sang subagent browser-tool-author)
argument-hint: <tool_name>
---

User muốn thêm tool `browser.$ARGUMENTS` vào tool registry. Delegate sang subagent **browser-tool-author** với prompt:

```
Thêm tool browser.$ARGUMENTS vào tool registry theo convention trong docs/architecture.md § "Tool registry — schema".

Yêu cầu:
1. Đọc architecture.md để hiểu pattern
2. Đọc danh sách tool MVP, xác nhận $ARGUMENTS chưa có
3. Hỏi user (nếu cần): inputSchema, behavior, edge case
4. Implement:
   - Định nghĩa ở host/src/tools/<tool>.ts theo pattern
   - Register vào host/src/tools/index.ts
   - Implement executor ở extension (content script hoặc service worker)
   - Thêm shared type ở shared/protocol.ts
5. Viết 1 test smoke ở host/test/tools.test.ts
6. Update doc danh sách tool trong docs/architecture.md

Nếu folder host/ hoặc extension/ chưa tồn tại (M0 chưa xong), báo lại để user chốt bắt đầu M0 trước.
```

Không tự code ở conversation chính — delegate hết cho subagent để giữ context sạch.
