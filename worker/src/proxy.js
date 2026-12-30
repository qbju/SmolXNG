// Built-in Smolnet → HTTP proxy (enabled with USE_PROXY=1), ported from SmolProxy.
// URLs: /<scheme>/<host[:port]>/<path>?<query>   e.g. /gemini/geminiprotocol.net/
//       /?url=gemini://…   (form / bookmarklet)
import { smolFetch, parseGemtext, parseGopherMenu } from "@qbju/edge-smolnet";

const SCHEMES = ["gemini", "spartan", "gopher", "nex", "scroll", "text"];
const CACHE_TTL = 600;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** smol URL → proxy path; other schemes are left as they are. */
function px(u) {
  let url;
  try { url = new URL(u); } catch { return u; }
  const scheme = url.protocol.slice(0, -1);
  if (!SCHEMES.includes(scheme)) return u;
  const rest = u.slice(u.indexOf("//") + 2); // keep gopher selectors byte-exact
  return `/${scheme}/${rest}`;
}

/** Request path → smol URL. */
function smolUrl(req) {
  const u = new URL(req.url);
  if (u.searchParams.has("url")) {
    let t = u.searchParams.get("url").trim();
    if (!/^[a-z]+:\/\//i.test(t)) t = "gemini://" + t;
    return { redirect: px(t) };
  }
  const m = /^\/([a-z]+)\/(.+)$/.exec(u.pathname);
  if (!m || !SCHEMES.includes(m[1])) return null;
  // raw request line, so percent-escapes (gopher %09, gemini queries) pass through untouched
  const raw = req.url.slice(req.url.indexOf(u.host) + u.host.length);
  const q = raw.indexOf("?");
  const rest = (q >= 0 ? raw.slice(0, q) : raw).slice(m[1].length + 2);
  const rawQuery = (q >= 0 ? raw.slice(q + 1) : "").split("&").filter((p) => p && !/^_(input|raw)(=|$)/.test(p)).join("&");
  const input = u.searchParams.get("_input");
  const search = rawQuery ? "?" + rawQuery : "";
  let target = `${m[1]}://${rest}${search}`;
  if (input !== null) {
    if (m[1] === "gopher") target = `${m[1]}://${rest}%09${encodeURIComponent(input)}`;
    else target = `${m[1]}://${rest}?${encodeURIComponent(input).replace(/\+/g, "%2B")}`;
  }
  return { target, raw: u.searchParams.has("_raw") };
}
function page(title, body, target) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · SmolXNG Proxy</title><style>
:root{color-scheme:light dark;--fg:#1d1d1f;--bg:#fbfaf7;--mut:#6b6b6b;--acc:#2a6df4;--code:#f0eee8}
@media(prefers-color-scheme:dark){:root{--fg:#e9e7e2;--bg:#16171a;--mut:#9a9a9a;--acc:#7fa8ff;--code:#22242a}}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.6 ui-serif,Georgia,serif}
header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid #8883;padding:.5rem 1rem;display:flex;gap:.5rem;align-items:center;font:14px system-ui,sans-serif}
header a{color:var(--fg);font-weight:700;text-decoration:none}header form{flex:1;display:flex;gap:.4rem}
input[type=text],input[type=search]{flex:1;min-width:0;font:14px ui-monospace,monospace;padding:.4rem .5rem;border:1px solid #8886;border-radius:6px;background:transparent;color:inherit}
button{font:14px system-ui;padding:.4rem .8rem;border-radius:6px;border:0;background:var(--acc);color:#fff}
main{max-width:44rem;margin:0 auto;padding:1rem 1.2rem 4rem;overflow-wrap:anywhere}
h1,h2,h3{font-family:system-ui,sans-serif;line-height:1.25}a{color:var(--acc)}
pre,.g{overflow-wrap:normal;word-break:normal;white-space:pre;overflow-x:auto;tab-size:8;font-variant-ligatures:none;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"DejaVu Sans Mono",monospace}
pre{background:var(--code);padding:.8rem;border-radius:8px;font-size:13.5px;line-height:1.25}
.fit{cursor:zoom-in}.fit.zoom{cursor:zoom-out}
blockquote{margin:0;padding-left:1rem;border-left:3px solid #8886;color:var(--mut)}
.l{display:block}.l small{color:var(--mut);font-family:ui-monospace,monospace;margin-left:.3rem}
.g{font-size:14px;line-height:1.3}.g a{text-decoration:none}
.st{font:14px system-ui;color:var(--mut)}.ask{display:flex;gap:.4rem;margin:.5rem 0}
footer{font:12px system-ui;color:var(--mut);text-align:center;padding:2rem}
</style></head><body><header><a href="/">SmolXNG</a><form action="/"><input type="text" name="url" value="${esc(target ?? "")}" placeholder="gemini://… gopher://… text://…" aria-label="URL"><button>Go</button></form></header>
<main>${body}</main><script>
// shrink wide ASCII art to the screen; tap to toggle the original size
for(const el of document.querySelectorAll("pre,.g")){const fs=parseFloat(getComputedStyle(el).fontSize);
const fit=()=>{el.style.fontSize="";if(el.scrollWidth>el.clientWidth+1){const n=Math.max(6,fs*el.clientWidth/el.scrollWidth*.98);el.style.fontSize=n+"px";el.classList.add("fit");}};
fit();el.addEventListener("click",(e)=>{if(e.target.closest("a,input,button"))return;if(!el.classList.contains("fit"))return;el.classList.toggle("zoom");el.classList.contains("zoom")?el.style.fontSize="":fit();});}
</script><footer>Proxied with <a href="https://github.com/qbju/edge-smolnet">edge-smolnet</a> on Cloudflare Workers${target ? ` · <a href="${esc(target)}">${esc(target)}</a>` : ""}</footer></body></html>`;
}

function linkLabel(url, label) {
  const scheme = /^([a-z]+):/i.exec(url)?.[1] ?? "";
  const tag = scheme && !["http", "https"].includes(scheme) ? `<small>${esc(scheme)}</small>` : scheme ? `<small>↗</small>` : "";
  return `<a href="${esc(px(url))}">${esc(label || url)}</a>${tag}`;
}

function renderGemtext(text, base) {
  const out = [];
  for (const l of parseGemtext(text, base)) {
    switch (l.type) {
      case "heading": out.push(`<h${l.level}>${esc(l.text)}</h${l.level}>`); break;
      case "link": out.push(`<span class="l">⇒ ${linkLabel(l.url, l.label)}</span>`); break;
      case "prompt": out.push(`<form class="ask" action="${esc(px(l.url))}"><input type="search" name="_input" placeholder="${esc(l.label || "input")}"><button>Send</button></form>`); break;
      case "list": out.push(`<li>${esc(l.text)}</li>`); break;
      case "quote": out.push(`<blockquote>${esc(l.text)}</blockquote>`); break;
      case "pre": out.push(`<pre aria-label="${esc(l.alt)}">${esc(l.text)}</pre>`); break;
      default: out.push(l.text.trim() ? `<p>${esc(l.text)}</p>` : "");
    }
  }
  return out.join("\n").replace(/(<li>[\s\S]*?<\/li>)(?!\s*<li>)/g, "$1</ul>").replace(/(?<!<\/li>\s*)<li>/g, "<ul><li>");
}

function renderNex(text, base, attrs = false) {
  const rows = text.replace(/\r/g, "").split("\n").map((line) => {
    const m = /^=>\s*(\S+)(?:\s+(.*))?$/.exec(line);
    if (!m) return esc(line);
    let url;
    try { url = new URL(m[1], base).toString(); } catch { return esc(line); }
    // Text Protocol link lines: tokens with "=" are attributes (rel=license), the rest is the label
    let label = m[2] || "";
    if (attrs) label = label.split(/\s+/).filter((t) => t && !t.includes("=")).join(" ");
    return `=&gt; <a href="${esc(px(url))}">${esc(label || m[1])}</a>`;
  });
  return `<div class="g">${rows.join("\n")}</div>`;
}

function renderGopher(text, base) {
  const host = new URL(base).host;
  const rows = parseGopherMenu(text).map((it) => {
    if (it.type === "i" || !it.url) return esc(it.display);
    if (it.type === "7") return `<form class="ask" action="${esc(px(it.url))}"><input type="search" name="_input" placeholder="${esc(it.display)}"><button>Search</button></form>`;
    const icon = { 1: "📁", 0: "📄", 9: "📦", g: "🖼", I: "🖼", h: "🌐", s: "🔊" }[it.type] ?? "•";
    return `${icon} <a href="${esc(px(it.url))}">${esc(it.display)}</a>`;
  });
  return `<div class="g">${rows.join("\n")}</div>`;
}

function home() {
  const ex = ["gemini://geminiprotocol.net/", "gemini://tlgs.one/", "gemini://kennedy.gemi.dev/", "gopher://gopher.floodgap.com/", "spartan://mozz.us/", "nex://nightfall.city/", "scroll://auragem.ddns.net/", "text://txt.textprotocol.org/"];
  return page("Smolnet in your browser", `<h1>SmolProxy</h1><p>Read Gemini, Gopher, Spartan, Nex and Scroll from any browser. Paste an address above, or put the scheme in the path: <code>/gemini/host/path</code>.</p>
<h2>Try</h2>${ex.map((u) => `<span class="l">⇒ ${linkLabel(u, u)}</span>`).join("\n")}
<h2>MCP</h2><p>AI agents can read Smolnet too: add <code>https://smolproxy.i2p.workers.dev/mcp</code> as a remote MCP server (Streamable HTTP). Tools: <code>smol_fetch</code>, <code>smolnet_search</code>.</p>
<h2>Search</h2><span class="l">⇒ <a href="https://smolxng.i2p.workers.dev/">SmolXNG</a> metasearch across Smolnet engines</span>
<p class="st">Self-signed certificates are accepted (TOFU is the client's job); pages are cached for ${CACHE_TTL / 60} minutes.</p>`);
}

async function handle(req, ctx) {
  const u = new URL(req.url);
  if (u.pathname === "/" && !u.searchParams.has("url")) return new Response(home(), { headers: { "content-type": "text/html; charset=utf-8" } });
  if (u.pathname === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n");
  const r = smolUrl(req);
  if (!r) return new Response(page("Not found", `<h1>Not found</h1><p>Use <code>/gemini/host/path</code> or the box above.</p>`), { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
  if (r.redirect) return Response.redirect(new URL(r.redirect, req.url).toString(), 302);

  const cache = caches.default;
  const key = new Request(new URL(u.pathname + u.search, "https://smolxng-proxy.cache/v1/").toString());
  const hit = await cache.match(key);
  if (hit) return hit;

  let res;
  try {
    res = await smolFetch(r.target, { timeout: 15000, connectTimeout: 6000, maxBytes: 8 << 20 });
  } catch (e) {
    return new Response(page("Error", `<h1>Couldn't load it</h1><p class="st">${esc(r.target)}</p><pre>${esc(e?.message ?? e)}</pre>`, r.target), { status: 502, headers: { "content-type": "text/html; charset=utf-8" } });
  }
  const finalUrl = res.url || r.target;
  const st = res.status;
  let out;
  const html = (title, body, status = 200) => new Response(page(title, body, finalUrl), { status, headers: { "content-type": "text/html; charset=utf-8" } });

  if (st[0] === "1") {
    const sensitive = st === "11";
    out = html("Input", `<h1>${esc(res.meta || "Input")}</h1><form class="ask" action="${esc(px(finalUrl.replace(/\?.*$/, "")))}"><input type="${sensitive ? "password" : "search"}" name="_input" autofocus><button>Send</button></form>`);
  } else if (st[0] === "3") {
    out = Response.redirect(new URL(px(new URL(res.meta, finalUrl).toString()), req.url).toString(), 302);
  } else if (st[0] === "6") {
    out = html("Certificate required", `<h1>This page needs a client certificate</h1><p>${esc(res.meta)}</p><p class="st">A shared proxy can't hold your identity. Use a native client for this one.</p>`, 403);
  } else if (!res.ok) {
    out = html(`Error ${st}`, `<h1>${esc(st)} ${esc(res.meta)}</h1>`, st[0] === "5" || st === "40" ? 404 : 502);
  } else {
    const mime = (res.mimeType || "application/octet-stream").toLowerCase();
    if (r.raw) out = new Response(res.body, { headers: { "content-type": mime } });
    else if (mime === "text/nex" || (res.protocol === "text" && mime === "text/plain")) {
      out = html(finalUrl, renderNex(res.text(), finalUrl, res.protocol === "text"));
    } else if (mime.startsWith("text/gemini") || mime.startsWith("text/scrollmenu")) {
      const text = res.text();
      const title = /^#\s*(.+)$/m.exec(text)?.[1] ?? finalUrl;
      out = html(title, renderGemtext(text, finalUrl));
    } else if (mime.startsWith("text/gophermap") || mime === "application/gopher-menu") {
      out = html(finalUrl, renderGopher(res.text(), finalUrl));
    } else if (mime.startsWith("text/")) {
      out = html(finalUrl, `<pre>${esc(res.text())}</pre>`);
    } else {
      out = new Response(res.body, { headers: { "content-type": mime, "content-disposition": "inline", "x-content-type-options": "nosniff", "content-security-policy": "sandbox" } });
    }
  }
  if (out.status === 200) {
    out = new Response(out.body, out);
    out.headers.set("cache-control", `public, max-age=${CACHE_TTL}`);
    ctx.waitUntil(cache.put(key, out.clone()));
  }
  return out;
}

// ---------- MCP (Streamable HTTP, JSON responses) ----------
const MCP_TOOLS = [
  {
    name: "smol_fetch",
    description:
      "Fetch a Smolnet page (gemini://, gopher://, spartan://, nex://, scroll://, text://) and return it as text. text:// uses plain TCP on port 1961 and TLS on 1965. Gemtext keeps its markup (=> links). Gopher menus come back as one line per item with its URL. For Gemini/Spartan input prompts and Gopher search (type 7), pass `input`.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Smolnet URL, e.g. gemini://geminiprotocol.net/" },
        input: { type: "string", description: "Query/input text for search endpoints or input prompts" },
      },
      required: ["url"],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "smolnet_search",
    description: "Search Gemini, Gopher and Spartan with SmolXNG (Kennedy, TLGS, Gemseek, braigetori, Alvus, AuraSearch, Truck Guy, Veronica-2, Quarry, Spartan Atlas) and return merged, ranked results as gemtext links.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, engines: { type: "string", description: "Optional comma-separated engine ids, e.g. kennedy,tlgs,quarry (default: all)" }, limit: { type: "number", description: "Max results (default 30)" } }, required: ["query"] },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

function withInput(url, input) {
  if (input == null || input === "") return url;
  if (url.startsWith("gopher://")) return `${url}%09${encodeURIComponent(input)}`;
  return `${url.replace(/\?.*$/, "")}?${encodeURIComponent(input)}`;
}

async function mcpFetch(url, input) {
  if (!/^(gemini|gopher|spartan|nex|scroll|text):\/\//i.test(url)) throw new Error("url must start with gemini://, gopher://, spartan://, nex://, scroll:// or text://");
  const target = withInput(url, input);
  const res = await smolFetch(target, { timeout: 15000, connectTimeout: 6000, maxBytes: 4 << 20 });
  const head = `URL: ${res.url || target}\nStatus: ${res.status || "(none)"} ${res.meta}\n`;
  if (res.status[0] === "1") return [{ type: "text", text: `${head}\nThis page asks for input: "${res.meta}". Call smol_fetch again with \`input\`.` }];
  if (res.status && !res.ok) return [{ type: "text", text: head }];
  const mime = (res.mimeType || "application/octet-stream").toLowerCase();
  if (mime.startsWith("text/gophermap") || mime === "application/gopher-menu") {
    const lines = parseGopherMenu(res.text()).map((it) => (it.type === "i" || !it.url ? it.display : `[${it.type}] ${it.display} <${it.url}>`));
    return [{ type: "text", text: `${head}MIME: ${mime}\n\n${lines.join("\n")}` }];
  }
  if (mime.startsWith("text/")) {
    let text = res.text();
    if (text.length > 200000) text = text.slice(0, 200000) + "\n…(truncated)";
    return [{ type: "text", text: `${head}MIME: ${mime}\n\n${text}` }];
  }
  if (mime.startsWith("image/") && res.body.length <= 1 << 20) {
    let bin = "";
    for (let i = 0; i < res.body.length; i += 0x8000) bin += String.fromCharCode(...res.body.subarray(i, i + 0x8000));
    return [{ type: "text", text: head }, { type: "image", data: btoa(bin), mimeType: mime.split(";")[0] }];
  }
  return [{ type: "text", text: `${head}MIME: ${mime}\nBinary content, ${res.body.length} bytes (not returned).` }];
}

// SmolXNG's own metasearch, injected by worker.js (avoids a circular import)
let metaSearch = null;
export function setSearch(fn) { metaSearch = fn; }

async function mcpSearch(a, ctx) {
  const q = String(a.query || "").trim();
  if (!q) throw new Error("query is required");
  if (!metaSearch) return mcpFetch("gemini://tlgs.one/search", q);
  const sel = new Set(String(a.engines || "").split(",").map((s) => s.trim()).filter(Boolean));
  const r = await metaSearch(q, sel, ctx);
  const n = Math.max(1, Math.min(100, Number(a.limit) || 30));
  const lines = r.results.slice(0, n).flatMap((x, i) => [`=> ${x.url} ${i + 1}. ${x.title}`, `${x.engines.join(" · ")}${x.snippet ? " — " + x.snippet : ""}`, ""]);
  const st = r.engines.map((e) => `${e.name}: ${e.err ? "error (" + e.err.slice(0, 60) + ")" : e.count}`).join(", ");
  return [{ type: "text", text: `# SmolXNG: ${q}\n${r.results.length} results (showing ${Math.min(n, r.results.length)}). Engines: ${st}\n\n${lines.join("\n")}` }];
}

async function mcpCall(msg, ctx) {
  const { method, params = {} } = msg;
  switch (method) {
    case "initialize":
      return {
        protocolVersion: params.protocolVersion || "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "smolxng", title: "SmolXNG (Smolnet)", version: "0.1.0" },
        instructions: "Read Gemini, Gopher, Spartan, Nex and Scroll pages. Use smolnet_search (SmolXNG metasearch) to find pages, then smol_fetch to read them and follow their links.",
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools: MCP_TOOLS };
    case "tools/call": {
      const a = params.arguments || {};
      try {
        if (params.name === "smol_fetch") return { content: await mcpFetch(String(a.url || ""), a.input) };
        if (params.name === "smolnet_search") return { content: await mcpSearch(a, ctx) };
        throw Object.assign(new Error(`unknown tool ${params.name}`), { rpc: -32602 });
      } catch (e) {
        if (e.rpc) throw e;
        return { content: [{ type: "text", text: `Error: ${e?.message ?? e}` }], isError: true };
      }
    }
    default:
      throw Object.assign(new Error(`method not found: ${method}`), { rpc: -32601 });
  }
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS, DELETE",
  "access-control-allow-headers": "content-type, accept, mcp-session-id, mcp-protocol-version, authorization",
  "access-control-expose-headers": "mcp-session-id",
};

async function handleMcp(req, ctx) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return new Response("SmolXNG MCP endpoint: POST JSON-RPC here (Streamable HTTP).", { status: 405, headers: { ...CORS, allow: "POST" } });
  let body;
  try { body = await req.json(); } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, { status: 400, headers: CORS });
  }
  const batch = Array.isArray(body);
  const out = [];
  for (const m of batch ? body : [body]) {
    if (m.id === undefined || m.id === null) continue; // notification
    try { out.push({ jsonrpc: "2.0", id: m.id, result: await mcpCall(m, ctx) }); }
    catch (e) { out.push({ jsonrpc: "2.0", id: m.id, error: { code: e.rpc ?? -32603, message: e.message } }); }
  }
  if (!out.length) return new Response(null, { status: 202, headers: CORS });
  return Response.json(batch ? out : out[0], { headers: CORS });
}

/** Paths the proxy answers: /<scheme>/…, /?url=…, /mcp. */
export function isProxyRequest(u) {
  if (u.pathname === "/mcp") return true;
  if (u.pathname === "/" && u.searchParams.has("url")) return true;
  const m = /^\/([a-z]+)\//.exec(u.pathname);
  return !!m && SCHEMES.includes(m[1]);
}

/** smol URL → this Worker's proxy path, or "" for schemes it can't proxy. */
export function proxyPath(u) {
  const p = px(u);
  return p.startsWith("/") ? p : "";
}

export async function proxyFetch(req, ctx) {
  if (new URL(req.url).pathname === "/mcp") return handleMcp(req, ctx);
  try {
    return await handle(req, ctx);
  } catch (e) {
    return new Response(page("Error", `<pre>${esc(e?.stack ?? e)}</pre>`), { status: 500, headers: { "content-type": "text/html; charset=utf-8" } });
  }
}
