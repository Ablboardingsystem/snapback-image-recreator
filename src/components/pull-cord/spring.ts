export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
export const smooth = (p: number) => {
  const q = clamp(p, 0, 1);
  return q * q * (3 - 2 * q);
};
export const outCubic = (p: number) => 1 - Math.pow(1 - clamp(p, 0, 1), 3);

/** Pull distances in pixels: release past `threshold` switches, the pull stiffens after `linear` and stops at `max`. */
export const PULL = { threshold: 64, linear: 90, max: 132, slack: -8 } as const;

/** How far the cord stretches for a raw pull distance. */
export function pullStretch(raw: number): number {
  if (raw < 0) return Math.max(raw * 0.15, PULL.slack);
  if (raw <= PULL.linear) return raw;
  return Math.min(PULL.max, PULL.linear + (raw - PULL.linear) * 0.35);
}

/* Damped spring solved in closed form: the value is a pure function of the time
   passed since the last event, so any frame can be drawn directly. */
export class Spring {
  x0 = 0;
  v0 = 0;
  t0 = 0;
  target = 0;
  constructor(
    public w: number,
    public z: number,
    public still = false,
  ) {}
  at(t: number): [number, number] {
    if (this.still) return [this.target, 0];
    const dt = Math.max(0, t - this.t0);
    const sg = this.z * this.w;
    const wd = this.w * Math.sqrt(1 - this.z * this.z);
    const a = this.x0 - this.target;
    const b = (this.v0 + sg * a) / wd;
    const e = Math.exp(-sg * dt);
    const c = Math.cos(wd * dt);
    const s = Math.sin(wd * dt);
    return [this.target + e * (a * c + b * s), e * (this.v0 * c + (-sg * b - a * wd) * s)];
  }
  set(t: number, x: number, v: number, target: number) {
    this.t0 = t;
    this.x0 = x;
    this.v0 = v;
    this.target = target;
  }
  kick(t: number, dv: number, vmax?: number) {
    const [x, v0] = this.at(t);
    let v = v0 + dv;
    if (vmax) v = clamp(v, -vmax, vmax);
    this.set(t, x, v, this.target);
  }
}
