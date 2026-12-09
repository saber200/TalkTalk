import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const BOTS_DIR = path.join(ROOT_DIR, "bots");
const DATA_DIR = path.join(ROOT_DIR, "data");
const SESSIONS_FILE = path.join(DATA_DIR, "runner_sessions.json");
const DEVICE_TOKEN_FILE = path.join(DATA_DIR, "device_token.json");
const EPHEMERAL_MODE =
  process.argv.includes("--ephemeral") ||
  /^(1|true|yes)$/i.test(String(process.env.TALKTALK_EPHEMERAL || ""));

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
fs.mkdirSync(DATA_DIR, { recursive: true });

const RELAY_WS_URL = (process.env.TALKTALK_RELAY_URL || "ws://154.8.174.86/talk/ws").trim();
const LEGACY_ENV_TOKEN = (process.env.TALKTALK_RUNNER_TOKEN || "").trim();
const NODE_ID = (process.env.TALKTALK_NODE_ID || `${os.platform()}-${os.hostname()}`).replace(/[^a-zA-Z0-9_-]/g, "_");
const NODE_NAME = (
  process.env.TALKTALK_NODE_NAME ||
  (os.platform() === "win32" ? "🏠 家里掌机" : os.platform() === "darwin" ? "💻 公司 Mac" : `🖥️ ${os.hostname()}`)
).trim();

function resolveAgyBin() {
  if (process.env.TALKTALK_AGY_BIN) return process.env.TALKTALK_AGY_BIN;
  const candidate =
    os.platform() === "win32"
      ? path.join(os.homedir(), ".local", "bin", "agy.exe")
      : path.join(os.homedir(), ".local", "bin", "agy");
  if (fs.existsSync(candidate)) return candidate;
  return "agy";
}

const AGY_BIN = resolveAgyBin();
const AGY_MODE = (process.env.TALKTALK_AGY_MODE || "").trim();
const AGY_SKIP_PERMISSIONS = !/^(0|false|no)$/i.test(
  String(process.env.TALKTALK_SKIP_PERMISSIONS ?? "1").trim()
);
const AGY_CWD = process.env.TALKTALK_CWD || os.homedir();
const ENV_AGY_TOOLS_URL = (process.env.ANTIGRAVITY_TOOLS_URL || "").trim().replace(/\/+$/, "");
const ENV_AGY_TOOLS_TOKEN = (process.env.ANTIGRAVITY_TOOLS_TOKEN || "").trim();
const PROJECT_SCAN_DIRS = (process.env.TALKTALK_PROJECTS_DIRS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const PROJECT_MARKERS = [
  ".git",
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "README.md",
  "HANDOFF_UI_REDESIGN.md",
  "Makefile",
];

function scanLocalProjects() {
  const home = os.homedir();
  const roots = PROJECT_SCAN_DIRS.length
    ? PROJECT_SCAN_DIRS.map(expandHome)
    : [
        path.join(home, "Desktop"),
        path.join(home, "Projects"),
        path.join(home, "Code"),
        path.join(home, "workspace"),
        path.join(home, "Documents"),
      ];

  const seen = new Set();
  const found = [];

  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    const isDesktop = path.basename(root).toLowerCase() === "desktop";
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith(".") || ent.name.endsWith(".app")) continue;
      if (["node_modules", "Library", "Applications"].includes(ent.name)) continue;

      const fullPath = path.join(root, ent.name);
      if (seen.has(fullPath)) continue;

      const hasMarker = PROJECT_MARKERS.some((m) => fs.existsSync(path.join(fullPath, m)));
      if (!hasMarker && !isDesktop) continue;

      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fullPath).mtimeMs || 0;
      } catch {}

      seen.add(fullPath);
      found.push({
        name: ent.name,
        path: fullPath,
        hasMarker,
        mtimeMs,
      });
    }
  }

  found.sort(
    (a, b) => Number(b.hasMarker) - Number(a.hasMarker) || b.mtimeMs - a.mtimeMs
  );

  return found.slice(0, 30).map(({ name, path: p }) => ({ name, path: p }));
}

function deriveRelayHttpBase(wsUrlStr) {
  const u = new URL(wsUrlStr);
  u.protocol = u.protocol === "wss:" ? "https:" : "http:";
  u.pathname = u.pathname.replace(/\/ws\/?$/, "");
  u.search = "";
  u.hash = "";
  return u.toString().replace(/\/+$/, "");
}

const RELAY_HTTP_BASE = deriveRelayHttpBase(RELAY_WS_URL);

