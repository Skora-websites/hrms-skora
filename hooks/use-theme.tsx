"use client";

import { createContext, useContext, useEffect, useState, useCallback } from "react";
import type { ThemeConfig } from "@/types";

// ── Theme Color Palette Map ───────────────────────────────
// Each entry defines the gradient pair and derived colors
// for a theme color selection.

export interface ThemeColorPalette {
  primary: string;
  light: string;
  dark: string;
  lighter: string;
  name: string;
}

export const THEME_COLORS: Record<string, ThemeColorPalette> = {
  "#0F766E": { primary: "#0F766E", light: "#CCF2F1", dark: "#0C5A53", lighter: "#F0FDFA", name: "Teal" },
  "#2563eb": { primary: "#2563eb", light: "#bfdbfe", dark: "#1d4ed8", lighter: "#eff6ff", name: "Blue" },
  "#6366f1": { primary: "#6366f1", light: "#c7d2fe", dark: "#4f46e5", lighter: "#eef2ff", name: "Indigo" },
  "#7c3aed": { primary: "#7c3aed", light: "#ddd6fe", dark: "#6d28d9", lighter: "#f5f3ff", name: "Purple" },
  "#059669": { primary: "#059669", light: "#a7f3d0", dark: "#047857", lighter: "#ecfdf5", name: "Emerald" },
  "#d97706": { primary: "#d97706", light: "#fde68a", dark: "#b45309", lighter: "#fffbeb", name: "Amber" },
  "#dc2626": { primary: "#dc2626", light: "#fecaca", dark: "#b91c1c", lighter: "#fef2f2", name: "Red" },
};

/**
 * Sync the primary colour palette to CSS custom properties on <html>.
 * Tailwind's `text-primary`, `bg-primary`, etc. all reference
 * `--color-primary` which we override inline so the entire app reacts.
 */
const PRIMARY_HSL: Record<string, string> = {
  "#0F766E": "175 77% 26%",
  "#2563eb": "221.2 83.2% 53.3%",
  "#6366f1": "238.7 83.5% 66.7%",
  "#7c3aed": "262.1 83.3% 57.8%",
  "#059669": "160 84% 39%",
  "#d97706": "38 92% 50%",
  "#dc2626": "0 72% 51%",
};

const GRADIENTS: Record<string, [string, string]> = {
  "#0F766E": ["#0F766E", "#14B8A6"],
  "#2563eb": ["#1e40af", "#2563eb"],
  "#6366f1": ["#4f46e5", "#6366f1"],
  "#7c3aed": ["#6d28d9", "#7c3aed"],
  "#059669": ["#047857", "#059669"],
  "#d97706": ["#b45309", "#d97706"],
  "#dc2626": ["#b91c1c", "#dc2626"],
};

function syncPrimaryColorToDOM(color: string) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const palette = THEME_COLORS[color] || THEME_COLORS["#0F766E"];
  const grad = GRADIENTS[color] || GRADIENTS["#0F766E"];

  root.style.setProperty("--color-primary", palette.primary);
  root.style.setProperty("--color-primary-50", palette.lighter);
  root.style.setProperty("--color-primary-100", palette.light);
  root.style.setProperty("--color-primary-200", palette.light);
  root.style.setProperty("--color-primary-500", palette.primary);
  root.style.setProperty("--color-primary-600", palette.dark);
  root.style.setProperty("--color-primary-700", palette.dark);
  root.style.setProperty("--color-ring", palette.primary);

  const hsl = PRIMARY_HSL[color] || PRIMARY_HSL["#0F766E"];
  root.style.setProperty("--primary", hsl);
  root.style.setProperty("--ring", hsl);
  root.style.setProperty("--sidebar-primary", hsl);
  root.style.setProperty("--sidebar-ring", hsl);
  root.style.setProperty("--sidebar-accent-foreground", hsl);

  root.style.setProperty("--gradient-primary-start", grad[0]);
  root.style.setProperty("--gradient-primary-end", grad[1]);
}

