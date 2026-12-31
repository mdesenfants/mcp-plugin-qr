# mcp-plugin-qr

1-click Cloudflare Workers plugin for [mcp-core](https://github.com/mdesenfants/mcp-core): a zero-dependency pure-JS decorative QR code generator (URL/text, Wi-Fi onboarding, vCard 3.0) with built-in themes, custom dot/eye styles, center badges, CTA frames, and an interactive SVG/PNG viewer.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mdesenfants/mcp-plugin-qr)

## Why It Exists (LLM Guardrail)

LLMs cannot reliably draw scannable Reed-Solomon QR matrices or enforce error-correction margins when adding center badges. This plugin generates verified SVG/PNG QR codes on the edge.

## MCP Tools & Examples

- `qr_generate` — `{"data":"https://example.com","logo_text":"MCP","preset":"ocean"}` (auto-raises EC to `H`)
- `qr_wifi` — `{"ssid":"GuestNet","encryption":"WPA","password":"secret"}`
- `qr_vcard` — `{"name":"Ada Lovelace","email":"ada@example.org"}`

## Endpoints

| Endpoint | Purpose |
| :--- | :--- |
| `POST /mcp` | MCP JSON-RPC 2.0 endpoint |
| `GET /qr/view?data=...` | Interactive viewer with theme switcher and 1024px PNG export |
| `GET /qr/svg?data=...` | Direct SVG output |
| `GET /.well-known/mcp-plugin.json` | Auto-discovery manifest for `mcp-core` |
| `POST /register` | Explicitly register with `CORE_ROUTER_URL` |
