"use client";

import { useState, useRef, useCallback } from "react";
import { RefreshCw } from "lucide-react";

type PullToRefreshProps = {
  children: React.ReactNode;
  onRefresh: () => Promise<void> | void;
  enabled?: boolean;
};

/**
 * A lightweight pull-to-refresh wrapper for mobile pages.
 * It shows a small spinner/indicator when pulled down at top of page.
 */
export function PullToRefresh({
  children,
  onRefresh,
  enabled = true,
}: PullToRefreshProps) {
  const [isPulling, setIsPulling] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const startY = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!enabled || isRefreshing) return;
      // Only start if at top of page/scroll
      if (window.scrollY > 5) return;
      startY.current = e.touches[0].clientY;
      setIsPulling(true);
    },
    [enabled, isRefreshing]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!isPulling || !enabled || isRefreshing) return;
      const currentY = e.touches[0].clientY;
      const deltaY = currentY - startY.current;
      // If pulled down more than 70px, trigger refresh
      if (deltaY > 70 && window.scrollY <= 5) {
        setIsPulling(false);
        setIsRefreshing(true);
        Promise.resolve(onRefresh()).finally(() => {
          setIsRefreshing(false);
        });
      }
    },
    [isPulling, enabled, isRefreshing, onRefresh]
  );

  const handleTouchEnd = useCallback(() => {
    setIsPulling(false);
  }, []);

  return (
    <div
      ref={containerRef}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      style={{ touchAction: "pan-y" }}
    >
      {/* Small pull/refresh indicator */}
      {(isPulling || isRefreshing) && (
        <div className="flex items-center justify-center py-2 text-xs text-muted-foreground gap-2">
          <RefreshCw
            className={`h-4 w-4 ${isRefreshing ? "animate-spin text-primary" : ""}`}
          />
          <span>{isRefreshing ? "Refreshing…" : "Pull to refresh"}</span>
        </div>
      )}
      {children}
    </div>
  );
}