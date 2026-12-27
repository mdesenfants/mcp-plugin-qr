# mcp-plugin-qr

1-click Cloudflare Workers plugin for [mcp-core](https://github.com/mdesenfants/mcp-core): a zero-dependency pure-JS decorative QR code generator (URL/text, Wi-Fi onboarding, vCard 3.0) with 6 themes, custom dot/eye styles, center badges, CTA frames, and an interactive SVG/PNG viewer.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mdesenfants/mcp-plugin-qr)

## MCP Tools

- `qr_generate` — Standard or decorative QR code for any URL or text
- `qr_wifi` — Wi-Fi onboarding QR code (`WPA`, `WEP`, `nopass`)
- `qr_vcard` — vCard 3.0 contact QR code

## Endpoints

| Endpoint | Purpose |
| :--- | :--- |
| `POST /mcp` | MCP JSON-RPC 2.0 endpoint |
| `GET /qr/view?data=...` | Interactive viewer with theme switcher and 1024px PNG export |
| `GET /qr/svg?data=...` | Direct SVG output |
| `GET /.well-known/mcp-plugin.json` | Auto-discovery manifest for `mcp-core` |
| `POST /register` | Explicitly register with `CORE_ROUTER_URL` |
