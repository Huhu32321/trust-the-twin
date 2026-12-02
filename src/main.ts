/** Trust the Twin: page. Splat + situated quality layers, 2D chart, questions. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import { chat } from "../core/llm/chat.ts";
import { getMode, transportFor } from "../core/replay/mode.ts";
import { initDemoMode } from "../core/record/demo-mode.ts";
import { mountModeBar } from "../core/ui-kit/components.ts";
import { answerText, CHIPS, qaRequest, type ConstrainedReply, type Region } from "./qa.ts";
import { regionOf } from "./regions.ts";

const params = new URLSearchParams(location.search);
const mode = getMode();
const transport = transportFor(mode, { recordingsBase: "recordings" });
const demo = initDemoMode();
if (params.get("demo") !== "1") mountModeBar(mode);
const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;

interface View { name: string; c: number[]; fwd: number[]; up: number[]; vfov: number; aspect: number; psnr: number; ssim: number; lpips: number; mae: number }
interface Cam { name: string; c: number[]; fwd: number[]; up: number[]; vfov: number; aspect: number; test: boolean }
interface Vox { x: number; y: number; z: number; points: number; track: number; error: number; photos: number; region: string }

const [voxJson, summary, regionsJson, camsJson] = await Promise.all([
  fetch("quality/voxels.json").then((r) => r.json()),
  fetch("quality/summary.json").then((r) => r.json()),
  fetch("quality/regions.json").then((r) => r.json()),
  fetch("scene/cameras.json").then((r) => r.json()),
]);
const voxels: Vox[] = voxJson.voxels.map((v: number[]) => ({ x: v[0], y: v[1], z: v[2], points: v[3], track: v[4], error: v[5], photos: v[6], region: regionOf(v[0], v[1], v[2]) }));
const views: View[] = summary.views;
const regions: Region[] = regionsJson.regions;
const cams: Cam[] = camsJson.cameras;
$("#psnr").textContent = summary.heldout_mean_from_stage.psnr.toFixed(2);

// ---------------- colour: one hue, darker = less trustworthy ----------------
const LIGHT = new THREE.Color("#fde7d3"), DARK = new THREE.Color("#8a3008");
const concernColor = (t: number) => LIGHT.clone().lerp(DARK, Math.min(1, Math.max(0, t)));
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
};
const METRICS = {
  photos: { label: "photos that see it", get: (v: Vox) => v.photos, worse: "low" as const, fmt: (x: number) => x.toFixed(0) },
  track: { label: "photos each point was matched in (mean)", get: (v: Vox) => v.track, worse: "low" as const, fmt: (x: number) => x.toFixed(1) },
  error: { label: "reprojection error, px", get: (v: Vox) => v.error, worse: "high" as const, fmt: (x: number) => x.toFixed(2) },
};
type MetricId = keyof typeof METRICS;
function concern(m: MetricId) {
  const M = METRICS[m];
  const vals = voxels.map(M.get);
  const lo = quantile(vals, 0.05), hi = quantile(vals, 0.95);
  return { lo, hi, f: (v: Vox) => (M.worse === "low" ? (hi - M.get(v)) / (hi - lo) : (M.get(v) - lo) / (hi - lo)) };
}
const psnrs = views.map((v) => v.psnr);
const psnrConcern = (p: number) => (Math.max(...psnrs) - p) / (Math.max(...psnrs) - Math.min(...psnrs));

// ---------------- scene ----------------
const host = $("#view");
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
host.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color("#c9d2da");
const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 200);
const HOME = { pos: new THREE.Vector3(6.5, 5.2, 9.5), target: new THREE.Vector3(0, 0.6, 0.8) };
camera.position.copy(HOME.pos);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(HOME.target);
controls.enableDamping = true;
controls.maxDistance = 22;
controls.update();
scene.add(new SparkRenderer({ renderer }));
const splat = new SplatMesh({ url: "scene/scene.splat" });
scene.add(splat);
splat.initialized.then(() => {
  $("#loading").hidden = true;
  (window as any).__tt.ready = true;
});

// (a) heatmap: one instanced box per voxel
const boxGeo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
const boxMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false });
const heat = new THREE.InstancedMesh(boxGeo, boxMat, voxels.length);
const m4 = new THREE.Matrix4();
voxels.forEach((v, i) => heat.setMatrixAt(i, m4.makeTranslation(v.x, v.y, v.z)));
heat.renderOrder = 2;
scene.add(heat);
let highlight: Set<string> | null = null;
function paintHeat() {
  const m = ($("#metric") as HTMLSelectElement).value as MetricId;
  const c = concern(m);
  voxels.forEach((v, i) => {
    const col = concernColor(c.f(v));
    if (highlight && !highlight.has(v.region)) col.lerp(new THREE.Color("#9aa3ab"), 0.85);
    heat.setColorAt(i, col);
  });
  heat.instanceColor!.needsUpdate = true;
  renderLegend(m, c.lo, c.hi);
}

// (b) cameras
const camGroup = new THREE.Group();
const pickables: THREE.Object3D[] = [];
for (const k of cams) {
  const f = new THREE.Vector3(...k.fwd), u = new THREE.Vector3(...k.up), r = new THREE.Vector3().crossVectors(f, u);
  const d = k.test ? 0.55 : 0.3;
  const h = Math.tan(THREE.MathUtils.degToRad(k.vfov / 2)) * d, w = h * k.aspect;
  const o = new THREE.Vector3(...k.c);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => o.clone().addScaledVector(f, d).addScaledVector(r, a * w).addScaledVector(u, b * h));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 4; i++) pts.push(o, corners[i], corners[i], corners[(i + 1) % 4]);
  const view = views.find((v) => v.name === k.name);
  const color = k.test && view ? concernColor(0.15 + 0.85 * psnrConcern(view.psnr)) : new THREE.Color("#6b737b");
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: !k.test, opacity: k.test ? 1 : 0.45 }));
  camGroup.add(lines);
  if (k.test && view) {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), new THREE.MeshBasicMaterial({ color }));
    ball.position.copy(o);
    ball.userData.view = view;
    camGroup.add(ball);
    pickables.push(ball);
  }
}
scene.add(camGroup);

// (c) problem areas: weakly observed voxels that a poorly reproduced held-out view looks at, clustered on a 2 m grid
const PROB = { photosBelow: quantile(voxels.map((v) => v.photos), 0.2), trackBelow: 3.5, psnrBelow: 21 };
function viewSees(v: View, p: THREE.Vector3) {
  const d = p.clone().sub(new THREE.Vector3(...v.c));
  const f = new THREE.Vector3(...v.fwd), u = new THREE.Vector3(...v.up), r = new THREE.Vector3().crossVectors(f, u);
  const z = d.dot(f);
  const tv = Math.tan(THREE.MathUtils.degToRad(v.vfov / 2));
  return z > 0.3 && z < 15 && Math.abs(d.dot(r)) < z * tv * v.aspect && Math.abs(d.dot(u)) < z * tv;
}
const lowViews = views.filter((v) => v.psnr < PROB.psnrBelow);
const cells = new Map<string, { vox: Vox[]; views: Set<View> }>();
for (const v of voxels) {
  if (!(v.photos < PROB.photosBelow || v.track < PROB.trackBelow)) continue;
  const p = new THREE.Vector3(v.x, v.y, v.z);
  const seen = lowViews.filter((w) => viewSees(w, p));
  if (!seen.length) continue;
  const key = `${Math.floor(v.x / 2)},${Math.floor(v.z / 2)}`;
  const cell = cells.get(key) ?? { vox: [], views: new Set() };
  cell.vox.push(v);
  seen.forEach((s) => cell.views.add(s));
  cells.set(key, cell);
}
const problems = [...cells.values()].sort((a, b) => b.vox.length - a.vox.length).slice(0, 5);
const probGroup = new THREE.Group();
const markerTex = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#8a3008";
  g.beginPath();
  g.arc(32, 32, 28, 0, 7);
  g.fill();
  g.strokeStyle = "#fff";
  g.lineWidth = 5;
  g.stroke();
  g.fillStyle = "#fff";
  g.font = "bold 40px system-ui";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("!", 32, 34);
  return new THREE.CanvasTexture(c);
})();
problems.forEach((p, i) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTex, depthTest: false }));
  const cx = p.vox.reduce((a, v) => a + v.x, 0) / p.vox.length, cz = p.vox.reduce((a, v) => a + v.z, 0) / p.vox.length;
  const cy = Math.max(...p.vox.map((v) => v.y)) + 0.6;
  s.position.set(cx, cy, cz);
  s.scale.setScalar(0.55);
  s.renderOrder = 5;
  s.userData.problem = { ...p, index: i + 1 };
  probGroup.add(s);
  pickables.push(s);
});
scene.add(probGroup);

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

// ---------------- layer toggles ----------------
const sync = () => {
  heat.visible = ($("#lyHeat") as HTMLInputElement).checked;
  camGroup.visible = ($("#lyCams") as HTMLInputElement).checked;
  probGroup.visible = ($("#lyProb") as HTMLInputElement).checked;
  splat.visible = ($("#lySplat") as HTMLInputElement).checked;
  $("#legend").hidden = !heat.visible;
};
for (const id of ["#lyHeat", "#lyCams", "#lyProb", "#lySplat"]) $(id).addEventListener("change", sync);
$("#metric").addEventListener("change", paintHeat);
paintHeat();
sync();

function renderLegend(m: MetricId, lo: number, hi: number) {
  const M = METRICS[m];
  const [good, bad] = M.worse === "low" ? [hi, lo] : [lo, hi];
  $("#legend").innerHTML = `<div class="lt">${M.label}</div><div class="ramp"></div><div class="ll"><span>${M.fmt(good)} · more trustworthy</span><span>less · ${M.fmt(bad)}</span></div>`;
}

// ---------------- details ----------------
function showView(v: View) {
  const base = v.name.replace(".JPG", "");
  const det = $("#detail");
  det.hidden = false;
  det.innerHTML = `
    <div class="row between"><h2>Held-out photo ${v.name}</h2><button class="x" aria-label="Close">×</button></div>
    <p class="small">PSNR <b>${v.psnr.toFixed(1)} dB</b> · SSIM ${v.ssim.toFixed(3)} · LPIPS ${v.lpips.toFixed(3)} (scene mean ${summary.heldout_mean_from_stage.psnr.toFixed(1)} dB). The reconstruction never saw this photo.</p>
    <div class="thumbs">
      <figure><img src="quality/views/${base}_truth.webp" alt="photo" /><figcaption>Photo</figcaption></figure>
      <figure><img src="quality/views/${base}_render.webp" alt="render" /><figcaption>Reconstruction</figcaption></figure>
      <figure><img src="quality/views/${base}_error.webp" alt="difference" /><figcaption>Difference (brighter = worse)</figcaption></figure>
    </div>
    <button class="fly">Look from this photo's position</button>`;
  det.querySelector(".x")!.addEventListener("click", () => (det.hidden = true));
  det.querySelector(".fly")!.addEventListener("click", () => {
    camera.position.set(v.c[0], v.c[1], v.c[2]);
    controls.target.set(v.c[0] + v.fwd[0] * 3, v.c[1] + v.fwd[1] * 3, v.c[2] + v.fwd[2] * 3);
    controls.update();
  });
}
function showProblem(p: { vox: Vox[]; views: Set<View>; index: number }) {
  const med = (xs: number[]) => quantile(xs, 0.5);
  const worst = [...p.views].sort((a, b) => a.psnr - b.psnr)[0];
  const det = $("#detail");
  det.hidden = false;
  det.innerHTML = `
    <div class="row between"><h2>Problem area ${p.index}</h2><button class="x" aria-label="Close">×</button></div>
    <p class="small">${p.vox.length} voxels here are weakly observed: median ${med(p.vox.map((v) => v.photos))} photos see them (scene: ${med(voxels.map((v) => v.photos))}), points matched in ${med(p.vox.map((v) => v.track)).toFixed(1)} photos on average. ${p.views.size} held-out photo${p.views.size > 1 ? "s" : ""} below ${PROB.psnrBelow} dB look${p.views.size > 1 ? "" : "s"} at them; the worst is ${worst.name} (${worst.psnr.toFixed(1)} dB).</p>
    <button class="open">Open ${worst.name}</button>`;
  det.querySelector(".x")!.addEventListener("click", () => (det.hidden = true));
  det.querySelector(".open")!.addEventListener("click", () => showView(worst));
}

const ray = new THREE.Raycaster();
let down: [number, number] | null = null;
renderer.domElement.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = ray.intersectObjects(pickables.filter((o) => o.parent?.visible), false)[0];
  if (hit?.object.userData.view) showView(hit.object.userData.view);
  else if (hit?.object.userData.problem) showProblem(hit.object.userData.problem);
});

// ---------------- 2D chart ----------------
function renderBars() {
  const sorted = [...views].sort((a, b) => a.psnr - b.psnr);
  const W = 320, rowH = 17, H = sorted.length * rowH + 24, x0 = 92, max = Math.ceil(Math.max(...psnrs) / 5) * 5;
  const sx = (p: number) => x0 + (p / max) * (W - x0 - 34);
  const mean = summary.heldout_mean_from_stage.psnr;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="PSNR per held-out photo">`;
  sorted.forEach((v, i) => {
    const y = 6 + i * rowH;
    svg += `<g class="bar" data-name="${v.name}"><rect x="0" y="${y - 2}" width="${W}" height="${rowH}" fill="transparent"/><text x="${x0 - 6}" y="${y + 10}" text-anchor="end">${v.name.replace(".JPG", "")}</text><rect x="${x0}" y="${y + 1}" width="${sx(v.psnr) - x0}" height="${rowH - 5}" rx="2" fill="#${concernColor(0.15 + 0.85 * psnrConcern(v.psnr)).getHexString()}"/><text x="${sx(v.psnr) + 4}" y="${y + 10}">${v.psnr.toFixed(1)}</text><title>${v.name}: ${v.psnr.toFixed(2)} dB</title></g>`;
  });
  svg += `<line x1="${sx(mean)}" x2="${sx(mean)}" y1="2" y2="${H - 18}" class="mean"/><text x="${sx(mean)}" y="${H - 6}" text-anchor="middle" class="mt">mean ${mean.toFixed(1)} dB</text></svg>`;
  $("#bars").innerHTML = svg;
  $("#bars").querySelectorAll<SVGGElement>(".bar").forEach((g) => g.addEventListener("click", () => showView(views.find((v) => v.name === g.dataset.name)!)));
}
renderBars();
document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) =>
  b.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("#situated").hidden = b.dataset.tab !== "situated";
    $("#chart").hidden = b.dataset.tab !== "chart";
  }),
);

// ---------------- questions ----------------
async function ask(q: string) {
  q = q.trim();
  if (!q) return;
  const box = $("#answer");
  box.hidden = false;
  box.className = "busy";
  box.textContent = "Reading the quality table…";
  const r = await chat(transport, qaRequest(q, regions, "constrained"));
  if (r.error || !r.json) {
    box.className = "bad";
    box.textContent = r.error?.code === "replay_miss" ? "Online this page answers only the suggested questions (recorded). Run it locally to ask your own." : `The model call failed: ${r.error?.message ?? "no reply"}`;
    return;
  }
  const reply = r.json as ConstrainedReply;
  box.className = "";
  box.innerHTML = `<div class="q">${q.replace(/</g, "&lt;")}</div><div></div><div class="small muted">Numbers written by the app from the quality table; the model chose the regions${reply.note && !/\d/.test(reply.note) ? " and the last sentence" : ""}. Highlighted in the scene.</div>`;
  (box.children[1] as HTMLElement).textContent = answerText(reply, regions);
  highlight = new Set(reply.regions);
  ($("#lyHeat") as HTMLInputElement).checked = true;
  sync();
  paintHeat();
}
$("#qaForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const i = $("#q") as HTMLInputElement;
  void ask(i.value);
  i.value = "";
});
$("#chips").append(
  ...CHIPS.map((c) => {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = c;
    b.onclick = () => void ask(c);
    return b;
  }),
);
if (mode === "replay") ($("#q") as HTMLInputElement).placeholder = "Online: pick a suggested question below";

(window as any).__tt = { ready: false, camera, controls, ask, showView, showProblem, problems, views, highlight: () => highlight };
if (demo.isDemo) demo.caption("Quality data placed where it applies, not in a separate chart", 5000);
