import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerSaveBlocker, session, Tray, nativeImage, shell, webContents } from "electron";

const BROWSER_BRIDGE_PORT = Number(process.env.TALKTALK_BROWSER_BRIDGE_PORT || 3108);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const RUNNER_SCRIPT = path.join(ROOT_DIR, "runner", "runner.js");
const DATA_DIR = path.join(ROOT_DIR, "data");
const OUT_LOG_PATH = path.join(DATA_DIR, "runner.out.log");
const ERR_LOG_PATH = path.join(DATA_DIR, "runner.err.log");
const DESKTOP_CFG_PATH = path.join(DATA_DIR, "desktop_config.json");
const ICON_PATH = path.join(ROOT_DIR, "relay", "public", "icon-512.png");
const MAC_DOCK_ICON_PATH = path.join(__dirname, "icon-mac.png");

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

// Allow microphone / Web Audio access on self-hosted HTTP relay origin inside Desktop App
try {
  const webOrigin = new URL(WEB_URL).origin;
  if (webOrigin.startsWith("http://")) {
    app.commandLine.appendSwitch("unsafely-treat-insecure-origin-as-secure", webOrigin);
  }
} catch {}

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
  typeof desktopCfg.ephemeral === "boolean"
    ? desktopCfg.ephemeral
    : process.argv.includes("--ephemeral") ||
      /^(1|true|yes)$/i.test(String(process.env.TALKTALK_EPHEMERAL || ""));

let mainWindow = null;
let tray = null;
let runnerChild = null;
let caffeinateChild = null;
let runnerRestartTimer = null;
let runnerPaused = desktopCfg.remoteControlEnabled === false;
let preventSleepPref = desktopCfg.preventSleep !== false;
let keepInTrayPref = desktopCfg.keepInTray !== false;
let powerSaveBlockerId = null;
let isQuitting = false;

const ZOOM_MIN = 0.7;
const ZOOM_MAX = 1.6;
const ZOOM_STEP = 0.1;

function clampZoomFactor(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 1;
  const clamped = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, num));
  return Math.round(clamped * 100) / 100;
}

let uiZoomFactor = clampZoomFactor(desktopCfg.zoomFactor ?? 1);

function applyZoomFactor(nextFactor, notifyRenderer = false) {
  uiZoomFactor = clampZoomFactor(nextFactor);
  desktopCfg.zoomFactor = uiZoomFactor;
  saveDesktopConfig(desktopCfg);
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.setZoomFactor(uiZoomFactor);
    } catch {}
    if (notifyRenderer) {
      try {
        mainWindow.webContents.send("talktalk:zoom-changed", Math.round(uiZoomFactor * 100));
      } catch {}
    }
  }
  return Math.round(uiZoomFactor * 100);
}

function syncPowerSaveBlocker() {
  if (preventSleepPref) {
    if (powerSaveBlockerId === null || !powerSaveBlocker.isStarted(powerSaveBlockerId)) {
      try {
        powerSaveBlockerId = powerSaveBlocker.start("prevent-app-suspension");
      } catch {}
    }
  } else {
    if (powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId)) {
      try {
        powerSaveBlocker.stop(powerSaveBlockerId);
      } catch {}
    }
    powerSaveBlockerId = null;
    stopCaffeinate();
  }
}
let runnerState = "stopped"; // "running" | "starting" | "paused" | "stopped"

app.setName("TalkTalk");
if (process.platform === "win32") {
  app.setAppUserModelId("com.talktalk.desktop");
}

let unreadNotificationCount = 0;
const activeNotifications = new Set();