interface ThemeContextType {
  theme: "light" | "dark";
  config: ThemeConfig;
  toggleTheme: () => void;
  setTheme: (theme: "light" | "dark") => void;
  updateConfig: (updates: Partial<ThemeConfig>) => void;
  setSidebarMini: (mini: boolean) => void;
  setNavbarFixed: (fixed: boolean) => void;
  setSidebarType: (type: "bg-white" | "bg-default") => void;
  isSidebarMini: boolean;
  isNavbarFixed: boolean;
}

const defaultConfig: ThemeConfig = {
  mode: "light",
  isSidebarMini: false,
  sidebarMini: false,
  navbarFixed: true,
  primaryColor: "#0F766E",
  sidebarType: "bg-white",
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

/**
 * Synchronise the sidebar state CSS custom property and data attribute
 * on <html> so the visual width is correct before React hydrates.
 * This is called both from the inline script (in layout.tsx) and whenever
 * the React state changes during the session.
 */
function syncSidebarToDOM(mini: boolean) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.setProperty("--sidebar-width", mini ? "68px" : "270px");
  root.dataset.sidebarMini = String(mini);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<"light" | "dark">("light");
  const [config, setConfig] = useState<ThemeConfig>(defaultConfig);
  const [mounted, setMounted] = useState(false);

  // First mount: load persisted config from localStorage
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);;
    const stored = localStorage.getItem("crm-theme");
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        setThemeState(parsed.mode || "light");
        setConfig((prev) => ({ ...prev, ...parsed }));
        // Sync CSS var + data attribute to match the loaded config
        syncSidebarToDOM(parsed.sidebarMini === true);
        return; // correct width already synced from the parsed config
      } catch {
        // ignore
      }
    }
    // No stored config or parse failed — ensure default width
    syncSidebarToDOM(false);
  }, []);  

  // When theme or config changes during the session, persist + sync DOM
  useEffect(() => {
    if (!mounted) return;
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    // Sync sidebar state to DOM every time config changes
    syncSidebarToDOM(config.sidebarMini);
    // Sync primary colour to CSS custom properties
    syncPrimaryColorToDOM(config.primaryColor);
    // Persist to localStorage
    localStorage.setItem("crm-theme", JSON.stringify({ ...config, mode: theme }));
  }, [theme, config, mounted]);

  const toggleTheme = useCallback(() => {
    // Add scoped transition class for smooth theme animation
    if (typeof document !== "undefined") {
      document.documentElement.classList.add("theme-transitioning");
      setTimeout(() => {
        document.documentElement.classList.remove("theme-transitioning");
      }, 300);
    }
    setThemeState((prev) => (prev === "light" ? "dark" : "light"));
  }, []);

  const setTheme = useCallback((newTheme: "light" | "dark") => {
    setThemeState(newTheme);
  }, []);

  const updateConfig = useCallback((updates: Partial<ThemeConfig>) => {
    setConfig((prev) => ({ ...prev, ...updates }));
  }, []);

  const setSidebarMini = useCallback((mini: boolean) => {
    setConfig((prev) => ({ ...prev, sidebarMini: mini }));
    // Immediately sync DOM so there's no delay waiting for useEffect
    syncSidebarToDOM(mini);
  }, []);

  const setNavbarFixed = useCallback((fixed: boolean) => {
    setConfig((prev) => ({ ...prev, navbarFixed: fixed }));
  }, []);

  const setSidebarType = useCallback((type: "bg-white" | "bg-default") => {
    setConfig((prev) => ({ ...prev, sidebarType: type }));
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        config,
        toggleTheme,
        setTheme,
        updateConfig,
        setSidebarMini,
        setNavbarFixed,
        setSidebarType,
        isSidebarMini: config.sidebarMini,
        isNavbarFixed: config.navbarFixed,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
