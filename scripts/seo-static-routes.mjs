#!/usr/bin/env node
// NMO seo-static-routes — build-time static HTML for client-rendered (Vite/React) sites.
//
// Problem: a CSR SPA ships <div id="root"></div>; crawlers that don't run JS (GPTBot,
// ClaudeBot, PerplexityBot, many Bing/Google first passes) see an empty page, and every
// route shares the homepage's <title>/<meta>.
//
// Fix (design-safe): after `vite build`, write dist/<route>/index.html for each route with
// route-specific <title>, description, canonical, Open Graph, JSON-LD, and a semantic HTML
// copy of that route's REAL content inside #root. React's createRoot().render() replaces the
// children of #root on mount, so the live design, animations and behaviour are unchanged.
// The content must mirror what users see (same facts, same wording) — never hidden, never
// invented — so it is a faithful pre-render, not cloaking.
//
// Usage:  node scripts/seo-static-routes.mjs [seo/routes.json] [dist]
// Hosting: Vercel → add "cleanUrls": true to vercel.json. Express → express.static(dist, { extensions: ["html"] }).
// Wire:   "build": "vite build && node scripts/seo-static-routes.mjs"
//
// Config (seo/routes.json):
// {
//   "site": "https://www.example.com",           // canonical origin (the host that serves 200)
//   "lang": "ar", "dir": "rtl", "locale": "ar_SA",
//   "siteName": "Brand", "ogImage": "https://.../og.jpg",
//   "fallbackStyle": "max-width:1100px;margin:0 auto;padding:24px;font-family:inherit",
//   "jsonLdGlobal": [ {...Organization...}, {...WebSite...} ],   // on every route
//   "robots": "default" | "keep" | "<full robots.txt text>",
//   "llms": "<llms.txt markdown>" (optional),
//   "lastmod": "2026-12-07",
//   "routes": [
//     { "path": "/", "title": "...", "description": "...", "jsonLd": [ ... ],
//       "html": "<header><h1>...</h1><p>...</p></header><main>...</main>",
//       "priority": 1.0, "changefreq": "weekly", "noindex": false }
//   ]
// }
import fs from "node:fs";
import path from "node:path";

const cfgPath = process.argv[2] || "seo/routes.json";
const dist = process.argv[3] || "dist";
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
const site = cfg.site.replace(/\/$/, "");
const tplPath = path.join(dist, "index.html");
if (!fs.existsSync(tplPath)) { console.error(`[seo] ${tplPath} not found — run vite build first`); process.exit(1); }
const template = fs.readFileSync(tplPath, "utf8");

const esc = (s = "") => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const urlFor = (p) => site + (p === "/" ? "/" : "/" + p.replace(/^\/+|\/+$/g, "") + (cfg.trailingSlash ? "/" : ""));

function setTag(html, re, tag) { return re.test(html) ? html.replace(re, tag) : html.replace(/<\/head>/i, `    ${tag}\n  </head>`); }
function setMeta(html, attr, key, content) {
  if (content === undefined || content === null) return html;
  // Match name= or property= (many templates write twitter:* as property=, which would otherwise be duplicated with stale values).
  const re = new RegExp(`<meta\\s+[^>]*(?:name|property)\\s*=\\s*["']${key.replace(/[.:]/g, "\\$&")}["'][^>]*>`, "i");
  return setTag(html, re, `<meta ${attr}="${key}" content="${esc(content)}" />`);
}