function loadStoredDeviceToken() {
  if (EPHEMERAL_MODE) return "";
  try {
    if (fs.existsSync(DEVICE_TOKEN_FILE)) {
      const data = JSON.parse(fs.readFileSync(DEVICE_TOKEN_FILE, "utf8"));
      if (data && data.relayUrl === RELAY_WS_URL && data.deviceToken) {
        return String(data.deviceToken).trim();
      }
    }
  } catch {}
  return "";
}

function saveStoredDeviceToken(deviceToken, deviceId) {
  if (EPHEMERAL_MODE) return;
  try {
    const tmp = DEVICE_TOKEN_FILE + ".tmp";
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          relayUrl: RELAY_WS_URL,
          nodeId: NODE_ID,
          deviceId: deviceId || null,
          deviceToken,
          savedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      { mode: 0o600 }
    );
    fs.renameSync(tmp, DEVICE_TOKEN_FILE);
  } catch (err) {
    console.warn("[runner] failed to save device token:", err.message);
  }
}

function clearStoredDeviceToken() {
  try {
    if (fs.existsSync(DEVICE_TOKEN_FILE)) fs.unlinkSync(DEVICE_TOKEN_FILE);
  } catch {}
}

let activeToken = loadStoredDeviceToken() || LEGACY_ENV_TOKEN;

function expandHome(p) {
  if (!p) return "";
  if (p.startsWith("~/") || p === "~") {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

function loadBots() {
  const map = new Map();
  if (!fs.existsSync(BOTS_DIR)) return map;
  for (const f of fs.readdirSync(BOTS_DIR).filter((x) => x.endsWith(".json"))) {
    try {
      const bot = JSON.parse(fs.readFileSync(path.join(BOTS_DIR, f), "utf8"));
      if (bot.id) map.set(bot.id, bot);
    } catch (err) {
      console.warn(`[runner] failed to parse ${f}:`, err.message);
    }
  }
  return map;
}

const BOTS = loadBots();

// sessions[roomId::botId] = { conversationId: string | null, lastSeenSeq: number }
function loadSessions() {
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8")) || {};
      const normalized = {};
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === "string") {
          normalized[k] = { conversationId: v, lastSeenSeq: 0 };
        } else if (v && typeof v === "object") {
          normalized[k] = {
            conversationId: v.conversationId || null,
            lastSeenSeq: Number(v.lastSeenSeq || 0),
          };
        }
      }
      return normalized;
    }
  } catch {}
  return {};
}

const sessions = loadSessions();

function saveSessions() {
  try {
    const tmp = SESSIONS_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(sessions, null, 2));
    fs.renameSync(tmp, SESSIONS_FILE);
  } catch (err) {
    console.warn("[runner] failed to save sessions:", err.message);
  }
}

function exportCursors() {
  const out = {};
  for (const [k, v] of Object.entries(sessions)) {
    out[k] = {
      hasConv: Boolean(v.conversationId),
      lastSeenSeq: Number(v.lastSeenSeq || 0),
    };
  }
  return out;
}

function formatMissedMessages(missedMessages, totalMissedCount) {
  if (!Array.isArray(missedMessages) || missedMessages.length === 0) return "";
  // Keep prompt safely within Windows 32KB CreateProcess arg limit
  const MAX_CHARS = 9500;
  const lines = [];
  let used = 0;
  // Walk backwards so most recent messages are always preserved
  for (let i = missedMessages.length - 1; i >= 0; i--) {
    const m = missedMessages[i];
    const fromTag = m.nodeName ? `(${m.nodeName})` : "";
    const text = String(m.text || "").trim().slice(0, 900);
    const line = `- ${m.speaker}${fromTag}: ${text}`;
    if (used + line.length > MAX_CHARS && lines.length > 0) break;
    lines.unshift(line);
    used += line.length + 1;
  }
  const omitted = (totalMissedCount || missedMessages.length) - lines.length;
  const header =
    omitted > 0
      ? `[跨设备上下文接力：以下为你在本机缺席期间，老板在其他设备/节点上已发生的最新 ${lines.length} 条对话（更早省略 ${omitted} 条），请无缝衔接上下文继续回答，不要重复自我介绍]`
      : `[跨设备上下文接力：以下为你在本机缺席期间，老板在其他设备/节点上已发生的 ${lines.length} 条对话，请无缝衔接上下文继续回答，不要重复自我介绍]`;
  return `${header}\n${lines.join("\n")}`;
}

