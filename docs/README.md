# agent-browser docs

Tài liệu nội bộ. README ngoài cùng (`../README.md`) là entry point cho user; thư mục này là cho người sửa code.

## Đọc theo thứ tự

1. [scope.md](./scope.md) — sản phẩm là gì, 5 feature MVP, cái KHÔNG làm
2. [architecture.md](./architecture.md) — 3-tier (extension + host + remote), tool registry, decision log
3. [features/](./features/) — spec chi tiết từng feature (F1 → F5)
4. [development.md](./development.md) — dev setup, repo map, common workflows, debugging, lỗi thường gặp
5. [protocols.md](./protocols.md) — JSON-RPC wire format cho bridge / control / remote / MCP, storage schemas
6. [roadmap.md](./roadmap.md) — M0–M7 với trạng thái done/deferred

## Sửa gì → đọc gì

- **Thêm browser tool mới** → `development.md` §3 "Add a new built-in browser tool"
- **Sửa agent loop** → `features/01-agent-control.md` + `development.md` §3 "Modify the agent loop"
- **Thêm endpoint cho sidepanel** → `protocols.md` §2 + `development.md` §3 "Add a new control endpoint"
- **Build MCP client tích hợp** → `protocols.md` §4
- **Build remote server tích hợp** → `protocols.md` §3 + `examples/remote-server/`
- **Hiểu storage** → `protocols.md` §6
- **Debug** → `development.md` §5
- **Lỗi cụ thể** → `development.md` §8 bảng

## Status

- 2026-05-16: Scope chốt 5 feature
- 2026-05-17: Code M0 → M6 + M7 polish ship đầy đủ; viết tài liệu dev + protocols
