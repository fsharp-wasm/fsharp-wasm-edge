// The server a module under test calls (the module of demos/probe in fsharp-wasm-backend).  `hits` is what arrived, in order.
//   /echo/…     answers with what it got: method, path, the x-probe header, the body
//   /meet/…     answers only when two requests wait there: a host that sends one after the other runs into its timeout
//   /hold       answers when `release()` is called; `held()` resolves when a request is waiting
//   /redirect   a 302 to /stolen
//   /big        more text than a module takes
import http from "node:http";

export async function startUpstream() {
  const hits = [];
  let meeting = [], holding = [], arrived = () => {};
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const path = new URL(req.url, "http://x").pathname;
    hits.push(path);
    const echo = () => res.end(`${req.method} ${path} ${req.headers["x-probe"]} ${Buffer.concat(chunks)}`);
    if (path === "/redirect") { res.writeHead(302, { location: "/stolen" }); res.end(); }
    else if (path === "/big") res.end("x".repeat((1 << 20) + 1));
    else if (path.startsWith("/meet/")) {
      meeting.push(echo);
      if (meeting.length === 2) meeting.splice(0).forEach((answer) => answer());
    } else if (path === "/hold") { holding.push(echo); arrived(); }
    else echo();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: (path) => `http://127.0.0.1:${server.address().port}${path}`,
    hits,
    held: () => new Promise((resolve) => { if (holding.length) resolve(); else arrived = resolve; }),
    release: () => holding.splice(0).forEach((answer) => answer()),
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
