# Changelog

All notable changes to this repository are documented here (newest first).

## [Unreleased]

### Added
- **A module can use a secret without seeing it** (2027-01-02, fsharp-wasm-core#57): `sendSecret` (the host fills a header from a sealed value, for the origin its name carries, over https; a failure says
  nothing of the value), `secretSign` and `secretVerify` (HMAC-SHA-256 with a sealed key). A name that starts with `use:` does not open with `secretOpen`. `tests/host/secrets.mjs` (8), one check more in
  `outbound.mjs`, the probe has 24 checks, identical on the 8 targets.
- **A module can have secrets sealed** (2027-01-02, fsharp-wasm-core#57): the imports `secretSeal` and `secretOpen` (`host/runtime/secrets.js`: AES-256-GCM of Web Crypto, bound to a name; the format of
  `FSharp.Wasm.Secrets`), answered through `resume`. The keys are the platform secret `FW_SECRET_KEYS`, which every adapter passes; without it both calls are refused. `tests/host/secrets.mjs` (5), and
  the probe has 19 checks, identical on the 8 targets. No deployment has the secret yet.
- **A module can have a signature checked** (2026-12-29, fsharp-wasm-auth#1): the import `verify` (RS256, ES256; a public key as a JWK), done by the platform's Web Crypto and answered through `resume`.
  `tests/platforms/probe.mjs` has 15 checks now, the published examples of RFC 7515 among them.
- **A module can call out, and has random bytes** (2026-12-29, fsharp-wasm-backend#16): the imports `send`, `netStatus`, `netBody` and `randomHex`. The host sends once the call has returned and brings the
  answer back through the module's `resume` export; other requests run meanwhile. `createServer({ outbound, timeout })`; 16 requests an exchange, 10 s and 1 MiB each, no redirect followed.
  `fixtures/Probe.wasm` (`demos/probe` of the backend), `tests/platforms/probe.mjs` (10 checks on each of the 8 targets, identical answers) and `tests/host/outbound.mjs` (6). A module that imports
  none of them runs as before.
- **Blobs** (2026-12-28): what is too large for a module's state is kept beside it. A module answers `x-blob: put <key>` or `x-blob: get <key>` and the host stores the request's body or answers with what it
  stored; `createServer({ …, blobs })` with `memoryBlobs`, `fileBlobs` or `durableObjectBlobs` of `stores.js`. A Durable Object's start no longer lists what is a blob. First user: the documents of fsharp-wasm-teach.
- **`serveNode(handle, port)`** (`host/runtime/node.js`): node's http server in front of a web-standard handler, with a limit on the body (413). The Node adapter uses it, and applications that run
  their own host (fsharp-wasm-logistic: one module per tenant) do not copy it (2026-12-24: persistence checks and the 29 platform checks of `node`, on Node 22).
- **The canvas client is served below `/canvas/` on every platform** (`fixtures/canvas`, `fixtures/GhostTodoCanvas.provenance.json`): the second client of the Ghost Todo, written in F# with the widgets of
  fsharp-wasm-graphics and compiled to WebAssembly GC (197 KB, with its page and the runtime it loads), built by `bash build/build.sh --module canvas` in fsharp-wasm-backend. The page of the first client links to it, and
  both are clients of one server: what one does, the other shows (checked in a browser in the backend's CI). The host core serves binary assets (`{ type, base64 }`, decoded once) and redirects
  (`/canvas` to `canvas/`, relative, so that it holds below a base path); `build/assets.mjs` takes the fixture into `host/runtime/assets.js`; `tools/fixture.mjs set-canvas` records it with the revisions of the source,
  the compiler, the base library, the widgets and the runtime, and `check` refuses a canvas module that imports the server's host binding. The matrix has three checks more: **29 checks, identical on all 8 platforms** (measured
  2026-11-22: Node, Bun, Deno, Netlify edge function, workerd through Miniflare, the Vercel Edge sandbox, the Vercel and Netlify function handlers).
- **A benchmark** (`bench/`): the Ghost Todo module against hand-written JavaScript and Hono, three implementations that answer 18 requests identically (checked before anything is timed), on Node, Bun and workerd, six scenarios
  (a poll, the state, a toggle, add and remove; 100 and 5 000 todos), and the size that is shipped. On 2026-11-22, locally and in-process: close on a poll (1.7 to 2.4 times on Node and workerd), 14 to 24 times slower on Node
  wherever the answer or the persisted snapshot is long; a profile puts 42.5 % of that in the Exports string ABI's one call per character (`docs/STATUS.md` of fsharp-wasm has it as a known gap). Not measured: a network, a platform
  of a provider, the JS String Builtins ABI. `hono` is a new development dependency.
- **The host moved here from fsharp-wasm-backend**: the core and the stores (`host/runtime`), the adapters for Node, Bun, Deno, Cloudflare Workers
  (with a Durable Object), Vercel and Netlify (`host/adapters`), the GGBP client (`host/client`), the packager (`build/`), the platform matrix
  and the live runner (`tests/platforms`), and the deploy workflow with its documentation.
- **A fixture** (`fixtures/GhostTodo.wasm` with `GhostTodo.provenance.json`): the module the tests run, with the revisions of the source, the
  compiler and the base library it was built from; `tools/fixture.mjs` records a new one and verifies the checked-in one (it also refuses a module
  that imports `wasm:js-string`).
- **CI**: actionlint, the matrix (the 26 checks, 29 now, on Node, Bun, Deno, workerd, the Vercel Edge Runtime sandbox, the Vercel and Netlify function
  handlers and Netlify's edge runtime; identical answers), and the platforms' own tools on the packages without an account (`wrangler deploy
  --dry-run`, `netlify build --offline`). The tools' versions are in `.github/tool-versions.env`, used by CI and by the deploy workflow.
