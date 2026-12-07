#!/usr/bin/env node
// Render a page in Chromium (desktop + mobile), report JS-rendered content and console errors,
// and save screenshots. Used to (1) see what users get, (2) prove a change didn't alter the design.
// Usage: node render-check.mjs <url> <outDir> [label]
// Needs Playwright (preinstalled in Claude cloud sessions; locally: npm i -D playwright && npx playwright install chromium)
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = await import("playwright")); }
const [url, out = "./render-out", label = "page"] = process.argv.slice(2);
if (!url) { console.error("usage: render-check.mjs <url> <outDir> [label]"); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const result = { url, label, viewports: {} };
for (const [name, vp] of Object.entries({ desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844, isMobile: true, hasTouch: true } })) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch, deviceScaleFactor: 1 });
  const page = await ctx.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "networkidle", timeout: 60000 }).catch((e) => errors.push("goto: " + e.message.slice(0, 120)));
  await page.waitForTimeout(1500);
  // Scroll to trigger lazy/animated sections, then back to top for a stable screenshot.
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 0); });
  await page.waitForTimeout(800);
  const info = await page.evaluate(() => ({
    title: document.title, words: document.body.innerText.split(/\s+/).filter(Boolean).length,
    h1: [...document.querySelectorAll("h1")].map((e) => e.innerText.trim()).slice(0, 3),
    h2: [...document.querySelectorAll("h2")].map((e) => e.innerText.trim()).slice(0, 15),
    links: [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")).slice(0, 200),
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
    text: document.body.innerText.slice(0, 6000),
  }));
  await page.screenshot({ path: `${out}/${label}-${name}.png`, fullPage: false });
  result.viewports[name] = { loadMs: Date.now() - t0, errors, ...info };
  await ctx.close();
}
await browser.close();
fs.writeFileSync(`${out}/${label}.json`, JSON.stringify(result, null, 2));
const d = result.viewports.desktop, m = result.viewports.mobile;
console.log(`${label}: rendered words desktop=${d.words} mobile=${m.words} | h1=${JSON.stringify(d.h1)} | errors d=${d.errors.length} m=${m.errors.length} | mobile overflow=${m.horizontalOverflow}`);
