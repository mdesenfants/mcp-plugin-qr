# AGENTS.md — Plugin Extension Guide

This repository is an official plugin for **[mcp-core](https://github.com/mdesenfants/mcp-core)**. Read the full protocol specification in [`mcp-core/AGENTS.md`](https://github.com/mdesenfants/mcp-core/blob/main/AGENTS.md) before modifying manifests, headers, or registration behavior.

## Local Conventions

- **Entrypoint:** `src/index.js` wraps `src/worker.js` to serve `GET /.well-known/mcp-plugin.json`, attach `X-Plugin-Id` / `X-Plugin-Version` / `X-Plugin-Deployed-At` / `X-Plugin-Schema-Hash` headers, and auto-register once per isolate when `CORE_ROUTER_URL` and `PLUGIN_REGISTER_TOKEN` are set.
- **Deploy versioning:** Always deploy via `npm run deploy` so `PLUGIN_DEPLOYED_AT` is stamped (and D1 migrations in `migrations/` are applied first if present).
- **Standalone compatibility:** Keep `POST /mcp` handling `initialize`, `ping`, `tools/list`, and `tools/call` without requiring a `mcp-core` binding.
- **No personal data:** Keep all seed data, examples, and tests free of personal identifiers or private domains.
