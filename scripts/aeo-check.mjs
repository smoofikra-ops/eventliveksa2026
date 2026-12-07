// Calls OpenAEO's aeo_check_html MCP tool on local HTML files. Usage: node aeo-check.mjs file1.html [file2...]
import { spawn } from "node:child_process"; import fs from "node:fs";
const files = process.argv.slice(2);
const p = spawn("npx", ["-y", "openaeo-audit", "mcp"], { stdio: ["pipe", "pipe", "ignore"] });
let buf = ""; const pending = new Map();
p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(line); pending.get(m.id)?.(m); } catch {} } });
const call = (id, method, params) => new Promise((r) => { pending.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
await call(1, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "nmo", version: "1" } });
let id = 2;
for (const f of files) {
  const r = await call(id++, "tools/call", { name: "aeo_check_html", arguments: { html: fs.readFileSync(f, "utf8") } });
  const j = JSON.parse(r.result.content[0].text);
  if (process.env.RAW) console.log(JSON.stringify(j).slice(0, 1500)); console.log(`${f}: ${j.score ?? ""} ${(j.checks || []).map((c) => `${c.ok || c.pass || c.status === "pass" ? "✓" : "✗"}${c.label || c.name || c.id}`).join(" | ")}`);
}
p.kill();
