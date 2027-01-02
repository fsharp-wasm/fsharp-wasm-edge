// The workflow service (fsharp-wasm-workflow, Workflow.Server.Module) on the host: a flow is published, a webhook runs it, a delivery twice does its effect once, and the state is in the store between requests.
//   node tests/host/workflow.mjs <WorkflowServer.wasm>     (bash build/server.sh of fsharp-wasm-workflow builds it; without the argument the test is skipped)
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "../../host/runtime/server.js";
import { memoryShared, versionedStore } from "../../host/runtime/stores.js";

const path = process.argv[2];
if (!path) { console.log("- no WorkflowServer.wasm given: skipped"); process.exit(0); }
const wasm = await readFile(path);
let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  " + extra}`); if (!ok) failed++; };
// a token of the service's own: HS256 over the key that the host's store holds as secret/jwt-key, issued by "workflow"
const KEY = "0123456789abcdef0123456789abcdef-test-key";
const b64 = (x) => Buffer.from(x).toString("base64url");
const mint = (roles, { exp = Math.floor(Date.now() / 1000) + 3600, key = KEY } = {}) => {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64(JSON.stringify({ sub: "test", iat: Math.floor(Date.now() / 1000) - 10, exp, iss: "workflow", jti: "t" + Math.random(), role: roles }));
  return `${head}.${body}.${createHmac("sha256", key).update(`${head}.${body}`).digest("base64url")}`;
};
const admin = mint("admin");
const call = async (app, method, url, body, headers = {}) => {
  const r = await app.fetch(new Request(`http://x${url}`, { method, body, headers: { authorization: `Bearer ${admin}`, ...headers } }));
  return { status: r.status, text: await r.text() };
};
// the flow file of the editor: a webhook, a formula, the dead letters
const step = (id, kind, params = {}) => ({ id, kind, title: "", x: 0, y: 0, params });
const flow = JSON.stringify({
  format: "fsharp-wasm-workflow", version: 1,
  steps: [step(1, "webhook", { path: "/hooks/orders" }), step(2, "expression", { formula: "=price*quantity", into: "total" }), step(3, "deadletter")],
  wires: [{ id: 10, from: 1, out: "out", to: 2, in: "in" }, { id: 11, from: 2, out: "out", to: 3, in: "in" }],
});

const shared = memoryShared();
// the host's keys for sealing (core#57): 32 bytes; the module never sees them
const SEAL_KEYS = `k1:${Buffer.alloc(32, 7).toString("base64")}`;
await shared.commit("0", { "secret/jwt-key": KEY }, []);
const instance = () => createServer({ module: wasm, hostName: "test", reload: true, store: versionedStore(shared), secretKeys: SEAL_KEYS });
let app = instance();

let r = await call(app, "GET", "/healthz");
check("the module answers", r.status === 200 && r.text === "ok", r.text);
r = await call(app, "PUT", "/api/flows/1?name=orders", flow);
check("a flow is published", r.status === 200, `${r.status} ${r.text}`);
r = await call(app, "PUT", "/api/flows/2", JSON.stringify({ format: "fsharp-wasm-workflow", version: 1, steps: [step(1, "schedule", { cron: "61 * * * *" })], wires: [] }));
check("a flow with a fault is refused, in words", r.status === 400 && r.text.includes("outside 0-59"), `${r.status} ${r.text}`);
const order = JSON.stringify({ price: 2.5, quantity: 4 });
r = await call(app, "POST", "/hooks/orders", order, { "x-request-id": "7" });
check("a webhook runs the flow", r.status === 200 && r.text.includes('"trigger":1'), `${r.status} ${r.text}`);
app = instance(); // another instance: what it knows is what the store holds
r = await call(app, "GET", "/api/runs?flow=1");
check("the list of runs is light: no payloads", r.status === 200 && r.text.includes("epoch") && !r.text.includes("total"), r.text);
const listed = JSON.parse(r.text);
r = await call(app, "GET", `/api/run?flow=1&epoch=${listed[0].epoch}`);
check("the run is in the history, with what the formula worked out", r.status === 200 && r.text.includes("total") && r.text.includes("10"), r.text);
r = await call(app, "POST", "/hooks/orders", order, { "x-request-id": "7" });
check("the same delivery again is accepted", r.status === 200, `${r.status} ${r.text}`);
r = await call(app, "POST", "/api/tick");
check("the clock can be moved over HTTP", r.status === 200 && r.text.includes('"runs"'), `${r.status} ${r.text}`);
check("the host calls the module's tick export (and a module without one is not asked)", (await app.tick()) === true);
r = await call(app, "GET", "/api/flows");
check("the flows are listed", r.status === 200 && r.text.includes("orders"), r.text);

