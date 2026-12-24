// `createServer`'s application on Node's http (and Bun's `node:http`).  A body beyond the limit is refused while it is read, not after it has been buffered.
import http from "node:http";
import { MAX_BODY } from "./server.js";

// the core counts UTF-16 units; a unit is at most three bytes of UTF-8, so this refuses nothing that the core would take
const MOST_BYTES = 3 * MAX_BODY;

const answer = async (app, req, res) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MOST_BYTES) return void res.writeHead(413, { connection: "close" }).end("payload too large");
    chunks.push(chunk);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const response = await app.fetch(new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
    method: req.method,
    headers: Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v ?? ""]),
    body: hasBody && chunks.length ? Buffer.concat(chunks) : undefined,
  }));
  const cookies = response.headers.getSetCookie();
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...(cookies.length ? { "set-cookie": cookies } : {}) });
  res.end(Buffer.from(await response.arrayBuffer()));
};

/** Serve `app` on `port` (0 = any free one); resolves to the listening `http.Server`. */
export function listen(app, { port = 8787, host } = {}) {
  const server = http.createServer((req, res) => answer(app, req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }));
  return new Promise((resolve, reject) => server.once("error", reject).listen(port, host, () => resolve(server)));
}
