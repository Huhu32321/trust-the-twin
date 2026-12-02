/**
 * Record the model's replies to the suggested questions (src/qa.ts CHIPS), constrained mode, so the
 * online page can replay them.   npx tsx tools/record-qa.ts  -> public/recordings/
 */
import "dotenv/config";
import { readFileSync, rmSync } from "node:fs";
import { chat } from "../core/llm/chat.ts";
import { directTransport, Recorder } from "../core/replay/node.ts";
import { answerText, CHIPS, qaRequest, type ConstrainedReply, type Region } from "../src/qa.ts";

const regions = (JSON.parse(readFileSync("public/quality/regions.json", "utf8")) as { regions: Region[] }).regions;
rmSync("public/recordings", { recursive: true, force: true });
const t = directTransport({ recorder: new Recorder("public/recordings") });
for (const q of CHIPS) {
  const r = await chat(t, qaRequest(q, regions, "constrained"));
  if (r.error || !r.json) throw new Error(`${q}: ${r.error?.message}`);
  console.log(`${q}\n  [${(r.json as ConstrainedReply).regions}] ${answerText(r.json as ConstrainedReply, regions)}`);
}
