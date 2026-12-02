/** Same regions as tools/quality.py (scene frame: arch at the origin, default view from +z). */
export function regionOf(x: number, y: number, z: number): string {
  const r = Math.hypot(x, z);
  if (y > 3.0) return "canopy";
  if (r < 1.6) return "arch";
  if (r > 6.5) return "surroundings";
  const ang = (Math.atan2(x, z) * 180) / Math.PI;
  if (ang >= -45 && ang < 45) return "front";
  if (ang >= 45 && ang < 135) return "right";
  if (ang >= -135 && ang < -45) return "left";
  return "back";
}
