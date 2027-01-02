// Cloudflare Workers: the module runs inside a Durable Object, one per room (?room=…, default "main").  A Durable Object keeps its
// instance in memory between requests and persists the state in its own storage, so the module sees one consistent state without
// a store round trip; the Worker in front serves the page and routes by room.
// The module is imported precompiled (a WebAssembly.Module): it must be of the Exports string ABI (WASMGC_STRING_ABI=exports).
import { DurableObject } from "cloudflare:workers";
import wasm from "./GhostTodo.wasm";
import { createServer, serveAsset } from "./runtime/server.js";
import { durableObjectStore } from "./runtime/stores.js";
import { assets } from "./runtime/assets.js";

// `extends DurableObject`: without it a Worker cannot call a method of the object (`tick` below): workerd refuses the call as not supporting RPC
export class GhostTodo extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.state = state;
    this.app = createServer({ module: wasm, hostName: "cloudflare-workers", store: durableObjectStore(state.storage), secretKeys: env.FW_SECRET_KEYS });
  }
  /** The clock moved (a cron trigger, see wrangler.toml): a module with a `tick` export runs what is due; one without is not asked.  A method of the object, not a path, so that nobody can call it by URL. */
  async tick() {
    await this.state.blockConcurrencyWhile(() => this.app.tick());
  }
  async fetch(request) {
    const response = await this.app.fetch(request);
    // the module's `idle` call (folding its log into a checkpoint) runs after the response; the object is kept until it is done
    this.state.waitUntil(this.app.settled());
    return response;
  }
}

export default {
  // a cron trigger: the one room that a scheduler serves is "main"
  async scheduled(_event, env) {
    await env.GHOST_TODO.get(env.GHOST_TODO.idFromName("main")).tick();
  },
  fetch(request, env) {
    const page = serveAsset(assets, request);
    if (page) return page;
    const room = new URL(request.url).searchParams.get("room") ?? "main";
    return env.GHOST_TODO.get(env.GHOST_TODO.idFromName(room)).fetch(request);
  },
};