function readBotSkill(bot) {
  if (!bot?.skillPath) return "";
  const resolved = expandHome(bot.skillPath);
  if (resolved && fs.existsSync(resolved)) {
    try {
      const skillContent = fs.readFileSync(resolved, "utf8").slice(0, 10000);
      return `[专属思维技能文件: ${path.basename(path.dirname(resolved))}]\n${skillContent}`;
    } catch {}
  }
  return "";
}

function buildPrompt({
  bot,
  sessionKind,
  userText,
  senderLabel,
  missedMessages,
  totalMissedCount,
  hasExistingConversation,
  lastInvokedBotId,
  projectName,
  effectiveCwd,
}) {
  const parts = [];
  const isWorkspace = sessionKind === "workspace";
  const projectNote = projectName
    ? `，当前项目「${projectName}」（工作目录：${effectiveCwd}）`
    : "";

  if (!hasExistingConversation) {
    if (!isWorkspace && bot) {
      if (bot.systemPrompt) parts.push(`[角色设定]\n${bot.systemPrompt}`);
      const skillBlock = readBotSkill(bot);
      if (skillBlock) parts.push(skillBlock);
      parts.push(`[运行环境] 当前正在设备「${NODE_NAME}」（${os.platform()}）上通过 TalkTalk 进行「${bot.name}」专属1对1对话${projectNote}。`);
    } else {
      parts.push(`[运行环境] 当前正在设备「${NODE_NAME}」（${os.platform()}）上通过 TalkTalk 进行「工作台独立会话」${projectNote}。`);
    }
  }

  // Workspace mode: dynamic per-turn assistant capability invocation (without archiving under assistant)
  if (isWorkspace) {
    if (bot) {
      if (!hasExistingConversation || lastInvokedBotId !== bot.id) {
        const blocks = [`[本轮调用助理能力：${bot.name}] 请以 ${bot.name} 的记忆、思维框架与决策能力协助老板处理当前工作台事务，并充分衔接本会话已有上下文。`];
        if (bot.systemPrompt) blocks.push(bot.systemPrompt);
        const skillBlock = readBotSkill(bot);
        if (skillBlock) blocks.push(skillBlock);
        parts.push(blocks.join("\n\n"));
      }
    } else if (hasExistingConversation && lastInvokedBotId) {
      parts.push(`[模式切换] 本轮已关闭助理能力调用，请切回纯工作台原生助手模式，不再套用特定助理人设，直接高效处理事务。`);
    }
  }

  const missedBlock = formatMissedMessages(missedMessages, totalMissedCount);
  if (missedBlock) {
    parts.push(missedBlock);
  }

  parts.push(`[${senderLabel}发来新消息]\n${userText}`);
  return parts.join("\n\n");
}

function describeStepType(stepType) {
  if (!stepType) return "";
  const map = {
    thinking: "正在思考...",
    run_command: "正在执行终端命令...",
    view_file: "正在读取文件...",
    read_file: "正在读取文件...",
    write_to_file: "正在写入文件...",
    replace_file_content: "正在修改文件...",
    search_web: "正在联网检索...",
    call_mcp_tool: "正在调用 MCP 工具...",
    browser_subagent: "正在操作浏览器...",
    invoke_subagent: "正在调度子代理...",
  };
  return map[stepType] || `正在执行 ${stepType}...`;
}

const runningChildren = new Map();
let ws = null;
let reconnectDelay = 1500;

function sendJson(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function syncCursorsToRelay() {
  sendJson({ type: "sync_cursors", cursors: exportCursors() });
}

const MEDIA_MIME = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".m4v": "video/mp4",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
};

const MAX_MEDIA_CHUNK = 1024 * 1024; // 1 MB per WS frame

