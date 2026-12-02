/**
 * Post-hoc (not preregistered): re-check the free answers' numbers with thousands separators handled.
 * The preregistered checker (src/qa.ts numbersIn) splits "22,557" into 22 and 557.
 *   npx tsx tools/posthoc-numbers.ts eval/out/<stamp>
 */
import { readFileSync } from "node:fs";
import { unsupportedNumbers, type Region } from "../src/qa.ts";
const regions = (JSON.parse(readFileSync("public/quality/regions.json", "utf8")) as { regions: Region[] }).regions;
const rows = readFileSync(`${process.argv[2]}/results.csv`, "utf8").trim().split("\n");
const head = rows[0].split(",");
let n = 0, ok = 0;
const perRun: Record<string, [number, number]> = {};
for (const line of rows.slice(1)) {
  const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'));
  const r = Object.fromEntries(head.map((h, i) => [h, cells[i]]));
  if (r.condition !== "free") continue;
  const text = r.answer.replace(/^\[[^\]]*\]\s*/, "").replace(/(\d),(\d{3})/g, "$1$2");
  const bad = unsupportedNumbers(text, regions);
  n++;
  if (!bad.length) ok++;
  const pr = (perRun[r.run] ??= [0, 0]);
  pr[0]++;
  if (!bad.length) pr[1]++;
  if (bad.length) console.log(r.case, r.run, bad);
}
console.log(`free answers with every number in the table (thousands separators handled): ${ok}/${n}`, Object.entries(perRun).map(([k, [a, b]]) => `run ${k}: ${b}/${a}`).join(", "));
