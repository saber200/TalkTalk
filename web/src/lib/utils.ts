import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function baseDir(): string {
  const p = window.location.pathname;
  if (p === "/" || p === "") return "";
  return p.replace(/\/[^/]*$/, "");
}

export function apiUrl(subPath: string): string {
  return `${baseDir()}${subPath}`;
}

export function wsUrl(token: string): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${baseDir()}/ws?role=client&token=${encodeURIComponent(token)}`;
}

export function formatTime(ts?: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function formatShortDate(ts?: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return formatTime(ts);
  }
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function cleanNodeName(name?: string | null): string {
  if (!name) return "未分配设备";
  return (
    String(name)
      .replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/gu, "")
      .trim() || String(name).trim()
  );
}
