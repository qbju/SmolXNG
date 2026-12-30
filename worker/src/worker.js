// SmolXNG — Smolnet metasearch on Cloudflare Workers, built on @qbju/edge-smolnet.
import { gemini, spartan, gopher, parseGemtext, parseGopherMenu } from "@qbju/edge-smolnet";
import { isProxyRequest, proxyFetch, proxyPath, setSearch } from "./proxy.js";

const TIMEOUT = 12000;
const O = { timeout: TIMEOUT, connectTimeout: 5000 };
const SMOL = new Set(["gemini:", "spartan:", "gopher:", "gophers:", "nex:", "finger:", "scroll:", "guppy:", "scorpion:", "text:"]);
// lines under a result that are its URL or index bookkeeping, not page text (Gemseek, braigetori, Alvus)
const reSkipLine = /^([a-z]+:\/\/\S+|[\w.-]+(:\d+)?(\/\S*)?|.*· (Checked|capsule home|changed) .*|[a-z]{2,3} · Checked .*)$/;
const reExcerpt = /^(Excerpt:|>|.*· match [▰▱]+(\s*\.\.\.)?)\s*/;
const reNum = /^\d+\.\s+/, reMeta = /\s*\((text|image|application|audio|video)\/[^)]*\)\s*$/, reMeta2 = /•.*\d.*(Lines|KB|MB|B)\b/;

function cutBody(body, start, end) {
  if (start) { const i = body.indexOf(start); if (i >= 0) body = body.slice(i + start.length); }
  if (end) { const i = body.indexOf(end); if (i >= 0) body = body.slice(0, i); }
  return body;
}

/** Turns a search engine's gemtext result page into results: off-site links + the text under them. */
function extract(text, base, skip) {
  const host = new URL(base).hostname;
  const out = []; let cur = null;
  const flush = () => { if (cur) { cur.snippet = cur.snippet.trim(); out.push(cur); cur = null; } };
  for (const l of parseGemtext(text, base)) {
    if (l.type === "link" || l.type === "prompt") {
      let u; try { u = new URL(l.url); } catch { continue; }
      if (u.hostname === host || (skip && skip.test(u.hostname))) { flush(); continue; }
      if (l.type === "prompt" || !SMOL.has(u.protocol) || /Archived|More Info/.test(l.label)) continue;
      flush();
      cur = { url: l.url, title: l.label.replace(reNum, "").replace(reMeta, "") || l.url, snippet: "" };
    } else if (l.type === "heading") flush();
    else if (cur && (l.type === "text" || l.type === "quote")) {
      const t = l.text.trim();
      if (!t || t.startsWith("---") || reMeta2.test(t) || reSkipLine.test(t)) continue;
      if (cur.snippet.length < 300) cur.snippet += " " + t.replace(reExcerpt, "").replace(/[«»\[\]]/g, "");
    }
  }
  flush();
  return out;
}

async function body(res) {
  if (!res.ok) throw new Error(`status ${res.status} ${res.meta}`.trim());
  return res.text();
}

const gem = (id, name, proto, home, tmpl, start, end, skip) => ({ id, name, proto, home, search: async (q) => {
  const u = tmpl.replace("%s", encodeURIComponent(q));
  return extract(cutBody(await body(await gemini(u, O)), start, end), u, skip);
}});

const spa = (id, name, home, url, start, end) => ({ id, name, proto: "Spartan", home, search: async (q) =>
  extract(cutBody(await body(await spartan(url, { ...O, data: q })), start, end), url) });

/** A Gopher type-7 search: link items off the engine's host. A title that is only a path takes the info line above it; "| ..." info lines below become the snippet. */
const goph = (id, name, home, url, skipSel) => ({ id, name, proto: "Gopher", home, search: async (q) => {
  const res = await gopher(url, { ...O, query: q });
  const host = new URL(url).hostname;
  const out = []; let prev = "", cur = null;
  for (const i of parseGopherMenu(res.text())) {
    const d = i.display.split(/\s+/).join(" ").trim();
    if (i.type === "i") {
      if (cur && /^\|/.test(d)) { if (cur.snippet.length < 300) cur.snippet += " " + d.replace(/^\|\s*/, "").replace(/[«»]/g, ""); }
      else if (d && !/^[_=\-\s\[\]]+$/.test(d)) prev = d;
      continue;
    }
    if (!i.url || (skipSel ? skipSel(i) : i.host === host)) { prev = ""; continue; }
    const pathy = /^[\w.-]+(:\d+)?\/\S*$/.test(d);
    cur = { url: i.url, title: (pathy && prev ? prev : d) || i.url, snippet: "" };
    out.push(cur); prev = "";
  }
  for (const r of out) r.snippet = r.snippet.trim();
  return out.slice(0, 30);
}});

