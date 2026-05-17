# Reference remote server

Small Hono server demo cho F3 (remote trigger). Cho phép bạn gọi tool browser của user
qua HTTP từ bất kỳ nguồn nào (cron, webhook, Telegram bot, ...).

## Run

```bash
cd examples/remote-server
npm install
AGENT_TOKEN=secret npm run dev
# → HTTP on http://localhost:7777
# → WS upgrade at ws://localhost:7777/agent
```

## Wire host → server

Trong agent-browser sidebar → **Remote** tab:
- URL: `ws://localhost:7777/agent`
- Token: `secret`
- Tools allowed: `read_page, list_tabs, screenshot` (default)
- Save & reconnect

Sidebar dot xanh hoặc host log "remote: connected" → đã connect.

## Trigger từ ngoài

```bash
# List tools agent expose qua remote
curl http://localhost:7777/tools

# Read page
curl -X POST http://localhost:7777/trigger \
  -H 'Content-Type: application/json' \
  -d '{"tool":"read_page","args":{}}'

# Open tab (cần thêm "open_tab" vào allowlist + approve trên sidebar)
curl -X POST http://localhost:7777/trigger \
  -H 'Content-Type: application/json' \
  -d '{"tool":"open_tab","args":{"url":"https://news.ycombinator.com"}}'
```

## Build webhook

Endpoint `/trigger` chỉ nhận tool calls. Để build webhook trigger workflow phức tạp,
thêm route mới ở `server.ts`:

```typescript
app.post("/webhook/morning", async (c) => {
  // Mỗi sáng 8h, cron POST vào endpoint này
  const result = await callAgent("tools/call", {
    name: "skill_morning_routine",  // skill đã record
    args: {}
  });
  return c.json(result);
});
```

## Production

Server này là demo single-tenant single-process. Cho production:
- Deploy lên VPS/Fly.io/Cloudflare Workers
- Multi-tenant: track agentWs per user
- TLS: dùng `wss://` qua reverse proxy (nginx/Caddy)
- Rotate `AGENT_TOKEN` thường xuyên
