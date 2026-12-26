import type { ThemeMode } from "./types";

const STORAGE_KEY = "mots-theme";

export function readStoredTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === "light" || val === "dark" || val === "system") return val;
  } catch {
    // Ignore storage access errors
  }
  return "system";
}

export function applyTheme(mode: ThemeMode): void {
  const prefersDark =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = mode === "dark" || (mode === "system" && prefersDark);
  const root = document.documentElement;
  root.classList.remove("dark", "light");
  root.classList.add(isDark ? "dark" : "light");
  root.dataset.themeMode = mode;

  const meta = document.getElementById("theme-color-meta");
  if (meta) {
    meta.setAttribute("content", isDark ? "#0E1117" : "#F8F5EF");
  }

  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage access errors
  }
}

export function nextThemeMode(current: ThemeMode): ThemeMode {
  if (current === "system") return "light";
  if (current === "light") return "dark";
  return "system";
}

export function themeLabel(mode: ThemeMode): string {
  if (mode === "light") return "浅色";
  if (mode === "dark") return "夜读";
  return "跟随系统";
}
