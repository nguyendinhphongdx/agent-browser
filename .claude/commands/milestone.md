---
description: Vào chế độ làm việc cho 1 milestone (vd /milestone 0 = bắt đầu M0 Foundation)
argument-hint: <0|1|2|3|4|5|6|7>
---

Mục tiêu: giúp user bắt đầu hoặc tiếp tục milestone M$ARGUMENTS từ `docs/roadmap.md`.

Bước:
1. Đọc `docs/roadmap.md`, trích section milestone M$ARGUMENTS
2. Đọc trạng thái thực tế của repo (`ls`, kiểm tra file/folder liên quan đến milestone) để biết task nào đã làm
3. Cross-reference với spec feature liên quan trong `docs/features/` nếu cần
4. In ra:
   - Mục tiêu milestone (1-2 câu)
   - Checklist task: đã xong (✓), đang làm (⏳), chưa bắt đầu (☐)
   - Demo "xong" criteria
   - Đề xuất task tiếp theo cần làm
5. Hỏi user có muốn bắt tay vào task tiếp theo không

KHÔNG tự code khi user chưa confirm. KHÔNG mở rộng scope ngoài milestone đang hỏi.
