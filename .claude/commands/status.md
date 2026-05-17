---
description: Tổng quan trạng thái project — milestone hiện tại, file đã có, cái còn thiếu
---

Mục tiêu: cho user / agent mới một snapshot 30 giây về project.

Cần làm:
1. Đọc `docs/roadmap.md` để biết milestone list
2. Liệt kê file/folder thực tế trong repo (extension/, host/, shared/, examples/)
3. Đối chiếu xem milestone nào đã start (folder tồn tại), milestone nào đã xong (demo criteria có thể verify)
4. Đọc `docs/scope.md` để in 5 feature ngắn gọn
5. Check git status nếu là git repo

Output format (markdown, gọn):

```
# agent-browser status

**Scope:** 5 feature MVP (xem /scope)

**Milestone progress:**
- [✓/⏳/☐] M0 — Foundation
- [✓/⏳/☐] M1 — Tool registry
- ...

**Repo layout:**
- extension/ — ✓ exists / ☐ chưa tạo
- host/ — ...
- docs/ — ✓ 9 files

**Git:** branch X, Y file changed

**Next:** Đề xuất bước tiếp theo dựa trên trạng thái
```

KHÔNG đoán mò — chỉ báo cáo cái thấy.
