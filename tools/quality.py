"""Quality layers for the trust-the-twin viewer, from data the reconstruction already has (no re-rendering).

    python tools/quality.py --src D:/Stone_Reconstraction/outputs/entrance --scene public/scene --out public/quality

Inputs: public/scene/points.bin and cameras.json (written by prepare_scene.py), the splat stage's held-out
renders (03_splat/renders/test/<name>.png and <name>_gt.png).

Writes:
  voxels.json   0.5 m voxels with sparse points: centre, point count, median track length (how many photos
                saw the points = coverage), median reprojection error in pixels (geometric consistency)
  views/        per held-out view: render, ground truth and |render - truth| error map, 640 px wide, webp
                (people blurred, see BLUR)
  regions.json  named regions of the scene with aggregated numbers (input for the question answering)
  summary.json  scene-level numbers, including the held-out PSNR / SSIM / LPIPS means for the README check
"""
import argparse
import json
import os

import numpy as np
from PIL import Image, ImageFilter

ap = argparse.ArgumentParser()
ap.add_argument("--src", required=True)
ap.add_argument("--scene", default="public/scene")
ap.add_argument("--out", default="public/quality")
ap.add_argument("--voxel", type=float, default=0.5)
a = ap.parse_args()
os.makedirs(os.path.join(a.out, "views"), exist_ok=True)

# Regions with a recognisable person, in original pixel coordinates (x0, y0, x1, y1). Checked by eye on all 19 views.
BLUR = {"IMG_6665.JPG": [(450, 320, 720, 860)], "IMG_6787.JPG": [(30, 590, 340, 770)], "IMG_6745.JPG": [(0, 600, 430, 740)]}

cams = json.load(open(os.path.join(a.scene, "cameras.json"), encoding="utf8"))
P = np.fromfile(os.path.join(a.scene, "points.bin"), dtype=np.float32).reshape(-1, 5)
xyz, track, err = P[:, :3], P[:, 3], P[:, 4]
inside = (np.hypot(xyz[:, 0], xyz[:, 2]) < 14) & (xyz[:, 1] > -0.5) & (xyz[:, 1] < 10)
xyz, track, err = xyz[inside], track[inside], err[inside]

# ---------------- camera coverage ----------------
train = [c for c in cams["cameras"] if not c["test"]]


def coverage(pts):
    """How many training photos have each point inside their field of view, in front, within 15 m."""
    n = np.zeros(len(pts), dtype=np.int32)
    for c in train:
        f = np.array(c["fwd"]); u = np.array(c["up"]); r = np.cross(f, u)
        d = pts - np.array(c["c"])
        z = d @ f
        tv = np.tan(np.radians(c["vfov"] / 2)); th = tv * c["aspect"]
        ok = (z > 0.3) & (z < 15) & (np.abs(d @ r) < z * th) & (np.abs(d @ u) < z * tv)
        n += ok
    return n


# ---------------- voxels ----------------
key = np.floor(xyz / a.voxel).astype(np.int32)
uniq, inv = np.unique(key, axis=0, return_inverse=True)
centres = (uniq + 0.5) * a.voxel
cov = coverage(centres)
vox = []
for i, k in enumerate(uniq):
    m = inv == i
    if m.sum() < 3:
        continue
    vox.append([*np.round(centres[i], 3).tolist(), int(m.sum()), round(float(track[m].mean()), 2), round(float(np.median(err[m])), 3), int(cov[i])])
json.dump({"voxel": a.voxel, "fields": ["x", "y", "z", "points", "track_mean", "error_median_px", "photos"], "voxels": vox},
          open(os.path.join(a.out, "voxels.json"), "w", encoding="utf8"), separators=(",", ":"))

# ---------------- held-out views ----------------
test = [c for c in cams["cameras"] if c["test"]]
test_dir = os.path.join(a.src, "03_splat/renders/test")
for c in test:
    base = c["name"].rsplit(".", 1)[0]
    gt = Image.open(os.path.join(test_dir, base + "_gt.png")).convert("RGB")
    rd = Image.open(os.path.join(test_dir, base + ".png")).convert("RGB")
    e = np.abs(np.asarray(rd, np.float32) - np.asarray(gt, np.float32)).mean(2)
    em = Image.fromarray(np.clip(e * 3, 0, 255).astype(np.uint8)).convert("L")
    # error map in a single-hue ramp (dark = right, bright orange = wrong)
    ramp = np.stack([np.linspace(20, 255, 256), np.linspace(24, 140, 256), np.linspace(32, 40, 256)], 1).astype(np.uint8)
    em = Image.fromarray(ramp[np.asarray(em)])
    for box in BLUR.get(c["name"], []):
        for im in (gt, rd, em):
            im.paste(im.crop(box).filter(ImageFilter.GaussianBlur(28)), box[:2])
    W = 640
    H = round(gt.height * W / gt.width)
    for im, tag in ((gt, "truth"), (rd, "render"), (em, "error")):
        im.resize((W, H), Image.LANCZOS).save(os.path.join(a.out, "views", f"{base}_{tag}.webp"), "WEBP", quality=70, method=6)
    c["mae"] = round(float(e.mean()), 2)

