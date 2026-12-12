import type { ThemeMode } from "@/types";

export type ThemePreference = "system" | "light" | "dark";
export type LayoutMode = "knowledge" | "engineering";
export type PermissionPreset = "fast" | "balanced" | "strict";
export type QueueSendMode = "queue" | "interrupt";
export type ComposerSendKey = "enter" | "mod_enter";
export type ContrastMode = "default" | "high";
export type FontChoice = "system" | "sans" | "serif" | "mono";
export type ThemeColorPreset = "default" | "obsidian" | "sand" | "slate";

export interface ProjectSettingsOverride {
  permissionPreset?: "inherit" | PermissionPreset;
  defaultModel?: string; // "" means inherit global
}

export interface TalkTalkPreferences {
  // 常规
  layoutMode: LayoutMode;
  permissionPreset: PermissionPreset;
  queueMode: QueueSendMode;
  sendKey: ComposerSendKey;
  autoCompactThreshold: number; // 0 = off, 60 | 75 | 85 (%)

  // 应用
  preventSleep: boolean;
  keepInTray: boolean;
  remoteControlEnabled: boolean;

  // 外观
  themePreference: ThemePreference;
  contrast: ContrastMode;
  fontFamily: FontChoice;
  fontSize: number; // 13 | 14 | 15 | 16
  uiZoom: number; // 70 - 160 (%)
  themePreset: ThemeColorPreset;
  customBg: string;
  customFg: string;
  customAccent: string;

  // 通知
  notificationsEnabled: boolean;
  soundEnabled: boolean;
  soundVolume: number; // 0 - 100

  // 浏览器
  browserDefaultHome: string;
  openLinksInBuiltin: boolean;
  allowAgentBrowserControl: boolean;

  // 项目级覆盖
  projectOverrides: Record<string, ProjectSettingsOverride>;
}

const PREFS_KEY = "talktalk_preferences_v1";

export const DEFAULT_PREFERENCES: TalkTalkPreferences = {
  layoutMode: "engineering",
  permissionPreset: "fast",
  queueMode: "queue",
  sendKey: "enter",
  autoCompactThreshold: 85,

  preventSleep: true,
  keepInTray: true,
  remoteControlEnabled: true,

  themePreference: "light",
  contrast: "default",
  fontFamily: "system",
  fontSize: 14,
  uiZoom: 100,
  themePreset: "default",
  customBg: "",
  customFg: "",
  customAccent: "",

  notificationsEnabled: true,
  soundEnabled: false,
  soundVolume: 80,

  browserDefaultHome: "https://github.com/saber200/TalkTalk",
  openLinksInBuiltin: true,
  allowAgentBrowserControl: true,

  projectOverrides: {},
};

export interface ThemePalette {
  bg: string;
  sidebar: string;
  surface: string;
  surfaceSoft: string;
  fg: string;
  accent: string;
}

export const THEME_PRESETS: Record<
  ThemeColorPreset,
  {
    label: string;
    light: ThemePalette;
    dark: ThemePalette;
  }
> = {
  default: {
    label: "默认主题",
    light: {
      bg: "#FAF8F5",
      sidebar: "#F2EFE9",
      surface: "#FFFFFF",
      surfaceSoft: "#F5F3EE",
      fg: "#1C1B19",
      accent: "#2F71E3",
    },
    dark: {
      bg: "#111113",
      sidebar: "#161619",
      surface: "#1C1C20",
      surfaceSoft: "#222227",
      fg: "#F3F2EE",
      accent: "#5E92F3",
    },
  },
  obsidian: {
    label: "Antigravity 深邃黑",
    light: {
      bg: "#F6F8FB",
      sidebar: "#ECEFF4",
      surface: "#FFFFFF",
      surfaceSoft: "#F1F4F8",
      fg: "#111318",
      accent: "#2F71E3",
    },
    dark: {
      bg: "#070708",
      sidebar: "#0C0C0E",
      surface: "#121215",
      surfaceSoft: "#18181C",
      fg: "#FFFFFF",
      accent: "#2F71E3",
    },
  },
  sand: {
    label: "暖砂胶片",
    light: {
      bg: "#F6EFE4",
      sidebar: "#ECE2D3",
      surface: "#FFFDF8",
      surfaceSoft: "#F2E9DB",
      fg: "#261F18",
      accent: "#C96A3B",
    },
    dark: {
      bg: "#16120E",
      sidebar: "#1D1712",
      surface: "#241D17",
      surfaceSoft: "#2C241D",
      fg: "#F3E9DC",
      accent: "#E08B58",
    },
  },
  slate: {
    label: "冷灰极简",
    light: {
      bg: "#F2F5F8",
      sidebar: "#E7ECF2",
      surface: "#FFFFFF",
      surfaceSoft: "#EDF1F6",
      fg: "#17202A",
      accent: "#3B82F6",
    },
    dark: {
      bg: "#0D131A",
      sidebar: "#121A24",
      surface: "#17212D",
      surfaceSoft: "#1E2A38",
      fg: "#ECF2F8",
      accent: "#60A5FA",
    },
  },
};