function resolveMediaFilePath(rawPath) {
  let p = String(rawPath || "").trim();
  if (!p) return "";
  if (p.startsWith("file://")) {
    try {
      p = decodeURIComponent(p.replace(/^file:\/\//i, ""));
      if (os.platform() === "win32" && /^\/[a-zA-Z]:/.test(p)) {
        p = p.slice(1);
      }
    } catch {
      return "";
    }
  }
  p = expandHome(p);
  return path.resolve(p);
}

function handleMediaRead(msg) {
  const { reqId, filePath, start = 0, end = null } = msg;
  if (!reqId) return;
  try {
    const resolved = resolveMediaFilePath(filePath);
    if (!resolved) {
      sendJson({ type: "media_chunk", reqId, ok: false, status: 400, error: "无效文件路径" });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = MEDIA_MIME[ext];
    if (!mime) {
      sendJson({ type: "media_chunk", reqId, ok: false, status: 403, error: "仅允许预览视频、图片或音频文件" });
      return;
    }
    if (!fs.existsSync(resolved)) {
      sendJson({ type: "media_chunk", reqId, ok: false, status: 404, error: "文件不存在" });
      return;
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      sendJson({ type: "media_chunk", reqId, ok: false, status: 400, error: "目标不是文件" });
      return;
    }
    const totalSize = stat.size;
    if (totalSize === 0) {
      sendJson({ type: "media_chunk", reqId, ok: true, size: 0, start: 0, end: -1, mime, dataBase64: "" });
      return;
    }
    const safeStart = Math.max(0, Math.min(Number(start) || 0, totalSize - 1));
    const requestedEnd =
      end !== null && end !== undefined && Number.isFinite(Number(end))
        ? Math.min(Number(end), totalSize - 1)
        : totalSize - 1;
    const safeEnd = Math.min(requestedEnd, safeStart + MAX_MEDIA_CHUNK - 1, totalSize - 1);
    const length = Math.max(0, safeEnd - safeStart + 1);

    const buf = Buffer.alloc(length);
    const fd = fs.openSync(resolved, "r");
    try {
      const bytesRead = fs.readSync(fd, buf, 0, length, safeStart);
      sendJson({
        type: "media_chunk",
        reqId,
        ok: true,
        size: totalSize,
        start: safeStart,
        end: safeStart + bytesRead - 1,
        mime,
        dataBase64: buf.subarray(0, bytesRead).toString("base64"),
      });
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    sendJson({ type: "media_chunk", reqId, ok: false, status: 500, error: err.message });
  }
}

function syncProjectsToRelay() {
  const projects = scanLocalProjects();
  sendJson({ type: "sync_projects", projects });
}

// ---- Antigravity Tools Local Management API (strictly sanitized, tokens never leave machine) ----
function resolveAgyToolsConfig() {
  let url = ENV_AGY_TOOLS_URL;
  let token = ENV_AGY_TOOLS_TOKEN;

  if (!url || !token) {
    try {
      const cfgPath = path.join(os.homedir(), ".antigravity_tools", "gui_config.json");
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
        const port = cfg?.proxy?.port || cfg?.port || 8045;
        if (!url) url = `http://127.0.0.1:${port}`;
        if (!token) {
          token = String(
            cfg?.proxy?.api_key ||
              cfg?.proxy?.admin_token ||
              cfg?.api_key ||
              cfg?.admin_token ||
              ""
          ).trim();
        }
      }
    } catch {
      // ignore read errors
    }
  }

  return {
    url: (url || "http://127.0.0.1:8045").replace(/\/+$/, ""),
    token,
  };
}

function agyToolsHeaders(token) {
  const h = { "Content-Type": "application/json" };
  if (token) {
    h["x-admin-token"] = token;
    h["Authorization"] = `Bearer ${token}`;
  }
  return h;
}

function normalizeQuotaList(raw) {
  const out = [];
  const src = raw?.quota?.models || raw?.quotas || raw?.models || raw?.quota || null;
  if (Array.isArray(src)) {
    for (const m of src) {
      if (!m || typeof m !== "object") continue;
      const name = String(m.name || m.model || m.id || m.label || "").trim();
      const pct =
        typeof m.percentage === "number"
          ? m.percentage
          : typeof m.remaining === "number"
            ? m.remaining
            : typeof m.percent === "number"
              ? m.percent
              : null;
      if (!name && pct === null) continue;
      out.push({
        name: name || "model",
        percentage: pct !== null ? Math.max(0, Math.min(100, Math.round(pct))) : null,
        resetTime: m.reset_time || m.resetTime || null,
      });
    }
  } else if (src && typeof src === "object") {
    for (const [k, v] of Object.entries(src)) {
      if (typeof v === "number") {
        out.push({ name: k, percentage: Math.max(0, Math.min(100, Math.round(v))), resetTime: null });
      } else if (v && typeof v === "object") {
        const pct =
          typeof v.percentage === "number"
            ? v.percentage
            : typeof v.remaining === "number"
              ? v.remaining
              : typeof v.percent === "number"
                ? v.percent
                : null;
        if (pct !== null) {
          out.push({
            name: String(v.name || k),
            percentage: Math.max(0, Math.min(100, Math.round(pct))),
            resetTime: v.reset_time || v.resetTime || null,
          });
        }
      }
    }
  }
  return out.slice(0, 6);
}

function sanitizeAccount(raw, currentId) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || raw.accountId || raw.account_id || raw.email || "").trim();
  if (!id) return null;
  const email = String(raw.email || "").trim();
  const name = String(raw.name || raw.nickname || raw.label || email || id).trim();
  const isCurrent = Boolean(
    raw.is_current ||
      raw.isCurrent ||
      raw.active ||
      raw.current ||
      (currentId && (id === currentId || (email && email === currentId)))
  );
  return {
    id,
    email,
    name,
    tier: String(raw.subscription_tier || raw.tier || raw.plan || "").trim(),
    isCurrent,
    disabled: Boolean(raw.disabled || raw.is_forbidden || raw.forbidden),
    quotas: normalizeQuotaList(raw),
  };
}

async function fetchAgyToolsAccounts({ forceRefresh = false } = {}) {
  const { url, token } = resolveAgyToolsConfig();
  const headers = agyToolsHeaders(token);
  try {
    if (forceRefresh) {
      await fetch(`${url}/api/accounts/refresh`, {
        method: "POST",
        headers,
      }).catch(() => {});
    }

    const res = await fetch(`${url}/api/accounts`, {
      method: "GET",
      headers,
    });

    if (res.status === 401 || res.status === 403) {
      return {
        available: false,
        reason: "needs_token",
        message: "本机 Antigravity Tools 鉴权未通过，请在 .env 检查 ANTIGRAVITY_TOOLS_TOKEN",
        accounts: [],
      };
    }
    if (!res.ok) {
      return {
        available: false,
        reason: "http_error",
        message: `Antigravity Tools 返回 HTTP ${res.status}`,
        accounts: [],
      };
    }

    const data = await res.json().catch(() => null);
    let currentId = "";
    try {
      const curRes = await fetch(`${url}/api/accounts/current`, {
        method: "GET",
        headers,
      });
      if (curRes.ok) {
        const curData = await curRes.json().catch(() => null);
        const curObj = curData?.account || curData?.data || curData;
        currentId = String(curObj?.id || curObj?.accountId || curObj?.account_id || curObj?.email || "").trim();
      }
    } catch {}

    const rawList = Array.isArray(data)
      ? data
      : Array.isArray(data?.accounts)
        ? data.accounts
        : Array.isArray(data?.data)
          ? data.data
          : [];

    const accounts = rawList.map((item) => sanitizeAccount(item, currentId)).filter(Boolean);
    return {
      available: true,
      reason: "ok",
      message: "",
      accounts,
      updatedAt: Date.now(),
    };
  } catch {
    return {
      available: false,
      reason: "unreachable",
      message: `未检测到本地 Antigravity Tools (${url})`,
      accounts: [],
    };
  }
}

async function syncAccountsToRelay({ forceRefresh = false } = {}) {
  const payload = await fetchAgyToolsAccounts({ forceRefresh });
  sendJson({ type: "sync_accounts", ...payload });
  return payload;
}

async function switchAgyToolsAccount(accountId) {
  const { url, token } = resolveAgyToolsConfig();
  try {
    const res = await fetch(`${url}/api/accounts/switch`, {
      method: "POST",
      headers: agyToolsHeaders(token),
      body: JSON.stringify({
        accountId,
        account_id: accountId,
        id: accountId,
        targetIde: "agy",
      }),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "鉴权失败，请检查本机 Antigravity Tools 配置" };
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return { ok: false, error: `切号失败 (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ""}` };
    }
    await syncAccountsToRelay({ forceRefresh: false });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `无法连接本地 Antigravity Tools: ${err.message}` };
  }
}

