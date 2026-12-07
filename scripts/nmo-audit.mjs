#!/usr/bin/env node
// NMO technical SEO / AEO / GEO auditor (no dependencies, Node >= 18).
// Complements OpenAEO: checks what a crawler that does NOT run JavaScript receives.
//
// Usage:
//   node nmo-audit.mjs https://www.example.com            # live site
//   node nmo-audit.mjs --dist ./dist --site https://x.com  # built output, before deploy
//   add --json for machine-readable output, --links to check internal links (live only)
//
// Behind the cloud proxy run with: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const distDir = opt("--dist");
const target = distDir ? (opt("--site") || "https://localhost") : args.find((a) => !a.startsWith("--"));
if (!target) { console.error("usage: nmo-audit.mjs <url> | --dist <dir> --site <url> [--json] [--links]"); process.exit(2); }
const base = new URL(/^https?:/.test(target) ? target : "https://" + target);

const UAS = {
  Googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  Bingbot: "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  GPTBot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot",
  "OAI-SearchBot": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot",
  ClaudeBot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
  PerplexityBot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  Browser: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};
const AI_TOKENS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Google-Extended", "Googlebot", "Bingbot", "Applebot", "Applebot-Extended", "CCBot"];

async function get(u, ua = UAS.Browser, method = "GET") {
  if (distDir) {
    const p = new URL(u).pathname;
    let f = path.join(distDir, decodeURIComponent(p));
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    if (!fs.existsSync(f)) {
      // SPA fallback is how Vercel rewrites behave; static files must exist to count.
      if (!path.extname(p)) f = path.join(distDir, "index.html"); else return { status: 404, text: "", ms: 0, headers: {} };
    }
    return { status: 200, text: fs.readFileSync(f, "utf8"), ms: 0, headers: {}, finalUrl: u };
  }
  const t0 = Date.now();
  try {
    const r = await fetch(u, { method, headers: { "user-agent": ua, accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(25000) });
    const text = method === "HEAD" ? "" : await r.text();
    return { status: r.status, text, ms: Date.now() - t0, headers: Object.fromEntries(r.headers), finalUrl: r.url };
  } catch (e) { return { status: 0, text: "", ms: Date.now() - t0, error: String(e.cause?.code || e.message), headers: {} }; }
}

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
function visibleText(html) {
  const body = (html.match(/<body[\s\S]*<\/body>/i) || [html])[0];
  return decode(body.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<svg[\s\S]*?<\/svg>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
const attr = (tag, name) => { const m = tag.match(new RegExp(name + `\\s*=\\s*("([^"]*)"|'([^']*)')`, "i")); return m ? decode(m[2] ?? m[3]) : undefined; };
const metas = (html) => [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
const meta = (html, key) => { for (const t of metas(html)) { const k = attr(t, "name") || attr(t, "property"); if (k && k.toLowerCase() === key) return attr(t, "content"); } };
const links = (html, rel) => [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).filter((t) => (attr(t, "rel") || "").toLowerCase().split(/\s+/).includes(rel));

function jsonLd(html) {
  const out = []; const types = new Set();
  for (const m of html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1]); out.push(j); } catch { out.push({ __invalid: true }); }
  }
  const walk = (o) => { if (Array.isArray(o)) return o.forEach(walk); if (o && typeof o === "object") { const t = o["@type"]; (Array.isArray(t) ? t : t ? [t] : []).forEach((x) => types.add(x)); Object.values(o).forEach(walk); } };
  walk(out);
  return { blocks: out.length, invalid: out.filter((o) => o.__invalid).length, types: [...types] };
}

function robotsAllows(txt, ua, p = "/") {
  // Minimal robots.txt evaluator: picks the most specific group, longest-match rule.
  const groups = []; let cur = null; let lastWasUA = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(); if (!line) continue;
    const [k, ...v] = line.split(":"); const key = k.trim().toLowerCase(); const val = v.join(":").trim();
    if (key === "user-agent") { if (!lastWasUA || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(val.toLowerCase()); lastWasUA = true; }
    else { lastWasUA = false; if (cur && (key === "allow" || key === "disallow")) cur.rules.push({ allow: key === "allow", path: val }); }
  }
  const u = ua.toLowerCase();
  let g = groups.find((x) => x.agents.some((a) => a !== "*" && u.includes(a))) || groups.find((x) => x.agents.includes("*"));
  if (!g) return true;
  let best = null;
  for (const r of g.rules) { if (!r.path) continue; const rx = new RegExp("^" + r.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$")); if (rx.test(p) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r; }
  return best ? best.allow : true;
}

const report = { target: base.href, mode: distDir ? "dist" : "live", date: new Date().toISOString(), checks: {}, issues: [] };
const issue = (sev, msg) => report.issues.push({ sev, msg });

const home = await get(base.href);
report.checks.http = { status: home.status, ms: home.ms, bytes: home.text.length, finalUrl: home.finalUrl, error: home.error, xRobotsTag: home.headers["x-robots-tag"] };
if (home.status !== 200) issue("critical", `Homepage returned ${home.status || home.error}`);
if (home.headers["x-robots-tag"]?.includes("noindex")) issue("critical", "X-Robots-Tag noindex header");
const html = home.text;

// Crawler access (live only): same URL fetched with each crawler UA.
if (!distDir) {
  report.checks.botAccess = {};
  await Promise.all(Object.entries(UAS).map(async ([n, ua]) => { const r = await get(base.href, ua); report.checks.botAccess[n] = { status: r.status, words: visibleText(r.text).split(" ").filter(Boolean).length }; if (r.status >= 400 || r.status === 0) issue("critical", `${n} receives HTTP ${r.status || r.error} (WAF/CDN block?)`); }));
}

// Content without JavaScript
const text = visibleText(html); const words = text ? text.split(" ").length : 0;
const rootEmpty = /<div[^>]*id=["']root["'][^>]*>\s*<\/div>/i.test(html);
report.checks.noJs = { words, emptyRootDiv: rootEmpty, first300: text.slice(0, 300) };
if (words < 150) issue("critical", `Only ${words} words readable without JavaScript (CSR). AI crawlers that don't run JS see an empty page — needs SSG/prerender or static fallback.`);

// Head
const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim();
const desc = meta(html, "description");
const canon = links(html, "canonical").map((t) => attr(t, "href"));
const hreflang = links(html, "alternate").filter((t) => attr(t, "hreflang")).map((t) => `${attr(t, "hreflang")}=${attr(t, "href")}`);
const htmlTag = (html.match(/<html\b[^>]*>/i) || [""])[0];
const robotsMeta = meta(html, "robots");
report.checks.head = {
  title, titleLen: title.length, description: desc, descLen: desc?.length || 0, canonical: canon, hreflang,
  lang: attr(htmlTag, "lang"), dir: attr(htmlTag, "dir"), viewport: meta(html, "viewport"), robots: robotsMeta,
  og: { title: meta(html, "og:title"), description: meta(html, "og:description"), image: meta(html, "og:image"), url: meta(html, "og:url"), type: meta(html, "og:type"), locale: meta(html, "og:locale") },
  twitter: meta(html, "twitter:card"),
};
if (!title) issue("high", "Missing <title>"); else if (title.length > 70) issue("low", `Title ${title.length} chars (may truncate)`);
if (!desc) issue("high", "Missing meta description"); else if (desc.length < 70 || desc.length > 180) issue("low", `Meta description length ${desc.length}`);
if (!canon.length) issue("medium", "Missing canonical"); else if (canon.length > 1) issue("high", "Multiple canonicals");
else { try { const c = new URL(canon[0], base); if (!distDir && home.finalUrl && c.host !== new URL(home.finalUrl).host) issue("high", `Canonical host ${c.host} differs from served host ${new URL(home.finalUrl).host}`); } catch { issue("high", "Invalid canonical URL"); } }
if (robotsMeta && /noindex/i.test(robotsMeta)) issue("critical", "meta robots noindex");
if (!attr(htmlTag, "lang")) issue("medium", "Missing <html lang>");
if (!meta(html, "viewport")) issue("high", "Missing viewport meta (mobile)");
if (!meta(html, "og:image")) issue("low", "Missing og:image");

// Structure
const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => visibleText(m[1]));
const h2 = (html.match(/<h2\b/gi) || []).length;
const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
const noAlt = imgs.filter((t) => attr(t, "alt") === undefined).length;
report.checks.structure = { h1: h1s, h2Count: h2, images: imgs.length, imagesMissingAlt: noAlt };
if (h1s.length === 0) issue("medium", "No <h1> in raw HTML"); else if (h1s.length > 1) issue("low", `${h1s.length} <h1> elements`);
if (noAlt) issue("low", `${noAlt} <img> without alt`);

// Structured data
const ld = jsonLd(html); report.checks.jsonLd = ld;
if (!ld.blocks) issue("high", "No JSON-LD structured data"); if (ld.invalid) issue("high", `${ld.invalid} invalid JSON-LD block(s)`);
if (ld.blocks && !ld.types.some((t) => /Organization|LocalBusiness|Store|Corporation|ProfessionalService|HomeAndConstructionBusiness|.*Business$/.test(t))) issue("medium", "No Organization/LocalBusiness entity in JSON-LD");

// Crawl files
const robots = await get(new URL("/robots.txt", base).href);
const robotsTxt = robots.status === 200 && !/<html/i.test(robots.text) ? robots.text : null;
report.checks.robots = { status: robots.status, present: !!robotsTxt, sitemaps: robotsTxt ? [...robotsTxt.matchAll(/^sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [], blocked: robotsTxt ? AI_TOKENS.filter((t) => !robotsAllows(robotsTxt, t)) : [] };
if (!robotsTxt) issue("medium", "robots.txt missing (or SPA fallback HTML served)");
if (report.checks.robots.blocked.length) issue("critical", `robots.txt blocks: ${report.checks.robots.blocked.join(", ")}`);
const smUrl = report.checks.robots.sitemaps[0] || new URL("/sitemap.xml", base).href;
const sm = await get(distDir ? new URL(new URL(smUrl).pathname, base).href : smUrl);
const smOk = sm.status === 200 && /<(urlset|sitemapindex)/i.test(sm.text);
const smUrls = smOk ? [...sm.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]) : [];
report.checks.sitemap = { url: smUrl, valid: smOk, urls: smUrls.length, sample: smUrls.slice(0, 5) };
if (!smOk) issue("medium", "sitemap.xml missing/invalid (or SPA fallback HTML served)");
else if (!distDir && smUrls.some((u) => { try { return new URL(u).host !== new URL(home.finalUrl || base).host; } catch { return true; } })) issue("medium", "Sitemap lists URLs on a different host than the served one");
const llms = await get(new URL("/llms.txt", base).href);
report.checks.llmsTxt = { present: llms.status === 200 && !/<html/i.test(llms.text) && llms.text.trim().length > 20 };
if (!report.checks.llmsTxt.present) issue("low", "llms.txt missing (helper file only — not required for indexing)");

// Entity / contact signals in raw HTML
const phone = /(\+?966|05)\d[\d\s-]{7,}/.test(text) || /tel:/.test(html);
report.checks.entity = { phoneVisible: phone, emailVisible: /[\w.-]+@[\w-]+\.[\w.]+/.test(text), addressHint: /(الرياض|جدة|الدمام|مكة|المدينة|Riyadh|Jeddah|Dammam|السعودية|Saudi)/i.test(text), whatsapp: /wa\.me|whatsapp/i.test(html), faqVisible: /(الأسئلة الشائعة|FAQ|أسئلة)/i.test(text) };
if (!phone && words >= 150) issue("medium", "No phone number readable in raw HTML");

// Internal links (raw HTML) and optional broken-link check
const hrefs = [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)].map((m) => m[1]);
const internal = [...new Set(hrefs.map((h) => { try { const u = new URL(h, base); return u.host === base.host || u.host === new URL(home.finalUrl || base).host ? u.href.split("#")[0] : null; } catch { return null; } }).filter(Boolean))];
report.checks.links = { anchorsInRawHtml: hrefs.length, internalUnique: internal.length };
if (flag("--links") && !distDir) {
  const toCheck = [...new Set([...internal, ...smUrls])].slice(0, 60); const broken = [];
  await Promise.all(toCheck.map(async (u) => { const r = await get(u, UAS.Googlebot); if (r.status >= 400 || r.status === 0) broken.push(`${r.status || r.error} ${u}`); }));
  report.checks.links.checked = toCheck.length; report.checks.links.broken = broken;
  if (broken.length) issue("high", `${broken.length} broken internal/sitemap URL(s)`);
}

const weights = { critical: 25, high: 10, medium: 5, low: 2 };
report.score = Math.max(0, 100 - report.issues.reduce((s, i) => s + weights[i.sev], 0));
if (flag("--json")) { console.log(JSON.stringify(report, null, 2)); process.exit(0); }
console.log(`\nNMO audit — ${report.target} (${report.mode})  score ${report.score}/100`);
console.log(`HTTP ${report.checks.http.status} ${report.checks.http.ms}ms ${report.checks.http.bytes}B | no-JS words: ${words} | title: ${title.slice(0, 80)}`);
console.log(`JSON-LD: ${ld.types.join(", ") || "none"} | robots.txt: ${report.checks.robots.present} | sitemap: ${smOk} (${smUrls.length}) | llms.txt: ${report.checks.llmsTxt.present}`);
if (report.checks.botAccess) console.log("Bots:", Object.entries(report.checks.botAccess).map(([k, v]) => `${k}=${v.status}`).join(" "));
for (const i of report.issues) console.log(`  [${i.sev}] ${i.msg}`);
