/**
 * Eval task (eval/RUBRIC.md). One case = one question about the reconstruction's quality.
 *
 *   region_ok     1 if the regions the reply names are exactly the expected ones (order ignored)
 *   first_ok      1 if the first region named is the first expected one
 *   numbers_ok    1 if every number in the text shown to the user is in the region table (rounding allowed)
 *   bad_numbers   count of numbers in the shown text that are not in the table
 *
 * constrained: shown text = answerText() (numbers written by code) + the model's note (dropped if it has digits)
 * free:        shown text = the model's answer
 */
import { readFileSync } from "node:fs";
import type { Ask, Case, Condition, EvalOutcome } from "../core/eval/run.ts";
import type { ProviderId } from "../core/llm/types.ts";
import { answerText, qaRequest, unsupportedNumbers, type ConstrainedReply, type FreeReply, type QaMode, type Region } from "../src/qa.ts";

const regions = (JSON.parse(readFileSync("public/quality/regions.json", "utf8")) as { regions: Region[] }).regions;

export async function evaluate(raw: Case, cond: Condition, ask: Ask): Promise<EvalOutcome> {
  const c = raw as Case & { question: string; gold: string[] };
  const mode = cond.qa as QaMode;
  const r = await ask({ ...qaRequest(c.question, regions, mode), provider: cond.provider as ProviderId, model: cond.model });
  if (r.error || !r.json) return { scores: { region_ok: null, first_ok: null, numbers_ok: null, bad_numbers: null }, error: r.error?.code ?? "no reply" };
  const reply = r.json as ConstrainedReply | FreeReply;
  const shown = mode === "constrained" ? answerText(reply as ConstrainedReply, regions) : (reply as FreeReply).answer;
  const bad = unsupportedNumbers(shown, regions);
  const got = [...new Set(reply.regions)];
  return {
    scores: {
      region_ok: got.length === c.gold.length && c.gold.every((g) => got.includes(g)) ? 1 : 0,
      first_ok: got[0] === c.gold[0] ? 1 : 0,
      numbers_ok: bad.length ? 0 : 1,
      bad_numbers: bad.length,
    },
    answer: `[${got.join(",")}] ${shown}`,
    extra: { bad, aspect: (reply as ConstrainedReply).aspect ?? null },
  };
}
