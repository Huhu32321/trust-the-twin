"""Turn one stone-by-stone reconstruction into web assets (shared by say-and-place and trust-the-twin).

    python tools/prepare_scene.py --src D:/Stone_Reconstraction/outputs/entrance --out public/scene [--keep 900000]

Reads the COLMAP model the splat was trained on (03_splat/data/sparse), the trained splat
(03_splat/splat.ply) and the splat stage's held-out metrics (03_splat/stage.json), and writes:

  scene.splat     the splat in a gravity-aligned frame, cropped and pruned (antimatter15 .splat, 32 B / splat)
  frame.json      how the frame was made (up vector, ground plane, scale, origin) so every number can be traced
  cameras.json    every registered photo: centre, forward, up, field of view, train / held-out, held-out metrics
  points.bin      COLMAP sparse points (float32 x, y, z, track length, reprojection error) in the same frame

Frame: y is up (mean camera up vector, refined by a RANSAC fit of the ground under the cameras), the ground
plane is y = 0, the origin is the ground point under the spot the cameras look at most (least-squares
intersection of the optical axes), -z points from the median camera towards that spot. The capture has no
scale reference; lengths are scaled so the median camera height above the ground is 1.6 (a handheld camera at
eye height). That makes object sizes plausible; it is an assumption, not a measurement.
"""
import argparse
import json
import os

import numpy as np
import pycolmap

