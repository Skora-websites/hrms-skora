import type { Metadata, Viewport } from "next";
import { Providers } from "@/components/providers/theme-provider";
import { AuthProvider } from "@/components/providers/auth-provider";
import { MobileStyles } from "@/components/mobile/mobile-layout";
import { Toaster } from "@/components/ui/toast";
import { PWAProvider } from "@/components/mobile/pwa-provider";
import "./globals.css";

export const viewport: Viewport = {
  themeColor: "#0F766E",
  width: "device-width",
  initialScale: 1,
  // WCAG 1.4.4: users must be able to zoom. Pinching was previously blocked
  // (maximumScale: 1 / userScalable: false) — an accessibility failure with
  // no compensating benefit (G16).
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "HRMS SKORA",
  description: "Skora HRMS — Attendance, Leave, Payroll & more",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "HRMS SKORA",
  },
  icons: {
    apple: "/icons/icon-192.png",
  },
  formatDetection: {
    telephone: false,
  },
};

export default function HrmsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // FOUC-prevention: pre-hydration script that instantly applies the saved
  // theme (light/dark/system) and primary color before the app renders.
  // This also syncs the gradient CSS vars so first paint matches.
  return (
    <>
      <head>
        {/* PWA Meta Tags */}
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="HRMS SKORA" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="msapplication-TileColor" content="#0F766E" />
        <meta name="msapplication-TileImage" content="/icons/icon-192.png" />

        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{
              var raw = localStorage.getItem('hrms_theme_config');
              var config = raw ? JSON.parse(raw) : null;
              var mode = (config && config.mode) || 'system';
              var color = (config && config.primaryColor) || '#0F766E';
              var dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
              if (dark) { document.documentElement.classList.add('dark'); }

              // Apply primary color + gradient vars to prevent first-paint flash
              var root = document.documentElement;
              root.style.setProperty('--color-primary', color);
              root.style.setProperty('--color-ring', color);

              // Palette for light variants (used by some components)
              var palettes = {
                '#0F766E': {50:'#F0FDFA',100:'#E6F7F5',200:'#CCF2F1',500:'#0F766E',600:'#0D5F58',700:'#0C5A53'},
                '#2563eb': {50:'#eff6ff',100:'#dbeafe',200:'#bfdbfe',500:'#3b82f6',600:'#2563eb',700:'#1d4ed8'},
                '#6366f1': {50:'#eef2ff',100:'#e0e7ff',200:'#c7d2fe',500:'#6366f1',600:'#4f46e5',700:'#4338ca'},
                '#7c3aed': {50:'#f5f3ff',100:'#ede9fe',200:'#ddd6fe',500:'#8b5cf6',600:'#7c3aed',700:'#6d28d9'},
                '#059669': {50:'#ecfdf5',100:'#d1fae5',200:'#a7f3d0',500:'#10b981',600:'#059669',700:'#047857'},
                '#d97706': {50:'#fffbeb',100:'#fef3c7',200:'#fde68a',500:'#f59e0b',600:'#d97706',700:'#b45309'},
                '#dc2626': {50:'#fef2f2',100:'#fee2e2',200:'#fecaca',500:'#ef4444',600:'#dc2626',700:'#b91c1c'}
              };
              var p = palettes[color] || palettes['#0F766E'];
              root.style.setProperty('--color-primary-50', p[50]);
              root.style.setProperty('--color-primary-100', p[100]);
              root.style.setProperty('--color-primary-200', p[200]);
              root.style.setProperty('--color-primary-500', p[500]);
              root.style.setProperty('--color-primary-600', p[600]);
              root.style.setProperty('--color-primary-700', p[700]);

              // Gradient endpoints
              var grads = {
                '#0F766E':['#0F766E','#14B8A6'],
                '#2563eb':['#1e40af','#2563eb'],
                '#6366f1':['#4f46e5','#6366f1'],
                '#7c3aed':['#6d28d9','#7c3aed'],
                '#059669':['#047857','#059669'],
                '#d97706':['#b45309','#d97706'],
                '#dc2626':['#b91c1c','#dc2626']
              };
              var g = grads[color] || grads['#0F766E'];
              root.style.setProperty('--gradient-primary-start', g[0]);
              root.style.setProperty('--gradient-primary-end', g[1]);
            }catch(e){}})();`,
          }}
        />
      </head>
      <div data-hrms-root className="min-h-screen bg-background font-sans antialiased text-foreground">
        <Providers>
          <AuthProvider>
            <MobileStyles />
            <PWAProvider />
            {children}
            <Toaster />
          </AuthProvider>
        </Providers>
      </div>
    </>
  );
}