/**
 * Shift a hex color slightly lighter or darker so custom background colors
 * also update sidebar / surface / modal cards harmoniously.
 */
export function shiftHexBrightness(hex: string, delta: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return hex;
  const num = parseInt(m[1], 16);
  const clamp = (n: number) => Math.max(0, Math.min(255, n));
  const r = clamp(((num >> 16) & 255) + delta);
  const g = clamp(((num >> 8) & 255) + delta);
  const b = clamp((num & 255) + delta);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

export const FONT_STACKS: Record<FontChoice, { label: string; stack: string }> = {
  system: {
    label: "系统默认 (SF / PingFang)",
    stack:
      '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Inter", sans-serif',
  },
  sans: {
    label: "现代无衬线 (Inter / Noto Sans)",
    stack: '"Inter", "Noto Sans SC", "PingFang SC", sans-serif',
  },
  serif: {
    label: "人文衬线 (Georgia / Songti)",
    stack: '"Georgia", "Songti SC", "Noto Serif SC", serif',
  },
  mono: {
    label: "工程等宽 (JetBrains / SF Mono)",
    stack: '"SF Mono", "JetBrains Mono", "Fira Code", ui-monospace, monospace',
  },
};

export function loadPreferences(fallbackTheme?: ThemeMode): TalkTalkPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return {
        ...DEFAULT_PREFERENCES,
        themePreference: fallbackTheme || DEFAULT_PREFERENCES.themePreference,
      };
    }
    const parsed = JSON.parse(raw) || {};
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      projectOverrides:
        parsed.projectOverrides && typeof parsed.projectOverrides === "object"
          ? parsed.projectOverrides
          : {},
    };
  } catch {
    return {
      ...DEFAULT_PREFERENCES,
      themePreference: fallbackTheme || DEFAULT_PREFERENCES.themePreference,
    };
  }
}

export function savePreferences(prefs: TalkTalkPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function resolveEffectiveTheme(pref: ThemePreference): ThemeMode {
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

/**
 * Play a soft, crisp two-tone notification chime using Web Audio API.
 */
export function playNotificationChime(volumePercent = 80): void {
  try {
    const vol = Math.max(0, Math.min(1, volumePercent / 100));
    if (vol <= 0) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, dur: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(gainPeak * vol, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };

    // Gentle ascending E5 -> B5 chime
    playTone(659.25, now, 0.2, 0.16);
    playTone(987.77, now + 0.11, 0.28, 0.14);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch {
    // ignore audio errors
  }
}

export function getModelContextLimit(modelId?: string | null): number {
  const id = String(modelId || "").toLowerCase();
  if (id.startsWith("gemini") || id.includes("gemini")) return 1_000_000;
  if (id.startsWith("claude") || id.includes("claude")) return 200_000;
  if (id.startsWith("deepseek") || id.startsWith("glm")) return 128_000;
  return 128_000;
}

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    const k = tokens / 1_000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1)}k`;
  }
  return String(Math.max(0, Math.round(tokens)));
}

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
    else other++;
  }
  return Math.ceil(cjk * 0.72 + other * 0.28);
}

export interface ContextUsageInfo {
  usedTokens: number;
  limitTokens: number;
  percent: number;
  turnCount: number;
  thresholdPercent: number;
}

export function estimateSessionContext(
  messages: Array<{
    role?: string;
    text?: string;
    createdAt?: number;
    streaming?: boolean;
    attachments?: unknown[];
  }>,
  compactedContext: { compactedAt?: number; compressedChars?: number } | null | undefined,
  modelId?: string | null,
  thresholdPercent = 85
): ContextUsageInfo {
  const limitTokens = getModelContextLimit(modelId);
  const since = compactedContext?.compactedAt || 0;
  let usedTokens = 1800; // Base system prompt / rules overhead
  if (since > 0 && compactedContext?.compressedChars) {
    usedTokens += Math.ceil(compactedContext.compressedChars * 0.65);
  }
  let turnCount = 0;
  for (const m of messages) {
    if (!m || m.streaming) continue;
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (since > 0 && (m.createdAt || 0) <= since) continue;
    turnCount++;
    usedTokens += estimateTextTokens(String(m.text || "")) + 24;
    if (Array.isArray(m.attachments) && m.attachments.length > 0) {
      usedTokens += m.attachments.length * 1024;
    }
  }
  const percent = Math.min(100, Math.round((usedTokens / limitTokens) * 1000) / 10);
  return {
    usedTokens,
    limitTokens,
    percent,
    turnCount,
    thresholdPercent,
  };
}
