// What a module can ask of its host beyond the request and the store — requests of its own, random bytes, signatures, sealed secrets — checked the same way on every platform,
// and the answers compared.  The module is demos/probe of fsharp-wasm-backend, packaged into a directory of its own: dist/platforms is what gets deployed.
//   node tests/platforms/probe.mjs [platform …]          PROBE_WASM names another module than fixtures/Probe.wasm
import { execFileSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { report } from "./report.mjs";
import { startUpstash } from "./upstash.mjs";
import { startUpstream } from "./upstream.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const dir = await mkdtemp(join(tmpdir(), "probe-platforms-"));
process.env.PLATFORMS_DIR = join(dir, "packages");
process.env.FW_SECRET_KEYS = `k1:${randomBytes(32).toString("base64")}`;
execFileSync(process.execPath, [join(root, "build/package.mjs")], { stdio: "inherit", env: { ...process.env, GHOST_WASM: process.env.PROBE_WASM ?? join(root, "fixtures/Probe.wasm") } });
const { targets } = await import("./targets.mjs");             // after PLATFORMS_DIR is set

// RFC 7515, A.2 (RS256) and A.3 (ES256): the public key, what was signed, the signature
const published = JSON.parse(await readFile(new URL("./jose-vectors.json", import.meta.url)));

const only = process.argv.slice(2);
const selected = targets.filter((t) => !only.length || only.includes(t.name));
if (!selected.length) { console.error(`no such platform; known: ${targets.map((t) => t.name).join(" ")}`); process.exit(2); }

async function scenario(send, upstream) {
  const checks = [], transcript = [];
  const check = (name, ok, extra = "") => checks.push({ name, ok, extra: ok ? "" : String(extra).slice(0, 200) });
  const step = async (name, path, urls, expected) => {
    const r = await send("POST", path, { body: urls.join("\n"), headers: { "content-type": "text/plain" } });
    const text = r.text.replace(/^unreachable .*$/gm, "unreachable");          // the reason is the platform's own words
    transcript.push([name, r.status, r.status === 200 ? text : ""]);
    check(name, expected(r.status, text), `${r.status} ${r.text}`);
  };
  const echoed = (name) => `200 POST /${name} yes ping`;
  const is = (...lines) => (status, text) => status === 200 && text === lines.join("\n");

  await step("requests in turn, each answer reaching the module", "in-turn", [upstream.url("/echo/a"), upstream.url("/echo/b")], is("1", echoed("echo/a"), echoed("echo/b")));
  await step("requests at once", "at-once", [upstream.url("/meet/a"), upstream.url("/meet/b")], is("2", echoed("meet/a"), echoed("meet/b")));
  const stolen = upstream.hits.filter((p) => p === "/stolen").length;
  await step("a redirect is an answer, not followed", "in-turn", [upstream.url("/redirect")], is("3", "302 "));
  check("the address a redirect names got nothing", upstream.hits.filter((p) => p === "/stolen").length === stolen);
  await step("nobody there", "in-turn", ["http://127.0.0.1:9/"], is("4", "unreachable"));
  await step("only http leaves a module", "in-turn", ["file:///etc/hostname"], is("5", "unreachable"));

  const slow = step("an answer that takes its time", "in-turn", [upstream.url("/hold")], is("6", echoed("hold")));
  await upstream.held();
  const [first, second] = [await send("GET", "random"), await send("GET", "random")];
  check("other requests are served while one waits", first.status === 200, first.status);
  check("random bytes: 32 of them, another 32 the next time", /^[0-9a-f]{64}$/.test(first.text) && /^[0-9a-f]{64}$/.test(second.text) && first.text !== second.text, `${first.text} ${second.text}`);
  upstream.release();
  await slow;
  for (const { algorithm, jwk, signed, signature } of published) {
    const ask = (name, text, expected) => step(name, "verify", [algorithm, JSON.stringify(jwk), text, signature], (status, answer) => status === 200 && answer === expected);
    await ask(`${algorithm}: the published signature holds`, signed, "true");
    await ask(`${algorithm}: not over a changed text`, `${signed}A`, "false");
  }
  await step("an algorithm the host does not know", "verify", ["HS256", "{}", "a.b", "c2ln"], is("unreachable"));
  // what is sealed differs with every call, so only the outcome is compared between the platforms
  const post = async (path, ...lines) => (await send("POST", path, { body: lines.join("\n"), headers: { "content-type": "text/plain" } })).text;
  const sealed = await post("seal", "tenant/crm", "token-grüße");
  check("a secret is sealed: its key named, its value not there", /^s1\.k1\.[\w-]{16}\.[\w-]+$/.test(sealed) && !sealed.includes("token"), sealed);
  const opened = await post("open", "tenant/crm", sealed);
  check("and opens under its name", opened === "token-grüße", opened);
  const moved = await post("open", "other/crm", sealed);
  check("not under another name", moved === "refused the secret does not open", moved);
  const cut = await post("open", "tenant/crm", sealed.slice(0, -2));
  check("not when it was changed", cut === "refused the secret does not open", cut);
  // a secret the module never sees: the host puts it into a header (the upstream echoes it, which is how the check reads it), signs and checks
  const toUpstream = `use:send:${new URL(upstream.url("/")).origin}|tenant/crm`, signing = "use:sign|tenant/jwt";
  const credential = await post("seal", toUpstream, "tok-123"), key = await post("seal", signing, "k".repeat(32));
  const kept = await post("open", toUpstream, credential);
  check("a secret for the host's use does not open", kept === "refused the secret is for the host's use and does not open", kept);
  const carried = await post("send-with", upstream.url("/echo/s"), "x-probe", "Bearer ", toUpstream, credential);
  check("the host puts it into the header", carried === "200 POST /echo/s Bearer tok-123 ping", carried);
  const strayed = await post("send-with", "http://127.0.0.1:9/", "x-probe", "Bearer ", toUpstream, credential);
  check("and takes it nowhere else", strayed === "unreachable the secret goes to another origin", strayed);
  const signature = await post("sign", signing, key, "a.b");
  check("the host signs: HS256 over the text", signature === createHmac("sha256", "k".repeat(32)).update("a.b").digest("base64url"), signature);
  const holds = await post("check", signing, key, "a.b", signature), not = await post("check", signing, key, "a.c", signature);
  check("and checks it, without giving the key", holds === "true" && not === "false", `${holds} ${not}`);
  transcript.push(["secrets", opened, moved, cut], ["host-only", kept, carried, strayed, signature, holds, not]);
  await step("more requests than one exchange may send", "in-turn", Array.from({ length: 17 }, () => upstream.url("/echo/n")), (status) => status === 502);
  return { checks, transcript, count: 6 };
}

const upstream = await startUpstream();
const upstash = selected.some((t) => t.shared) ? await startUpstash() : null;
const state = { dir, upstash };
const room = randomBytes(4).toString("hex");
const results = [];
for (const target of selected) {
  const t0 = Date.now();
  const outcome = { name: target.name, kind: target.kind, host: target.host };
  const roomed = ({ send }) => (target.shared ? (method, path, init) => send(method, `${path}?room=probe-${target.name}-${room}`, init) : send);
  try {
    if (target.shared && !upstash) throw new Error("this platform keeps its state in Redis, and there is no redis-server here (apt install redis-server, or $REDIS_SERVER)");
    let run = await target.start(state);
    const { count, ...result } = await scenario(roomed(run), upstream);
    Object.assign(outcome, result);
    if (target.persistent) {
      await run.stop();                                             // a restart: what a continuation stored must come back
      run = await target.start(state);
      const after = await roomed(run)("POST", "in-turn", { body: upstream.url("/echo/z") });
      outcome.persisted = after.text.startsWith(`${count + 1}\n`);          // the refused exchange had no answer: it stored nothing
    }
    await run.stop();
  } catch (e) {
    outcome.error = String(e?.stack ?? e).split("\n").slice(0, 8).join("\n");
  }
  outcome.seconds = ((Date.now() - t0) / 1000).toFixed(1);
  results.push(outcome);
}
await upstream.close();
await upstash?.stop();
await rm(dir, { recursive: true, force: true });

process.exit(report(results) ? 1 : 0);