ap = argparse.ArgumentParser()
ap.add_argument("--src", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--keep", type=int, default=900_000)
ap.add_argument("--radius", type=float, default=22.0, help="crop radius around the origin, in output units")
ap.add_argument("--seed", type=int, default=0)
a = ap.parse_args()
rng = np.random.default_rng(a.seed)
os.makedirs(a.out, exist_ok=True)

# ---------------- cameras + points ----------------
rec = pycolmap.Reconstruction(os.path.join(a.src, "03_splat/data/sparse"))
stage = json.load(open(os.path.join(a.src, "03_splat/stage.json"), encoding="utf8"))
test_names = set(stage["metrics"]["test_images"])
per_image = {m["image"]: m for m in stage["metrics"]["per_image"]}

cams = []
for im in rec.images.values():
    R = im.cam_from_world().rotation.matrix()  # world -> camera
    C = im.projection_center()
    cam = rec.cameras[im.camera_id]
    fx = cam.focal_length_x if hasattr(cam, "focal_length_x") else cam.params[0]
    cams.append({"name": im.name, "C": C, "fwd": R.T @ np.array([0, 0, 1.0]), "up": -(R.T @ np.array([0, 1.0, 0])),
                 "vfov": float(2 * np.degrees(np.arctan(cam.height / (2 * fx)))), "aspect": cam.width / cam.height})
Cs = np.array([c["C"] for c in cams])
up0 = np.mean([c["up"] for c in cams], axis=0)
up0 /= np.linalg.norm(up0)

pid = np.array(list(rec.points3D.keys()))
P = np.array([rec.points3D[i].xyz for i in pid])
track = np.array([rec.points3D[i].track.length() for i in pid], dtype=np.float32)
err = np.array([rec.points3D[i].error for i in pid], dtype=np.float32)

# ground: RANSAC plane among points below the cameras with normal close to up0
h_cam = np.median(Cs @ up0)
cand = P[(P @ up0) < h_cam - 0.3]
best, best_in = None, 0
for _ in range(3000):
    s = cand[rng.choice(len(cand), 3, replace=False)]
    n = np.cross(s[1] - s[0], s[2] - s[0])
    if np.linalg.norm(n) < 1e-9:
        continue
    n /= np.linalg.norm(n)
    if n @ up0 < 0:
        n = -n
    if n @ up0 < np.cos(np.radians(20)):
        continue
    d = -n @ s[0]
    inl = np.abs(cand @ n + d) < 0.05 * np.ptp(Cs, axis=0).max()
    if inl.sum() > best_in:
        best, best_in = (n, d), inl.sum()
n, d = best
inl = np.abs(cand @ n + d) < 0.05 * np.ptp(Cs, axis=0).max()
# least-squares refit on the inliers
q = cand[inl]
c0 = q.mean(0)
n = np.linalg.svd(q - c0)[2][-1]
n = n if n @ up0 > 0 else -n
d = -n @ c0

# focus: least-squares intersection of optical axes, dropped onto the ground
A = np.zeros((3, 3))
b = np.zeros(3)
for c in cams:
    f = c["fwd"] / np.linalg.norm(c["fwd"])
    M = np.eye(3) - np.outer(f, f)
    A += M
    b += M @ c["C"]
F = np.linalg.solve(A, b)
O = F - (F @ n + d) * n

heights = Cs @ n + d
scale = 1.6 / float(np.median(heights))
toward = np.median(Cs, axis=0) - O
toward -= (toward @ n) * n
z = toward / np.linalg.norm(toward)  # +z from the focus towards the median camera
x = np.cross(n, z)
Rw = np.stack([x, n, z])  # rows: new x, y, z in old coordinates


def tf(p):
    return (np.asarray(p) - O) @ Rw.T * scale


frame = {
    "source": os.path.basename(os.path.normpath(a.src)),
    "up_from_cameras": up0.tolist(), "ground_normal": n.tolist(), "ground_d": float(d),
    "ground_inliers": int(inl.sum()), "focus_old": F.tolist(), "origin_old": O.tolist(),
    "scale_to_output": scale, "median_camera_height_output": 1.6,
    "rotation_rows_old_to_new": Rw.tolist(),
    "note": "Scale assumes the median camera height above the ground plane is 1.6 units (eye height in metres).",
}

out_cams = []
for c in cams:
    m = per_image.get(c["name"])
    out_cams.append({
        "name": c["name"], "test": c["name"] in test_names,
        "c": np.round(tf(c["C"]), 4).tolist(),
        "fwd": np.round(Rw @ c["fwd"], 5).tolist(), "up": np.round(Rw @ c["up"], 5).tolist(),
        "vfov": round(c["vfov"], 3), "aspect": round(c["aspect"], 5),
        **({"psnr": round(m["psnr"], 3), "ssim": round(m["ssim"], 4), "lpips": round(m["lpips"], 4)} if m else {}),
    })
out_cams.sort(key=lambda c: c["name"])
json.dump({"frame": frame, "cameras": out_cams,
           "heldout_mean": {k: stage["metrics"][k] for k in ("psnr", "ssim", "lpips")}},
          open(os.path.join(a.out, "cameras.json"), "w", encoding="utf8"), indent=0)

Pn = tf(P).astype(np.float32)
np.column_stack([Pn, track, err]).astype(np.float32).tofile(os.path.join(a.out, "points.bin"))

# ---------------- splat ----------------
path = os.path.join(a.src, "03_splat/splat.ply")
with open(path, "rb") as f:
    hdr = b""
    while not hdr.endswith(b"end_header\n"):
        hdr += f.readline()
    props = [l.split()[-1].decode() for l in hdr.split(b"\n") if l.startswith(b"property")]
    nv = int([l for l in hdr.split(b"\n") if l.startswith(b"element vertex")][0].split()[-1])
    D = np.fromfile(f, dtype=np.float32, count=nv * len(props)).reshape(nv, len(props))
ix = {p: i for i, p in enumerate(props)}
xyz = tf(D[:, [ix["x"], ix["y"], ix["z"]]])
sc = np.exp(D[:, [ix["scale_0"], ix["scale_1"], ix["scale_2"]]]) * scale
op = 1 / (1 + np.exp(-D[:, ix["opacity"]]))
SH0 = 0.28209479177387814
rgb = np.clip(0.5 + SH0 * D[:, [ix["f_dc_0"], ix["f_dc_1"], ix["f_dc_2"]]], 0, 1)
qw = D[:, [ix["rot_0"], ix["rot_1"], ix["rot_2"], ix["rot_3"]]]  # w, x, y, z
qw /= np.linalg.norm(qw, axis=1, keepdims=True)

# rotate the quaternions by Rw (as a quaternion)
def mat_to_quat(M):
    w = np.sqrt(max(0.0, 1 + M[0, 0] + M[1, 1] + M[2, 2])) / 2
    x = np.copysign(np.sqrt(max(0.0, 1 + M[0, 0] - M[1, 1] - M[2, 2])) / 2, M[2, 1] - M[1, 2])
    y = np.copysign(np.sqrt(max(0.0, 1 - M[0, 0] + M[1, 1] - M[2, 2])) / 2, M[0, 2] - M[2, 0])
    z = np.copysign(np.sqrt(max(0.0, 1 - M[0, 0] - M[1, 1] + M[2, 2])) / 2, M[1, 0] - M[0, 1])
    return np.array([w, x, y, z])


r = mat_to_quat(Rw if np.linalg.det(Rw) > 0 else -Rw)
rw, rx, ry, rz = r
w, qx, qy, qz = qw.T
q = np.stack([rw * w - rx * qx - ry * qy - rz * qz, rw * qx + rx * w + ry * qz - rz * qy,
              rw * qy - rx * qz + ry * w + rz * qx, rw * qz + rx * qy - ry * qx + rz * w], 1)

keep = (np.hypot(xyz[:, 0], xyz[:, 2]) < a.radius) & (xyz[:, 1] > -1.5) & (xyz[:, 1] < 14) & (op > 0.05) & (sc.max(1) < 4)
imp = op * np.cbrt(sc.prod(1))
idx = np.where(keep)[0]
idx = idx[np.argsort(-imp[idx])][: a.keep]
buf = np.zeros(len(idx), dtype=[("p", "<f4", 3), ("s", "<f4", 3), ("c", "u1", 4), ("r", "u1", 4)])
buf["p"] = xyz[idx]
buf["s"] = sc[idx]
buf["c"] = np.column_stack([rgb[idx] * 255, op[idx] * 255]).round().astype(np.uint8)
buf["r"] = np.clip(q[idx] * 128 + 128, 0, 255).round().astype(np.uint8)
buf.tofile(os.path.join(a.out, "scene.splat"))
frame.update({"splats_in": nv, "splats_kept": int(len(idx)), "crop_radius": a.radius})
json.dump({"frame": frame, "cameras": out_cams, "heldout_mean": {k: stage["metrics"][k] for k in ("psnr", "ssim", "lpips")}},
          open(os.path.join(a.out, "cameras.json"), "w", encoding="utf8"), indent=0)
json.dump(frame, open(os.path.join(a.out, "frame.json"), "w", encoding="utf8"), indent=1)
print(f"cameras {len(out_cams)} ({sum(c['test'] for c in out_cams)} held-out), points {len(P)}, "
      f"splats {len(idx)}/{nv} -> {os.path.getsize(os.path.join(a.out, 'scene.splat')) / 1e6:.1f} MB, scale {scale:.3f}, "
      f"ground inliers {inl.sum()}, camera heights {np.percentile(heights * scale, [5, 50, 95]).round(2)}")
