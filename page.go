package main

const page = `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{if .Q}}{{.Q}} - {{end}}SmolXNG</title>
<link rel="search" type="application/opensearchdescription+xml" title="SmolXNG" href="/opensearch.xml">
<style>
:root{--bg:#0f1115;--fg:#e6e6e6;--mut:#8a93a3;--ac:#7fd1b9;--ln:#9cc4ff;--card:#171a21}
@media(prefers-color-scheme:light){:root{--bg:#fafaf7;--fg:#1d1d1d;--mut:#666;--ac:#1a7f64;--ln:#1a4fb3;--card:#fff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace}
main{max-width:760px;margin:auto;padding:16px}
h1{font-size:28px;margin:24px 0 4px;letter-spacing:.04em}h1 a{color:var(--fg);text-decoration:none}h1 span{color:var(--ac)}
.sub{color:var(--mut);font-size:13px;margin-bottom:14px}
form .row{display:flex;gap:8px}input[type=search]{flex:1;padding:10px 12px;font:inherit;background:var(--card);color:var(--fg);border:1px solid #3334;border-radius:8px}
button{padding:10px 16px;font:inherit;background:var(--ac);color:#000;border:0;border-radius:8px;cursor:pointer}
details{margin:8px 0;color:var(--mut);font-size:13px}label{display:inline-block;margin:2px 10px 2px 0}
.r{background:var(--card);border-radius:10px;padding:12px 14px;margin:10px 0}
.r a.t{color:var(--ln);font-size:16px;text-decoration:none;word-break:break-word}.u{color:var(--ac);font-size:12px;word-break:break-all}
.s{margin:4px 0;font-size:13.5px}.m{color:var(--mut);font-size:12px}.m a{color:var(--mut)}
.sch{display:inline-block;font-size:11px;padding:0 6px;border-radius:4px;background:#7fd1b933;color:var(--ac);margin-right:6px}
table{font-size:12px;color:var(--mut);border-collapse:collapse;margin-top:18px}td{padding:2px 10px 2px 0}.err{color:#e88}
footer{color:var(--mut);font-size:12px;margin:30px 0}
</style></head><body><main>
<h1><a href="/">Smol<span>XNG</span></a></h1>
<div class="sub">Smolnet metasearch — Gemini · Gopher · Spartan · Nex · Scroll</div>
<form action="/" method="get"><div class="row"><input type="search" name="q" value="{{.Q}}" placeholder="search smolnet…" autofocus><button>検索</button></div>
<details><summary>エンジン</summary>{{$s:=.Sel}}{{range .Engines}}<label><input type="checkbox" name="e" value="{{.ID}}" {{if on $s .ID}}checked{{end}}> {{.Name}} <small>({{.Proto}})</small></label>{{end}}</details></form>
{{with .A}}
<div class="m">{{len .Results}} 件</div>
{{range .Results}}<div class="r"><span class="sch">{{scheme .URL}}</span><a class="t" href="{{.URL}}">{{.Title}}</a>
<div class="u">{{.URL}}</div>{{if .Snippet}}<div class="s">{{.Snippet}}</div>{{end}}
<div class="m">{{join .Engines}}{{with proxy .URL}} · <a href="{{.}}" rel="nofollow">Webで開く</a>{{end}}</div></div>{{end}}
<table>{{range .Status}}<tr><td>{{.Name}}</td>{{if .Err}}<td class="err">✕ {{.Err}}</td>{{else}}<td>{{.Count}}件</td><td>{{.Ms}}ms</td>{{end}}</tr>{{end}}</table>
{{end}}
<footer>SmolXNG · 結果は各エンジンから取得し15分キャッシュ · <a href="/search.json?q=gemini" style="color:inherit">JSON API</a></footer>
</main></body></html>`
