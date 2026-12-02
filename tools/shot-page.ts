/**
 * Screenshots of the page in replay mode (README figures, checks).
 *   npx tsx tools/shot-page.ts <base url> <out dir> [w] [h]
 */
import { chromium } from "playwright-core";
const [base, out, w = "1400", h = "820"] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: Number(w), height: Number(h) } });
const errs: string[] = [];
p.on("pageerror", (e) => errs.push(e.message));
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
await p.goto(`${base}?mode=replay`);
await p.waitForFunction("window.__tt && window.__tt.ready", null, { timeout: 120000 });
await p.waitForTimeout(1000);
await p.screenshot({ path: `${out}/p-home.png` });
await p.click("#lyCams");
await p.evaluate("window.__tt.showView(window.__tt.views.slice().sort((a, b) => a.psnr - b.psnr)[0])");
await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/p-cams.png` });
await p.click("#lyCams");
await p.click("#chips button:nth-child(1)");
await p.waitForTimeout(1500);
await p.screenshot({ path: `${out}/p-ask.png` });
await p.click('.tabs button[data-tab="chart"]');
await p.waitForTimeout(500);
await p.screenshot({ path: `${out}/p-chart.png` });
console.log("problems", await p.evaluate("window.__tt.problems.length"), "errors", JSON.stringify(errs));
await b.close();
