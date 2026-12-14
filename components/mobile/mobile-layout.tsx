"use client";

import { useEffect, useState } from "react";

/* Mobile-specific CSS adjustments moved to app/globals.css (plain CSS).
   The styled-jsx delivery required a StyleRegistry that this App Router
   project never configured, so its rules — including the pull-to-refresh
   suppression — could not be relied on (see
   openspec/changes/fix-pull-to-refresh-pwa). */

// ── Mobile detection hook ──────────────────────────────────
export function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const check = () => {
      setIsMobile(
        window.innerWidth < 768 ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
      );
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  return isMobile;
}

// ── Touch feedback helper (Standard Web Vibration API) ──────
export function useTouchFeedback() {
  const handleTouch = () => {
    if (typeof window !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(10);
      } catch {}
    }
  };

  return {
    onTouchStart: handleTouch,
  };
}