function clearUnreadBadge() {
  unreadNotificationCount = 0;
  if (process.platform === "darwin" && app.dock) {
    try {
      app.dock.setBadge("");
    } catch {}
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.flashFrame(false);
    } catch {}
  }
}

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
      TALKTALK_EPHEMERAL: ephemeralMode ? "1" : "0",
    },
    stdio: ["ignore", outFd, errFd],
    windowsHide: true,
    shell: false,
  });

  runnerChild = child;
  runnerState = "running";
  refreshTrayMenu();

  // On macOS, keep system awake on AC power while runner is active (respecting preventSleepPref)
  if (preventSleepPref && process.platform === "darwin" && child.pid) {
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
    ...(process.platform === "darwin" ? { trafficLightPosition: { x: 14, y: 14 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  mainWindow.webContents.on("did-finish-load", () => {
    try {
      mainWindow?.webContents.setZoomFactor(uiZoomFactor);
    } catch {}
  });

  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const mod = process.platform === "darwin" ? input.meta : input.control;
    if (!mod || input.alt) return;
    const key = String(input.key || "");
    const code = String(input.code || "");
    if (key === "=" || key === "+" || code === "Equal" || code === "NumpadAdd") {
      event.preventDefault();
      applyZoomFactor(uiZoomFactor + ZOOM_STEP, true);
    } else if (key === "-" || key === "_" || code === "Minus" || code === "NumpadSubtract") {
      event.preventDefault();
      applyZoomFactor(uiZoomFactor - ZOOM_STEP, true);
    } else if (key === "0" || code === "Digit0" || code === "Numpad0") {
      event.preventDefault();
      applyZoomFactor(1, true);
    }
  });

  if (process.platform === "darwin") {
    mainWindow.webContents.on("did-finish-load", () => {
      mainWindow?.webContents
        .insertCSS(`
          header,
          aside > div:first-child {
            -webkit-app-region: drag;
            user-select: none;
          }
          header button,
          header a,
          header input,
          header select,
          header textarea,
          header [role="button"],
          aside > div:first-child button,
          aside > div:first-child a,
          aside > div:first-child input {
            -webkit-app-region: no-drag;
          }
          aside > div:first-child {
            padding-top: 36px !important;
          }
        `)
        .catch(() => {});
    });
  }

  mainWindow.loadURL(WEB_URL);

  // Open external http/https links in default OS browser instead of spawning empty Electron windows
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  // Clear unread badge / taskbar flash whenever user returns to TalkTalk
  mainWindow.on("focus", () => {
    clearUnreadBadge();
  });

  // Hide to tray when closing window if keepInTrayPref is enabled, otherwise quit cleanly
  mainWindow.on("close", (e) => {
    if (!isQuitting && keepInTrayPref) {
      e.preventDefault();
      mainWindow.hide();
    } else if (!isQuitting && !keepInTrayPref) {
      isQuitting = true;
      stopRunner();
      app.quit();
    }
  });
}

function getTrayIcon() {
  const p = fs.existsSync(MAC_DOCK_ICON_PATH) ? MAC_DOCK_ICON_PATH : ICON_PATH;
  if (!fs.existsSync(p)) return nativeImage.createEmpty();
  const img = nativeImage.createFromPath(p);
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

// ---- Native Desktop Notifications & App Preferences IPC (macOS & Windows) ----
ipcMain.handle("talktalk:pick-directory", async () => {
  try {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showOpenDialog(win, {
      title: "选择项目本地文件夹",
      properties: ["openDirectory", "createDirectory"],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return { canceled: true };
    }
    const dirPath = res.filePaths[0];
    return {
      canceled: false,
      path: dirPath,
      name: path.basename(dirPath),
    };
  } catch (err) {
    return { canceled: true, error: err?.message || "打开文件夹选择器失败" };
  }
});

ipcMain.handle("talktalk:update-app-prefs", (_event, prefs = {}) => {
  try {
    if (typeof prefs.preventSleep === "boolean") {
      preventSleepPref = prefs.preventSleep;
      desktopCfg.preventSleep = preventSleepPref;
      syncPowerSaveBlocker();
    }
    if (typeof prefs.keepInTray === "boolean") {
      keepInTrayPref = prefs.keepInTray;
      desktopCfg.keepInTray = keepInTrayPref;
    }
    if (typeof prefs.remoteControlEnabled === "boolean") {
      desktopCfg.remoteControlEnabled = prefs.remoteControlEnabled;
      const shouldPause = !prefs.remoteControlEnabled;
      if (shouldPause !== runnerPaused) {
        runnerPaused = shouldPause;
        if (runnerPaused) stopRunner();
        else startRunner();
      }
    }
    saveDesktopConfig(desktopCfg);
    refreshTrayMenu();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || "更新桌面设置失败" };
  }
});

ipcMain.handle("talktalk:get-zoom", () => {
  return { ok: true, percent: Math.round(uiZoomFactor * 100) };
});

ipcMain.handle("talktalk:set-zoom", (_event, percent) => {
  const num = Number(percent);
  const factor = Number.isFinite(num) ? num / 100 : 1;
  const appliedPercent = applyZoomFactor(factor, false);
  return { ok: true, percent: appliedPercent };
});

ipcMain.on("talktalk:clear-badge", () => {
  clearUnreadBadge();
});

ipcMain.handle("talktalk:notify", (_event, payload = {}) => {
  try {
    if (!Notification.isSupported()) {
      return { ok: false, error: "系统不支持原生通知" };
    }
    const isWindowFocused = Boolean(
      mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()
    );
    const force = Boolean(payload.force);
    if (!force && isWindowFocused) {
      return { ok: true, skipped: true };
    }

    const title = String(payload.title || "TalkTalk").slice(0, 80);
    const body = String(payload.body || "").slice(0, 180);
    const iconPath = fs.existsSync(MAC_DOCK_ICON_PATH) ? MAC_DOCK_ICON_PATH : ICON_PATH;
    const notifIcon =
      process.platform !== "darwin" && fs.existsSync(iconPath)
        ? nativeImage.createFromPath(iconPath)
        : undefined;

    const notif = new Notification({
      title,
      body,
      ...(notifIcon ? { icon: notifIcon } : {}),
      silent: Boolean(payload.silent),
    });

    activeNotifications.add(notif);
    const cleanup = () => activeNotifications.delete(notif);
    notif.on("close", cleanup);
    notif.on("failed", cleanup);
    notif.on("click", () => {
      cleanup();
      createWindow();
      clearUnreadBadge();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("talktalk:focus-session", {
          sessionId: payload.sessionId || "",
          openDevices: Boolean(payload.openDevices),
        });
      }
    });

    notif.show();

    if (!isWindowFocused) {
      unreadNotificationCount += 1;
      if (process.platform === "darwin" && app.dock) {
        try {
          app.dock.setBadge(String(unreadNotificationCount));
          app.dock.bounce("informational");
        } catch {}
      } else if (process.platform === "win32" && mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.flashFrame(true);
        } catch {}
      }
    }

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || "通知发送失败" };
  }
});

