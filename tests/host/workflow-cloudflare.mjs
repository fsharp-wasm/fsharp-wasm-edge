// The clock of the workflow service on Cloudflare: a cron trigger (`scheduled`) reaches the Durable Object's `tick` on workerd (Miniflare).
// node tests/host/workflow-cloudflare.mjs <WorkflowServer.wasm>     What it proves: the Worker's `scheduled` handler calls the method of the object (it needs `extends DurableObject`: workerd refused the
// call as "does not support RPC" before), the module's `tick` export runs, the service answers after it.  What it does not: a due flow started by the clock on this platform (the keys of the
// service are in the store, which this harness does not seed); that is tested on Node (tests/host/workflow.mjs).
import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";

const [wasmPath] = process.argv.slice(2);
if (!wasmPath) { console.error("usage: workflow-cloudflare.mjs <WorkflowServer.wasm>"); process.exit(2); }
const dir = new URL("../../host/adapters/cloudflare/", import.meta.url);
// the package has the runtime beside the worker (runtime/…); in the repository it is host/runtime
const mod = async (path) => ({ type: "ESModule", path, contents: await readFile(new URL(path.startsWith("runtime/") ? `../../${path}` : path, dir), "utf8") });
const mf = new Miniflare({
  compatibilityDate: "2025-01-01",
  modules: [await mod("worker.js"), await mod("runtime/server.js"), await mod("runtime/secrets.js"), await mod("runtime/stores.js"), await mod("runtime/assets.js"),
    { type: "CompiledWasm", path: "GhostTodo.wasm", contents: await readFile(wasmPath) }],
  durableObjects: { GHOST_TODO: { className: "GhostTodo", useSQLite: true } },
  cache: false,
});
let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` ${detail}`}`); if (!ok) failed++; };
try {
  const worker = await mf.getWorker();
  const before = await mf.dispatchFetch("http://localhost/healthz");
  check("the service answers on workerd", before.status === 200 && (await before.text()) === "ok");
  const result = await worker.scheduled({ cron: "* * * * *" });
  check("a cron trigger reaches the tick of the object", result.outcome === "ok", JSON.stringify(result));
  const again = await worker.scheduled({ cron: "* * * * *" });
  check("and again", again.outcome === "ok", JSON.stringify(again));
  const after = await mf.dispatchFetch("http://localhost/api/flows");
  check("the service still answers after the clock (a refusal: it has no key)", after.status === 401, String(after.status));
} finally { await mf.dispose(); }
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
