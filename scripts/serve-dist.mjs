#!/usr/bin/env node
// Static server that mimics Vercel (cleanUrls + SPA rewrite) for testing a built dist/ locally.
// Usage: node serve-dist.mjs <dist> [port]
// Resolution order: exact file → <path>.html → <path>/index.html → index.html (SPA fallback).
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const [dist = "dist", port = 4180] = process.argv.slice(2);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4", ".gif": "image/gif" };
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith(".html") && p !== "/index.html") { res.writeHead(308, { location: p.replace(/(\/index)?\.html$/, "") || "/" }); return res.end(); }
  const cands = [p, p.replace(/\/$/, "") + ".html", path.join(p, "index.html")];
  let file = cands.map((c) => path.join(dist, c)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  let status = 200; if (!file) { file = path.join(dist, "index.html"); if (path.extname(p)) status = 404; }
  res.writeHead(status, { "content-type": types[path.extname(file)] || "application/octet-stream", "x-served-file": path.relative(dist, file) });
  fs.createReadStream(file).pipe(res);
}).listen(+port, () => console.log(`serving ${dist} on http://localhost:${port}`));
