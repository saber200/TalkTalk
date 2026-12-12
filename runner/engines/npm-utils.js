import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const IS_WIN = process.platform === "win32";

export function getExtraBinDirs() {
  const home = os.homedir();
  const dirs = [];

  if (IS_WIN) {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    dirs.push(
      "D:\\WorkHub\\scoop\\apps\\nodejs-lts\\current",
      "D:\\WorkHub\\scoop\\apps\\nodejs-lts\\current\\bin",
      "D:\\WorkHub\\scoop\\apps\\nodejs\\current",
      "D:\\WorkHub\\scoop\\apps\\nodejs\\current\\bin",
      "D:\\WorkHub\\scoop\\shims",
      path.join(home, "scoop", "apps", "nodejs-lts", "current"),
      path.join(home, "scoop", "apps", "nodejs-lts", "current", "bin"),
      path.join(home, "scoop", "shims"),
      path.join(appData, "npm"),
      "C:\\Program Files\\nodejs",
      path.join(localAppData, "Volta", "bin"),
      path.join(home, ".volta", "bin")
    );
  } else {
    dirs.push(
      "/opt/homebrew/bin",
      "/usr/local/bin",
      path.join(home, ".local", "bin"),
      path.join(home, ".npm-global", "bin"),
      path.join(home, ".volta", "bin")
    );
  }

  return dirs.filter((d) => {
    try {
      return Boolean(d) && fs.existsSync(d);
    } catch {
      return false;
    }
  });
}

export function buildEnrichedEnv(extraEnv = {}) {
  const sep = IS_WIN ? ";" : ":";
  const currentPath = String(process.env.PATH || process.env.Path || "");
  const existing = currentPath.split(sep).filter(Boolean);
  const extra = getExtraBinDirs();
  const merged = [];
  const seen = new Set();
  for (const dir of [...extra, ...existing]) {
    const key = IS_WIN ? dir.toLowerCase() : dir;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(dir);
    }
  }
  const pathVal = merged.join(sep);
  return {
    ...process.env,
    ...extraEnv,
    PATH: pathVal,
    ...(IS_WIN ? { Path: pathVal } : {}),
  };
}

export function resolveNpmBin() {
  const names = IS_WIN ? ["npm.cmd", "npm.exe"] : ["npm"];
  const dirs = [
    ...getExtraBinDirs(),
    ...String(process.env.PATH || process.env.Path || "")
      .split(IS_WIN ? ";" : ":")
      .filter(Boolean),
  ];
  for (const dir of dirs) {
    for (const n of names) {
      const full = path.join(dir, n);
      try {
        if (fs.existsSync(full)) return full;
      } catch {}
    }
  }
  return IS_WIN ? "npm.cmd" : "npm";
}
