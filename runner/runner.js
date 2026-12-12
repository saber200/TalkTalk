import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { io as socketIO } from "socket.io-client";
import { createEngineRegistry } from "./engines/index.js";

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
  recalledContext,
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
    const browserCtlPath = path.resolve(__dirname, "..", "desktop", "browser-ctl.mjs");
    const browserHint = `\n[内置侧栏浏览器控制] 当老板让你打开/查看/操作 TalkTalk 右侧内置浏览器时，可直接执行：node "${browserCtlPath}" <open <url> | newtab <url> | tabs | switchtab <id|index> | closetab [id|index] | control-status | frames | snapshot [--frame <n>] | click <ref|text> [--frame <n>] | type <ref> <text> [--submit] | scroll [down|up|left|right|top|bottom] [px] [--frame <n>] | eval <js> [--frame <n>] | resize <width> | screenshot>（浏览器已按会话隔离并支持后台保活，命令会自动绑定当前会话，切换会话不中断；支持多标签不覆盖旧页、跨域 iframe 全帧穿透与四向内部滚动；若返回 controlOwner:"user" 说明老板已手动接管浏览器，必须立即停止操作等待老板点「交回给智能体」唤醒后再继续；操作提交/外发/支付前必须先请老板确认，遇验证码/登录停下请老板手动完成）。`;
    if (!isWorkspace && bot) {
      if (bot.systemPrompt) parts.push(`[角色设定]\n${bot.systemPrompt}`);
      const skillBlock = readBotSkill(bot);
      if (skillBlock) parts.push(skillBlock);
      parts.push(`[运行环境] 当前正在设备「${NODE_NAME}」（${os.platform()}）上通过 TalkTalk 进行「${bot.name}」专属1对1对话${projectNote}。${browserHint}`);
    } else {
      parts.push(`[运行环境] 当前正在设备「${NODE_NAME}」（${os.platform()}）上通过 TalkTalk 进行「工作台独立会话」${projectNote}。${browserHint}`);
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

  if (recalledContext && String(recalledContext).trim()) {
    parts.push(String(recalledContext).trim());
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
  if (ws && ws.connected) {
    ws.emit("msg", obj);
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
  ".md": "text/markdown; charset=utf-8",
  ".markdown": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".tsx": "text/plain; charset=utf-8",
  ".js": "text/plain; charset=utf-8",
  ".jsx": "text/plain; charset=utf-8",
  ".py": "text/plain; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".sh": "text/plain; charset=utf-8",
  ".ps1": "text/plain; charset=utf-8",
};

const DOC_SNAPSHOT_EXTS = new Set([".md", ".markdown", ".txt", ".yaml", ".yml", ".csv"]);
const MAX_DOC_SNAPSHOT_BYTES = 512 * 1024; // 512 KB

function isSensitiveFilePath(resolvedPath) {
  const lower = String(resolvedPath || "").toLowerCase().replace(/\\/g, "/");
  const base = path.basename(lower);
  if (base === ".env" || base.startsWith(".env.") || base.endsWith(".env")) return true;
  if (/(device_token|cloud_token|session_secret|gui_config|oauth|credentials|cookies|id_rsa|id_ed25519|\.pem$|\.key$)/.test(lower)) {
    return true;
  }
  if (/(^|\/)\.minimax\/config\.yaml$/.test(lower)) return true;
  if (/(^|\/)mcp_config\.json$/.test(lower)) return true;
  return false;
}

function uploadReferencedDocsFromText(text) {
  if (!text) return;
  const re = /file:\/\/\/[^\s)\]"'<>]+/gi;
  const seen = new Set();
  let match;
  let uploaded = 0;
  while ((match = re.exec(text)) !== null && uploaded < 8) {
    const rawHref = match[0].replace(/#L\d+(?:-L?\d+)?$/i, "");
    if (seen.has(rawHref)) continue;
    seen.add(rawHref);
    const resolved = resolveMediaFilePath(rawHref);
    if (!resolved || isSensitiveFilePath(resolved)) continue;
    const ext = path.extname(resolved).toLowerCase();
    if (!DOC_SNAPSHOT_EXTS.has(ext)) continue;
    try {
      if (!fs.existsSync(resolved)) continue;
      const st = fs.statSync(resolved);
      if (!st.isFile() || st.size <= 0 || st.size > MAX_DOC_SNAPSHOT_BYTES) continue;
      const content = fs.readFileSync(resolved, "utf8");
      sendJson({
        type: "doc_snapshot",
        filePath: resolved,
        rawHref,
        filename: path.basename(resolved),
        ext,
        content,
        updatedAt: Math.floor(st.mtimeMs || Date.now()),
      });
      uploaded += 1;
    } catch {
      // ignore unreadable files
    }
  }
}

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
    if (isSensitiveFilePath(resolved)) {
      sendJson({ type: "media_chunk", reqId, ok: false, status: 403, error: "出于安全策略，禁止读取凭据或敏感配置文件" });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = MEDIA_MIME[ext];
    if (!mime) {
      sendJson({ type: "media_chunk", reqId, ok: false, status: 403, error: "不支持预览该文件类型" });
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

function normalizeLocalFilePath(rawPath) {
  let p = String(rawPath || "").trim();
  if (!p) return "";
  // Strip #L10-L20 anchor suffixes
  p = p.replace(/#.*$/, "");
  if (/^file:\/\//i.test(p)) {
    try {
      p = decodeURIComponent(p.replace(/^file:\/\//i, ""));
    } catch {
      p = p.replace(/^file:\/\//i, "");
    }
    // On Windows file:///C:/... becomes /C:/...
    if (process.platform === "win32" && /^\/[A-Za-z]:/.test(p)) {
      p = p.slice(1);
    }
  }
  p = expandHome(p);
  return path.normalize(p);
}

function handleFileAction(msg) {
  const { reqId, action, filePath } = msg;
  const resolved = normalizeLocalFilePath(filePath);
  if (!resolved) {
    sendJson({ type: "file_action_result", reqId, ok: false, error: "无效文件路径" });
    return;
  }
  if (!fs.existsSync(resolved)) {
    sendJson({ type: "file_action_result", reqId, ok: false, error: `本机找不到该文件：${resolved}` });
    return;
  }
  try {
    if (action === "reveal") {
      if (process.platform === "darwin") {
        spawn("open", ["-R", resolved], { stdio: "ignore", detached: true }).unref();
      } else if (process.platform === "win32") {
        spawn("explorer.exe", [`/select,${resolved}`], { stdio: "ignore", detached: true, windowsHide: false }).unref();
      } else {
        spawn("xdg-open", [path.dirname(resolved)], { stdio: "ignore", detached: true }).unref();
      }
      sendJson({ type: "file_action_result", reqId, ok: true, message: "已在访达 / 资源管理器中定位该文件" });
      return;
    }
    if (action === "open") {
      if (process.platform === "darwin") {
        spawn("open", [resolved], { stdio: "ignore", detached: true }).unref();
      } else if (process.platform === "win32") {
        spawn("cmd.exe", ["/c", "start", "", resolved], { stdio: "ignore", detached: true, windowsHide: true }).unref();
      } else {
        spawn("xdg-open", [resolved], { stdio: "ignore", detached: true }).unref();
      }
      sendJson({ type: "file_action_result", reqId, ok: true, message: "已使用系统默认应用打开" });
      return;
    }
    sendJson({ type: "file_action_result", reqId, ok: false, error: "不支持的文件操作" });
  } catch (err) {
    sendJson({ type: "file_action_result", reqId, ok: false, error: err.message || "执行文件操作失败" });
  }
}

function syncProjectsToRelay() {
  const projects = scanLocalProjects();
  sendJson({ type: "sync_projects", projects });
}

function buildAntigravityCompressPrompt({ sourceTitle, sourceProject, messages, note }) {
  const transcriptLines = (Array.isArray(messages) ? messages : []).map((m, idx) => {
    const speaker = m.role === "user" ? "老板" : m.botName || "工作台";
    const text = String(m.text || "").trim();
    const atts = Array.isArray(m.attachments) ? m.attachments : [];
    const attPart =
      atts.length > 0
        ? ` [附带 ${atts.length} 张图片: ${atts.map((a) => a.filename || "image").join(", ")}]`
        : "";
    return `[#${idx + 1} ${speaker}]\n${text}${attPart}`;
  });

  // Cap raw input around 24k chars to keep CLI args safe and latency crisp
  let transcript = transcriptLines.join("\n\n");
  if (transcript.length > 24000) {
    const head = transcript.slice(0, 6000);
    const tail = transcript.slice(-17000);
    transcript = `${head}\n\n...（中段较早记录已省略，保留首尾高信号上下文）...\n\n${tail}`;
  }

  const focusBlock = note
    ? `\n【高优保真焦点（老板特别附言）】\n${note}\n你必须确保与上述焦点直接相关的所有细节、决定、数字、路径和约束被完整保留，不可遗漏。\n`
    : "";

  return [
    "你是 TalkTalk 的专业上下文压缩引擎。你的任务是将下面的对话记录蒸馏为一份 Antigravity 风格的高密度结构化交接单，交给另一位 AI 助理无缝接力。",
    "",
    "严格规则：",
    "1. 严禁调用任何工具、严禁读写文件、严禁输出任何寒暄或解释性废话，直接输出交接单正文。",
    "2. 必须使用简洁的中文 Markdown，按以下 6 个固定小节组织（如果某小节确实无内容，写「无」或省略，绝不编造）：",
    "   - **1. 任务目标**：当前要解决的核心问题或需求是什么",
    "   - **2. 已完成进展**：已经拍板、落地、改完或验证通过的事项（含关键提交/结果）",
    "   - **3. 关键事实与上下文**：涉及的重要路径、文件名、接口、配置、数据、图片内容等具体事实",
    "   - **4. 踩坑与已修问题**：遇到过的报错、根因与已确认的规避方式（防止接手方重复踩雷）",
    "   - **5. 老板红线与偏好约束**：老板明确提出的要求、否决的方案或边界条件",
    "   - **6. 下一步待办**：按优先级列出尚未完成或接下来要推进的动作",
    "3. 信息密度优先：保留具体文件名、参数、数字、报错原文和因果逻辑，删除客套话、重复试错过程和冗长代码全文。",
    "4. 总字数控制在 600–1600 中文字之间，确保接手方看一眼就能精准继续干活。",
    focusBlock,
    `【来源信息】会话：${sourceTitle || "未命名会话"}${sourceProject ? ` · 项目：${sourceProject}` : ""} · 共 ${Array.isArray(messages) ? messages.length : 0} 条有效消息`,
    "",
    "【原始对话记录】",
    transcript,
  ].join("\n");
}

function handleCompressContext(msg) {
  const reqId = msg.reqId;
  if (!reqId) return;
  const startTs = Date.now();
  const prompt = buildAntigravityCompressPrompt({
    sourceTitle: msg.sourceTitle,
    sourceProject: msg.sourceProject,
    messages: msg.messages,
    note: msg.note,
  });

  const args = [
    "--output-format",
    "text",
    "--disable-slash-commands",
    "--effort",
    "low",
    "--print-timeout",
    "65s",
  ];
  if (msg.model && typeof msg.model === "string" && msg.model.trim()) {
    args.push("--model", msg.model.trim());
  }
  args.push(`-p=${prompt}`);

  let finished = false;
  const reply = (payload) => {
    if (finished) return;
    finished = true;
    sendJson({ type: "compress_context_result", reqId, ...payload });
  };

  let child;
  try {
    child = spawn(AGY_BIN, args, {
      cwd: os.tmpdir(),
      env: buildAgyEnvForSlot(getActiveAgySlotId()),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });
  } catch (err) {
    reply({ ok: false, error: `启动压缩引擎失败: ${err.message}` });
    return;
  }

  let outBuf = "";
  let errBuf = "";
  const guardTimer = setTimeout(() => {
    try {
      child.kill("SIGTERM");
    } catch {}
    reply({ ok: false, error: "AI 压缩超时（65s）" });
  }, 65_000);

  child.stdout.on("data", (c) => {
    outBuf += c.toString("utf8");
  });
  child.stderr.on("data", (c) => {
    errBuf += c.toString("utf8");
  });
  child.on("error", (err) => {
    clearTimeout(guardTimer);
    reply({ ok: false, error: `AI 压缩进程异常: ${err.message}` });
  });
  child.on("close", (code) => {
    clearTimeout(guardTimer);
    const durationSec = Number(((Date.now() - startTs) / 1000).toFixed(1));
    const cleaned = outBuf.trim();
    if (code === 0 && cleaned.length >= 20) {
      console.log(`[runner] LLM context compression succeeded in ${durationSec}s (${cleaned.length} chars)`);
      reply({ ok: true, summary: cleaned, durationSec });
    } else {
      const errText = errBuf.trim() || `agy exited with code ${code}`;
      console.warn(`[runner] LLM context compression failed (${durationSec}s): ${errText.slice(0, 160)}`);
      reply({ ok: false, error: errText.slice(0, 200), durationSec });
    }
  });
}

function parseSkillFrontmatter(filePath, fallbackName) {
  try {
    const raw = fs.readFileSync(filePath, "utf8").slice(0, 4096);
    const fmMatch = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) return { name: fallbackName, description: "" };
    const block = fmMatch[1];
    let name = fallbackName;
    let description = "";
    const nameMatch = block.match(/^name:\s*(.+)$/m);
    if (nameMatch) {
      name = nameMatch[1].trim().replace(/^["']|["']$/g, "");
    }
    const descLines = [];
    const lines = block.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^description:\s*(.*)$/);
      if (m) {
        const first = m[1].trim();
        if (first && first !== "|" && first !== ">") {
          descLines.push(first.replace(/^["']|["']$/g, ""));
        }
        for (let j = i + 1; j < lines.length; j++) {
          if (/^\s+/.test(lines[j])) {
            descLines.push(lines[j].trim());
          } else {
            break;
          }
        }
        break;
      }
    }
    description = descLines.join(" ").replace(/\s+/g, " ").trim();
    // Keep concise first sentence or max 54 chars for crisp UI hint
    if (description.length > 54) {
      const cut = description.search(/[。；;!！\n]/);
      if (cut > 8 && cut <= 56) {
        description = description.slice(0, cut);
      } else {
        description = description.slice(0, 52) + "…";
      }
    }
    return { name: name || fallbackName, description };
  } catch {
    return { name: fallbackName, description: "" };
  }
}

function scanLocalSkills() {
  const home = os.homedir();
  const dirs = [
    { dir: path.join(home, ".gemini", "config", "skills"), source: "custom" },
    { dir: path.join(home, ".agents", "skills"), source: "shared" },
  ];
  const seen = new Set();
  const skills = [];

  for (const { dir, source } of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") || ent.name.startsWith("@")) continue;
      const fullDir = path.join(dir, ent.name);
      const skillMd = path.join(fullDir, "SKILL.md");
      if (!fs.existsSync(skillMd)) continue;
      const meta = parseSkillFrontmatter(skillMd, ent.name);
      const key = meta.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      skills.push({
        name: meta.name,
        description: meta.description || "本地已安装技能",
        source,
      });
    }
  }

  skills.sort((a, b) => {
    if (a.source !== b.source) return a.source === "custom" ? -1 : 1;
    return a.name.localeCompare(b.name, "zh-CN");
  });
  return skills.slice(0, 120);
}

function syncSkillsToRelay() {
  const skills = scanLocalSkills();
  sendJson({ type: "sync_skills", skills });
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

// ---- TalkTalk Native Official `agy` CLI Multi-Account Slot Manager (zero Antigravity Tools dependency) ----
const AGY_SLOTS_DIR = path.join(DATA_DIR, "agy-slots");
const AGY_SLOTS_FILE = path.join(AGY_SLOTS_DIR, "slots.json");
const REAL_HOME_DIR = os.homedir();

function loadAgySlotsStore() {
  const fallback = {
    activeSlotId: "agy:default",
    slots: [
      {
        id: "agy:default",
        label: "本机默认账号",
        email: "",
        isSystemDefault: true,
        quotas: [],
        updatedAt: 0,
      },
    ],
  };
  try {
    if (!fs.existsSync(AGY_SLOTS_FILE)) return fallback;
    const raw = JSON.parse(fs.readFileSync(AGY_SLOTS_FILE, "utf8"));
    const slots = Array.isArray(raw?.slots) ? raw.slots : [];
    if (!slots.some((s) => s.id === "agy:default")) {
      slots.unshift(fallback.slots[0]);
    }
    const activeSlotId = slots.some((s) => s.id === raw?.activeSlotId)
      ? raw.activeSlotId
      : "agy:default";
    return { activeSlotId, slots };
  } catch {
    return fallback;
  }
}

function saveAgySlotsStore(store) {
  try {
    fs.mkdirSync(AGY_SLOTS_DIR, { recursive: true });
    const tmp = `${AGY_SLOTS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(tmp, AGY_SLOTS_FILE);
  } catch (err) {
    console.warn("[runner] failed to save agy slots store:", err.message);
  }
}

function getActiveAgySlotId() {
  return loadAgySlotsStore().activeSlotId || "agy:default";
}

function safeLinkEntry(src, dest, { mergeDirIntoSrc = false } = {}) {
  try {
    if (!fs.existsSync(src)) return;
    let destStat = null;
    try {
      destStat = fs.lstatSync(dest);
    } catch {}
    if (destStat) {
      if (destStat.isSymbolicLink()) return;
      if (mergeDirIntoSrc && destStat.isDirectory() && fs.statSync(src).isDirectory()) {
        // Safely migrate any non-conflicting files created before symlink existed, then replace dir with symlink
        const entries = fs.readdirSync(dest);
        for (const name of entries) {
          const from = path.join(dest, name);
          const to = path.join(src, name);
          if (!fs.existsSync(to)) {
            fs.renameSync(from, to);
          }
        }
        if (fs.readdirSync(dest).length === 0) {
          fs.rmdirSync(dest);
        } else {
          return;
        }
      } else {
        return;
      }
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const isDir = fs.statSync(src).isDirectory();
    const type = isDir ? (process.platform === "win32" ? "junction" : "dir") : "file";
    fs.symlinkSync(src, dest, type);
  } catch {
    // ignore symlink errors on restricted entries
  }
}

const initializedSlotKeychains = new Set();

function ensureSlotMacKeychain(slotHome) {
  if (process.platform !== "darwin") return;
  if (!slotHome || path.resolve(slotHome) === path.resolve(REAL_HOME_DIR)) return;
  const keychainsDir = path.join(slotHome, "Library", "Keychains");
  const keychainPath = path.join(keychainsDir, "login.keychain-db");
  if (initializedSlotKeychains.has(keychainPath) && fs.existsSync(keychainPath)) return;

  const env = { ...process.env, HOME: slotHome };
  const opts = { env, stdio: "ignore", timeout: 5000 };
  try {
    fs.mkdirSync(keychainsDir, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(keychainPath)) {
      execFileSync("/usr/bin/security", ["create-keychain", "-p", "", keychainPath], opts);
      execFileSync("/usr/bin/security", ["set-keychain-settings", keychainPath], opts);
    }
    execFileSync("/usr/bin/security", ["unlock-keychain", "-p", "", keychainPath], opts);
    initializedSlotKeychains.add(keychainPath);
  } catch (err) {
    console.warn(`[runner] failed to prepare isolated macOS keychain for ${slotHome}:`, err.message);
  }
}

function getSlotHomeDir(slotId) {
  if (!slotId || slotId === "agy:default") return REAL_HOME_DIR;
  const safeId = String(slotId).replace(/^agy:/, "").replace(/[^a-zA-Z0-9._-]/g, "_");
  const slotHome = path.join(AGY_SLOTS_DIR, safeId, "home");
  fs.mkdirSync(slotHome, { recursive: true });

  // Share workspace folders, SSH, Skills, MCP & Brain/Conversation history via symlinks; isolate only agy OAuth credentials
  const topEntries = ["Desktop", "Documents", "Downloads", ".ssh", ".agents", ".local", ".nvm", ".npmrc", ".gitconfig", ".git-credentials"];
  for (const name of topEntries) {
    safeLinkEntry(path.join(REAL_HOME_DIR, name), path.join(slotHome, name));
  }

  const realGemini = path.join(REAL_HOME_DIR, ".gemini");
  const slotGemini = path.join(slotHome, ".gemini");
  fs.mkdirSync(slotGemini, { recursive: true });
  for (const name of ["GEMINI.md", "config"]) {
    safeLinkEntry(path.join(realGemini, name), path.join(slotGemini, name));
  }

  const realCli = path.join(realGemini, "antigravity-cli");
  const slotCli = path.join(slotGemini, "antigravity-cli");
  fs.mkdirSync(slotCli, { recursive: true });
  for (const name of ["brain", "conversations", "annotations", "mcp", "mcp_config.json", "settings.json", "plugin_bin"]) {
    safeLinkEntry(path.join(realCli, name), path.join(slotCli, name), {
      mergeDirIntoSrc: name === "conversations" || name === "annotations",
    });
  }

  ensureSlotMacKeychain(slotHome);
  return slotHome;
}

function buildAgyEnvForSlot(slotId) {
  if (!slotId || slotId === "agy:default") return { ...process.env };
  const slotHome = getSlotHomeDir(slotId);
  return {
    ...process.env,
    HOME: slotHome,
    USERPROFILE: slotHome,
  };
}

function runAgyCliQuick(args, slotId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(AGY_BIN, args, {
      cwd: AGY_CWD,
      env: buildAgyEnvForSlot(slotId),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        forceKillChild(child);
        resolve({ code: -1, stdout, stderr: `${stderr}\n[timeout]` });
      }
    }, timeoutMs);
    child.stdout.on("data", (c) => { stdout += c.toString("utf8"); });
    child.stderr.on("data", (c) => { stderr += c.toString("utf8"); });
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code: -1, stdout, stderr: err.message });
      }
    });
    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr });
      }
    });
  });
}

function parseAgyUsageOutput(rawText) {
  const clean = String(rawText || "").replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
  const quotas = [];
  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(/^(.*?)\s+(Weekly Limit Remaining|Five Hour Limit Remaining)\s+(\d+)%(?:\s+(.+))?$/i);
    if (!m) continue;
    const group = m[1].trim();
    const isWeekly = /weekly/i.test(m[2]);
    const pct = Math.max(0, Math.min(100, Number(m[3])));
    const resetRaw = (m[4] || "").trim().replace(/\s*CST$/i, "").replace(/^\d{4}-/, "");
    const shortGroup = /gemini/i.test(group)
      ? "Gemini"
      : /claude|gpt/i.test(group)
        ? "Claude/GPT"
        : group.slice(0, 12);
    quotas.push({
      name: `${shortGroup} ${isWeekly ? "周额" : "5h"}`,
      percentage: pct,
      resetTime: resetRaw || null,
    });
  }
  return quotas;
}

async function probeAgySlot(slotId, { fetchUsage = true } = {}) {
  const statusRes = await runAgyCliQuick(["login", "--status"], slotId, 8000);
  const combined = `${statusRes.stdout}\n${statusRes.stderr}`;
  const signedIn = statusRes.code === 0;
  const emailMatch = combined.match(/Signed in as\s+([^\s()]+)/i);
  const email = emailMatch ? emailMatch[1].trim() : "";

  let quotas = [];
  if (signedIn && fetchUsage) {
    const usageRes = await runAgyCliQuick(["usage"], slotId, 15000);
    quotas = parseAgyUsageOutput(`${usageRes.stdout}\n${usageRes.stderr}`);
  }
  return { signedIn, email, quotas };
}

async function fetchNativeAgyAccounts({ forceRefresh = false } = {}) {
  const store = loadAgySlotsStore();
  let changed = false;

  for (const slot of store.slots) {
    const needsProbe = forceRefresh || !slot.email || !slot.updatedAt || (Date.now() - slot.updatedAt > 5 * 60 * 1000);
    if (needsProbe) {
      const probed = await probeAgySlot(slot.id, { fetchUsage: true });
      if (probed.email && probed.email !== slot.email) {
        slot.email = probed.email;
        changed = true;
      }
      if (probed.quotas.length > 0 || forceRefresh) {
        slot.quotas = probed.quotas;
        changed = true;
      }
      slot.signedIn = probed.signedIn;
      slot.updatedAt = Date.now();
    }
  }
  if (changed) saveAgySlotsStore(store);

  const accounts = store.slots.map((slot) => ({
    id: slot.id,
    email: slot.email || (slot.signedIn === false ? "未登录（点击重新登录）" : ""),
    name: slot.label || slot.email || "本机默认账号",
    tier: slot.isSystemDefault ? "官方 CLI · 默认" : "官方 CLI · 独立槽位",
    isCurrent: store.activeSlotId === slot.id,
    disabled: slot.signedIn === false,
    quotas: Array.isArray(slot.quotas) ? slot.quotas : [],
    nativeSlot: true,
    removable: !slot.isSystemDefault,
  }));

  return {
    available: true,
    reason: "ok",
    message: "",
    accounts,
    updatedAt: Date.now(),
  };
}

let activeAgyLoginChild = null;

async function addNativeAgyAccountSlot(label = "") {
  if (activeAgyLoginChild) {
    return { ok: false, error: "当前已有官方登录流程正在进行中，请在浏览器完成登录" };
  }
  const slotId = `agy:slot-${Date.now().toString(36)}`;
  const slotHome = getSlotHomeDir(slotId);
  console.log(`[runner] starting official agy login for new slot ${slotId} (home=${slotHome})`);

  return await new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(AGY_BIN, ["login"], {
      cwd: AGY_CWD,
      env: buildAgyEnvForSlot(slotId),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: false,
      shell: false,
    });
    activeAgyLoginChild = child;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        activeAgyLoginChild = null;
        forceKillChild(child);
        resolve({ ok: false, error: "等待浏览器官方登录超时（3分钟），请重试" });
      }
    }, 180_000);

    child.stdout.on("data", (c) => { stdout += c.toString("utf8"); });
    child.stderr.on("data", (c) => { stderr += c.toString("utf8"); });
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        activeAgyLoginChild = null;
        resolve({ ok: false, error: `启动 agy login 失败: ${err.message}` });
      }
    });
    child.on("close", async (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeAgyLoginChild = null;
      if (code !== 0) {
        resolve({ ok: false, error: `官方登录未完成 (exit=${code}) ${stderr.trim().slice(0, 120)}` });
        return;
      }
      const probed = await probeAgySlot(slotId, { fetchUsage: true });
      if (!probed.signedIn) {
        resolve({ ok: false, error: "登录已结束但未检测到有效账号状态，请重试" });
        return;
      }
      const store = loadAgySlotsStore();
      const dup = probed.email
        ? store.slots.find(
            (s) => s.email && s.email.toLowerCase() === probed.email.toLowerCase()
          )
        : null;
      if (dup) {
        // Same Google account already exists in another slot: clean up duplicate slot dir and activate existing one
        try {
          const safeId = String(slotId).replace(/^agy:/, "").replace(/[^a-zA-Z0-9._-]/g, "_");
          fs.rmSync(path.join(AGY_SLOTS_DIR, safeId), { recursive: true, force: true });
        } catch {}
        dup.quotas = probed.quotas;
        dup.signedIn = true;
        dup.updatedAt = Date.now();
        saveAgySlotsStore(store);
        await syncAccountsToRelay({ forceRefresh: false });
        resolve({
          ok: true,
          email: probed.email,
          slotId: dup.id,
          duplicate: true,
        });
        return;
      }

      const cleanLabel = String(label || "").trim() || (probed.email ? probed.email.split("@")[0] : `账号 ${store.slots.length + 1}`);
      store.slots.push({
        id: slotId,
        label: cleanLabel,
        email: probed.email,
        isSystemDefault: false,
        signedIn: true,
        quotas: probed.quotas,
        updatedAt: Date.now(),
      });
      // Do NOT auto-switch activeSlotId on add to avoid unnecessary account hopping
      saveAgySlotsStore(store);
      await syncAccountsToRelay({ forceRefresh: false });
      resolve({ ok: true, email: probed.email, slotId });
    });
  });
}

async function removeNativeAgyAccountSlot(slotId) {
  if (!slotId || slotId === "agy:default") {
    return { ok: false, error: "默认系统槽位不可移除" };
  }
  const store = loadAgySlotsStore();
  const idx = store.slots.findIndex((s) => s.id === slotId);
  if (idx < 0) return { ok: false, error: "未找到该账号槽位" };
  store.slots.splice(idx, 1);
  if (store.activeSlotId === slotId) {
    store.activeSlotId = "agy:default";
  }
  saveAgySlotsStore(store);
  try {
    const safeId = String(slotId).replace(/^agy:/, "").replace(/[^a-zA-Z0-9._-]/g, "_");
    fs.rmSync(path.join(AGY_SLOTS_DIR, safeId), { recursive: true, force: true });
  } catch {}
  await syncAccountsToRelay({ forceRefresh: false });
  return { ok: true };
}

let switchingSlotInFlight = null;

async function switchNativeAgySlot(slotId) {
  const store = loadAgySlotsStore();
  const target = store.slots.find((s) => s.id === slotId);
  if (!target) return { ok: false, error: "未找到指定的官方 CLI 账号槽位" };
  if (switchingSlotInFlight === slotId) {
    return { ok: true, email: target.email || target.label, deduped: true };
  }
  switchingSlotInFlight = slotId;
  try {
    store.activeSlotId = target.id;
    saveAgySlotsStore(store);
    // Push active slot change immediately (sub-second UI feedback)
    await syncAccountsToRelay({ forceRefresh: false });
    // Refresh live quotas quietly in the background without blocking switch confirmation
    syncAccountsToRelay({ forceRefresh: true }).catch(() => {});
    return { ok: true, email: target.email || target.label };
  } finally {
    switchingSlotInFlight = null;
  }
}

async function syncAccountsToRelay({ forceRefresh = false } = {}) {
  // Primary: TalkTalk native official `agy` CLI multi-slot manager (always available, zero Tools dependency)
  const nativePayload = await fetchNativeAgyAccounts({ forceRefresh });
  sendJson({ type: "sync_accounts", ...nativePayload });
  return nativePayload;
}

async function switchAgyToolsAccount(accountId) {
  const { url, token } = resolveAgyToolsConfig();
  const headers = agyToolsHeaders(token);
  const baseBody = {
    accountId,
    account_id: accountId,
    id: accountId,
  };
  try {
    // 1. Switch agy CLI credential slot first
    const agyRes = await fetch(`${url}/api/accounts/switch`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...baseBody, targetIde: "agy" }),
    });
    if (agyRes.status === 401 || agyRes.status === 403) {
      return { ok: false, error: "鉴权失败，请检查本机 Antigravity Tools 配置" };
    }
    if (!agyRes.ok) {
      const txt = await agyRes.text().catch(() => "");
      return { ok: false, error: `切号失败 (HTTP ${agyRes.status})${txt ? `: ${txt.slice(0, 120)}` : ""}` };
    }

    // 2. Also trigger default Antigravity desktop switch so Antigravity Tools
    //    automatically refreshes/restarts the desktop app & resets quota cache
    await fetch(`${url}/api/accounts/switch`, {
      method: "POST",
      headers,
      body: JSON.stringify(baseBody),
    }).catch(() => {});

    // Give Antigravity Tools a moment to finish refreshing, then force-refresh account list
    await new Promise((r) => setTimeout(r, 1200));
    await syncAccountsToRelay({ forceRefresh: true });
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

function saveIncomingAttachments(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const uploadDir = path.join(os.tmpdir(), "talktalk-uploads");
  try {
    fs.mkdirSync(uploadDir, { recursive: true });
  } catch {
    return [];
  }
  const saved = [];
  for (const att of attachments.slice(0, 4)) {
    if (!att || !att.dataBase64) continue;
    const safeId = path.basename(String(att.id || `${Date.now()}.png`)).replace(/[^a-zA-Z0-9._-]/g, "_");
    const targetPath = path.join(uploadDir, safeId);
    try {
      const buf = Buffer.from(String(att.dataBase64), "base64");
      if (buf.length > 0) {
        fs.writeFileSync(targetPath, buf);
        saved.push({
          path: targetPath,
          filename: String(att.filename || safeId),
        });
      }
    } catch (err) {
      console.warn("[runner] failed to save attachment:", safeId, err.message);
    }
  }
  return saved;
}

function materializeCloudSkill(cloudSkill) {
  if (!cloudSkill || !cloudSkill.id || !cloudSkill.content) return null;
  const safeId = path.basename(String(cloudSkill.id)).replace(/[\\/:*?"<>|]/g, "_");
  const skillDir = path.join(os.tmpdir(), "talktalk-cloud-skills", safeId);
  const skillPath = path.join(skillDir, "SKILL.md");
  try {
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(skillPath, String(cloudSkill.content), "utf8");
    return skillPath;
  } catch (err) {
    console.warn("[runner] failed to materialize cloud skill:", safeId, err.message);
    return null;
  }
}

const AUTO_COMPACT_ASSISTANT_MB = 12;
const AUTO_COMPACT_WORKSPACE_MB = 25;
const AUTO_COMPACT_ASSISTANT_TURNS = 20;
const AUTO_COMPACT_COOLDOWN_MS = 10 * 60 * 1000;

const sessionTaskQueues = new Map(); // sessionKey -> { runningTaskId: string | null, queue: Array<msg> }
const compactingConversations = new Set();

function resolveTaskSessionKey(msg) {
  const effectiveSessionId = msg.sessionId || msg.roomId;
  const kind = msg.sessionKind === "workspace" ? "workspace" : "assistant";
  return msg.sessionKey || (kind === "workspace" ? `${effectiveSessionId}::workspace` : `${effectiveSessionId}::${msg.botId || "assistant"}`);
}

function getDirSizeBytes(dirPath, depth = 0) {
  if (!dirPath || depth > 4 || !fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, ent.name);
      if (ent.isFile()) {
        try { total += fs.statSync(full).size || 0; } catch {}
      } else if (ent.isDirectory()) {
        total += getDirSizeBytes(full, depth + 1);
      }
    }
  } catch {}
  return total;
}

function getCliConversationSizeBytes(convId) {
  if (!convId) return 0;
  const cliRoot = path.join(os.homedir(), ".gemini", "antigravity-cli");
  let total = getDirSizeBytes(path.join(cliRoot, "brain", convId));
  const dbPath = path.join(cliRoot, "conversations", `${convId}.db`);
  if (fs.existsSync(dbPath)) {
    try { total += fs.statSync(dbPath).size || 0; } catch {}
  }
  return total;
}

function maybeAutoCompactSession(sessionKey, kind, actorName) {
  const entry = sessions[sessionKey];
  const convId = entry?.conversationId;
  if (!convId || compactingConversations.has(convId)) return;
  const qState = sessionTaskQueues.get(sessionKey);
  if (qState && (qState.runningTaskId || qState.queue.length > 0)) return;

  const lastCompactAt = Number(entry.lastCompactAt || 0);
  if (Date.now() - lastCompactAt < AUTO_COMPACT_COOLDOWN_MS) return;

  const sizeBytes = getCliConversationSizeBytes(convId);
  const sizeMb = Number((sizeBytes / (1024 * 1024)).toFixed(1));
  const turns = Number(entry.turnsSinceCompact || 0);
  const sizeThreshold = kind === "assistant" ? AUTO_COMPACT_ASSISTANT_MB : AUTO_COMPACT_WORKSPACE_MB;
  const shouldCompact =
    sizeMb >= sizeThreshold || (kind === "assistant" && turns >= AUTO_COMPACT_ASSISTANT_TURNS);

  if (!shouldCompact) return;

  compactingConversations.add(convId);
  console.log(`[runner] auto-compacting ${kind} conversation ${convId.slice(0, 8)} (${sizeMb}MB, ${turns} turns)...`);
  const activeSlotId = getActiveAgySlotId();
  const activeAgyEnv = buildAgyEnvForSlot(activeSlotId);
  const compactChild = spawn(AGY_BIN, ["conversations", "compact", "-y", convId], {
    cwd: AGY_CWD,
    env: activeAgyEnv,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });

  compactChild.on("close", (code) => {
    compactingConversations.delete(convId);
    if (code === 0 && sessions[sessionKey]) {
      sessions[sessionKey].turnsSinceCompact = 0;
      sessions[sessionKey].lastCompactAt = Date.now();
      saveSessions();
      const afterMb = Number((getCliConversationSizeBytes(convId) / (1024 * 1024)).toFixed(1));
      console.log(`[runner] auto-compact succeeded for ${convId.slice(0, 8)}: ${sizeMb}MB -> ${afterMb}MB`);
      sendJson({
        type: "auto_compact_done",
        sessionKey,
        actorName: actorName || "助理",
        beforeMb: sizeMb,
        afterMb,
      });
    } else {
      console.warn(`[runner] auto-compact exited with code ${code} for ${convId.slice(0, 8)}`);
    }
  });
  compactChild.on("error", () => {
    compactingConversations.delete(convId);
  });
}

const supersededTasks = new Set();

function forceKillChild(child) {
  if (!child) return;
  if (typeof child.cancel === "function" && !child.pid) {
    try { child.cancel(); } catch {}
    return;
  }
  if (child.killed) return;
  try {
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } else {
      child.kill("SIGTERM");
      setTimeout(() => {
        try {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill("SIGKILL");
          }
        } catch {}
      }, 1200);
    }
  } catch {}
}

function enqueueSessionTask(msg) {
  const sessionKey = resolveTaskSessionKey(msg);
  let qState = sessionTaskQueues.get(sessionKey);
  if (!qState) {
    qState = { runningTaskId: null, queue: [] };
    sessionTaskQueues.set(sessionKey, qState);
  }
  if (qState.runningTaskId) {
    if (msg.interrupt) {
      const prevTaskId = qState.runningTaskId;
      supersededTasks.add(prevTaskId);
      qState.queue.unshift(msg);
      const prevChild = runningChildren.get(prevTaskId);
      console.log(`[runner] interrupting task ${prevTaskId.slice(0, 8)} with ${msg.taskId.slice(0, 8)} for ${sessionKey}`);
      sendJson({
        type: "task_status",
        taskId: msg.taskId,
        statusText: "正在接管上一轮任务...",
      });
      if (prevChild) {
        forceKillChild(prevChild);
      } else {
        // Fallback if child handle already exited
        qState.runningTaskId = null;
        const nextMsg = qState.queue.shift();
        if (nextMsg) {
          qState.runningTaskId = nextMsg.taskId;
          runTask(nextMsg);
        }
      }
      return;
    }
    qState.queue.push(msg);
    const ahead = qState.queue.length;
    console.log(`[runner] queued task ${msg.taskId.slice(0, 8)} for ${sessionKey} (ahead=${ahead})`);
    sendJson({
      type: "task_status",
      taskId: msg.taskId,
      statusText: `排队中（前方 ${ahead} 条执行中，完成后自动接力）...`,
    });
    return;
  }
  qState.runningTaskId = msg.taskId;
  runTask(msg);
}

function finishSessionSlot(sessionKey, taskId, kind, actorName) {
  const qState = sessionTaskQueues.get(sessionKey);
  if (qState && qState.runningTaskId === taskId) {
    qState.runningTaskId = null;
    if (qState.queue.length > 0) {
      const nextMsg = qState.queue.shift();
      qState.runningTaskId = nextMsg.taskId;
      console.log(`[runner] draining next queued task ${nextMsg.taskId.slice(0, 8)} for ${sessionKey}`);
      runTask(nextMsg);
      return;
    }
  }
  // Note: legacy `agy conversations compact` is disabled because Relay now handles unified 85% LLM structured auto-compaction cleanly without polluting user prompts with trailing `/compact`.
}

function cancelQueuedTask(taskId) {
  for (const [, qState] of sessionTaskQueues.entries()) {
    const idx = qState.queue.findIndex((m) => m.taskId === taskId);
    if (idx >= 0) {
      qState.queue.splice(idx, 1);
      sendJson({
        type: "task_done",
        taskId,
        text: "（已取消排队）",
        durationSec: 0,
      });
      return true;
    }
  }
  return false;
}

function runTask(msg) {
  const { taskId, sessionId, roomId, sessionKind, sessionKey: providedKey, botId, model, engineId, apiProviderConfig, userText, recalledContext, attachments, cloudSkill, senderLabel, targetSeq, missedMessages, totalMissedCount, project, projectPath } = msg;
  const effectiveSessionId = sessionId || roomId;
  const kind = sessionKind === "workspace" ? "workspace" : "assistant";
  const bot = botId ? BOTS.get(botId) || { id: botId, name: botId, defaultModel: "gemini-4-neon-medium" } : null;
  const sessionKey = providedKey || (kind === "workspace" ? `${effectiveSessionId}::workspace` : `${effectiveSessionId}::${botId || "assistant"}`);
  const entry = sessions[sessionKey] || { conversationId: null, opencodeSessionId: null, lastSeenSeq: 0, lastInvokedBotId: null };
  const existingConvId = entry.conversationId || null;
  const lastInvokedBotId = entry.lastInvokedBotId || null;
  const displayActor = bot ? bot.name : "工作台";
  const effectiveCwd = resolveTaskCwd(projectPath);

  const savedAttachments = saveIncomingAttachments(attachments);
  let effectiveUserText = (userText || "").trim();
  if (savedAttachments.length > 0) {
    const lines = savedAttachments.map((a, idx) => `${idx + 1}. ${a.path} (原文件名: ${a.filename})`);
    effectiveUserText = `${effectiveUserText}\n\n[老板随消息发送了 ${savedAttachments.length} 张图片，已保存到本机路径，请务必先调用 read_file 工具查看这些图片再作答]\n${lines.join("\n")}`.trim();
  }

  // Note: /compact is now handled centrally by Relay + handleCompressContext (Antigravity-style LLM structured compression)

  // Materialize cloud-hosted skill into temp dir (zero local residue, works on any fresh machine!)
  const localCloudSkillPath = materializeCloudSkill(cloudSkill);
  if (localCloudSkillPath) {
    const taskBody = (cloudSkill.userArgs || "").trim() || "请按照该技能规范引导老板开始操作。";
    const attachmentNote =
      savedAttachments.length > 0
        ? `\n\n[随消息附带的图片路径，请先用 read_file 查看]\n${savedAttachments.map((a, idx) => `${idx + 1}. ${a.path} (${a.filename})`).join("\n")}`
        : "";
    effectiveUserText = `[调用云端统一托管技能：${cloudSkill.name}（分类：${cloudSkill.category || "自建技能"}）]\n请先调用 read_file 读取以下从云端同步的最新 SKILL.md 规范并严格执行：\n- ${localCloudSkillPath}\n\n[老板的具体任务]\n${taskBody}${attachmentNote}`;
  }

  // Pluggable OpenCode / Codex / Claude Code CLI execution path
  const targetEngine = engineRegistry.resolveEngineForTask({ engineId, model, apiProviderConfig });
  if (targetEngine && (targetEngine.id === "opencode" || targetEngine.id === "codex" || targetEngine.id === "claude")) {
    const isCodex = targetEngine.id === "codex";
    const isClaude = targetEngine.id === "claude";
    const sessionField = isCodex ? "codexSessionId" : isClaude ? "claudeSessionId" : "opencodeSessionId";
    const existingSubSid = entry[sessionField] || null;
    const subPrompt = buildPrompt({
      bot,
      sessionKind: kind,
      userText: effectiveUserText,
      recalledContext,
      senderLabel: senderLabel || "老板",
      missedMessages,
      totalMissedCount,
      hasExistingConversation: Boolean(existingSubSid),
      lastInvokedBotId,
      projectName: project || "",
      effectiveCwd,
    });

    const syncCount = Array.isArray(missedMessages) ? missedMessages.length : 0;
    const engineLabel = isCodex ? "Codex" : isClaude ? "Claude Code" : "OpenCode";
    const modelLabel = apiProviderConfig?.label || model || engineLabel;
    sendJson({
      type: "task_status",
      taskId,
      statusText:
        syncCount > 0
          ? `${NODE_NAME} (${engineLabel} · ${modelLabel}) 已接力 ${syncCount} 条上下文，正在执行...`
          : `${NODE_NAME} (${engineLabel} · ${modelLabel}) 正在唤醒 ${displayActor}...`,
    });

    const handle = targetEngine.runTurn({
      taskId,
      model,
      prompt: subPrompt,
      cwd: effectiveCwd,
      sessionId: existingSubSid,
      apiProviderConfig,
      envExtra: effectiveSessionId ? { TALKTALK_SESSION_ID: String(effectiveSessionId) } : {},
      onSessionId: (sid) => {
        if (!sid) return;
        const cur = sessions[sessionKey] || { conversationId: null, opencodeSessionId: null, codexSessionId: null, claudeSessionId: null, lastSeenSeq: 0, lastInvokedBotId: null };
        if (cur[sessionField] !== sid) {
          sessions[sessionKey] = { ...cur, [sessionField]: sid };
          saveSessions();
        }
      },
      onStatus: (statusText) => {
        sendJson({ type: "task_status", taskId, statusText });
      },
      onThinking: (thinking) => {
        sendJson({ type: "task_thinking", taskId, thinking });
      },
      onDelta: (delta) => {
        sendJson({ type: "task_delta", taskId, delta, statusText: "" });
      },
      onDone: ({ text, durationSec }) => {
        runningChildren.delete(taskId);
        const cur = sessions[sessionKey] || { conversationId: null, opencodeSessionId: null, codexSessionId: null, lastSeenSeq: 0, lastInvokedBotId: null };
        const nextSeq = typeof targetSeq === "number" && targetSeq > (cur.lastSeenSeq || 0) ? targetSeq : cur.lastSeenSeq || 0;
        sessions[sessionKey] = {
          ...cur,
          lastSeenSeq: nextSeq,
          lastInvokedBotId: kind === "workspace" ? (bot ? bot.id : null) : cur.lastInvokedBotId,
        };
        saveSessions();
        syncCursorsToRelay();
        uploadReferencedDocsFromText(text).catch(() => {});
        sendJson({
          type: "task_done",
          taskId,
          text,
          durationSec,
        });
        finishSessionTask(sessionKey, kind, displayActor);
      },
      onError: (errMsg) => {
        runningChildren.delete(taskId);
        sendJson({ type: "task_error", taskId, error: errMsg });
        if (isClaude) {
          reportCliEngineStatus("claude").catch(() => {});
        }
        finishSessionTask(sessionKey, kind, displayActor);
      },
    });
    if (handle?.child || typeof handle?.cancel === "function") {
      runningChildren.set(taskId, handle.child || handle);
    }
    return;
  }

  // Pass built-in slash commands (/plan, /boost, /goal, etc.) raw at the start so agy expands them natively
  const isBuiltinSlashCommand = !localCloudSkillPath && /^\/[^\s/]+/.test(effectiveUserText);
  const prompt = isBuiltinSlashCommand
    ? effectiveUserText
    : buildPrompt({
        bot,
        sessionKind: kind,
        userText: effectiveUserText,
        recalledContext,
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
  const activeSlotId = getActiveAgySlotId();
  const child = spawn(AGY_BIN, args, {
    cwd: effectiveCwd,
    env: {
      ...buildAgyEnvForSlot(activeSlotId),
      ...(effectiveSessionId ? { TALKTALK_SESSION_ID: String(effectiveSessionId) } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });

  runningChildren.set(taskId, child);

  let stdoutBuf = "";
  let stderrBuf = "";
  let textAcc = "";
  let doneSent = false;

  // Live transcript.jsonl tailer for streaming model thinking steps
  let trackedConvId = existingConvId || null;
  let transcriptPath = trackedConvId
    ? path.join(os.homedir(), ".gemini", "antigravity-cli", "brain", trackedConvId, ".system_generated", "logs", "transcript.jsonl")
    : "";
  let transcriptOffset = 0;
  if (transcriptPath && fs.existsSync(transcriptPath)) {
    try {
      transcriptOffset = fs.statSync(transcriptPath).size || 0;
    } catch {}
  }
  let transcriptLineRem = "";
  const seenThinkingSteps = new Set();

  const pollTranscriptThinking = () => {
    if (!trackedConvId) return;
    if (!transcriptPath) {
      transcriptPath = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain", trackedConvId, ".system_generated", "logs", "transcript.jsonl");
    }
    if (!fs.existsSync(transcriptPath)) return;
    let statSize = 0;
    try {
      statSize = fs.statSync(transcriptPath).size || 0;
    } catch {
      return;
    }
    if (statSize <= transcriptOffset) return;
    const toRead = Math.min(statSize - transcriptOffset, 256 * 1024);
    const buf = Buffer.alloc(toRead);
    let fd = null;
    try {
      fd = fs.openSync(transcriptPath, "r");
      const bytesRead = fs.readSync(fd, buf, 0, toRead, transcriptOffset);
      transcriptOffset += bytesRead;
      const chunkStr = transcriptLineRem + buf.toString("utf8", 0, bytesRead);
      const lines = chunkStr.split(/\r?\n/);
      transcriptLineRem = lines.pop() || "";
      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed || !trimmed.startsWith("{")) continue;
        let obj;
        try {
          obj = JSON.parse(trimmed);
        } catch {
          continue;
        }
        const stepKey = `${obj.step_index ?? ""}:${obj.created_at ?? ""}`;
        if (typeof obj.thinking === "string" && obj.thinking.trim() && !seenThinkingSteps.has(stepKey)) {
          seenThinkingSteps.add(stepKey);
          const parts = [obj.thinking.trim()];
          if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) {
            const toolNames = obj.tool_calls
              .map((t) => t?.name || t?.tool_name || "")
              .filter(Boolean)
              .slice(0, 4);
            if (toolNames.length > 0) {
              parts.push(`→ 执行动作：${toolNames.join("、")}`);
            }
          }
          sendJson({
            type: "task_thinking",
            taskId,
            delta: parts.join("\n") + "\n\n",
          });
        }
      }
    } catch {
      // ignore transient read lock
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
      }
    }
  };

  let thinkingPollTimer = setInterval(pollTranscriptThinking, 600);
  const stopThinkingTail = () => {
    try { pollTranscriptThinking(); } catch {}
    if (thinkingPollTimer) {
      clearInterval(thinkingPollTimer);
      thinkingPollTimer = null;
    }
  };

  const saveConvId = (cid) => {
    if (!cid) return;
    if (!trackedConvId) {
      trackedConvId = cid;
      transcriptPath = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain", cid, ".system_generated", "logs", "transcript.jsonl");
      transcriptOffset = 0;
    }
    if (!sessions[sessionKey]) sessions[sessionKey] = { conversationId: cid, lastSeenSeq: 0 };
    if (sessions[sessionKey].conversationId !== cid) {
      sessions[sessionKey].conversationId = cid;
      saveSessions();
    }
  };

  const finishDone = (finalText, durationSec) => {
    if (doneSent) return;
    doneSent = true;
    stopThinkingTail();
    runningChildren.delete(taskId);
    if (!sessions[sessionKey]) {
      sessions[sessionKey] = { conversationId: null, lastSeenSeq: 0, lastInvokedBotId: null, turnsSinceCompact: 0, lastCompactAt: 0 };
    }
    sessions[sessionKey].turnsSinceCompact = Number(sessions[sessionKey].turnsSinceCompact || 0) + 1;
    if (typeof targetSeq === "number") {
      if (targetSeq > (sessions[sessionKey].lastSeenSeq || 0)) {
        sessions[sessionKey].lastSeenSeq = targetSeq;
      }
      if (kind === "workspace") {
        sessions[sessionKey].lastInvokedBotId = bot ? bot.id : null;
      }
    }
    saveSessions();
    const resolvedFinalText = finalText || textAcc || "（无文本输出）";
    uploadReferencedDocsFromText(resolvedFinalText);
    const wallSec = Math.max(0.1, (Date.now() - startTs) / 1000);
    const safeDurationSec =
      typeof durationSec === "number" && durationSec > 0 && durationSec <= wallSec * 3 + 30
        ? durationSec
        : wallSec;
    sendJson({
      type: "task_done",
      taskId,
      text: resolvedFinalText,
      durationSec: safeDurationSec,
    });
    finishSessionSlot(sessionKey, taskId, kind, displayActor);
  };

  const finishInterrupted = (partialText) => {
    if (doneSent) return;
    doneSent = true;
    stopThinkingTail();
    runningChildren.delete(taskId);
    supersededTasks.delete(taskId);
    sendJson({
      type: "task_interrupted",
      taskId,
      text: partialText || textAcc || "",
      durationSec: (Date.now() - startTs) / 1000,
    });
    finishSessionSlot(sessionKey, taskId, kind, displayActor);
  };

  const finishError = (errText) => {
    if (doneSent) return;
    if (supersededTasks.has(taskId)) {
      finishInterrupted(textAcc);
      return;
    }
    doneSent = true;
    stopThinkingTail();
    runningChildren.delete(taskId);
    console.warn(`[runner] task ${taskId.slice(0, 8)} error: ${String(errText || "").slice(0, 400)}`);
    sendJson({
      type: "task_error",
      taskId,
      error: errText,
    });
    finishSessionSlot(sessionKey, taskId, kind, displayActor);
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
        const errMsg = String(r.error || r.response || `agy status: ${r.status}`);
        if (existingConvId && /conversation|not found|invalid/i.test(errMsg)) {
          sessions[sessionKey] = { conversationId: null, lastSeenSeq: 0 };
          saveSessions();
          syncCursorsToRelay();
        }
        finishError(errMsg);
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
    if (supersededTasks.has(taskId)) {
      finishInterrupted(textAcc);
      return;
    }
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

const IDE_EXCLUDED_KEYWORDS = ["product-portal", "xingyun-app", "joycode"];

function decodePbtxtString(raw) {
  if (!raw) return "";
  // Decode octal byte escapes like \349\207\217 and standard escapes if present
  try {
    const bytes = [];
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === "\\" && i + 1 < raw.length) {
        const oct = raw.slice(i + 1, i + 4);
        if (/^[0-7]{3}$/.test(oct)) {
          bytes.push(parseInt(oct, 8));
          i += 3;
          continue;
        }
        const next = raw[i + 1];
        if (next === "n") { bytes.push(10); i++; continue; }
        if (next === "r") { bytes.push(13); i++; continue; }
        if (next === "t") { bytes.push(9); i++; continue; }
        if (next === '"' || next === "\\") { bytes.push(next.charCodeAt(0)); i++; continue; }
      }
      const buf = Buffer.from(raw[i], "utf8");
      for (const b of buf) bytes.push(b);
    }
    return Buffer.from(bytes).toString("utf8");
  } catch {
    return raw;
  }
}

function cleanIdeUserText(raw) {
  let s = String(raw || "");
  const reqMatch = s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (reqMatch) {
    s = reqMatch[1];
  } else {
    s = s.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "");
    s = s.replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/g, "");
  }
  return s.trim();
}

function scanIdeActiveConversations() {
  const ideRoot = path.join(os.homedir(), ".gemini", "antigravity");
  const annDir = path.join(ideRoot, "annotations");
  const brainDir = path.join(ideRoot, "brain");
  if (!fs.existsSync(annDir) || !fs.existsSync(brainDir)) return [];

  let files = [];
  try {
    files = fs.readdirSync(annDir).filter((f) => f.endsWith(".pbtxt"));
  } catch {
    return [];
  }

  const out = [];
  for (const fname of files) {
    const ideConvId = fname.slice(0, -6);
    const annPath = path.join(annDir, fname);
    let txt = "";
    try {
      txt = fs.readFileSync(annPath, "utf8");
    } catch {
      continue;
    }
    // Skip archived conversations
    if (/\barchived\s*:\s*true\b/.test(txt)) continue;

    const transcriptPath = path.join(brainDir, ideConvId, ".system_generated", "logs", "transcript.jsonl");
    if (!fs.existsSync(transcriptPath)) continue;

    const titleMatch = txt.match(/title\s*:\s*"((?:\\.|[^"\\])*)"/);
    const title = (titleMatch ? decodePbtxtString(titleMatch[1]) : ideConvId.slice(0, 8)).trim() || ideConvId.slice(0, 8);
    const pinned = /\bpinned\s*:\s*true\b/.test(txt);
    const secMatch = txt.match(/last_user_view_time\s*:\s*\{[^}]*seconds\s*:\s*(\d+)/);
    let updatedAt = secMatch ? Number(secMatch[1]) * 1000 : 0;
    try {
      const st = fs.statSync(transcriptPath);
      if (st.mtimeMs > updatedAt) updatedAt = Math.floor(st.mtimeMs);
    } catch {}

    const lowerTitle = title.toLowerCase();
    if (IDE_EXCLUDED_KEYWORDS.some((kw) => lowerTitle.includes(kw))) continue;

    let rawLines = [];
    try {
      rawLines = fs.readFileSync(transcriptPath, "utf8").split(/\r?\n/);
    } catch {
      continue;
    }

    const messages = [];
    let excludedByContent = false;
    for (const line of rawLines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("{")) continue;
      let obj;
      try {
        obj = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const ts = obj.created_at ? Date.parse(obj.created_at) || updatedAt || Date.now() : updatedAt || Date.now();
      if (obj.type === "USER_INPUT" && obj.source === "USER_EXPLICIT") {
        const text = cleanIdeUserText(obj.content);
        if (!text) continue;
        const lowerText = text.toLowerCase();
        if (messages.length < 3 && IDE_EXCLUDED_KEYWORDS.some((kw) => lowerText.includes(kw))) {
          excludedByContent = true;
          break;
        }
        messages.push({
          role: "user",
          text: text.slice(0, 12000),
          createdAt: ts,
        });
      } else if (obj.type === "PLANNER_RESPONSE" && typeof obj.content === "string" && obj.content.trim()) {
        messages.push({
          role: "assistant",
          text: obj.content.trim().slice(0, 12000),
          createdAt: ts,
        });
      }
    }

    if (excludedByContent || messages.length === 0) continue;
    const recentMsgs = messages.slice(-120);
    out.push({
      ideConvId,
      title: title.slice(0, 80),
      pinned,
      updatedAt: updatedAt || Date.now(),
      messages: recentMsgs,
    });
  }

  out.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0));
  return out.slice(0, 30);
}

const agyAdapter = {
  id: "antigravity",
  name: "Antigravity (agy)",
  optional: true,
  installCmd: "Antigravity 官方安装包自带 agy CLI",
  description: "Google Antigravity 官方 CLI：提供 Gemini 4 全系模型与原生本机工具/浏览器能力。",
  detect: () =>
    new Promise((resolve) => {
      const proc = spawn(AGY_BIN, ["--version"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
      let out = "";
      let err = "";
      proc.stdout.on("data", (d) => (out += d.toString("utf8")));
      proc.stderr.on("data", (d) => (err += d.toString("utf8")));
      proc.on("error", () => {
        resolve({
          engineId: "antigravity",
          name: "Antigravity (agy)",
          optional: true,
          installCmd: "Antigravity 官方安装包自带 agy CLI",
          description: "Google Antigravity 官方 CLI：提供 Gemini 4 全系模型与原生本机工具/浏览器能力。",
          installed: false,
          version: "",
          binPath: AGY_BIN,
          lastOutput: "未检测到官方 agy CLI（可选）",
        });
      });
      proc.on("close", (code) => {
        const ver = (out || err || "").trim().split(/\r?\n/)[0] || "";
        resolve({
          engineId: "antigravity",
          name: "Antigravity (agy)",
          optional: true,
          installCmd: "Antigravity 官方安装包自带 agy CLI",
          description: "Google Antigravity 官方 CLI：提供 Gemini 4 全系模型与原生本机工具/浏览器能力。",
          installed: code === 0,
          version: code === 0 ? ver : "",
          binPath: AGY_BIN,
          lastOutput: ver || (code === 0 ? "已就绪" : `退出码 ${code}`),
        });
      });
    }),
  listModels: () => ["gemini-*"],
  runTurn: () => ({ child: null, cancel: () => {} }),
  cancel: () => {},
  summarize: async () => ({ supported: true }),
  update: ({ onProgress, onDone }) => {
    onProgress?.("正在后台静默检查官方 Antigravity CLI 更新...");
    const child = spawn(AGY_BIN, ["update"], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("error", (e) => onDone?.({ ok: false, summary: `静默更新失败：${e.message}` }));
    child.on("close", (code) => {
      const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
      onDone?.({
        ok: code === 0,
        summary: summary || (code === 0 ? "已是最新版本" : `退出码 ${code}`),
      });
    });
  },
};

const engineRegistry = createEngineRegistry({ agyAdapter });

async function reportCliEngineStatus(targetEngineId = null, opts = {}) {
  const list = targetEngineId
    ? [engineRegistry.getEngine(targetEngineId)].filter(Boolean)
    : engineRegistry.listEngines();
  await Promise.all(
    list.map(async (eng) => {
      const st = await eng.detect(opts);
      sendJson({
        type: "cli_engine_status",
        ...st,
        updating: false,
      });
    })
  );
}

async function handleConfigureClaudeSafeguard(msg) {
  const eng = engineRegistry.getEngine("claude");
  if (!eng || typeof eng.configureSafeguard !== "function") return;
  sendJson({
    type: "cli_engine_status",
    engineId: "claude",
    name: eng.name,
    optional: true,
    supportsLogin: true,
    updating: true,
    lastOutput: "🛡️ 正在执行 Claude 订阅防封出口体检...",
  });
  try {
    const { audit } = await eng.configureSafeguard({
      dedicatedProxy: typeof msg.dedicatedProxy === "string" ? msg.dedicatedProxy : undefined,
      resetRegionLock: Boolean(msg.resetRegionLock),
    });
    const st = await eng.detect({ forceAudit: false });
    sendJson({
      type: "cli_engine_status",
      ...st,
      updating: false,
    });
    sendJson({
      type: "cli_engine_action_result",
      engineId: "claude",
      ok: Boolean(audit?.allowed),
      message: `${NODE_NAME} 🛡️ ${audit?.summary || "防封体检完成"}`,
    });
  } catch (err) {
    sendJson({
      type: "cli_engine_action_result",
      engineId: "claude",
      ok: false,
      message: `${NODE_NAME} 防封护盾配置失败：${err?.message || err}`,
    });
  }
}

function runSilentCliEngineUpdate(engineId = "antigravity") {
  const eng = engineRegistry.getEngine(engineId) || engineRegistry.getEngine("antigravity");
  if (!eng) return;
  sendJson({
    type: "cli_engine_status",
    engineId: eng.id,
    name: eng.name,
    optional: eng.optional !== false,
    installCmd: eng.installCmd || "",
    description: eng.description || "",
    installed: false,
    updating: true,
    lastOutput: `正在后台静默检查/安装 ${eng.name}...`,
  });
  eng.update({
    onProgress: (msg) => {
      sendJson({
        type: "cli_engine_status",
        engineId: eng.id,
        name: eng.name,
        optional: eng.optional !== false,
        installCmd: eng.installCmd || "",
        description: eng.description || "",
        updating: true,
        lastOutput: msg,
      });
    },
    onDone: async ({ ok, summary }) => {
      const st = await eng.detect();
      sendJson({
        type: "cli_engine_status",
        ...st,
        updating: false,
        lastOutput: summary || st.lastOutput,
      });
      sendJson({
        type: "cli_engine_action_result",
        engineId: eng.id,
        ok: Boolean(ok),
        message: ok
          ? `${NODE_NAME} ${eng.name} 检查/安装完成${summary ? `（${summary}）` : ""}`
          : `${NODE_NAME} ${eng.name} 操作未完成：${summary || "请查看日志"}`,
      });
    },
  });
}

function runSilentCliEngineLogin(engineId) {
  const eng = engineRegistry.getEngine(engineId);
  if (!eng || typeof eng.login !== "function") {
    sendJson({
      type: "cli_engine_action_result",
      engineId: String(engineId || ""),
      ok: false,
      message: `${NODE_NAME} 该引擎无需或不支持浏览器登录`,
    });
    return;
  }
  sendJson({
    type: "cli_engine_status",
    engineId: eng.id,
    name: eng.name,
    optional: eng.optional !== false,
    supportsLogin: true,
    installed: true,
    updating: true,
    lastOutput: `正在唤起 ${eng.name} 官方登录，请在弹出的浏览器窗口中完成授权...`,
  });
  eng.login({
    onProgress: (msg) => {
      sendJson({
        type: "cli_engine_status",
        engineId: eng.id,
        name: eng.name,
        optional: eng.optional !== false,
        supportsLogin: true,
        installed: true,
        updating: true,
        lastOutput: msg,
      });
    },
    onDone: async ({ ok, summary }) => {
      const st = await eng.detect();
      sendJson({
        type: "cli_engine_status",
        ...st,
        updating: false,
        lastOutput: summary || st.lastOutput,
      });
      sendJson({
        type: "cli_engine_action_result",
        engineId: eng.id,
        ok: Boolean(ok),
        message: ok
          ? `${NODE_NAME} ${eng.name} 登录成功！`
          : `${NODE_NAME} ${eng.name} 登录未完成：${summary || "请重试"}`,
      });
    },
  });
}

function runSilentCliEngineUninstall(engineId) {
  const eng = engineRegistry.getEngine(engineId);
  if (!eng || typeof eng.uninstall !== "function") {
    sendJson({
      type: "cli_engine_action_result",
      engineId: String(engineId || ""),
      ok: false,
      message: `${NODE_NAME} 该引擎不支持自动卸载`,
    });
    return;
  }
  sendJson({
    type: "cli_engine_status",
    engineId: eng.id,
    name: eng.name,
    optional: eng.optional !== false,
    installCmd: eng.installCmd || "",
    description: eng.description || "",
    installed: true,
    updating: true,
    lastOutput: `正在后台静默卸载 ${eng.name}...`,
  });
  eng.uninstall({
    onProgress: (msg) => {
      sendJson({
        type: "cli_engine_status",
        engineId: eng.id,
        name: eng.name,
        optional: eng.optional !== false,
        installCmd: eng.installCmd || "",
        description: eng.description || "",
        installed: true,
        updating: true,
        lastOutput: msg,
      });
    },
    onDone: async ({ ok, summary }) => {
      const st = await eng.detect();
      sendJson({
        type: "cli_engine_status",
        ...st,
        updating: false,
        lastOutput: summary || st.lastOutput,
      });
      sendJson({
        type: "cli_engine_action_result",
        engineId: eng.id,
        ok: Boolean(ok),
        message: ok
          ? `${NODE_NAME} ${eng.name} 已卸载`
          : `${NODE_NAME} ${eng.name} 卸载未完成：${summary || "请查看日志"}`,
      });
    },
  });
}

let reconnectTimer = null;

function scheduleReconnect(delayMs) {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectRelay();
  }, delayMs);
}

async function connectRelay() {
  if (!activeToken) {
    await waitForCloudApproval();
  }

  if (ws) {
    try { ws.removeAllListeners(); ws.disconnect(); } catch {}
    ws = null;
  }

  const httpBase = new URL(RELAY_HTTP_BASE);
  const ioPath = `${httpBase.pathname.replace(/\/+$/, "")}/socket.io`;
  const origin = httpBase.origin;

  console.log(`[runner] connecting [socket.io] to ${origin}${ioPath} as ${NODE_NAME} (${NODE_ID})${EPHEMERAL_MODE ? " [ephemeral]" : ""}...`);
  let authRejected = false;
  let lastHeardAt = Date.now();
  let watchdogTimer = null;

  const currentWs = socketIO(origin, {
    path: ioPath,
    transports: ["websocket", "polling"],
    auth: {
      role: "runner",
      token: activeToken,
      nodeId: NODE_ID,
      nodeName: NODE_NAME,
      platform: `${os.platform()}/${os.arch()}`,
    },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 10000,
    timeout: 20000,
  });
  ws = currentWs;

  const clearTimers = () => {
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  };

  currentWs.on("connect", () => {
    reconnectDelay = 1500;
    lastHeardAt = Date.now();
    console.log(`[runner] CONNECTED [socket.io/${currentWs.io.engine.transport.name}]! Node "${NODE_NAME}" is online and ready.`);
    syncCursorsToRelay();
    syncProjectsToRelay();
    syncSkillsToRelay();
    syncAccountsToRelay();
    sendJson({ type: "runner_capabilities", capabilities: { llmCompress: true, pluggableEngines: true } });
    reportCliEngineStatus().catch(() => {});

    clearTimers();
    watchdogTimer = setInterval(() => {
      const silentMs = Date.now() - lastHeardAt;
      if (silentMs > 75_000) {
        console.warn(`[runner] heartbeat watchdog timeout (${Math.round(silentMs / 1000)}s silent), forcing socket.io reconnect...`);
        lastHeardAt = Date.now();
        try {
          currentWs.disconnect();
          currentWs.connect();
        } catch {}
      }
    }, 20_000);
  });

  currentWs.on("connect_error", (err) => {
    const errMsg = String(err?.message || "");
    if (errMsg.includes("UNAUTHORIZED")) {
      authRejected = true;
      console.warn(`[runner] 设备工牌已失效或被吊销 (${errMsg})，清理旧工牌并重新发起云端配对...`);
      activeToken = "";
      clearStoredDeviceToken();
      clearTimers();
      try { currentWs.disconnect(); } catch {}
      scheduleReconnect(1500);
    } else {
      console.warn(`[runner] socket.io connect_error: ${errMsg}`);
    }
  });

  currentWs.on("msg", (payload) => {
    lastHeardAt = Date.now();
    const msg =
      typeof payload === "string"
        ? (() => {
            try {
              return JSON.parse(payload);
            } catch {
              return null;
            }
          })()
        : payload;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "ping") {
      sendJson({ type: "pong", ts: Date.now() });
      return;
    }

    if (msg.type === "refresh_projects") {
      syncProjectsToRelay();
      syncSkillsToRelay();
      return;
    }

    if (msg.type === "sync_ide_conversations") {
      try {
        const conversations = scanIdeActiveConversations();
        console.log(`[runner] synced ${conversations.length} active Antigravity IDE conversations`);
        sendJson({
          type: "ide_conversations_synced",
          requestId: msg.requestId || null,
          conversations,
        });
      } catch (err) {
        console.warn("[runner] sync_ide_conversations failed:", err.message);
        sendJson({
          type: "ide_conversations_synced",
          requestId: msg.requestId || null,
          error: err.message,
          conversations: [],
        });
      }
      return;
    }

    if (msg.type === "media_read") {
      handleMediaRead(msg);
      return;
    }

    if (msg.type === "file_action") {
      handleFileAction(msg);
      return;
    }

    if (msg.type === "compress_context") {
      handleCompressContext(msg);
      return;
    }

    if (msg.type === "check_cli_engine") {
      reportCliEngineStatus(msg.engineId === "all" ? null : msg.engineId || null, { forceAudit: true }).catch(() => {});
      return;
    }

    if (msg.type === "configure_claude_safeguard") {
      handleConfigureClaudeSafeguard(msg).catch(() => {});
      return;
    }

    if (msg.type === "update_cli_engine") {
      runSilentCliEngineUpdate(msg.engineId || "antigravity");
      return;
    }

    if (msg.type === "uninstall_cli_engine") {
      runSilentCliEngineUninstall(msg.engineId || "");
      return;
    }

    if (msg.type === "login_cli_engine") {
      runSilentCliEngineLogin(msg.engineId || "");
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
      const targetId = String(msg.accountId);
      console.log(`[runner] switching Antigravity account -> ${targetId}`);
      const switcher = targetId.startsWith("agy:")
        ? switchNativeAgySlot(targetId)
        : switchAgyToolsAccount(targetId);
      switcher.then((res) => {
        sendJson({
          type: "account_action_result",
          requestId: msg.requestId || null,
          action: "switch",
          ok: res.ok,
          message: res.ok ? `${NODE_NAME} 已瞬间切换官方 agy 账号${res.email ? ` (${res.email})` : ""}` : res.error,
        });
      });
      return;
    }

    if (msg.type === "add_agy_account") {
      console.log(`[runner] adding official agy account slot (label=${msg.label || ""})`);
      addNativeAgyAccountSlot(msg.label || "").then((res) => {
        sendJson({
          type: "account_action_result",
          requestId: msg.requestId || null,
          action: "add",
          ok: res.ok,
          message: res.ok
            ? res.duplicate
              ? `${NODE_NAME} 账号 (${res.email || "该账号"}) 已在槽位中，当前使用账号保持不变`
              : `${NODE_NAME} 已添加备用账号 (${res.email || "新槽位"})，当前使用账号保持不变`
            : res.error,
        });
      });
      return;
    }

    if (msg.type === "remove_agy_account" && msg.accountId) {
      console.log(`[runner] removing official agy account slot -> ${msg.accountId}`);
      removeNativeAgyAccountSlot(String(msg.accountId)).then((res) => {
        sendJson({
          type: "account_action_result",
          requestId: msg.requestId || null,
          action: "remove",
          ok: res.ok,
          message: res.ok ? `${NODE_NAME} 已移除独立账号槽位` : res.error,
        });
      });
      return;
    }

    if (msg.type === "run_task") {
      const missed = Array.isArray(msg.missedMessages) ? msg.missedMessages.length : 0;
      console.log(`[runner] task ${msg.taskId.slice(0, 8)} -> session=${msg.sessionId || msg.roomId} kind=${msg.sessionKind || "assistant"} bot=${msg.botId || "none"} missed=${missed} model=${msg.model}`);
      enqueueSessionTask(msg);
      return;
    }

    if (msg.type === "cancel_task") {
      if (cancelQueuedTask(msg.taskId)) {
        console.log(`[runner] cancelled queued task ${msg.taskId.slice(0, 8)}`);
        return;
      }
      const child = runningChildren.get(msg.taskId);
      if (child) {
        console.log(`[runner] cancelling task ${msg.taskId.slice(0, 8)}`);
        forceKillChild(child);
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

  currentWs.on("disconnect", (reason) => {
    clearTimers();
    console.warn(`[runner] socket.io disconnected (${reason})`);
    if (reason === "io server disconnect" && !authRejected) {
      // Server kicked us (e.g. replaced or restarted) — reconnect automatically
      setTimeout(() => {
        try { currentWs.connect(); } catch {}
      }, 1500);
    }
  });
}

connectRelay();