function resolveTaskCwd(projectPath) {
  if (projectPath) {
    const expanded = expandHome(String(projectPath).trim());
    if (expanded && fs.existsSync(expanded)) {
      try {
        if (fs.statSync(expanded).isDirectory()) return expanded;
      } catch {}
    }
  }
  return AGY_CWD;
}

function runTask(msg) {
  const { taskId, sessionId, roomId, sessionKind, sessionKey: providedKey, botId, model, userText, senderLabel, targetSeq, missedMessages, totalMissedCount, project, projectPath } = msg;
  const effectiveSessionId = sessionId || roomId;
  const kind = sessionKind === "workspace" ? "workspace" : "assistant";
  const bot = botId ? BOTS.get(botId) || { id: botId, name: botId, defaultModel: "gemini-4-neon-medium" } : null;
  const sessionKey = providedKey || (kind === "workspace" ? `${effectiveSessionId}::workspace` : `${effectiveSessionId}::${botId || "assistant"}`);
  const entry = sessions[sessionKey] || { conversationId: null, lastSeenSeq: 0, lastInvokedBotId: null };
  const existingConvId = entry.conversationId || null;
  const lastInvokedBotId = entry.lastInvokedBotId || null;
  const displayActor = bot ? bot.name : "工作台";
  const effectiveCwd = resolveTaskCwd(projectPath);

  const prompt = buildPrompt({
    bot,
    sessionKind: kind,
    userText,
    senderLabel: senderLabel || "老板",
    missedMessages,
    totalMissedCount,
    hasExistingConversation: Boolean(existingConvId),
    lastInvokedBotId,
    projectName: project || "",
    effectiveCwd,
  });

  const args = [
    "--model",
    model || bot?.defaultModel || "gemini-4-neon-medium",
    "--output-format",
    "stream-json",
  ];
  if (AGY_MODE) {
    args.push("--mode", AGY_MODE);
  }
  if (AGY_SKIP_PERMISSIONS) {
    args.push("--dangerously-skip-permissions");
  }
  if (existingConvId) {
    args.push("--conversation", existingConvId);
  }
  args.push(`-p=${prompt}`);

  const syncCount = Array.isArray(missedMessages) ? missedMessages.length : 0;
  sendJson({
    type: "task_status",
    taskId,
    statusText:
      syncCount > 0
        ? `${NODE_NAME} 已接力 ${syncCount} 条上下文，正在唤醒 ${displayActor}...`
        : `${NODE_NAME} 正在唤醒 ${displayActor}...`,
  });

  const startTs = Date.now();
  const child = spawn(AGY_BIN, args, {
    cwd: effectiveCwd,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });

  runningChildren.set(taskId, child);

  let stdoutBuf = "";
  let stderrBuf = "";
  let textAcc = "";
  let doneSent = false;

  const saveConvId = (cid) => {
    if (!cid) return;
    if (!sessions[sessionKey]) sessions[sessionKey] = { conversationId: cid, lastSeenSeq: 0 };
    if (sessions[sessionKey].conversationId !== cid) {
      sessions[sessionKey].conversationId = cid;
      saveSessions();
    }
  };

  const finishDone = (finalText, durationSec) => {
    if (doneSent) return;
    doneSent = true;
    runningChildren.delete(taskId);
    if (typeof targetSeq === "number") {
      if (!sessions[sessionKey]) sessions[sessionKey] = { conversationId: null, lastSeenSeq: 0, lastInvokedBotId: null };
      if (targetSeq > (sessions[sessionKey].lastSeenSeq || 0)) {
        sessions[sessionKey].lastSeenSeq = targetSeq;
      }
      if (kind === "workspace") {
        sessions[sessionKey].lastInvokedBotId = bot ? bot.id : null;
      }
      saveSessions();
    }
    sendJson({
      type: "task_done",
      taskId,
      text: finalText || textAcc || "（无文本输出）",
      durationSec: durationSec || (Date.now() - startTs) / 1000,
    });
  };

  const finishError = (errText) => {
    if (doneSent) return;
    doneSent = true;
    runningChildren.delete(taskId);
    sendJson({
      type: "task_error",
      taskId,
      error: errText,
    });
  };

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("{")) return;
    let ev;
    try {
      ev = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (ev.event === "init" && ev.conversation_id) {
      saveConvId(ev.conversation_id);
      sendJson({ type: "task_status", taskId, statusText: `${displayActor} 思考中...` });
      return;
    }

    if (ev.event === "step_update" && ev.step_update) {
      const su = ev.step_update;
      if (su.conversation_id) saveConvId(su.conversation_id);
      if (su.step_type === "agent_response") {
        if (su.text_delta) {
          textAcc += su.text_delta;
          sendJson({ type: "task_delta", taskId, delta: su.text_delta, statusText: "" });
        }
      } else if (su.step_type && su.step_type !== "user_input") {
        const label = describeStepType(su.tool_name || su.step_type);
        if (label) sendJson({ type: "task_status", taskId, statusText: label });
      }
      return;
    }

    if (ev.event === "result" && ev.result) {
      const r = ev.result;
      if (r.conversation_id) saveConvId(r.conversation_id);
      if (r.status && r.status !== "SUCCESS") {
        finishError(r.error || r.response || `agy status: ${r.status}`);
      } else {
        const finalResp = (r.response || textAcc || "").trim();
        if (!finalResp && Array.isArray(r.denied_actions) && r.denied_actions.length > 0) {
          const deniedList = r.denied_actions
            .map((a) => a.display_name || a.action || "unknown")
            .join(", ");
          console.warn(`[runner] task ${taskId.slice(0, 8)} denied_actions: ${deniedList}`);
          finishError(
            `工具权限被 agy 拦截（${deniedList}），非交互模式无法弹窗审批。请确认 Runner 已开启 --dangerously-skip-permissions 或检查 settings.json 权限配置。`
          );
          return;
        }
        if (!finalResp && stderrBuf.trim()) {
          console.warn(`[runner] task ${taskId.slice(0, 8)} empty response; stderr: ${stderrBuf.trim().slice(-500)}`);
        }
        finishDone(r.response || textAcc, r.duration_seconds);
      }
    }
  };

  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString("utf8");
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
      const line = stdoutBuf.slice(0, nl);
      stdoutBuf = stdoutBuf.slice(nl + 1);
      handleLine(line);
    }
  });

  child.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString("utf8");
    if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
  });

  child.on("error", (err) => {
    finishError(`无法启动 ${AGY_BIN}: ${err.message}`);
  });

  child.on("close", (code, signal) => {
    if (stdoutBuf.trim()) handleLine(stdoutBuf);
    if (doneSent) return;
    if (signal === "SIGTERM" || signal === "SIGKILL") {
      finishDone(textAcc ? `${textAcc}\n\n（已手动停止）` : "（已停止生成）");
      return;
    }
    if (code === 0) {
      finishDone(textAcc);
    } else {
      if (existingConvId && /conversation|not found|invalid/i.test(stderrBuf)) {
        sessions[sessionKey] = { conversationId: null, lastSeenSeq: 0 };
        saveSessions();
        syncCursorsToRelay();
      }
      finishError(stderrBuf.trim() || `agy 退出码 ${code}`);
    }
  });
}

