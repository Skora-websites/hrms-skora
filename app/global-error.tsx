"use client";

// Root error boundary — catches errors outside app/hrms (e.g. the login
// page) that app/hrms/error.tsx cannot. Reports to Sentry; the hrms-scoped
// boundary handles chunk-reload recovery for the app shell.
import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center", padding: 24 }}>
        <div style={{ maxWidth: 420, textAlign: "center" }}>
          <h2 style={{ fontSize: 18, fontWeight: 700 }}>Something went wrong</h2>
          <p style={{ fontSize: 13, color: "#667", marginTop: 8 }}>
            The application hit an unexpected error. The issue was reported automatically.
          </p>
          <Button size="sm" onClick={() => reset()} style={{ marginTop: 16 }}>
            Try again
          </Button>
        </div>
      </body>
    </html>
  );
}
