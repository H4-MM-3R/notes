import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import vercel from "../../vercel.json" with { type: "json" };
import { fakeServer } from "../fakes";

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

/** The built app plus the API functions on one origin, routed by vercel.json, as when deployed. */
export async function site() {
  const api = fakeServer();
  const http = createServer(async (req, res) => {
    const url = new URL(req.url!, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/") || vercel.rewrites.some((r) => r.source === url.pathname)) {
      const body: Buffer[] = [];
      for await (const chunk of req) body.push(chunk as Buffer);
      const answer = await api.handle(new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body: body.length ? Buffer.concat(body) : undefined }));
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      return res.end(Buffer.from(await answer.arrayBuffer()));
    }
    const file = url.pathname === "/" ? "/index.html" : url.pathname;
    const data = await readFile(join("dist", file)).catch(() => null);
    res.writeHead(data ? 200 : 404, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(data);
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return {
    ...api,
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    close: () => http.close(),
  };
}
