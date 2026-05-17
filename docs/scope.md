# Scope — agent-browser MVP

> Chốt ngày 2026-05-16. Đây là tool cá nhân, không thương mại hoá.

## Một câu định nghĩa

Một extension Chrome + native helper chạy nền, biến trình duyệt cá nhân thành một agent có thể tự thao tác trên các tab đang đăng nhập, vừa expose ra MCP cho công cụ ngoài (Claude Desktop, Cursor), vừa nhận lệnh từ server từ xa.

## 5 tính năng cốt lõi

### 1. Agent thao tác tab Chrome đang đăng nhập

- User mở sidebar trong Chrome, chat bằng tiếng Việt
- Agent có quyền click, type, scroll, đọc DOM, screenshot trên tab hiện tại (và các tab khác)
- Khác biệt cốt lõi vs Browser Use / Operator: **dùng session đã đăng nhập sẵn của user**, không phải launch browser sandbox riêng
- User có thể tạm dừng / can thiệp bất cứ lúc nào

### 2. Browser là MCP tool server

- Native host expose các tool `browser.*` qua MCP protocol (stdio cho Claude Desktop, HTTP cho Cursor/web)
- Mọi tool call cuối cùng chạy trên Chrome cá nhân của user (qua extension)
- Khác biệt vs Playwright MCP / Chrome DevTools MCP: dùng Chrome cá nhân với session thật, không phải sandbox

### 3. Remote trigger từ server của user

- Native host mở **outbound** WebSocket đến server do user tự host (tránh inbound port, firewall, NAT)
- Server đẩy lệnh xuống → native host forward sang extension → thực thi
- Use case: Telegram bot, cron job, webhook từ Zapier/n8n, mobile app

### 4. Record & replay workflow

- User bấm "Record" → thao tác bình thường trên trang → bấm "Stop"
- Hệ thống lưu thành "skill" có tham số (vd: skill `order_grab(destination, time)`)
- Skill replay được bằng chat / hotkey / MCP tool / remote trigger
- **Skill tự động xuất hiện như 1 MCP tool mới** trong Claude Desktop

### 5. Sidebar co-pilot

- Side panel trong Chrome, mở bằng hotkey
- Hiểu trang hiện tại (đọc DOM ngầm), trả lời câu hỏi mà không tự click
- Daily-use feature — là cái user mở nhiều nhất, giữ chân user

## KHÔNG làm trong MVP

| Không làm | Lý do |
|---|---|
| Mobile app, Firefox / Safari port | Bỏ qua hết các trình duyệt khác Chrome; mobile để sau |
| Multi-user, sharing skill, cloud sync | Tool cá nhân — không cần multi-tenant |
| Skill marketplace | Có thể publish github gist, không cần marketplace |
| Multi-model selector (UI cho Gemini/GPT/local) | Default Claude. Đổi model bằng config file là đủ |
| Anti-detect / fingerprint masking | Không phải scraping commercial; user tự chịu rủi ro với site mình dùng |
| Visual workflow builder (no-code) | Record & replay đã đủ. Builder để sau nếu cần |
| Voice input | Đẹp nhưng không cốt lõi |

## Constraint & assumption

- **Chrome only** trong MVP. Edge tương thích nhưng không test.
- **Mac & Linux**. Windows cố gắng support nhưng không ưu tiên.
- **Single user trên 1 máy**. Native host dùng user-local config, không chạy multi-tenant.
- **User tự host server cho remote feature**. Project không cung cấp cloud.
- **Permission là "all sites" mặc định** (extension `host_permissions: <all_urls>`). User tự whitelist/blacklist nếu muốn.

## Tiêu chí "đã xong MVP"

- [ ] Cài extension + native host bằng 1 script setup
- [ ] Sidebar mở được, hỏi đáp về trang hiện tại
- [ ] Chat "đặt hàng X trên Shopee" → agent thực sự làm
- [ ] Claude Desktop config được agent-browser làm MCP server, gọi `browser.open_tab` thành công
- [ ] Record 1 workflow đơn giản, replay được qua hotkey và MCP
- [ ] Server local (FastAPI demo) đẩy lệnh xuống extension qua outbound WS, thực thi thành công
