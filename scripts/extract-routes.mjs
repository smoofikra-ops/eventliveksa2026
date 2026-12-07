#!/usr/bin/env node
// NMO extract-routes — render each route of a running site in Chromium and capture its REAL
// content (as users see it) into seo/routes.json for seo-static-routes.mjs.
// Nothing is written by hand or invented: titles, descriptions, headings, text, links and
// image alts all come from the rendered page.
//
// Usage:
//   node extract-routes.mjs --base http://localhost:4173 --site https://www.example.com \
//        [--sitemap public/sitemap.xml | --paths "/,/about"] [--out seo/routes.json] [--max 120]
// Existing keys in --out (site, jsonLdGlobal, llms, robots...) are preserved; routes are replaced.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = await import("playwright")); }

const a = process.argv.slice(2); const opt = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const base = opt("--base").replace(/\/$/, ""); const site = opt("--site").replace(/\/$/, "");
const out = opt("--out", "seo/routes.json"); const max = +opt("--max", 120); const maxBytes = +opt("--max-bytes", 60000);
let paths = [];
if (opt("--paths")) paths = opt("--paths").split(",").map((s) => s.trim());
const readSitemap = (f, seen = new Set()) => {
  if (seen.has(f) || !fs.existsSync(f)) return []; seen.add(f);
  const x = fs.readFileSync(f, "utf8"); const locs = [...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
  if (/<sitemapindex/.test(x)) return locs.flatMap((l) => readSitemap(path.join(path.dirname(f), new URL(l).pathname), seen));
  return locs.map((l) => new URL(l).pathname);
};
if (opt("--sitemap")) paths.push(...readSitemap(opt("--sitemap")));
if (!paths.length) paths = ["/"];
paths = [...new Set(paths.map((p) => (p === "" ? "/" : p.replace(/\/+$/, "") || "/")))].slice(0, max);

const prev = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : {};
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ar-SA" });
const routes = []; const report = [];
for (const p of paths) {
  const page = await ctx.newPage();
  try {
    const resp = await page.goto(base + p, { waitUntil: "networkidle", timeout: 45000 });
    await page.waitForTimeout(1200);
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 100)); } window.scrollTo(0, 0); });
    await page.waitForTimeout(600);
    const r = await page.evaluate(({ site, base }) => {
      const KEEP = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "P", "UL", "OL", "LI", "A", "STRONG", "B", "EM", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "IMG", "SECTION", "ARTICLE", "HEADER", "FOOTER", "NAV", "MAIN", "ADDRESS", "BLOCKQUOTE", "FIGURE", "FIGCAPTION", "DETAILS", "SUMMARY", "DL", "DT", "DD", "TIME", "BR"]);
      const SKIP = new Set(["SCRIPT", "STYLE", "SVG", "NOSCRIPT", "IFRAME", "CANVAS", "VIDEO", "AUDIO", "TEMPLATE", "INPUT", "SELECT", "TEXTAREA", "FORM", "DIALOG"]);
      const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const escA = (s) => esc(s).replace(/"/g, "&quot;");
      const abs = (u) => { try { const x = new URL(u, location.href); return x.origin === new URL(base).origin ? site + x.pathname + x.search + x.hash : x.href; } catch { return u; } };
      const hidden = (el) => { const s = getComputedStyle(el); return s.display === "none" || s.visibility === "hidden" || el.getAttribute("aria-hidden") === "true" || el.hidden; };
      function walk(n) {
        if (n.nodeType === 3) return esc(n.nodeValue.replace(/\s+/g, " "));
        if (n.nodeType !== 1 || SKIP.has(n.tagName) || hidden(n)) return "";
        const seen = new Set(); const inner = [...n.childNodes].map(walk).filter((x) => { const k = x.replace(/\s+/g, " ").trim(); if (k.length > 15 && seen.has(k)) return false; seen.add(k); return true; }).join("");
        const t = n.tagName;
        if (t === "IMG") { const alt = n.getAttribute("alt"); const src = n.currentSrc || n.getAttribute("src"); return alt && src && !src.startsWith("data:") ? `<img src="${escA(abs(src))}" alt="${escA(alt)}" loading="lazy">` : ""; }
        if (t === "BR") return "<br>";
        if (!KEEP.has(t)) return inner.trim() ? " " + inner + " " : inner;
        if (!inner.replace(/<[^>]+>|\s/g, "")) return "";
        const tag = t.toLowerCase();
        if (t === "A") { const h = n.getAttribute("href"); if (!h || h.startsWith("javascript:")) return inner; return `<a href="${escA(abs(h))}">${inner.trim()}</a>`; }
        return `<${tag}>${inner.trim()}</${tag}>`;
      }
      const root = document.getElementById("root") || document.body;
      let html = walk(root).replace(/\s+/g, " ").replace(/>\s+</g, "><").trim();
      // Pages whose visible title is an <h2>: promote the first one so the static copy has one <h1>.
      if (!/<h1>/.test(html)) html = html.replace(/<h2>([\s\S]*?)<\/h2>/, "<h1>$1</h1>");
      const meta = (n) => document.querySelector(`meta[name="${n}"],meta[property="${n}"]`)?.getAttribute("content") || "";
      const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].filter((s) => !s.closest("head") || s.hasAttribute("data-rh")).map((s) => { try { return JSON.parse(s.textContent); } catch { return null; } }).filter(Boolean);
      return { title: document.title, description: meta("description"), html, h1: [...root.querySelectorAll("h1")].map((h) => h.innerText.trim()), words: root.innerText.split(/\s+/).filter(Boolean).length, ld };
    }, { site, base });
    const status = resp?.status() ?? 0;
    let html = r.html; if (Buffer.byteLength(html) > maxBytes) { html = html.slice(0, maxBytes); html = html.slice(0, html.lastIndexOf("</")).replace(/<[^>]*$/, ""); }
    const old = (prev.routes || []).find((x) => x.path === p) || {};
    routes.push({ ...old, path: p, title: r.title, description: r.description, html, ...(r.ld.length ? { jsonLd: r.ld } : {}) });
    report.push(`${status} ${p} | words=${r.words} h1=${r.h1.length} | ${r.title.slice(0, 60)}`);
  } catch (e) { report.push(`ERR ${p} ${e.message.slice(0, 100)}`); }
  await page.close();
}
await browser.close();
const cfg = { site, ...prev, routes, lastmod: new Date().toISOString().slice(0, 10) };
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(cfg, null, 2) + "\n");
console.log(report.join("\n")); console.log(`[extract] ${routes.length} route(s) → ${out}`);