let pairingInFlight = false;

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCloudApproval() {
  if (pairingInFlight) return;
  pairingInFlight = true;
  try {
    while (!activeToken) {
      let reqData;
      try {
        const res = await fetch(`${RELAY_HTTP_BASE}/api/pair/request`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nodeId: NODE_ID,
            nodeName: NODE_NAME,
            platform: `${os.platform()}/${os.arch()}`,
            ephemeral: EPHEMERAL_MODE,
          }),
        });
        reqData = await res.json();
        if (!res.ok) throw new Error(reqData?.error || `HTTP ${res.status}`);
      } catch (err) {
        console.warn(`[runner] 配对申请失败 (${err.message})，5 秒后重试...`);
        await sleep(5000);
        continue;
      }

      const { pairId, pairCode, pollSecret } = reqData;
      console.log("");
      console.log("============================================================");
      console.log(`🔐 设备未授权：${NODE_NAME} (${NODE_ID})${EPHEMERAL_MODE ? " [内存阅后即焚模式]" : ""}`);
      console.log(`📌 配对码：${pairCode}`);
      console.log(`👉 请打开 ${RELAY_HTTP_BASE}/ 并在侧栏点击「批准接入」`);
      console.log("============================================================");
      console.log("");

      while (!activeToken) {
        await sleep(2500);
        try {
          const pollUrl = `${RELAY_HTTP_BASE}/api/pair/poll?pairId=${encodeURIComponent(pairId)}&pollSecret=${encodeURIComponent(pollSecret)}`;
          const res = await fetch(pollUrl, { cache: "no-store" });
          const data = await res.json().catch(() => ({}));
          if (res.status === 404 || res.status === 410 || data.status === "expired") {
            console.log("[runner] 配对码已过期，正在重新申请...");
            break;
          }
          if (data.status === "rejected") {
            console.warn("[runner] 配对请求已被老板拒绝，15 秒后重新发起申请...");
            await sleep(15000);
            break;
          }
          if (data.status === "approved" && data.deviceToken) {
            activeToken = data.deviceToken;
            if (EPHEMERAL_MODE) {
              console.log(`[runner] ✅ 老板已批准！工牌仅保存于内存（绝不落盘）。`);
            } else {
              saveStoredDeviceToken(activeToken, data.deviceId);
              console.log(`[runner] ✅ 老板已批准！已签发独立设备工牌并保存至 data/device_token.json。`);
            }
            break;
          }
        } catch (err) {
          console.warn(`[runner] 轮询配对状态异常: ${err.message}`);
        }
      }
    }
  } finally {
    pairingInFlight = false;
  }
}

