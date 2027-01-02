// The requests a module sends, at the host core: what a deployment may restrict, the limits, and a turn that lost its write to another instance.
//   node tests/host/outbound.mjs [probe.wasm]
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sealer } from "../../host/runtime/secrets.js";
import { createServer } from "../../host/runtime/server.js";
import { memoryShared, memoryStore, versionedStore } from "../../host/runtime/stores.js";
import { startUpstream } from "../platforms/upstream.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const wasm = await readFile(process.argv[2] ?? join(root, "fixtures/Probe.wasm"));
let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  " + extra}`); if (!ok) failed++; };
const upstream = await startUpstream();
const server = (options = {}) => createServer({ module: wasm, hostName: "test", store: memoryStore(), ...options });
const call = async (app, path, ...urls) => {
  const response = await app.fetch(new Request(`http://x/${path}`, { method: "POST", body: urls.join("\n") }));
  return { status: response.status, text: await response.text() };
};

let r = await call(server({ outbound: async () => { throw new Error("not this address"); } }), "in-turn", upstream.url("/echo/a"));
check("what the deployment's `outbound` refuses is not sent, and the module learns why", r.text === "1\nunreachable not this address" && upstream.hits.length === 0, r.text);

r = await call(server({ timeout: 200 }), "in-turn", upstream.url("/hold"));
check("a request that takes longer than `timeout` is nobody answering", /^1\nunreachable /.test(r.text), r.text);
upstream.release();

r = await call(server(), "in-turn", upstream.url("/big"));
check("an answer larger than a module takes is nobody answering", r.text === "1\nunreachable the answer is too large", r.text.slice(0, 80));

const before = upstream.hits.length;
const broken = await call(server(), "line-break", upstream.url("/echo/a")).then((x) => x.status, () => "threw");
check("a header with a line break does not leave the module", broken !== 200 && upstream.hits.length === before, broken);

// the platform's own words for a failure can repeat a header, value and all (Node does for one with a line break)
const secretKeys = `k1:${randomBytes(32).toString("base64")}`, forExample = "use:send:https://api.example.com|x";
const speaking = async (url, init) => { throw new Error(`cannot send ${JSON.stringify(init.headers)}`); };
r = await call(server({ secretKeys, outbound: speaking }), "send-with", "https://api.example.com/", "authorization", "Bearer ", forExample, await sealer(secretKeys).seal(forExample, "tok-123"));
check("why a request with a secret failed is not told in the platform's words", r.text === "unreachable the request with a secret was not sent or not answered", r.text);

// two instances over one state: another writer commits just before this one does, in the turn that has the answer
const lostOnce = async (path, ...urls) => {
  const shared = memoryShared();
  let compete = true;
  const contended = { read: (v) => shared.read(v), commit: async (version, puts, deletes) => {
    if (compete && "exchanges" in puts) { compete = false; await shared.commit(version, { exchanges: "41" }, []); }
    return shared.commit(version, puts, deletes);
  } };
  const sent = upstream.hits.length;
  const result = await call(server({ reload: true, store: versionedStore(contended) }), path, ...urls);
  return { ...result, sent: upstream.hits.length - sent, competed: !compete };
};
r = await lostOnce("in-turn", upstream.url("/echo/a"));
check("a turn that lost its write runs again over the winner's state: same answer, sent once", r.competed && r.sent === 1 && r.text === "42\n200 POST /echo/a yes ping", `${r.sent} ${r.text}`);
r = await lostOnce("at-once", upstream.url("/echo/a"), upstream.url("/echo/b"));
check("the same when the answers were collected", r.competed && r.sent === 2 && r.text === "42\n200 POST /echo/a yes ping\n200 POST /echo/b yes ping", `${r.sent} ${r.text}`);

await upstream.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