export const ENGINES = [
  gem("kennedy", "Kennedy", "Gemini", "gemini://kennedy.gemi.dev/", "gemini://kennedy.gemi.dev/search?%s"),
  gem("tlgs", "TLGS", "Gemini", "gemini://tlgs.one/", "gemini://tlgs.one/search?%s"),
  gem("gemseek", "Gemseek", "Gemini", "gemini://gemseek.org/", "gemini://gemseek.org/search?%s"),
  gem("braigetori", "braigetori", "Gemini", "gemini://braigetori.org/", "gemini://braigetori.org/search?%s"),
  gem("alvus", "Alvus", "Gemini", "gemini://alvus.nl/cgi", "gemini://alvus.nl/cgi/?%s", "", "", /(^|\.)alvus\.nl$/),
  gem("aura", "AuraSearch", "Gemini/Spartan/Nex/Scroll", "gemini://aurasearch.ddns.net/", "gemini://aurasearch.ddns.net/s/?%s"),
  gem("truck", "Truck Guy", "Gemini", "gemini://search.gemini.truckguy.pro/", "gemini://search.gemini.truckguy.pro/search?%s", "\n---", "\n---"),
  goph("veronica", "Veronica-2", "gopher://gopher.floodgap.com/1/v2", "gopher://gopher.floodgap.com/7/v2/vs", (i) => i.host === "gopher.floodgap.com" && (i.selector.startsWith("/v2") || i.selector === "/")),
  goph("quarry", "Quarry", "gopher://gopher.icu/1/quarry", "gopher://gopher.icu/7/quarry"),
  goph("truck-gopher", "Truck Guy Gopher", "gopher://gopher.truckguy.pro/1/", "gopher://gopher.truckguy.pro/7/search.cgi"),
  spa("truck-spartan", "Truck Guy Spartan", "spartan://search.spartan.truckguy.pro/", "spartan://search.spartan.truckguy.pro/q", "\n---", "\n---"),
  spa("atlas", "Spartan Atlas", "spartan://l3.f5.si:37130/", "spartan://l3.f5.si:37130/search"),
];

const enc = (q) => encodeURIComponent(q);
setSearch((q, sel, ctx) => search(q, sel, ctx));

async function runEngine(e, q, ctx) {
  const key = new Request(`https://cache.smolxng/v2/${e.id}?q=${enc(q)}`);
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const t = Date.now();
  let res;
  try {
    res = { results: await e.search(q), ms: Date.now() - t };
  } catch (err) {
    res = { results: [], ms: Date.now() - t, err: String(err.message || err) };
  }
  const ttl = res.err ? 60 : 900;
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(res), { headers: { "Cache-Control": `max-age=${ttl}` } })));
  return res;
}

function normURL(s) {
  try {
    const u = new URL(s);
    const def = { "gemini:": "1965", "gopher:": "70", "spartan:": "300" }[u.protocol];
    let host = u.hostname.toLowerCase() + (u.port && u.port !== def ? ":" + u.port : "");
    return `${u.protocol}//${host}${u.pathname || "/"}${u.search}`;
  } catch { return s; }
}

