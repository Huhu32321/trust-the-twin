/**
 * Questions about where the reconstruction can be trusted, answered from the region table
 * (public/quality/regions.json). Shared by the page and the evaluation.
 *
 *   constrained  the model only chooses regions and what the question is about; the answer's
 *                numbers are written by code from the table (answerText)
 *   free         the model writes the whole answer, numbers included, from the same table
 *
 * Either way the page highlights the chosen regions in 3D.
 */
import { z } from "zod";
import type { ChatOptions } from "../core/llm/chat.ts";

export interface Region {
  id: string;
  name: string;
  points: number;
  centre: [number, number, number];
  track_mean: number;
  photos_median: number;
  weak_share: number;
  error_median_px: number;
  heldout_views: string[];
  heldout_psnr_mean: number | null;
}
export type QaMode = "constrained" | "free";

/** Suggested questions on the page (recorded for the online version by tools/record-qa.ts). */
export const CHIPS = ["Where should I take more photos first?", "Can I trust the arch itself?", "Which side of the arch is weakest?", "Are the trees above the arch trustworthy?"];

export const ConstrainedReply = z.object({
  regions: z.array(z.string()).describe("ids of the regions the answer is about, most relevant first"),
  aspect: z.enum(["coverage", "geometry", "appearance", "overall"]).describe("what the question is about"),
  note: z.string().describe("one short sentence of advice or interpretation, WITHOUT any numbers"),
});
export const FreeReply = z.object({
  regions: z.array(z.string()).describe("ids of the regions the answer is about, most relevant first"),
  answer: z.string().describe("the answer for the user, two or three sentences"),
});
export type ConstrainedReply = z.infer<typeof ConstrainedReply>;
export type FreeReply = z.infer<typeof FreeReply>;

export function regionTable(regions: Region[]): string {
  const head = "id | name | sparse points | photos that see it (median) | photos each point was matched in (mean) | share of points matched in fewer than 3 photos | reprojection error px (median) | held-out views covering it | their mean PSNR dB";
  const rows = regions.map((r) => [r.id, r.name, r.points, r.photos_median, r.track_mean, r.weak_share, r.error_median_px, r.heldout_views.length, r.heldout_psnr_mean ?? "none"].join(" | "));
  return [head, ...rows].join("\n");
}

const SYSTEM_COMMON = [
  "You help someone decide which parts of a 3D reconstruction (a Gaussian-splat digital twin of a small park with a stone arch, made from photographs) they can trust, and where more photos are needed.",
  "You get a table of regions with quality numbers:",
  "- photos that see it: how many training photos have the region in view (more = better covered);",
  "- photos each point was matched in: track length of the sparse points (more = better constrained);",
  "- share matched in fewer than 3 photos: weakly observed points (lower = better);",
  "- reprojection error: how consistently the geometry fits the photos (lower = better);",
  "- held-out PSNR: how close the reconstruction's renders are to photos it was not trained on (higher = better; a region seen by few held-out views is checked less).",
  "Answer only from the table. If the question is about a part of the scene, map it to the matching region ids.",
];

export function qaRequest(question: string, regions: Region[], mode: QaMode): ChatOptions<typeof ConstrainedReply | typeof FreeReply> {
  const system =
    mode === "constrained"
      ? [...SYSTEM_COMMON, "Do not write any numbers: the app writes the numbers itself from the table. Return the region ids, what the question is about (coverage, geometry, appearance or overall), and one short sentence without numbers."].join("\n")
      : [...SYSTEM_COMMON, "Write the answer yourself and support it with numbers from the table."].join("\n");
  return {
    system,
    messages: [{ role: "user", content: `Regions:\n${regionTable(regions)}\n\nQuestion: ${question}\n\nReply with JSON.` }],
    jsonSchema: mode === "constrained" ? ConstrainedReply : FreeReply,
    maxTokens: 400,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The constrained answer: code writes every number. */
export function answerText(r: ConstrainedReply, regions: Region[]): string {
  const byId = new Map(regions.map((x) => [x.id, x]));
  const chosen = r.regions.map((id) => byId.get(id)).filter((x): x is Region => !!x);
  if (!chosen.length) return "I could not match the question to a part of the scene.";
  const med = (f: (x: Region) => number) => {
    const v = regions.map(f).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  };
  const parts = chosen.map((x) => {
    const bits: string[] = [];
    if (r.aspect === "coverage" || r.aspect === "overall") bits.push(`seen by ${x.photos_median} photos (median over regions ${med((y) => y.photos_median)}), ${pct(x.weak_share)} of its points matched in fewer than 3 photos`);
    if (r.aspect === "geometry" || r.aspect === "overall") bits.push(`reprojection error ${x.error_median_px.toFixed(2)} px (median over regions ${med((y) => y.error_median_px).toFixed(2)})`);
    if (r.aspect === "appearance" || r.aspect === "overall")
      bits.push(x.heldout_psnr_mean === null ? "no held-out photo covers it" : `${x.heldout_views.length} held-out photos cover it, mean PSNR ${x.heldout_psnr_mean.toFixed(1)} dB`);
    return `${capital(x.name)}: ${bits.join("; ")}.`;
  });
  const note = /\d/.test(r.note) ? "" : ` ${r.note.trim()}`;
  return parts.join(" ") + note;
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Every number in a text, as written (digits, decimals, percents). */
export function numbersIn(text: string): { raw: string; value: number; percent: boolean }[] {
  return [...text.matchAll(/(\d+(?:\.\d+)?)\s*(%|percent)?/g)].map((m) => ({ raw: m[0], value: Number(m[1]), percent: !!m[2] }));
}

/** Numbers in the text that are not in the table (allowing rounding, shares as percents, and the region names' own numbers). */
export function unsupportedNumbers(text: string, regions: Region[]): string[] {
  const vals: number[] = [3, 15];
  for (const r of regions) {
    vals.push(r.points, r.photos_median, r.track_mean, r.weak_share, r.weak_share * 100, r.error_median_px, r.heldout_views.length);
    if (r.heldout_psnr_mean !== null) vals.push(r.heldout_psnr_mean);
    for (const m of r.name.matchAll(/\d+(?:\.\d+)?/g)) vals.push(Number(m[0]));
  }
  // a number is supported if it is a table value rounded to one or more decimals, or to a whole number
  const ok = (v: number) => vals.some((t) => Math.abs(t - v) <= 0.051 || (Number.isInteger(v) && Math.abs(t - v) < 0.5001));
  return numbersIn(text).filter((n) => !ok(n.value)).map((n) => n.raw.trim());
}
