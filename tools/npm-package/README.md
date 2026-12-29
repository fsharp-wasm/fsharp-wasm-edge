# @fsharp-wasm/edge

The host that runs a WebAssembly GC module (compiled by [fsharp-wasm](https://github.com/fsharp-wasm/fsharp-wasm), built on `FSharp.Wasm.Server` of
[fsharp-wasm-backend](https://github.com/fsharp-wasm/fsharp-wasm-backend)) as an HTTP handler, on any platform that speaks web-standard `Request` and `Response`.

```js
import { createServer } from "@fsharp-wasm/edge/server";
import { serveNode } from "@fsharp-wasm/edge/node";

const server = createServer({ module, hostName: "node", store });   // module: a WebAssembly.Module or its bytes
serveNode((request) => server.fetch(request), 8787);
```

| import | what it is |
|---|---|
| `@fsharp-wasm/edge/server` | the core: loads the module, answers one request at a time, serves static assets |
| `@fsharp-wasm/edge/stores` | the key-value stores a module's state is kept in (memory, files, Upstash, versioned) |
| `@fsharp-wasm/edge/node` | a Node HTTP server around a handler |
| `@fsharp-wasm/edge/shared` | the host for platforms whose instances share state |
| `@fsharp-wasm/edge/assets` | the helpers for static assets |

The adapters of the platforms (Cloudflare, Vercel, Netlify, Deno, Bun) are in the repository, not in this package: they are built per platform by `build/package.mjs`.
Apache-2.0. Source and tests: https://github.com/fsharp-wasm/fsharp-wasm-edge