function render(route) {
  let h = template;
  const url = urlFor(route.path);
  if (cfg.lang) h = h.replace(/<html\b[^>]*>/i, (t) => { let x = t.replace(/\s(lang|dir)=["'][^"']*["']/gi, ""); return x.replace(/<html/i, `<html lang="${cfg.lang}"${cfg.dir ? ` dir="${cfg.dir}"` : ""}`); });
  h = setTag(h, /<title>[\s\S]*?<\/title>/i, `<title>${esc(route.title)}</title>`);
  h = setMeta(h, "name", "description", route.description);
  h = setTag(h, /<link\s+[^>]*rel\s*=\s*["']canonical["'][^>]*>/i, `<link rel="canonical" href="${url}" />`);
  h = setMeta(h, "name", "robots", route.noindex ? "noindex, follow" : "index, follow, max-image-preview:large, max-snippet:-1");
  h = setMeta(h, "property", "og:type", route.ogType || "website");
  h = setMeta(h, "property", "og:url", url);
  h = setMeta(h, "property", "og:title", route.title);
  h = setMeta(h, "property", "og:description", route.description);
  if (cfg.siteName) h = setMeta(h, "property", "og:site_name", cfg.siteName);
  if (cfg.locale) h = setMeta(h, "property", "og:locale", cfg.locale);
  if (route.ogImage || cfg.ogImage) { h = setMeta(h, "property", "og:image", route.ogImage || cfg.ogImage); h = setMeta(h, "name", "twitter:card", "summary_large_image"); }
  h = setMeta(h, "name", "twitter:title", route.title);
  h = setMeta(h, "name", "twitter:description", route.description);
  if (/<meta\s+[^>]*(?:name|property)\s*=\s*["']twitter:url["']/i.test(h)) h = setMeta(h, "name", "twitter:url", url);
  // JSON-LD: drop blocks previously written by this tool, keep any hand-written ones in index.html
  h = h.replace(/\s*<script type="application\/ld\+json" data-seo="nmo">[\s\S]*?<\/script>/g, "");
  const ld = [...(cfg.jsonLdGlobal || []), ...(route.jsonLd || [])];
  if (ld.length) {
    const json = JSON.stringify(ld.length === 1 ? ld[0] : { "@context": "https://schema.org", "@graph": ld.map(({ "@context": _c, ...rest }) => rest) }).replace(/</g, "\\u003c");
    h = h.replace(/<\/head>/i, `    <script type="application/ld+json" data-seo="nmo">${json}</script>\n  </head>`);
  }
  if (route.html) {
    const body = `<div data-seo-prerender style="${esc(route.fallbackStyle || cfg.fallbackStyle || "max-width:1100px;margin:0 auto;padding:24px;line-height:1.8")}">${route.html}</div>`;
    const rootRe = /(<div\s+id=["']root["'][^>]*>)([\s\S]*?)(<\/div>)(?=\s*(<script|<\/body>|<noscript))/i;
    if (!rootRe.test(h)) throw new Error("could not find an empty <div id=\"root\"> in dist/index.html");
    h = h.replace(rootRe, (_, a, _old, c) => a + body + c);
  }
  return h;
}

let written = 0;
for (const r of cfg.routes) {
  // output "html" (default): dist/about.html — served at /about by Vercel (cleanUrls: true),
  // Netlify, Cloudflare Pages and express.static({ extensions: ["html"] }) without a trailing-slash redirect.
  // output "dir": dist/about/index.html (for hosts that need directory indexes).
  const rel = r.path.replace(/^\/+|\/+$/g, "");
  const out = r.path === "/" ? tplPath : cfg.output === "dir" ? path.join(dist, rel, "index.html") : path.join(dist, rel + ".html");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, render(r));
  written++;
}

// sitemap.xml (only indexable routes)
const lastmod = cfg.lastmod || new Date().toISOString().slice(0, 10);
const sm = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${cfg.routes.filter((r) => !r.noindex).map((r) => `  <url><loc>${urlFor(r.path)}</loc><lastmod>${r.lastmod || lastmod}</lastmod><changefreq>${r.changefreq || "monthly"}</changefreq><priority>${(r.priority ?? (r.path === "/" ? 1 : 0.8)).toFixed(1)}</priority></url>`).join("\n")}\n</urlset>\n`;
if (cfg.sitemap !== false) fs.writeFileSync(path.join(dist, "sitemap.xml"), sm);

// robots.txt — explicit allow for search + AI answer crawlers
const robotsPath = path.join(dist, "robots.txt");
if (cfg.robots !== "keep") {
  const txt = cfg.robots && cfg.robots !== "default" ? cfg.robots : [
    "# Search engines and AI answer engines are welcome to read and cite this site.",
    ...["Googlebot", "Bingbot", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot", "Applebot-Extended"].map((b) => `User-agent: ${b}\nAllow: /\n`),
    "User-agent: *", "Allow: /", ...(cfg.disallow || []).map((d) => `Disallow: ${d}`), "", `Sitemap: ${site}/sitemap.xml`, "",
  ].join("\n");
  fs.writeFileSync(robotsPath, txt);
}
if (cfg.llms) fs.writeFileSync(path.join(dist, "llms.txt"), cfg.llms.endsWith("\n") ? cfg.llms : cfg.llms + "\n");
console.log(`[seo] wrote ${written} prerendered route(s)${cfg.sitemap !== false ? ", sitemap.xml" : ""}${cfg.robots !== "keep" ? ", robots.txt" : ""}${cfg.llms ? ", llms.txt" : ""} → ${dist}`);
