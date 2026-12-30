# SmolXNG

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/qbju/SmolXNG/tree/main/worker)

Smolnet metasearch, SearXNG-style. Live: https://smolxng.i2p.workers.dev/

Engines: Kennedy, TLGS, Gemseek, braigetori, Alvus, AuraSearch, Truck Guy (Gemini / Gopher / Spartan), Veronica-2 and Quarry (Gopher), Spartan Atlas. (geminispace.info and Gemplex were dropped from the Worker: both unreachable as of 2026-12-30.)
Results are merged by URL and ranked with reciprocal-rank fusion; each engine's results are cached 15 minutes.

- `worker/` — Cloudflare Worker (the deployed version), built on [@qbju/edge-smolnet](https://github.com/qbju/edge-smolnet)
  (userland TLS for self-signed Gemini certs, plain `cloudflare:sockets` for Gopher/Spartan/Nex/Text).
- Go version (`*.go`) — the original engine set as a single binary with an HTTP UI and a Gemini frontend (`-gemini [::]:1965`).
  `contrib/smolxng.service` is an example systemd unit.

API: `GET /search.json?q=…&e=kennedy,tlgs` · OpenSearch: `/opensearch.xml`

## Worker

```sh
cd worker
npm install
npm run build          # esbuild → dist/worker.js
npx wrangler deploy    # or upload dist/worker.js as the main module
```

The Deploy to Cloudflare button above copies `worker/` into your GitHub account and deploys it with Workers Builds;
set `USE_PROXY` on the setup page.

### `USE_PROXY`

| value | behaviour |
| --- | --- |
| `1` | The Worker also serves a Smolnet → HTTP proxy, and "Webで開く" links point to it. |
| anything else (default) | No proxy routes; "Webで開く" links go to portal.mozz.us. |

With `USE_PROXY=1` these routes are added:

- `/<scheme>/<host[:port]>/<path>?<query>` — gemini, spartan, gopher, nex, scroll, text. `_input=` answers input prompts
  (Gemini 1x, Spartan `=:`, Gopher type 7); `_raw` returns the bytes as-is. Pages are cached 10 minutes.
- `/?url=gemini://…` — redirects to the proxy path.
- `POST /mcp` — remote MCP server (Streamable HTTP) with `smol_fetch` and `smolnet_search`.

## License

MIT. See `LICENSE`.
