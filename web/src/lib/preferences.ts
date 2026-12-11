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

  // 应用
  preventSleep: boolean;
  keepInTray: boolean;
  remoteControlEnabled: boolean;

  // 外观
  themePreference: ThemePreference;
  contrast: ContrastMode;
  fontFamily: FontChoice;
  fontSize: number; // 13 | 14 | 15 | 16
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

  preventSleep: true,
  keepInTray: true,
  remoteControlEnabled: true,

  themePreference: "light",
  contrast: "default",
  fontFamily: "system",
  fontSize: 14,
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

export const THEME_PRESETS: Record<
  ThemeColorPreset,
  {
    label: string;
    light: { bg: string; fg: string; accent: string };
    dark: { bg: string; fg: string; accent: string };
  }
> = {
  default: {
    label: "默认主题",
    light: { bg: "#FAF8F5", fg: "#1C1B19", accent: "#2F71E3" },
    dark: { bg: "#111113", fg: "#F3F2EE", accent: "#5E92F3" },
  },
  obsidian: {
    label: "Antigravity 深邃黑",
    light: { bg: "#F7F8FA", fg: "#111318", accent: "#2F71E3" },
    dark: { bg: "#070708", fg: "#FFFFFF", accent: "#2F71E3" },
  },
  sand: {
    label: "暖砂胶片",
    light: { bg: "#F6F0E6", fg: "#261F18", accent: "#C96A3B" },
    dark: { bg: "#161310", fg: "#F2E9DD", accent: "#E08B58" },
  },
  slate: {
    label: "冷灰极简",
    light: { bg: "#F4F6F8", fg: "#18202A", accent: "#3B82F6" },
    dark: { bg: "#0F141B", fg: "#ECF1F8", accent: "#60A5FA" },
  },
};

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