# ---------------- regions ----------------
# Fixed, readable regions in the scene frame (arch at the origin, default view from +z). Names are what a user would say.
def region_of(p):
    x, y, z = p
    r = np.hypot(x, z)
    if y > 3.0:
        return "canopy"
    if r < 1.6:
        return "arch"
    if r > 6.5:
        return "surroundings"
    ang = np.degrees(np.arctan2(x, z))  # 0 = towards the default viewpoint (+z)
    if -45 <= ang < 45:
        return "front"
    if 45 <= ang < 135:
        return "right"
    if -135 <= ang < -45:
        return "left"
    return "back"


NAMES = {
    "arch": "the stone arch and gate itself",
    "front": "the paved area in front of the arch (the side of the default view)",
    "back": "the area behind the arch",
    "left": "the left side of the arch (as seen from the default view)",
    "right": "the right side of the arch",
    "surroundings": "the surroundings more than 6.5 m away (railings, street, buildings)",
    "canopy": "the tree canopy and everything above 3 m",
}
lab = np.array([region_of(p) for p in xyz])
regions = []
for rid, name in NAMES.items():
    m = lab == rid
    pts = xyz[m]
    # held-out views that look at this region: the region centre is in front of the camera and within its field of view
    centre = np.median(pts, 0) if m.any() else np.zeros(3)
    seen = []
    for c in test:
        d = centre - np.array(c["c"])
        cosang = d @ np.array(c["fwd"]) / (np.linalg.norm(d) + 1e-9)
        if cosang > np.cos(np.radians(c["vfov"] * 0.6)):
            seen.append(c)
    regions.append({
        "id": rid, "name": name, "points": int(m.sum()),
        "centre": np.round(centre, 2).tolist(),
        "track_mean": round(float(track[m].mean()), 2) if m.any() else None,
        "photos_median": int(np.median(coverage(pts))) if m.any() else None,
        "weak_share": round(float((track[m] < 3).mean()), 3) if m.any() else None,  # seen by fewer than 3 photos
        "error_median_px": round(float(np.median(err[m])), 3) if m.any() else None,
        "heldout_views": [c["name"] for c in seen],
        "heldout_psnr_mean": round(float(np.mean([c["psnr"] for c in seen])), 2) if seen else None,
    })
json.dump({"regions": regions, "note": "track = number of photos a sparse point was matched in (mean); photos = training photos whose view contains the point (median); weak = track below 3; error = reprojection error in pixels; held-out PSNR from the splat stage."},
          open(os.path.join(a.out, "regions.json"), "w", encoding="utf8"), indent=1)

summary = {
    "points": int(len(xyz)), "voxels": len(vox), "track_mean": round(float(track.mean()), 2), "error_median_px": round(float(np.median(err)), 3),
    "heldout_mean_from_stage": cams["heldout_mean"],
    "heldout_mean_recomputed_psnr": round(float(np.mean([c["psnr"] for c in test])), 3),
    "views": [{k: c[k] for k in ("name", "c", "fwd", "up", "vfov", "aspect", "psnr", "ssim", "lpips", "mae")} for c in test],
}
json.dump(summary, open(os.path.join(a.out, "summary.json"), "w", encoding="utf8"), indent=1)
print(f"voxels {len(vox)}, points {len(xyz)}, held-out PSNR stage {cams['heldout_mean']['psnr']:.3f} / recomputed {summary['heldout_mean_recomputed_psnr']}")
for r in regions:
    print(f"  {r['id']:13s} pts {r['points']:6d} track {r['track_mean']} photos {r['photos_median']} weak {r['weak_share']} err {r['error_median_px']} views {len(r['heldout_views'])} psnr {r['heldout_psnr_mean']}")
