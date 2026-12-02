# Evaluation rubric

Fixed before the first evaluation run (this file, `cases.jsonl`, `conditions.json`, `task.ts` and the region table `public/quality/regions.json` are committed first).

## Question

A user asks where a reconstruction can be trusted ("where should I take more photos first?", "can I trust the arch?"). An LLM reads a table of per-region quality numbers and answers. Does it point at the right part of the scene, and do the numbers it shows come from the data?

## Setup

- Region table: 7 named regions of the `entrance` reconstruction (`tools/quality.py`), each with the number of training photos that see it, mean track length, share of weakly matched points (fewer than 3 photos), median reprojection error, and the held-out views that cover it with their mean PSNR.
- 12 questions (`cases.jsonl`). The expected regions follow fixed rules written next to each case (e.g. "fewest viewpoints" = lowest photo count; "where to take more photos first" = the region worst on both weak share and reprojection error). Questions about a named part expect that part.
- Conditions (`conditions.json`), `deepseek-chat` (reported as `deepseek-flash`), temperature 0, 3 runs:
  - `constrained`: the model returns region ids, the aspect asked about and one sentence without numbers; code writes the numbers from the table.
  - `free`: the model writes the answer itself, with numbers from the table.

## Metrics

| Metric | Definition |
|---|---|
| `region_ok` | the set of regions the reply names equals the expected set |
| `first_ok` | the first region named is the first expected one |
| `numbers_ok` | every number in the text shown to the user is a table value, allowing rounding to fewer decimals or a whole number, and shares written as percents |
| `bad_numbers` | how many numbers in the shown text are not in the table |

Mean over runs (each run = mean over questions), min–max over runs.

## Caveats fixed in advance

- The rules for the expected regions are the author's; "where to take more photos" could reasonably weigh the measures differently.
- The table is small (7 rows), so picking regions is easier than in a large scene.