export async function search(q, sel, ctx) {
  const es = ENGINES.filter((e) => !sel.size || sel.has(e.id));
  const outs = await Promise.all(es.map((e) => runEngine(e, q, ctx)));
  const merged = new Map();
  const status = [];
  es.forEach((e, i) => {
    const o = outs[i];
    status.push({ id: e.id, name: e.name, count: o.results.length, ms: o.ms, err: o.err || "" });
    const seen = new Set(); let rank = 0;
    for (const r of o.results) {
      const k = normURL(r.url);
      if (seen.has(k)) continue;
      seen.add(k); rank++;
      let m = merged.get(k);
      if (!m) { m = { url: r.url, title: r.title, snippet: r.snippet, engines: [], score: 0 }; merged.set(k, m); }
      if (r.snippet.length > m.snippet.length) m.snippet = r.snippet;
      m.engines.push(e.name);
      m.score += 60 / (60 + rank);
    }
  });
  const results = [...merged.values()].sort((a, b) => b.score - a.score);
  return { query: q, results, engines: status, at: new Date().toISOString() };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function proxy(s, local) {
  if (local) return proxyPath(s);
  try { const u = new URL(s); if (["gemini:", "gopher:", "spartan:", "finger:"].includes(u.protocol)) return `https://portal.mozz.us/${u.protocol.slice(0, -1)}/${s.slice(u.protocol.length + 2)}`; } catch {}
  return "";
}

function html(q, sel, a, local) {
  const boxes = ENGINES.map((e) => `<label><input type="checkbox" name="e" value="${e.id}"${!sel.size || sel.has(e.id) ? " checked" : ""}> ${esc(e.name)} <small>(${esc(e.proto)})</small></label>`).join("");
  let body = "";
  if (a) {
    body += `<div class="m">${a.results.length} 件</div>`;
    for (const r of a.results.slice(0, 200)) {
      const p = proxy(r.url, local);
      body += `<div class="r"><span class="sch">${esc(r.url.split(":")[0])}</span><a class="t" href="${esc(r.url)}">${esc(r.title)}</a><div class="u">${esc(r.url)}</div>${r.snippet ? `<div class="s">${esc(r.snippet)}</div>` : ""}<div class="m">${esc(r.engines.join(" · "))}${p ? ` · <a href="${esc(p)}" rel="nofollow">Webで開く</a>` : ""}</div></div>`;
    }
    body += `<table>${a.engines.map((s) => `<tr><td>${esc(s.name)}</td>${s.err ? `<td class="err">✕ ${esc(s.err)}</td>` : `<td>${s.count}件</td><td>${s.ms}ms</td>`}</tr>`).join("")}</table>`;
  }
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${q ? esc(q) + " - " : ""}SmolXNG</title><link rel="search" type="application/opensearchdescription+xml" title="SmolXNG" href="/opensearch.xml">
<style>
:root{--bg:#0f1115;--fg:#e6e6e6;--mut:#8a93a3;--ac:#7fd1b9;--ln:#9cc4ff;--card:#171a21}
@media(prefers-color-scheme:light){:root{--bg:#fafaf7;--fg:#1d1d1d;--mut:#666;--ac:#1a7f64;--ln:#1a4fb3;--card:#fff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace}
main{max-width:760px;margin:auto;padding:16px}h1{font-size:28px;margin:24px 0 4px;letter-spacing:.04em}h1 a{color:var(--fg);text-decoration:none}h1 span{color:var(--ac)}
.sub{color:var(--mut);font-size:13px;margin-bottom:14px}form .row{display:flex;gap:8px}
input[type=search]{flex:1;min-width:0;padding:10px 12px;font:inherit;background:var(--card);color:var(--fg);border:1px solid #8884;border-radius:8px}
button{padding:10px 16px;font:inherit;background:var(--ac);color:#000;border:0;border-radius:8px;cursor:pointer}
details{margin:8px 0;color:var(--mut);font-size:13px}label{display:inline-block;margin:2px 10px 2px 0}
.r{background:var(--card);border-radius:10px;padding:12px 14px;margin:10px 0}.r a.t{color:var(--ln);font-size:16px;text-decoration:none;word-break:break-word}
.u{color:var(--ac);font-size:12px;word-break:break-all}.s{margin:4px 0;font-size:13.5px;word-break:break-word}.m{color:var(--mut);font-size:12px}.m a{color:var(--mut)}
.sch{display:inline-block;font-size:11px;padding:0 6px;border-radius:4px;background:#7fd1b933;color:var(--ac);margin-right:6px}
table{font-size:12px;color:var(--mut);border-collapse:collapse;margin-top:18px}td{padding:2px 10px 2px 0}.err{color:#e88}footer{color:var(--mut);font-size:12px;margin:30px 0}footer a{color:inherit}
</style></head><body><main><h1><a href="/">Smol<span>XNG</span></a></h1>
<div class="sub">Smolnet metasearch — Gemini · Gopher · Spartan · Nex · Scroll</div>
<form action="/" method="get"><div class="row"><input type="search" name="q" value="${esc(q)}" placeholder="search smolnet…" autofocus><button>検索</button></div>
<details><summary>エンジン</summary>${boxes}</details></form>${body}
<footer>SmolXNG · powered by <a href="https://github.com/qbju/edge-smolnet">edge-smolnet</a> · 各エンジンの結果を15分キャッシュ · <a href="/search.json?q=gemini">JSON API</a></footer></main></body></html>`;
}

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    const local = env?.USE_PROXY === "1";
    if (local && isProxyRequest(u)) return proxyFetch(req, ctx);
    const q = (u.searchParams.get("q") || "").trim().slice(0, 200);
    const sel = new Set(u.searchParams.getAll("e").flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean));
    if (u.pathname === "/search.json") {
      const h = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" };
      if (!q) return new Response(JSON.stringify({ engines: ENGINES.map(({ id, name, proto, home }) => ({ id, name, proto, home })) }), { headers: h });
      return new Response(JSON.stringify(await search(q, sel, ctx)), { headers: h });
    }
    if (u.pathname === "/opensearch.xml") {
      return new Response(`<?xml version="1.0"?><OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><ShortName>SmolXNG</ShortName><Description>Smolnet metasearch</Description><InputEncoding>UTF-8</InputEncoding><Url type="text/html" template="${u.origin}/?q={searchTerms}"/></OpenSearchDescription>`, { headers: { "Content-Type": "application/opensearchdescription+xml" } });
    }
    if (u.pathname !== "/") return new Response("not found", { status: 404 });
    const a = q ? await search(q, sel, ctx) : null;
    return new Response(html(q, sel, a, local), { headers: { "Content-Type": "text/html; charset=utf-8" } });
  },
};
