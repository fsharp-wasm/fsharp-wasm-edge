// Node (24+, for WebAssembly GC with the string builtins; any version with WebAssembly GC for a module of the Exports string ABI).
//   PORT (default 8787)   STATE_FILE  a JSON file the state is kept in; without it, memory
import fs from "node:fs/promises";
import { createServer } from "./runtime/server.js";
import { fileStore, memoryStore } from "./runtime/stores.js";
import { assets } from "./runtime/assets.js";
import { serveNode } from "./runtime/node.js";

const app = createServer({
  module: await fs.readFile(new URL("./GhostTodo.wasm", import.meta.url)),
  hostName: "node",
  secretKeys: process.env.FW_SECRET_KEYS,
  store: process.env.STATE_FILE ? fileStore(process.env.STATE_FILE, fs) : memoryStore(),
  assets,
});

// a module with a `tick` export (a scheduler) is asked once a minute; one without is never asked (`tick` returns false and does nothing)
setInterval(() => app.tick(), 60_000).unref();

const server = await serveNode((request) => app.fetch(request), Number(process.env.PORT ?? 8787));
console.log(`ghost-todo on node ${process.version}: http://localhost:${server.address().port}/`);