// ---- Localhost-only Browser Control Bridge (127.0.0.1:3108) ----
const pendingBrowserCmds = new Map();
let browserBridgeServer = null;

ipcMain.on("browser-cmd-result", (_event, payload) => {
  const reqId = payload?.reqId;
  if (!reqId) return;
  const pending = pendingBrowserCmds.get(reqId);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingBrowserCmds.delete(reqId);
  pending.resolve(payload);
});

ipcMain.handle("browser-capture-webview", async (_event, wcId) => {
  try {
    const wc = webContents.fromId(Number(wcId));
    if (!wc || wc.isDestroyed()) return { ok: false, error: "浏览器视图未就绪" };
    const img = await wc.capturePage();
    const dir = path.join(os.tmpdir(), "talktalk-browser-shots");
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `shot-${Date.now()}.png`);
    fs.writeFileSync(filePath, img.toPNG());
    return { ok: true, path: filePath };
  } catch (err) {
    return { ok: false, error: err?.message || "截屏失败" };
  }
});

// Cross-origin iframe penetration via Electron webFrameMain.framesInSubtree
function getWebviewFramesList(wc) {
  if (!wc || wc.isDestroyed() || !wc.mainFrame) return [];
  const all = Array.isArray(wc.mainFrame.framesInSubtree)
    ? wc.mainFrame.framesInSubtree
    : [wc.mainFrame];
  return all.filter((f) => f && !f.detached);
}

ipcMain.handle("browser-list-frames", async (_event, wcId) => {
  try {
    const wc = webContents.fromId(Number(wcId));
    if (!wc || wc.isDestroyed()) return { ok: false, error: "浏览器视图未就绪", frames: [] };
    const frames = getWebviewFramesList(wc).map((f, idx) => ({
      index: idx,
      name: f.name || "",
      url: f.url || "",
      isMain: idx === 0,
    }));
    return { ok: true, frames };
  } catch (err) {
    return { ok: false, error: err?.message || "获取帧列表失败", frames: [] };
  }
});