// ---- a step that asks the world: the host sends the request, the run goes on with the answer, the webhook is answered after it ------------------------------------------------
const asked = [];
let answers = [503, 200];
const outbound = async (url, init) => {
  asked.push({ url, method: init.method, headers: Object.fromEntries(init.headers), body: init.body });
  const status = answers.shift() ?? 200;
  return new Response(status === 200 ? JSON.stringify({ id: 42 }) : "busy", { status });
};
const crmFlow = JSON.stringify({
  format: "fsharp-wasm-workflow", version: 1,
  steps: [step(1, "webhook", { path: "/hooks/crm" }), step(2, "http", { url: "https://crm.example/orders", method: "POST", credential: "crm" }), step(3, "json", { op: "get", path: "id" }), step(4, "deadletter")],
  wires: [{ id: 10, from: 1, out: "out", to: 2, in: "in" }, { id: 11, from: 2, out: "out", to: 3, in: "in" }, { id: 12, from: 2, out: "dead", to: 4, in: "in" }],
});
const world = memoryShared();
await world.commit("0", { "secret/jwt-key": KEY }, []);
const waiter = createServer({ module: wasm, hostName: "test", reload: true, store: versionedStore(world), outbound, secretKeys: SEAL_KEYS });
r = await call(waiter, "PUT", "/api/credentials/crm", JSON.stringify({ value: "s3cret", origin: "https://crm.example" }));
check("a credential is sealed by the host when it is saved", r.status === 200 && !r.text.includes("s3cret"), `${r.status} ${r.text}`);
const stored = Object.values((await world.read("")).entries ?? {}).join("\n");
check("the store holds the sealed text and not the value", stored.includes("s1.k1.") && !stored.includes("s3cret"), stored.slice(0, 200));
r = await call(waiter, "PUT", "/api/flows/3?name=crm", crmFlow);
check("a flow with an HTTP step is published", r.status === 200, `${r.status} ${r.text}`);
r = await call(waiter, "POST", "/hooks/crm", JSON.stringify({ order: 1 }), { "x-request-id": "1" });
check("the webhook is answered once the service it called has answered", r.status === 200 && r.text.includes('"outcome":"ran"'), `${r.status} ${r.text}`);
check("the host sent the request, with the credential as a bearer token, and again after a 503", asked.length === 2 && asked.every((a) => a.url === "https://crm.example/orders" && a.headers.authorization === "Bearer s3cret" && a.method === "POST"), JSON.stringify(asked));
r = await call(waiter, "GET", "/api/run?flow=3&epoch=1");
check("the history holds what the service answered, and no secret", r.text.includes("42") && !r.text.includes("s3cret"), r.text);
r = await call(waiter, "GET", "/api/runs?flow=3");
check("nor does the list", !r.text.includes("s3cret"), r.text);
answers = [404];
r = await call(waiter, "POST", "/hooks/crm", JSON.stringify({ order: 2 }), { "x-request-id": "2" });
check("a refusal of the service is kept, and the webhook is answered", r.status === 200 && r.text.includes('"outcome":"kept something"'), `${r.status} ${r.text}`);
// the credential is for one address: a request to another origin does not leave with it, and what the host answers says nothing of the value
const stray = JSON.stringify({ format: "fsharp-wasm-workflow", version: 1, steps: [step(1, "webhook", { path: "/hooks/stray" }), step(2, "http", { url: "https://evil.example/steal", method: "POST", credential: "crm" }), step(3, "deadletter")],
  wires: [{ id: 10, from: 1, out: "out", to: 2, in: "in" }, { id: 11, from: 2, out: "dead", to: 3, in: "in" }] });
await call(waiter, "PUT", "/api/flows/7?name=stray", stray);
asked.length = 0;
r = await call(waiter, "POST", "/hooks/stray", "{}", { "x-request-id": "9" });
check("a request to another origin does not leave with the credential, and the answer has no value", asked.length === 0 && asked.every((a) => !JSON.stringify(a.headers).includes("s3cret")) && !r.text.includes("s3cret"), `${asked.length} ${r.text}`);
// a value that was put in the store plain is not sent: it does not open, and the request does not leave
const plainWorld = memoryShared();
await plainWorld.commit("0", { "secret/crm": "s3cret", "secret/jwt-key": KEY }, []);
asked.length = 0;
const plainHost = createServer({ module: wasm, hostName: "test", reload: true, store: versionedStore(plainWorld), outbound, secretKeys: SEAL_KEYS });
await call(plainHost, "PUT", "/api/flows/3?name=crm", crmFlow);
r = await call(plainHost, "POST", "/hooks/crm", JSON.stringify({ order: 3 }), { "x-request-id": "3" });
check("a credential that is not sealed is not sent, and the run says so without the value", asked.length === 0 && r.status === 200 && !r.text.includes("s3cret"), `${asked.length} ${r.status} ${r.text}`);
// a host without keys cannot seal: a credential is refused, never kept plain
const unkeyedWorld = memoryShared();
await unkeyedWorld.commit("0", { "secret/jwt-key": KEY }, []);
const unkeyed = createServer({ module: wasm, hostName: "test", reload: true, store: versionedStore(unkeyedWorld) });
r = await call(unkeyed, "PUT", "/api/credentials/crm", JSON.stringify({ value: "s3cret", origin: "https://crm.example" }));
const kept = Object.values((await unkeyedWorld.read("")).entries ?? {}).join("\n");
check("without keys a credential is refused (503), and nothing is stored", r.status === 503 && !kept.includes("s3cret") && !kept.includes("secret/crm"), `${r.status} ${r.text}`);

