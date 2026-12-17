import { useEffect, useId, useRef, useState } from "react";
import { useTheme, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { PULL, Spring, clamp, lerp, outCubic, pullStretch, smooth } from "./spring";

/* A lamp's pull cord that switches the app between its light and dark looks.
   Pull the handle down past the click point and let go, or press it. */

const SCALE = 0.6; // the 42 × 74 capsule is drawn at 60 %
const REST = 8; // cord length at rest, px
const FLIP = 0.5; // seconds
const WIDTH = 44;

const SKINS: Record<Theme, { knob: [string, string]; rim: string; dot: string; glyph: string[]; label: string }> = {
  light: {
    knob: ["#FFFFFF", "#D5E1FB"],
    rim: "#356AE6",
    dot: "#172746",
    glyph: ["#.#.#", ".###.", "#####", ".###.", "#.#.#"],
    label: "Light",
  },
  dark: {
    knob: ["#34497F", "#101B35"],
    rim: "#5B8DEF",
    dot: "#EDF1FA",
    glyph: [".##..", "##...", "##...", "##...", ".##.."],
    label: "Dark",
  },
};
const ORDER: Theme[] = ["light", "dark"];
const other = (t: Theme): Theme => (t === "light" ? "dark" : "light");

interface Drag {
  gx: number;
  gy: number;
  sx: number;
  sy: number;
  t0: number;
  moved: boolean;
  lt: number;
  ps: number;
  pth: number;
  vs: number;
  vth: number;
}

export function PullCord({ className, onDark = false }: { className?: string; onDark?: boolean }) {
  const { theme, setTheme } = useTheme();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const wrap = useRef<HTMLDivElement>(null);
  const tag = useRef<SVGGElement>(null);
  const flipG = useRef<SVGGElement>(null);
  const cord = useRef<SVGPathElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const chip = useRef<HTMLDivElement>(null);
  const [armed, setArmed] = useState(false);
  const [face, setFace] = useState<Theme>(theme);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const model = useRef<{
    s: Spring;
    th: Spring;
    wob: Spring;
    drag: Drag | null;
    armed: boolean;
    armedT: number;
    flipT: number;
    flipTo: Theme;
    awake: number;
    raf: number;
    ptr: { x: number; y: number } | null;
  } | null>(null);

  // The handle follows a look that changed elsewhere (for example on sign-in).
  useEffect(() => {
    const m = model.current;
    if (!m || m.flipTo === theme) return;
    m.flipTo = theme;
    m.flipT = performance.now() / 1000;
    wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  const now = () => performance.now() / 1000;
  const local = (cx: number, cy: number) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: cx - r.left, y: cy - r.top };
  };

  function pose(t: number) {
    const m = model.current!;
    const [s, sv] = m.s.at(t);
    const [th, thv] = m.th.at(t);
    const [wb] = m.wob.at(t);
    const len = Math.max(2, REST + s);
    return { s, sv, th, thv, rot: th + wb, len, x: WIDTH / 2 + len * Math.sin(th), y: len * Math.cos(th) };
  }

  function draw(t: number) {
    const m = model.current;
    if (!m || !tag.current || !cord.current || !flipG.current || !btn.current) return;
    const ps = pose(t);
    let det = 0;
    if (m.drag) {
      const q = clamp((t - m.armedT) / 0.1, 0, 1);
      det = 5 * (m.armed ? outCubic(q) : 1 - outCubic(q));
      if (!m.armed && m.armedT < m.drag.t0) det = 0;
    }
    const len = ps.len + det;
    const px = WIDTH / 2 + len * Math.sin(ps.th);
    const py = len * Math.cos(ps.th);
    const deg = (-ps.rot * 180) / Math.PI;
    tag.current.setAttribute(
      "transform",
      `translate(${px.toFixed(2)} ${py.toFixed(2)}) rotate(${deg.toFixed(2)}) scale(${SCALE})`,
    );
    const fp = clamp((t - m.flipT) / FLIP, 0, 1);
    const sx = Math.max(0.05, Math.abs(Math.cos(Math.PI * smooth(fp))));
    flipG.current.setAttribute("transform", `scale(${sx.toFixed(4)} 1)`);
    const shown = fp >= 0.5 ? m.flipTo : other(m.flipTo);
    setFace((f) => (f === shown ? f : shown));
    // the cord bows against the swing and thins under tension
    const bow = clamp(ps.thv * len * 0.05, -14, 14);
    cord.current.setAttribute(
      "d",
      `M${WIDTH / 2} 0 Q${((WIDTH / 2 + px) / 2 - bow).toFixed(2)} ${(py / 2).toFixed(2)} ${px.toFixed(2)} ${(py + 2).toFixed(2)}`,
    );
    cord.current.setAttribute("stroke-width", lerp(1.6, 1.1, clamp(ps.s / PULL.max, 0, 1)).toFixed(2));
    btn.current.style.transform = `translate(${px.toFixed(2)}px,${py.toFixed(2)}px) rotate(${deg.toFixed(2)}deg) translate(-50%,0)`;
    if (chip.current) {
      chip.current.style.right = `${(WIDTH - px + 22).toFixed(1)}px`;
      chip.current.style.top = `${(py + 16).toFixed(1)}px`;
    }
  }

  function frame() {
    const m = model.current;
    if (!m) return;
    const t = now();
    draw(t);
    if (m.drag || t < m.awake) m.raf = requestAnimationFrame(frame);
    else m.raf = 0;
  }
  function wake(seconds = 5) {
    const m = model.current;
    if (!m) return;
    m.awake = now() + seconds;
    if (!m.raf) m.raf = requestAnimationFrame(frame);
  }

  function switchTheme(how: "pull" | "click" | "key") {
    const m = model.current!;
    const t = now();
    const next = other(themeRef.current);
    if (how !== "pull") {
      const k = how === "click" ? 1 : 0.4;
      m.s.kick(t, how === "click" ? 460 : 300);
      m.th.kick(t, 0.22 * k, 2);
      m.wob.kick(t, -0.9 * k);
    }
    m.flipTo = next;
    m.flipT = t;
    const r = wrap.current!.getBoundingClientRect();
    setTheme(next, { origin: { x: r.left + WIDTH / 2, y: r.top } });
    wake();
  }

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    model.current = {
      s: new Spring(20, 0.28, reduced),
      th: new Spring(6, 0.15, reduced),
      wob: new Spring(11, 0.2, reduced),
      drag: null,
      armed: false,
      armedT: -9,
      flipT: -9,
      flipTo: themeRef.current,
      awake: 0,
      raf: 0,
      ptr: null,
    };
    draw(now());

    // Passing the pointer near the handle makes it sway.
    const onMove = (e: PointerEvent) => {
      const m = model.current;
      if (!m || m.drag || reduced || e.pointerType === "touch" || !wrap.current) return;
      const { x, y } = local(e.clientX, e.clientY);
      const prev = m.ptr;
      m.ptr = { x, y };
      if (!prev) return;
      const dx = clamp(x - prev.x, -40, 40);
      if (!dx) return;
      const t = now();
      const ps = pose(t);
      const cx = ps.x + 27 * Math.sin(ps.rot);
      const cy = ps.y + 27 * Math.cos(ps.rot);
      const d = Math.hypot(x - cx, y - cy);
      if (d >= 120) return;
      let f = 1 - d / 120;
      f *= f * (3 - 2 * f);
      m.th.kick(t, 0.0066 * dx * f, 1.9);
      m.wob.kick(t, 0.012 * dx * f, 4);
      wake();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (model.current?.raf) cancelAnimationFrame(model.current.raf);
      model.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    const m = model.current;
    if (!m || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const t = now();
    const ps = pose(t);
    const { x, y } = local(e.clientX, e.clientY);
    m.drag = { gx: x - ps.x, gy: y - ps.y, sx: x, sy: y, t0: t, moved: false, lt: t, ps: ps.s, pth: ps.th, vs: 0, vth: 0 };
    m.s.set(t, ps.s, 0, ps.s);
    m.th.set(t, ps.th, 0, ps.th);
    m.armed = false;
    wake();
  }
  function onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const m = model.current;
    const d = m?.drag;
    if (!m || !d) return;
    const { x, y } = local(e.clientX, e.clientY);
    if (!d.moved) {
      if (Math.hypot(x - d.sx, y - d.sy) < 5) return;
      d.moved = true;
    }
    const t = now();
    const vx = x - d.gx - WIDTH / 2;
    const vy = Math.max(4, y - d.gy);
    const s = pullStretch(Math.hypot(vx, vy) - REST);
    const ang = clamp(Math.atan2(vx, vy), -1, 1);
    const dt = t - d.lt;
    if (dt > 1e-4) {
      d.vs = lerp(d.vs, (s - d.ps) / dt, 0.5);
      d.vth = lerp(d.vth, (ang - d.pth) / dt, 0.5);
      d.lt = t;
      d.ps = s;
      d.pth = ang;
    }
    m.s.set(t, s, 0, s);
    m.th.set(t, ang, 0, ang);
    const arm = s >= PULL.threshold;
    if (arm !== m.armed) {
      m.armed = arm;
      m.armedT = t;
      setArmed(arm);
    }
  }
  function onPointerUp(e: React.PointerEvent<HTMLButtonElement>, cancel = false) {
    const m = model.current;
    const d = m?.drag;
    if (!m || !d) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const t = now();
    const ps = pose(t);
    const click = !cancel && !d.moved && t - d.t0 < 0.4;
    const wasArmed = !cancel && m.armed;
    if (t - d.lt > 0.12) {
      d.vs = 0;
      d.vth = 0;
    }
    m.drag = null;
    if (m.armed) {
      m.armed = false;
      m.armedT = t;
      setArmed(false);
    }
    if (click) {
      m.s.set(t, ps.s, 0, 0);
      m.th.set(t, ps.th, 0, 0);
      switchTheme("click");
    } else if (wasArmed) {
      m.s.set(t, ps.s, clamp(d.vs, -500, 500) - 720, 0);
      m.th.set(t, ps.th, clamp(d.vth, -4, 4), 0);
      m.wob.kick(t, -ps.th * 7 - 0.6);
      switchTheme("pull");
    } else {
      m.s.set(t, ps.s, clamp(d.vs, -500, 500), 0);
      m.th.set(t, ps.th, clamp(d.vth, -4, 4), 0);
      wake();
    }
  }

  const next = SKINS[other(theme)].label;
  return (
    <div
      ref={wrap}
      className={cn("pointer-events-none relative h-16 shrink-0 touch-none select-none", className)}
      style={{ width: WIDTH }}
      data-no-print
    >
      <svg
        className={cn("absolute inset-0 overflow-visible", onDark ? "text-white/70" : "text-foreground/50")}
        width={WIDTH}
        height={64}
        aria-hidden="true"
      >
        <defs>
          {ORDER.map((id) => (
            <linearGradient key={id} id={`${uid}-${id}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor={SKINS[id].knob[0]} />
              <stop offset="1" stopColor={SKINS[id].knob[1]} />
            </linearGradient>
          ))}
          <filter id={`${uid}-sh`} x="-120%" y="-40%" width="340%" height="200%">
            <feDropShadow dx="0" dy="8" stdDeviation="7" floodColor="#0A1124" floodOpacity=".35" />
          </filter>
        </defs>
        <path ref={cord} fill="none" stroke="currentColor" strokeLinecap="round" />
        <g ref={tag}>
          <g ref={flipG}>
            {ORDER.map((id) => {
              const skin = SKINS[id];
              return (
                <g key={id} filter={`url(#${uid}-sh)`} style={{ display: face === id ? undefined : "none" }}>
                  <rect x="-21" y="10" width="42" height="74" rx="21" fill={`url(#${uid}-${id})`} />
                  <rect
                    x="-20.4"
                    y="10.6"
                    width="40.8"
                    height="72.8"
                    rx="20.4"
                    fill="none"
                    stroke={skin.rim}
                    strokeOpacity=".6"
                    strokeWidth="1.4"
                  />
                  {skin.glyph.flatMap((row, y) =>
                    Array.from(row).map((ch, x) => (
                      <circle
                        key={`${x}-${y}`}
                        cx={(x - 2) * 5.6}
                        cy={47 + (y - 2) * 5.6}
                        r={ch === "#" ? 2.1 : 0.8}
                        fill={skin.dot}
                        fillOpacity={ch === "#" ? 1 : 0.28}
                      />
                    )),
                  )}
                  <rect x="-6" y="3" width="12" height="9" rx="3" fill={skin.knob[1]} stroke={skin.rim} strokeOpacity=".5" />
                </g>
              );
            })}
          </g>
        </g>
      </svg>
      <button
        ref={btn}
        type="button"
        aria-label={`Pull cord: ${SKINS[theme].label} look. Press to switch to ${next}, or pull down and release`}
        className="pointer-events-auto absolute top-0 left-0 h-[54px] w-[38px] origin-top-left cursor-grab rounded-full bg-transparent focus-visible:outline-2 active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => onPointerUp(e)}
        onPointerCancel={(e) => onPointerUp(e, true)}
        onClick={(e) => {
          if (e.detail === 0) switchTheme("key");
        }}
      />
      <div
        ref={chip}
        role="status"
        className={cn(
          "absolute flex items-center gap-2 rounded-full border border-border bg-popover px-3 py-1.5 text-xs font-medium whitespace-nowrap text-popover-foreground shadow-lift transition-opacity duration-150",
          armed ? "opacity-100" : "opacity-0",
        )}
      >
        <span className="size-1.5 rounded-full bg-royal" />
        {armed ? `Release for ${next}` : ""}
      </div>
    </div>
  );
}
