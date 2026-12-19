import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { catalog } from "./catalog.mjs";
import { sources } from "./sources.mjs";
import { california } from "./california.mjs";
import { assistantRoute } from "./assistant.mjs";

const store = await catalog([...sources, california], ".cache");
store.refresh();
// Each adapter has its own next check, including snapshots restored mid-cycle.
setInterval(() => store.refresh(), 60_000).unref();
let lastRefresh = 0;
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
};
const port = Number(process.env.PORT || 8790);
const assist = assistantRoute(store);
createServer(async (req, res) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  function json(status, body) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  }
  try {
    const { pathname, searchParams } = new URL(req.url, "http://localhost");
    if (pathname === "/api/assist") return assist(req, res, json);
    if (req.method === "POST" && pathname === "/api/refresh" && req.headers["x-refresh"] === "catalog") {
      if (Date.now() - lastRefresh >= 60000) {
        lastRefresh = Date.now();
        store.refresh(true);
      }
      return json(200, store.snapshot());
    }
    if (req.method !== "GET") return json(405, { error: "Method not allowed" });
    if (pathname === "/api/catalog") return json(200, store.snapshot());
    if (pathname === "/api/detail") {
      const detail = await store.detail(searchParams.get("id"));
      return detail ? json(200, detail) : json(404, { error: "Listing no longer in the catalog." });
    }
    const file = pathname === "/" ? "/index.html" : pathname;
    if (!/^\/(?:index\.html|assets\/[\w.-]+|[\w-]+\.svg)$/.test(file)) return json(404, {});
    const body = await readFile("dist" + file);
    res.writeHead(200, { "Content-Type": contentTypes[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch (error) {
    if (error.code === "ENOENT") return json(404, {});
    console.warn(error.message);
    json(502, { error: "Source unavailable. Check the original notice or try again." });
  }
}).listen(port, "127.0.0.1", () => console.log(`Warbucks: http://localhost:${port}`));