ipcMain.handle("browser-exec-frames", async (_event, wcId, payload = {}) => {
  try {
    const wc = webContents.fromId(Number(wcId));
    if (!wc || wc.isDestroyed()) return { ok: false, error: "浏览器视图未就绪" };
    const frames = getWebviewFramesList(wc);
    if (frames.length === 0) return { ok: false, error: "当前页面无可用帧" };

    const code = String(payload.code || "");
    const userGesture = Boolean(payload.userGesture);

    if (payload.allFrames) {
      const results = [];
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i];
        const url = String(f.url || "");
        if (!url || url === "about:blank") continue;
        try {
          const perFrameCode = payload.injectFramePrefix
            ? code.replace(/__TT_FRAME_IDX__/g, String(i))
            : code;
          const value = await f.executeJavaScript(perFrameCode, userGesture);
          results.push({ index: i, url, name: f.name || "", ok: true, value });
        } catch (err) {
          results.push({ index: i, url, name: f.name || "", ok: false, error: err?.message || "exec failed" });
        }
      }
      return { ok: true, frameCount: frames.length, results };
    }

    const idx = Number.isInteger(payload.frameIndex) ? payload.frameIndex : 0;
    const target = frames[idx];
    if (!target) {
      return { ok: false, error: `frameIndex=${idx} 不存在（共 ${frames.length} 个帧）` };
    }
    const perFrameCode = payload.injectFramePrefix
      ? code.replace(/__TT_FRAME_IDX__/g, String(idx))
      : code;
    const value = await target.executeJavaScript(perFrameCode, userGesture);
    return { ok: true, index: idx, url: target.url || "", value };
  } catch (err) {
    return { ok: false, error: err?.message || "跨帧执行脚本失败" };
  }
});

function startBrowserBridgeServer() {
  if (browserBridgeServer) return;
  browserBridgeServer = http.createServer((req, res) => {
    const send = (status, obj) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(obj));
    };

    if (req.method === "GET" && req.url === "/health") {
      send(200, { ok: true, windowReady: Boolean(mainWindow && !mainWindow.isDestroyed()) });
      return;
    }

    if (req.method === "POST" && req.url === "/cmd") {
      let bodyStr = "";
      req.on("data", (c) => {
        bodyStr += c.toString("utf8");
        if (bodyStr.length > 512 * 1024) req.destroy();
      });
      req.on("end", () => {
        let parsed = {};
        try {
          parsed = JSON.parse(bodyStr || "{}");
        } catch {
          send(400, { ok: false, error: "Invalid JSON" });
          return;
        }
        if (!mainWindow || mainWindow.isDestroyed()) {
          createWindow();
        }
        if (!mainWindow || mainWindow.isDestroyed()) {
          send(503, { ok: false, error: "TalkTalk 桌面窗口未就绪" });
          return;
        }
        const reqId = crypto.randomUUID();
        const timer = setTimeout(() => {
          pendingBrowserCmds.delete(reqId);
          send(504, { ok: false, error: "等待右侧浏览器响应超时" });
        }, 20_000);
        pendingBrowserCmds.set(reqId, {
          timer,
          resolve: (result) => send(result?.ok === false ? 400 : 200, result),
        });
        mainWindow.webContents.send("browser-cmd", {
          reqId,
          sessionId: String(parsed.sessionId || "").trim(),
          action: String(parsed.action || ""),
          params: parsed.params || {},
        });
      });
      return;
    }

    send(404, { ok: false, error: "Not Found" });
  });

  browserBridgeServer.on("error", (err) => {
    console.warn("[desktop] browser bridge listen error:", err.message);
  });
  browserBridgeServer.listen(BROWSER_BRIDGE_PORT, "127.0.0.1");
}

app.on("second-instance", () => {
  createWindow();
});

app.whenReady().then(() => {
  // Auto-grant microphone / media permission for TalkTalk Desktop App (Win & Mac)
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      if (permission === "media" || permission === "audioCapture" || permission === "notifications") {
        callback(true);
        return;
      }
      callback(true);
    });
  } catch {}

  const dockIconPath = fs.existsSync(MAC_DOCK_ICON_PATH) ? MAC_DOCK_ICON_PATH : ICON_PATH;
  if (process.platform === "darwin" && app.dock && fs.existsSync(dockIconPath)) {
    try {
      app.dock.setIcon(nativeImage.createFromPath(dockIconPath));
    } catch {}
  }
  tray = new Tray(getTrayIcon());
  tray.on("click", () => createWindow());
  tray.on("double-click", () => createWindow());
  refreshTrayMenu();

  startBrowserBridgeServer();
  syncPowerSaveBlocker();
  startRunner();
  createWindow();

  app.on("activate", () => {
    createWindow();
  });
});

app.on("before-quit", () => {
  isQuitting = true;
  if (browserBridgeServer) {
    try { browserBridgeServer.close(); } catch {}
    browserBridgeServer = null;
  }
  stopRunner();
});

app.on("window-all-closed", () => {
  // Keep running in system tray on both Windows and macOS
});
