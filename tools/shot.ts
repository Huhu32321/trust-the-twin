/** Screenshot a page once it sets window.__done: npx tsx tools/shot.ts <url> <out.png> [w] [h] */
import { chromium } from "playwright-core";
const [url, out, w = "1280", h = "720"] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", args: (process.env.GL === "soft" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]) });
const p = await b.newPage({ viewport: { width: Number(w), height: Number(h) } });
const errs: string[] = [];
p.on("pageerror", (e) => errs.push(e.message));
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
const t0 = Date.now();
await p.goto(url);
try { await p.waitForFunction("window.__done === true", null, { timeout: Number(process.env.WAIT ?? 180000) }); } catch { console.log("timeout"); }
await p.screenshot({ path: out });
console.log(`ready in ${((Date.now() - t0) / 1000).toFixed(1)} s; errors: ${JSON.stringify(errs).slice(0, 400)}`);
await b.close();