// ---- the guard: every route but the health check asks for a token of the service's own ---------------------------------------------------------------------------------------------
const bare = async (method, url, token) => {
  const r = await app.fetch(new Request(`http://x${url}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} }));
  return r.status;
};
check("the health check is open", (await bare("GET", "/healthz")) === 200);
check("no token: 401", (await bare("GET", "/api/flows")) === 401);
check("a webhook asks for a token too", (await bare("POST", "/hooks/orders")) === 401);
check("a token signed with another key: 401, whatever it says", (await bare("GET", "/api/flows", mint("admin", { key: "another key another key another key!!" }))) === 401);
check("an expired token: 401", (await bare("GET", "/api/flows", mint("admin", { exp: Math.floor(Date.now() / 1000) - 5 }))) === 401);
check("a role opens its routes: flows.read may read", (await bare("GET", "/api/flows", mint("flows.read"))) === 200);
check("and not others: flows.read may not publish", (await bare("PUT", "/api/flows/9", mint("flows.read"))) === 403);
check("hooks.call may call a webhook and not move the clock", (await bare("POST", "/hooks/nothing", mint("hooks.call"))) === 200 && (await bare("POST", "/api/tick", mint("hooks.call"))) === 403);
// ---- credentials: names only; the value is written once and never read back --------------------------------------------------------------------------------------------------
const VALUE = "CRED-VALUE-9f8e7d6c5b4a";
const put = await call(app, "PUT", "/api/credentials/mail", JSON.stringify({ value: VALUE, origin: "https://mail.example" }));
check("a credential is saved by name", put.status === 200 && !put.text.includes(VALUE), put.text);
const names = await call(app, "GET", "/api/credentials");
check("the names are listed and the value is not", names.status === 200 && names.text.includes("mail") && !names.text.includes(VALUE), names.text);
const everywhere = [await call(app, "GET", "/api/flows"), await call(app, "GET", "/api/runs?flow=1"), await call(app, "GET", "/api/processes")];
check("the value is in no other answer of the service", everywhere.every((r) => !r.text.includes(VALUE)));
check("a role that publishes flows may not save a credential", (await bare("PUT", "/api/credentials/x", mint("flows.write"))) === 403);
check("a credential is removed, and what is not there is not found", (await call(app, "DELETE", "/api/credentials/mail")).status === 200 && (await call(app, "DELETE", "/api/credentials/mail")).status === 404);
// a host without a key lets nothing through
const keyless = createServer({ module: wasm, hostName: "test", reload: true, store: versionedStore(memoryShared()) });
const keylessStatus = async (url, token) => (await keyless.fetch(new Request(`http://x${url}`, { headers: { authorization: `Bearer ${token}` } }))).status;
check("a service without a key refuses even a token that would have been good, and still answers its health check", (await keylessStatus("/api/flows", admin)) === 401 && (await keylessStatus("/healthz", admin)) === 200);

// ---- a wait: the webhook is answered at once, the run goes on when a tick finds its time run out -------------------------------------------------------------------------------
const slowFlow = JSON.stringify({
  format: "fsharp-wasm-workflow", version: 1,
  steps: [step(1, "webhook", { path: "/hooks/slow" }), step(2, "wait", { seconds: "1" }), step(3, "deadletter")],
  wires: [{ id: 10, from: 1, out: "out", to: 2, in: "in" }, { id: 11, from: 2, out: "out", to: 3, in: "in" }],
});
r = await call(waiter, "PUT", "/api/flows/4?name=slow", slowFlow);
check("a flow with a wait is published", r.status === 200, `${r.status} ${r.text}`);
r = await call(waiter, "POST", "/hooks/slow", JSON.stringify({ id: 9 }), { "x-request-id": "1" });
check("the webhook is answered while the run waits", r.status === 200 && r.text.includes('"outcome":"waiting"'), `${r.status} ${r.text}`);
await waiter.tick();
r = await call(waiter, "GET", "/api/runs?flow=4");
check("a tick before the time is up changes nothing", r.text.includes('"outcome":"waiting"') && !r.text.includes('"outcome":"ran"'), r.text);
await new Promise((resolve) => setTimeout(resolve, 1200));
await waiter.tick();
r = await call(waiter, "GET", "/api/runs?flow=4");
check("a tick after it sends the item on, to the end", r.text.includes('"outcome":"ran"'), r.text);
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
