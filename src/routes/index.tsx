import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useEffect, useState } from "react";

import { NavyScene } from "@/components/auth/auth-shell";
import { LogoMark } from "@/components/app/logo";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ABL Boarding House Management System" },
      { name: "description", content: "Smart rental, simplified. The property management system of ABL Boarding House." },
      { property: "og:title", content: "ABL Boarding House Management System" },
      { property: "og:description", content: "Smart rental, simplified." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Splash,
});

const SEEN_KEY = "abl-splash-seen";

function Splash() {
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let seen = false;
    try {
      seen = sessionStorage.getItem(SEEN_KEY) === "1";
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* storage blocked: show the full splash */
    }
    const pause = new Promise((resolve) => setTimeout(resolve, seen ? 400 : 1900));
    const session = supabase.auth
      .getSession()
      .then(({ data }) => Boolean(data.session))
      .catch(() => false);
    void Promise.all([session, pause]).then(([signedIn]) => {
      if (cancelled) return;
      setLeaving(true);
      setTimeout(() => {
        if (!cancelled) void navigate({ to: signedIn ? "/dashboard" : "/auth", replace: true });
      }, 320);
    });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  return (
    <NavyScene>
      <motion.main
        animate={{ opacity: leaving ? 0 : 1, scale: leaving ? 1.03 : 1 }}
        transition={{ duration: 0.3 }}
        className="relative z-10 flex min-h-screen flex-col items-center justify-center px-6 text-center"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.7, rotate: -8 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        >
          <LogoMark className="size-24 shadow-lift" />
        </motion.div>
        <motion.h1
          initial={{ opacity: 0, y: 14, letterSpacing: "0.6em" }}
          animate={{ opacity: 1, y: 0, letterSpacing: "0.3em" }}
          transition={{ duration: 0.8, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="mt-8 pl-[0.3em] text-6xl font-extrabold sm:text-7xl"
        >
          ABL
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.45 }}
          className="mt-4 text-sm font-semibold tracking-[0.28em] sm:text-base"
        >
          BOARDING HOUSE MANAGEMENT SYSTEM
        </motion.p>
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.75 }}
          className="mt-6 text-xs font-medium tracking-[0.34em] text-scene-muted"
        >
          SMART RENTAL. SIMPLIFIED.
        </motion.p>
        <div
          role="progressbar"
          aria-label="Loading"
          className="mt-12 h-1 w-44 overflow-hidden rounded-full bg-scene-field"
        >
          <div className="animate-load-slide bg-brand h-full w-2/5 rounded-full" />
        </div>
      </motion.main>
    </NavyScene>
  );
}