async function connectRelay() {
  if (!activeToken) {
    await waitForCloudApproval();
  }

  const url = new URL(RELAY_WS_URL);
  url.searchParams.set("role", "runner");
  url.searchParams.set("token", activeToken);
  url.searchParams.set("nodeId", NODE_ID);
  url.searchParams.set("nodeName", NODE_NAME);
  url.searchParams.set("platform", `${os.platform()}/${os.arch()}`);

  console.log(`[runner] connecting to ${url.origin}${url.pathname} as ${NODE_NAME} (${NODE_ID})${EPHEMERAL_MODE ? " [ephemeral]" : ""}...`);
  let opened = false;
  let authRejected = false;
  ws = new WebSocket(url.toString());

  ws.on("open", () => {
    opened = true;
    reconnectDelay = 1500;
    console.log(`[runner] CONNECTED! Node "${NODE_NAME}" is online and ready.`);
    syncCursorsToRelay();
    syncProjectsToRelay();
    syncAccountsToRelay();
  });

  ws.on("unexpected-response", (_req, res) => {
    if (res.statusCode === 401 || res.statusCode === 403) {
      authRejected = true;
      console.warn(`[runner] 设备工牌已失效或被吊销 (HTTP ${res.statusCode})，清理旧工牌并重新发起云端配对...`);
      activeToken = "";
      clearStoredDeviceToken();
      try { ws.terminate(); } catch {}
    }
  });

  ws.on("message", (buf) => {
    let msg;
    try {
      msg = JSON.parse(buf.toString("utf8"));
    } catch {
      return;
    }

    if (msg.type === "ping") {
      sendJson({ type: "pong", ts: Date.now() });
      return;
    }

    if (msg.type === "refresh_projects") {
      syncProjectsToRelay();
      return;
    }

    if (msg.type === "media_read") {
      handleMediaRead(msg);
      return;
    }

    if (msg.type === "refresh_accounts") {
      syncAccountsToRelay({ forceRefresh: Boolean(msg.forceRefresh) }).then((res) => {
        if (msg.requestId) {
          sendJson({
            type: "account_action_result",
            requestId: msg.requestId,
            action: "refresh",
            ok: res.available,
            message: res.available ? `${NODE_NAME} 账号与额度已刷新` : res.message,
          });
        }
      });
      return;
    }

    if (msg.type === "switch_account" && msg.accountId) {
      console.log(`[runner] switching Antigravity account -> ${msg.accountId}`);
      switchAgyToolsAccount(String(msg.accountId)).then((res) => {
        sendJson({
          type: "account_action_result",
          requestId: msg.requestId || null,
          action: "switch",
          ok: res.ok,
          message: res.ok ? `${NODE_NAME} 已切换 Antigravity 账号` : res.error,
        });
      });
      return;
    }

    if (msg.type === "run_task") {
      const missed = Array.isArray(msg.missedMessages) ? msg.missedMessages.length : 0;
      console.log(`[runner] task ${msg.taskId.slice(0, 8)} -> session=${msg.sessionId || msg.roomId} kind=${msg.sessionKind || "assistant"} bot=${msg.botId || "none"} missed=${missed} model=${msg.model}`);
      runTask(msg);
      return;
    }

    if (msg.type === "cancel_task") {
      const child = runningChildren.get(msg.taskId);
      if (child) {
        console.log(`[runner] cancelling task ${msg.taskId.slice(0, 8)}`);
        try { child.kill("SIGTERM"); } catch {}
      }
      return;
    }

    if (msg.type === "reset_room" || msg.type === "reset_session") {
      const targetId = msg.sessionId || msg.roomId;
      let changed = false;
      for (const key of Object.keys(sessions)) {
        if (key.startsWith(`${targetId}::`)) {
          delete sessions[key];
          changed = true;
        }
      }
      if (changed) saveSessions();
      syncCursorsToRelay();
      console.log(`[runner] reset local sessions for session=${targetId}`);
    }
  });

  ws.on("close", (code, reason) => {
    const reasonStr = reason?.toString() || "";
    if (code === 4003 || authRejected) {
      console.warn(`[runner] 本设备已被云端吊销 (code=${code})，清除本地工牌并重新等待审批...`);
      activeToken = "";
      clearStoredDeviceToken();
      setTimeout(() => { connectRelay(); }, 1500);
      return;
    }
    if (!opened) {
      console.warn(`[runner] connection closed before open (code=${code}, reason=${reasonStr}), retrying in ${reconnectDelay}ms...`);
    } else {
      console.warn(`[runner] disconnected (code=${code}, reason=${reasonStr}), retrying in ${reconnectDelay}ms...`);
    }
    setTimeout(() => { connectRelay(); }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.5, 10000);
  });

  ws.on("error", (err) => {
    if (!authRejected) {
      console.warn(`[runner] ws error: ${err.message}`);
    }
  });
}

connectRelay();
