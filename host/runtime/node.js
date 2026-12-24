// What node's http server needs to run a web-standard handler: each request as a Request, the Response written back.  The body is read whole, up to `maxBody` bytes.
import http from "node:http";

/** Serve `handle(request)` on `port` (0: any free one); resolves with the server once it listens.  A body over `maxBody` is answered 413 without being kept. */
export function serveNode(handle, port = 0, { maxBody = 1 << 20 } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) if ((size += chunk.length) <= maxBody) chunks.push(chunk);
      if (size > maxBody) return void res.writeHead(413).end("payload too large");
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const response = await handle(new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
        method: req.method,
        headers: Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v ?? ""]),
        body: hasBody && chunks.length ? Buffer.concat(chunks) : undefined,
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  return new Promise((resolve, reject) => server.once("error", reject).listen(port, () => resolve(server)));
}
