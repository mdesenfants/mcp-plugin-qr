// ============================================================================
// mcp-core Plugin Wrapper for mcp-plugin-qr
// Dynamically collects tools from ./worker.js, serves /.well-known/mcp-plugin.json,
// stamps X-Plugin-* drift headers, and auto-registers with CORE_ROUTER_URL.
// ============================================================================

import upstream from "./worker.js";

const BOOT_TIME = new Date().toISOString();
let autoRegistered = false;

const PLUGIN_META = {
  plugin_id: "qr",
  name: "Decorative QR Code Generator",
  min_core_version: "3.0.0",
  http_prefixes: ["/qr"],
  tool_prefixes: ["qr_"],
  mcp_endpoint: "/mcp",
  health_endpoint: "/qr/health",
};

async function collectTools(env) {
  try {
    const req = new Request("https://internal/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const resp = await upstream.fetch(req, env);
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data?.result?.tools) ? data.result.tools : [];
  } catch {
    return [];
  }
}

async function buildManifest(env, baseUrl) {
  const version = env?.PLUGIN_VERSION || "1.3.0";
  const deployedAt = env?.PLUGIN_DEPLOYED_AT || BOOT_TIME;
  const tools = await collectTools(env);
  const manifest = {
    ...PLUGIN_META,
    version,
    deployed_at: deployedAt,
    tools,
    ...(baseUrl ? { base_url: baseUrl } : {}),
  };
  const canon = JSON.stringify({
    plugin_id: manifest.plugin_id,
    version: manifest.version,
    http_prefixes: manifest.http_prefixes,
    tools: manifest.tools,
    health_endpoint: manifest.health_endpoint,
  });
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon));
  manifest.schema_hash = "sha256:" + [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return manifest;
}

function withPluginHeaders(resp, manifest) {
  const h = new Headers(resp.headers);
  h.set("X-Plugin-Id", manifest.plugin_id);
  h.set("X-Plugin-Version", manifest.version);
  h.set("X-Plugin-Deployed-At", manifest.deployed_at);
  h.set("X-Plugin-Schema-Hash", manifest.schema_hash);
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: h });
}

async function registerWithCore(env, selfOrigin) {
  const coreUrl = String(env?.CORE_ROUTER_URL || "").replace(/\/+$/, "");
  const token = String(env?.PLUGIN_REGISTER_TOKEN || "");
  if (!coreUrl || !token || token.startsWith("same-secret-")) {
    return { skipped: true, reason: "CORE_ROUTER_URL or PLUGIN_REGISTER_TOKEN not configured." };
  }
  const manifest = await buildManifest(env, selfOrigin);
  const resp = await fetch(coreUrl + "/registry/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ ...manifest, transport: "https", base_url: selfOrigin }),
  });
  const body = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, core_response: body };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    const manifest = await buildManifest(env, url.origin);

    if (!autoRegistered && env?.CORE_ROUTER_URL && env?.PLUGIN_REGISTER_TOKEN) {
      autoRegistered = true;
      if (ctx?.waitUntil) ctx.waitUntil(registerWithCore(env, url.origin).catch(() => {}));
    }

    if (pathname === "/.well-known/mcp-plugin.json" || pathname === "/qr/.well-known/mcp-plugin.json") {
      return withPluginHeaders(new Response(JSON.stringify(manifest, null, 2), {
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      }), manifest);
    }

    if (pathname === "/register" && request.method === "POST") {
      const res = await registerWithCore(env, url.origin);
      return withPluginHeaders(new Response(JSON.stringify(res, null, 2), {
        status: res.ok === false ? 502 : 200,
        headers: { "Content-Type": "application/json" },
      }), manifest);
    }

    const resp = await upstream.fetch(request, env, ctx);
    return withPluginHeaders(resp, manifest);
  },
};
