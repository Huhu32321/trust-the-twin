# Trust the Twin: reconstruction quality shown where it applies

A 3D Gaussian-splat digital twin looks equally convincing everywhere, but it is not equally reliable everywhere. This prototype takes the quality data the reconstruction already produces (which photos saw which part, how well the geometry fits, how close renders are to photos it never saw) and puts it **into the scene**: a heatmap on the sparse points, the cameras that took the photos, and markers on problem areas. A conventional per-photo PSNR chart sits next to it for comparison, and questions like *"where should I take more photos first?"* are answered from the same data.

**[Open it online](https://huhu32321.github.io/trust-the-twin/)** (questions: the suggested ones are recorded; run it locally to ask your own).

![Quality heatmap, cameras and problem markers in the reconstruction; the worst held-out photo opened on the right](docs/situated.jpg)

<!-- GIF goes here (≤ 8 MB), recorded with ?demo=1 -->

## Why

Reconstruction quality is usually reported as one number per held-out photo, or one number per scene (here: 22.75 dB PSNR). Someone who has to act on the twin (a conservator deciding what to re-photograph, a site manager deciding which measurements to rely on) needs to know **where** it is good or bad, in the space itself. Situated visualization places data in the physical or virtual environment it refers to (e.g. Bressa et al., 2022; Lee et al., 2024). The question this prototype prepares for: **does seeing quality in place help people decide where a reconstruction can be trusted and where to re-capture, faster or better than the usual 2D chart?** It builds the two conditions such a study would compare; it does not run the study.

## What is shown

The scene is a splat of St. Audoen's Park, Dublin, reconstructed from 147 of the author's own photos: 128 for training, 19 held out (from the [stone-by-stone](https://github.com/Huhu32321/stone-by-stone) pipeline). Every quality number comes from that run; nothing is re-rendered.

| View | Data | Where it comes from |
|---|---|---|
| **(a) Heatmap** on 0.5 m voxels of the sparse point cloud | photos that see the voxel; photos each point was matched in (track length); reprojection error | COLMAP model the splat was trained on (37,754 points within 14 m) |
| **(b) Cameras** | 128 training photos (grey) and 19 held-out photos coloured by PSNR; click one to see photo, render and difference, or look from its position | camera poses + the splat stage's held-out renders |
| **(c) Problem areas** (5 markers) | voxels seen by few photos (bottom 20%) or with points matched in under 3.5 photos on average, **and** looked at by a held-out photo below 21 dB, grouped on a 2 m grid | (a) + (b) |
| **2D chart** | PSNR per held-out photo, sorted, same colours | the splat stage |

One colour scale throughout: lighter = more trustworthy, darker = less. The held-out mean recomputed from the per-photo values is **22.75 dB** PSNR (SSIM 0.819, LPIPS 0.232), the same as the reconstruction's own report. The chart shows that one held-out photo (IMG_6735, 15.0 dB) is far below the rest (the next lowest is 19.6 dB); the scene shows where it was taken and what it was looking at, which the chart cannot.

![Conventional view: PSNR per held-out photo](docs/chart.jpg)

## Questions about the data

The suggested questions go to `deepseek-chat` with a table of seven named regions (the arch, its four sides, the surroundings, the canopy above 3 m) and their numbers. On the page the model only chooses regions and what the question is about; **the app writes every number** from the table and highlights the regions in the scene.

A small check, fixed before running ([`eval/RUBRIC.md`](eval/RUBRIC.md)): 12 questions with expected regions from written rules (e.g. *"photographed from the fewest viewpoints"* = lowest photo count), 3 runs, temperature 0, comparing that constrained answer with a free answer the model writes itself, numbers included.

![Region choice and number faithfulness, constrained vs free](docs/qa.png)

| | First region named is right | Names exactly the expected regions | Every number shown is in the data |
|---|---|---|---|
| **Constrained** (code writes numbers) | **1.00** | 0.58 | **1.00** |
| **Free** (model writes numbers) | **1.00** | 0.44 (0.42–0.50) | 0.78 (0.67–0.83) as preregistered; **1.00** after fixing the checker (see below) |

- Both point at the right region first every time. They miss "exactly the expected regions" because they often rank several regions (*"canopy first, then the right and left sides"*), which the strict rule counts as wrong.
- The free answers' "unsupported numbers" are a bug in the preregistered checker: it split *"22,557 points"* into 22 and 557. With thousands separators handled ([`tools/posthoc-numbers.ts`](tools/posthoc-numbers.ts), not preregistered), all 36 free answers use only numbers from the table. On a seven-row table the model copies numbers faithfully; the constrained version guarantees it, but here it was not needed.

## Run it

```bash
npm install
cp .env.example .env     # DEEPSEEK_API_KEY (any provider in core/llm works)
npm run proxy            # terminal 1
npm run dev              # terminal 2: http://localhost:5181
npm run eval             # 12 questions × 2 conditions × 3 runs, ≈ 3 min
```

Rebuilding the data needs the stone-by-stone outputs and Python with `pycolmap`: `python tools/prepare_scene.py --src <outputs/entrance> --out public/scene`, then `python tools/quality.py --src <outputs/entrance>`. People visible in three held-out photos are blurred in the published thumbnails (`BLUR` in `tools/quality.py`).

## How it works

```
COLMAP model ─┬─► prepare_scene.py: gravity-aligned frame (camera up vectors + RANSAC ground plane), scale from camera height,
splat .ply ───┘    cropped and pruned splat (900k of 3M, 29 MB), cameras, sparse points
held-out renders ─► quality.py: voxels (points, track, error, photo coverage), region table, 640 px photo / render / difference
                    ─► page (src/main.ts): Spark splat + three.js layers, 2D chart, questions (src/qa.ts)
```

## Limits and next questions

- **The study this is built for.** Give conservators or site managers a task ("mark the three places you would re-photograph", "can this wall be measured?") with the situated view or the 2D chart, and compare decisions against where quality is actually low. Do people trust the heatmap or the photorealistic splat when they disagree?
- **Per-pixel quality in 3D.** The heatmap uses sparse-point statistics. Back-projecting per-pixel errors of held-out renders onto the splat (with depth and occlusion) would show *appearance* quality where it applies, not only geometry and coverage.
- **Coverage is not correctness.** A region seen by many photos can still be wrong (reflections, moving leaves). Which combination of signals predicts where a twin misleads people?
- **Suggesting where to stand.** The problem markers could become suggested camera positions for re-capture, shown as ghost cameras in the scene or in AR on site.
- Limits: one scene; quality signals chosen by the author; no user study; scale is approximate (set from the camera height, the capture has no scale reference).

## Credits

- Bressa, N., Korsgaard, H., Tabard, A., Houben, S., & Vermeulen, J. (2022). What's the Situation with Situated Visualization? A Survey and Perspectives on Situatedness. *IEEE TVCG*, 28(1).
- Lee, B., Sedlmair, M., & Schmalstieg, D. (2024). Design Patterns for Situated Visualization in Augmented Reality. *IEEE TVCG*, 30(1).
- [Spark](https://github.com/sparkjsdev/spark) (MIT), [three.js](https://threejs.org) (MIT). Scene: own photographs, reconstructed with COLMAP and LichtFeld Studio.
