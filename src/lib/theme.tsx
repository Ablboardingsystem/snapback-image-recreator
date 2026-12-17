import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { supabase } from "@/integrations/supabase/client";

export type Theme = "light" | "dark";
export const THEME_STORAGE_KEY = "abl-theme";
const FLOOD_MS = 1050;

/** Runs before first paint so the saved look never flashes. */
export const themeBootScript = `try{if(localStorage.getItem("${THEME_STORAGE_KEY}")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;

interface ThemeContextValue {
  theme: Theme;
  /** `origin` is the viewport point the new look floods out from; without it the switch is instant. */
  setTheme: (theme: Theme, opts?: { origin?: { x: number; y: number }; persist?: boolean }) => void;
}
const ThemeContext = createContext<ThemeContextValue | null>(null);

function floodFrames(x: number, y: number) {
  const rmax = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 12;
  const frames: string[] = [];
  for (let i = 0; i <= 20; i++) {
    const p = i / 20;
    const r = rmax * (0.04 + 0.96 * (1 - Math.pow(1 - p, 2.6)));
    frames.push(`circle(${r.toFixed(1)}px at ${x.toFixed(1)}px ${y.toFixed(1)}px)`);
  }
  return frames;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("light");

  useEffect(() => {
    setThemeState(document.documentElement.classList.contains("dark") ? "dark" : "light");
  }, []);

  const setTheme = useCallback<ThemeContextValue["setTheme"]>((next, opts) => {
    const root = document.documentElement;
    const apply = () => {
      root.classList.toggle("dark", next === "dark");
      setThemeState(next);
    };
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* storage blocked: the look still switches for this visit */
    }
    if (opts?.persist !== false) {
      void supabase.auth.getSession().then(({ data }) => {
        const id = data.session?.user.id;
        if (id) void supabase.from("profiles").update({ theme: next }).eq("id", id).then(() => undefined);
      });
    }
    const origin = opts?.origin;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!origin || reduced || !("startViewTransition" in document)) {
      apply();
      return;
    }
    const transition = document.startViewTransition(() => flushSync(apply));
    transition.ready
      .then(() => {
        root.animate(
          { clipPath: floodFrames(origin.x, origin.y) },
          { duration: FLOOD_MS, easing: "linear", pseudoElement: "::view-transition-new(root)" },
        );
      })
      .catch(() => undefined);
  }, []);

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
