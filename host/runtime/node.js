// node's http server (and Bun's `node:http`) for a web-standard handler: each request as a Request, the Response written back.
import http from "node:http";
import { MAX_BODY } from "./server.js";

// the core counts UTF-16 units; a unit is at most three bytes of UTF-8, so this refuses nothing that the core would take
const MOST_BYTES = 3 * MAX_BODY;

const answer = async (handle, maxBody, req, res) => {
  const chunks = [];
  let size = 0;
  // refused while it is read, not after it has been buffered
  for await (const chunk of req) {
    if ((size += chunk.length) > maxBody) return void res.writeHead(413, { connection: "close" }).end("payload too large");
    chunks.push(chunk);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const response = await handle(new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
    method: req.method,
    headers: Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v ?? ""]),
    body: hasBody && chunks.length ? Buffer.concat(chunks) : undefined,
  }));
  // several cookies are several headers: an object of the headers would keep one of them
  const cookies = response.headers.getSetCookie();
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...(cookies.length ? { "set-cookie": cookies } : {}) });
  res.end(Buffer.from(await response.arrayBuffer()));
};

/** Serve `handle(request)` on `port` (0: any free one); resolves with the `http.Server` once it listens.  A body over `maxBody` bytes is answered 413. */
export function serveNode(handle, port = 0, { host, maxBody = MOST_BYTES } = {}) {
  const server = http.createServer((req, res) => answer(handle, maxBody, req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }));
  return new Promise((resolve, reject) => server.once("error", reject).listen(port, host, () => resolve(server)));
}
