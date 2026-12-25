// Generates host/runtime/assets.js: the files a host serves before it asks the module — the client page with the GGBP client
// inlined (one page, no further requests), and the canvas client (fixtures/canvas: its page, its module and the runtime it loads) below /canvas/.
// A platform bundle is made from this file, so the pages need nothing but JavaScript to ship.
//   node build/assets.mjs
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { assetModule, assetTable } from "./site.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = await readFile(`${root}host/client/ggbp.js`, "utf8");
const ggbp = source.replace(/^export /gm, "");
const index = (await readFile(`${root}host/client/index.html`, "utf8")).replace("/*GGBP*/", () => ggbp);
const files = {
  "/": { type: "text/html; charset=utf-8", body: index },
  "/ggbp.js": { type: "text/javascript; charset=utf-8", body: source },
};

// the canvas client: the page and what it loads, as the backend's build makes them (dist/canvas), checked in as a fixture with its provenance
const canvas = await assetTable(`${root}fixtures/canvas`, "/canvas/");
Object.assign(files, canvas);
const count = Object.keys(canvas).length;
if (count) files["/canvas"] = { redirect: "canvas/" };
await writeFile(`${root}host/runtime/assets.js`, assetModule(files, "build/assets.mjs from host/client"));
console.log(`assets: ${Object.keys(files).length} files (${count} of the canvas client)`);
