// The sealing of the host (host/runtime/secrets.js) by itself: the format it shares with FSharp.Wasm.Secrets, what does not open, and the keys.
//   node tests/host/secrets.mjs
import assert from "node:assert/strict";
import { sealer } from "../../host/runtime/secrets.js";

const k1 = `k1:${Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString("base64")}`;
const k2 = `k2:${Buffer.from(Array.from({ length: 32 }, (_, i) => 255 - i)).toString("base64")}`;
const refused = (promise, message) => assert.rejects(promise, { message });
const one = sealer(k1);
const test = async (name, run) => { await run(); console.log(`ok ${name}`); };

await test("what the .NET cipher sealed opens here, and what was sealed here is the same format", async () => {
  assert.equal(await one.open("tenant/flow/stripe", "s1.k1.KeigJhSxUvFD1Q3C.wXrk_2-9VfNB2JeDdclsU6y85PTiRJ71gOCxhzp_QZ5w2wg"), "sk_live_Grüße €");
  assert.match(await one.seal("n", "v"), /^s1\.k1\.[\w-]{16}\.[\w-]{23}$/);
});
await test("a value comes back, a mark and the empty one too; two seals of it differ", async () => {
  const [a, b] = [await one.seal("n", "﻿Grüße"), await one.seal("n", "﻿Grüße")];
  assert.notEqual(a, b);
  assert.deepEqual([await one.open("n", a), await one.open("n", b), await one.open("n", await one.seal("n", ""))], ["﻿Grüße", "﻿Grüße", ""]);
});
await test("under another name, or with any character of it changed, it does not open", async () => {
  const text = await one.seal("tenant-a/crm", "token");
  await refused(one.open("tenant-b/crm", text), "the secret does not open");
  for (let at = 0; at < text.length; at++) {
    if (text[at] === ".") continue;
    await assert.rejects(one.open("tenant-a/crm", text.slice(0, at) + (text[at] === "A" ? "B" : "A") + text.slice(at + 1)), `character ${at}`);
  }
  await refused(one.open("tenant-a/crm", text.slice(0, -2)), "the secret does not open");
  await refused(one.open("tenant-a/crm", "plain"), "the secret does not open");
});
await test("rotation: the first key seals, every one opens", async () => {
  const old = await one.seal("n", "v"), both = sealer(`${k2},${k1}`);
  assert.equal(await both.open("n", old), "v");
  const moved = await both.seal("n", "v");
  assert.match(moved, /^s1\.k2\./);
  assert.equal(await sealer(k2).open("n", moved), "v");
  await refused(sealer(k2).open("n", old), "no secret key k1");
});
await test("without keys, or with keys that are none, nothing is sealed, and no key is in the reason", async () => {
  await refused(sealer().seal("n", "v"), "no secret keys are configured");
  for (const spec of ["k1", "k1:short", `k.1:${k1.slice(3)}`, `${k1},${k1}`, `${k1},`])
    await refused(sealer(spec).seal("n", "v"), 'the secret keys are "id:<base64 of 32 bytes>", separated by commas, each id once');
  await refused(one.seal("n", "\ud800"), "the secret is not text");
});
