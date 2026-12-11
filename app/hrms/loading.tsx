// Branded route-level loading screen for the HRMS app shell.
// Shows during route transitions; the PWA cold-start splash is generated
// by Android/Chrome from manifest.json (icon + name + background_color),
// which now uses the branded teal icon.
export default function HrmsLoading() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-6 bg-background">
      <div
        className="h-16 w-16 rounded-2xl grid place-items-center shadow-lg shadow-teal-700/20 motion-safe:animate-pulse"
        style={{ background: "linear-gradient(135deg, #0F766E, #14B8A6)" }}
        aria-hidden
      >
        <span className="text-3xl font-bold text-white select-none">S</span>
      </div>
      <div className="flex flex-col items-center gap-2">
        <p className="text-sm font-semibold tracking-wide text-foreground">HRMS SKORA</p>
        <div className="h-1 w-28 rounded-full bg-muted overflow-hidden" aria-hidden>
          <div className="h-full w-1/2 rounded-full bg-primary motion-safe:animate-pulse" />
        </div>
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
