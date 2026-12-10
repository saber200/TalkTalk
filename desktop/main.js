import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, Menu, Tray, nativeImage, shell } from "electron";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const RUNNER_SCRIPT = path.join(ROOT_DIR, "runner", "runner.js");
const DATA_DIR = path.join(ROOT_DIR, "data");
const OUT_LOG_PATH = path.join(DATA_DIR, "runner.out.log");
const ERR_LOG_PATH = path.join(DATA_DIR, "runner.err.log");
const DESKTOP_CFG_PATH = path.join(DATA_DIR, "desktop_config.json");
const ICON_PATH = path.join(ROOT_DIR, "relay", "public", "icon-512.png");

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadEnvFile() {
  const envPath = path.join(ROOT_DIR, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvFile();

function deriveWebUrl() {
  if (process.env.TALKTALK_WEB_URL) return process.env.TALKTALK_WEB_URL.trim();
  const wsUrl = (process.env.TALKTALK_RELAY_URL || "ws://154.8.174.86/talk/ws").trim();
  try {
    const u = new URL(wsUrl);
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    u.pathname = u.pathname.replace(/\/ws\/?$/, "/");
    u.search = "";
    u.hash = "";
    return u.toString();
  } catch {
    return "http://154.8.174.86/talk/";
  }
}

const WEB_URL = deriveWebUrl();

function loadDesktopConfig() {
  try {
    if (fs.existsSync(DESKTOP_CFG_PATH)) {
      return JSON.parse(fs.readFileSync(DESKTOP_CFG_PATH, "utf8")) || {};
    }
  } catch {}
  return {};
}

function saveDesktopConfig(cfg) {
  try {
    fs.writeFileSync(DESKTOP_CFG_PATH, JSON.stringify(cfg, null, 2), "utf8");
  } catch {}
}

const desktopCfg = loadDesktopConfig();
let ephemeralMode =
  process.argv.includes("--ephemeral") ||
  Boolean(desktopCfg.ephemeral) ||
  /^(1|true|yes)$/i.test(String(process.env.TALKTALK_EPHEMERAL || ""));

let mainWindow = null;
let tray = null;
let runnerChild = null;
let caffeinateChild = null;
let runnerRestartTimer = null;
let runnerPaused = false;
let isQuitting = false;
let runnerState = "stopped"; // "running" | "starting" | "paused" | "stopped"

// Single instance lock so double-clicking desktop icon won't spawn duplicate runners
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

function stopCaffeinate() {
  if (caffeinateChild) {
    try { caffeinateChild.kill("SIGTERM"); } catch {}
    caffeinateChild = null;
  }
}

function stopRunner() {
  if (runnerRestartTimer) {
    clearTimeout(runnerRestartTimer);
    runnerRestartTimer = null;
  }
  stopCaffeinate();
  if (runnerChild) {
    const child = runnerChild;
    runnerChild = null;
    try { child.kill("SIGTERM"); } catch {}
  }
  runnerState = runnerPaused ? "paused" : "stopped";
  refreshTrayMenu();
}

function startRunner() {
  if (isQuitting || runnerPaused) return;
  if (runnerChild) return;

  runnerState = "starting";
  refreshTrayMenu();

  const args = [RUNNER_SCRIPT];
  if (ephemeralMode) args.push("--ephemeral");

  let outFd = "ignore";
  let errFd = "ignore";
  try {
    outFd = fs.openSync(OUT_LOG_PATH, "a");
    errFd = fs.openSync(ERR_LOG_PATH, "a");
  } catch {}

  const child = spawn(process.execPath, args, {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
    },
    stdio: ["ignore", outFd, errFd],
    windowsHide: true,
    shell: false,
  });

  runnerChild = child;
  runnerState = "running";
  refreshTrayMenu();

  // On macOS, keep system awake on AC power while runner is active
  if (process.platform === "darwin" && child.pid) {
    try {
      caffeinateChild = spawn("caffeinate", ["-is", "-w", String(child.pid)], {
        stdio: "ignore",
      });
      caffeinateChild.on("error", () => {
        caffeinateChild = null;
      });
    } catch {
      caffeinateChild = null;
    }
  }

  child.on("exit", () => {
    if (typeof outFd === "number") { try { fs.closeSync(outFd); } catch {} }
    if (typeof errFd === "number") { try { fs.closeSync(errFd); } catch {} }
    if (runnerChild === child) {
      runnerChild = null;
    }
    stopCaffeinate();
    if (isQuitting || runnerPaused) {
      runnerState = runnerPaused ? "paused" : "stopped";
      refreshTrayMenu();
      return;
    }
    runnerState = "stopped";
    refreshTrayMenu();
    runnerRestartTimer = setTimeout(() => {
      runnerRestartTimer = null;
      startRunner();
    }, 3000);
  });

  child.on("error", () => {
    if (runnerChild === child) runnerChild = null;
    runnerState = "stopped";
    refreshTrayMenu();
  });
}

function restartRunner() {
  runnerPaused = false;
  stopRunner();
  setTimeout(() => startRunner(), 600);
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  const appIcon = fs.existsSync(ICON_PATH) ? nativeImage.createFromPath(ICON_PATH) : undefined;
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 420,
    minHeight: 600,
    title: "TalkTalk",
    icon: appIcon,
    backgroundColor: "#141418",
    autoHideMenuBar: true,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadURL(WEB_URL);

  // Open external http/https links in default OS browser instead of spawning empty Electron windows
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  // Hide to tray when closing window so built-in runner stays online silently
  mainWindow.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function getTrayIcon() {
  if (!fs.existsSync(ICON_PATH)) return nativeImage.createEmpty();
  const img = nativeImage.createFromPath(ICON_PATH);
  return img.resize({ width: process.platform === "darwin" ? 18 : 24, height: process.platform === "darwin" ? 18 : 24 });
}

function refreshTrayMenu() {
  if (!tray) return;
  const statusLabel =
    runnerState === "running"
      ? `🟢 Runner 运行中${ephemeralMode ? "（阅后即焚）" : ""}`
      : runnerState === "starting"
        ? "🟡 Runner 启动中..."
        : runnerState === "paused"
          ? "⏸️ Runner 已暂停"
          : "🔴 Runner 未运行";

  let autoLaunch = false;
  try {
    autoLaunch = Boolean(app.getLoginItemSettings().openAtLogin);
  } catch {}

  const menu = Menu.buildFromTemplate([
    { label: `TalkTalk · ${process.platform === "darwin" ? "Mac" : "Windows"}`, enabled: false },
    { label: statusLabel, enabled: false },
    { type: "separator" },
    {
      label: "打开 TalkTalk 窗口",
      click: () => createWindow(),
    },
    {
      label: "重启内置 Runner",
      click: () => restartRunner(),
    },
    {
      label: runnerPaused ? "恢复运行 Runner" : "暂停 Runner",
      click: () => {
        runnerPaused = !runnerPaused;
        if (runnerPaused) stopRunner();
        else startRunner();
      },
    },
    {
      label: "阅后即焚模式（公司 Mac 零落盘）",
      type: "checkbox",
      checked: ephemeralMode,
      click: (item) => {
        ephemeralMode = Boolean(item.checked);
        desktopCfg.ephemeral = ephemeralMode;
        saveDesktopConfig(desktopCfg);
        restartRunner();
      },
    },
    {
      label: "开机自动启动",
      type: "checkbox",
      checked: autoLaunch,
      click: (item) => {
        try {
          app.setLoginItemSettings({ openAtLogin: Boolean(item.checked) });
        } catch {}
        refreshTrayMenu();
      },
    },
    { type: "separator" },
    {
      label: "查看 Runner 日志",
      click: () => {
        if (fs.existsSync(OUT_LOG_PATH)) shell.openPath(OUT_LOG_PATH);
        else shell.openPath(DATA_DIR);
      },
    },
    {
      label: "彻底退出 TalkTalk",
      click: () => {
        isQuitting = true;
        stopRunner();
        app.quit();
      },
    },
  ]);

  tray.setToolTip(`TalkTalk (${statusLabel})`);
  tray.setContextMenu(menu);
}

app.on("second-instance", () => {
  createWindow();
});

app.whenReady().then(() => {
  tray = new Tray(getTrayIcon());
  tray.on("click", () => createWindow());
  tray.on("double-click", () => createWindow());
  refreshTrayMenu();

  startRunner();
  createWindow();

  app.on("activate", () => {
    createWindow();
  });
});

app.on("before-quit", () => {
  isQuitting = true;
  stopRunner();
});

app.on("window-all-closed", () => {
  // Keep running in system tray on both Windows and macOS
});
