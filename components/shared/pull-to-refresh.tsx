"use client";

import { useState, useRef, useCallback } from "react";
import { RefreshCw } from "lucide-react";

type PullToRefreshProps = {
  children: React.ReactNode;
  onRefresh: () => Promise<void> | void;
  enabled?: boolean;
  threshold?: number;
};

const DEFAULT_THRESHOLD = 70;
const SHOW_AT = 14;

/**
 * Gestures that begin inside an independently scrollable region (a modal
 * list, a drawer, a horizontal carousel with its own overflow) must never
 * count as a page pull — native pull-to-refresh behaves the same way. Walk
 * up from the touched element and stop at the first ancestor that scrolls
 * its own content.
 */
function isInsideNestedScrollArea(target: EventTarget | null): boolean {
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.body) {
    const cs = window.getComputedStyle(el);
    if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * A lightweight pull-to-refresh wrapper for mobile pages.
 *
 * Native-like semantics so ordinary touch interactions cannot trigger it:
 *  - the gesture must START at the very top of the page (window.scrollY)
 *  - purely horizontal or upward movements never count as a pull
 *  - the refresh fires only when the finger is RELEASED past the threshold
 *    (the previous implementation fired mid-drag, which made any accidental
 *    slow drag from the top trigger a full data refetch)
 *  - the indicator grows progressively with resistance while pulling
 */
export function PullToRefresh({
  children,
  onRefresh,
  enabled = true,
  threshold = DEFAULT_THRESHOLD,
}: PullToRefreshProps) {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const startY = useRef(0);
  const startX = useRef(0);
  const pull = useRef(0);
  const tracking = useRef(false);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!enabled || isRefreshing) return;
      // Only start if at top of page/scroll
      if (window.scrollY > 5) return;
      if (isInsideNestedScrollArea(e.target)) return;
      startY.current = e.touches[0].clientY;
      startX.current = e.touches[0].clientX;
      pull.current = 0;
      tracking.current = true;
    },
    [enabled, isRefreshing]
  );

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (!tracking.current) return;
    const dy = e.touches[0].clientY - startY.current;
    const dx = e.touches[0].clientX - startX.current;
    if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
      // upward scroll or primarily-horizontal gesture: not a pull
      if (pull.current !== 0) {
        pull.current = 0;
        setPullDistance(0);
      }
      return;
    }
    pull.current = dy;
    setPullDistance(dy);
  }, []);

  const handleTouchEnd = useCallback(() => {
    const shouldRefresh =
      tracking.current && pull.current >= threshold && !isRefreshing;
    tracking.current = false;
    pull.current = 0;
    setPullDistance(0);
    if (shouldRefresh) {
      setIsRefreshing(true);
      Promise.resolve(onRefresh()).finally(() => setIsRefreshing(false));
    }
  }, [threshold, isRefreshing, onRefresh]);

  const showIndicator = pullDistance > SHOW_AT || isRefreshing;
  const armed = pullDistance >= threshold;

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={{ touchAction: "pan-y" }}
    >
      {showIndicator && (
        <div
          className="flex items-center justify-center gap-2 text-xs text-muted-foreground overflow-hidden transition-[height,opacity] duration-150"
          style={{
            height: isRefreshing ? 36 : Math.min(pullDistance * 0.4, 44),
            opacity: isRefreshing ? 1 : Math.min(pullDistance / threshold, 1),
          }}
        >
          <RefreshCw
            className={`h-4 w-4 ${isRefreshing ? "animate-spin text-primary" : armed ? "text-primary" : ""}`}
            style={
              isRefreshing
                ? undefined
                : { transform: `rotate(${(pullDistance / threshold) * 180}deg)` }
            }
          />
          <span>
            {isRefreshing ? "Refreshing…" : armed ? "Release to refresh" : "Pull to refresh"}
          </span>
        </div>
      )}
      {children}
    </div>
  );
}
