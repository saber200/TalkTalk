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

// Load optional .env in project root without external dotenv dependency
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

const RELAY_WS_URL = (process.env.TALKTALK_RELAY_URL || "").trim();
const RUNNER_TOKEN = (process.env.TALKTALK_RUNNER_TOKEN || "").trim();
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
const AGY_MODE = process.env.TALKTALK_AGY_MODE || "auto";
const AGY_CWD = process.env.TALKTALK_CWD || os.homedir();

if (!RELAY_WS_URL || !RUNNER_TOKEN) {
  console.error("[runner] FATAL: Set TALKTALK_RELAY_URL and TALKTALK_RUNNER_TOKEN (via env or .env).");
  process.exit(1);
}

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

function loadSessions() {
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      return JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8")) || {};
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

function buildPrompt({ bot, roomId, roomType, userText, senderLabel, recentContext, hasExistingConversation }) {
  const parts = [];

  if (!hasExistingConversation) {
    if (bot?.systemPrompt) {
      parts.push(`[角色设定]\n${bot.systemPrompt}`);
    }
    if (bot?.skillPath) {
      const resolved = expandHome(bot.skillPath);
      if (resolved && fs.existsSync(resolved)) {
        try {
          const skillContent = fs.readFileSync(resolved, "utf8").slice(0, 14000);
          parts.push(`[专属思维技能文件: ${path.basename(path.dirname(resolved))}]\n${skillContent}`);
        } catch {}
      }
    }
    parts.push(`[运行环境] 当前正在设备「${NODE_NAME}」（${os.platform()}）上通过 TalkTalk 实时对话。当前频道：${roomType === "group" ? "指挥部群聊" : "1对1私聊"}。`);
  }

  if (roomType === "group" && Array.isArray(recentContext) && recentContext.length > 0) {
    const snippet = recentContext
      .slice(-6)
      .map((m) => `${m.speaker}: ${String(m.text || "").slice(0, 400)}`)
      .join("\n");
    parts.push(`[群聊最近上下文]\n${snippet}`);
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

// taskId -> ChildProcess
const runningChildren = new Map();
let ws = null;
let reconnectDelay = 1500;

function sendJson(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function runTask(msg) {
  const { taskId, roomId, roomType, botId, model, userText, senderLabel, recentContext } = msg;
  const bot = BOTS.get(botId) || { id: botId, name: botId, defaultModel: "gemini-4-neon-medium" };
  const sessionKey = `${roomId}::${botId}`;
  const existingConvId = sessions[sessionKey] || null;

  const prompt = buildPrompt({
    bot,
    roomId,
    roomType,
    userText,
    senderLabel: senderLabel || "老板",
    recentContext,
    hasExistingConversation: Boolean(existingConvId),
  });

  const args = [
    "--model",
    model || bot.defaultModel || "gemini-4-neon-medium",
    "--mode",
    AGY_MODE,
    "--output-format",
    "stream-json",
  ];
  if (existingConvId) {
    args.push("--conversation", existingConvId);
  }
  args.push(`-p=${prompt}`);

  sendJson({ type: "task_status", taskId, statusText: `${NODE_NAME} 正在唤醒 ${bot.name}...` });

  const startTs = Date.now();
  const child = spawn(AGY_BIN, args, {
    cwd: AGY_CWD,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });

  runningChildren.set(taskId, child);

  let stdoutBuf = "";
  let stderrBuf = "";
  let textAcc = "";
  let doneSent = false;

  const finishDone = (finalText, durationSec) => {
    if (doneSent) return;
    doneSent = true;
    runningChildren.delete(taskId);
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
      sessions[sessionKey] = ev.conversation_id;
      saveSessions();
      sendJson({ type: "task_status", taskId, statusText: `${bot.name} 思考中...` });
      return;
    }

    if (ev.event === "step_update" && ev.step_update) {
      const su = ev.step_update;
      if (su.conversation_id && sessions[sessionKey] !== su.conversation_id) {
        sessions[sessionKey] = su.conversation_id;
        saveSessions();
      }
      if (su.step_type === "agent_response") {
        if (su.text_delta) {
          textAcc += su.text_delta;
          sendJson({ type: "task_delta", taskId, delta: su.text_delta, statusText: "" });
        }
      } else if (su.step_type && su.step_type !== "user_input") {
        const label = describeStepType(su.step_type);
        if (label) sendJson({ type: "task_status", taskId, statusText: label });
      }
      return;
    }

    if (ev.event === "result" && ev.result) {
      const r = ev.result;
      if (r.conversation_id) {
        sessions[sessionKey] = r.conversation_id;
        saveSessions();
      }
      if (r.status && r.status !== "SUCCESS") {
        finishError(r.error || r.response || `agy status: ${r.status}`);
      } else {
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
      // If resume conversation failed, clear stale session id for next try
      if (existingConvId && /conversation|not found|invalid/i.test(stderrBuf)) {
        delete sessions[sessionKey];
        saveSessions();
      }
      finishError(stderrBuf.trim() || `agy 退出码 ${code}`);
    }
  });
}

function connectRelay() {
  const url = new URL(RELAY_WS_URL);
  url.searchParams.set("role", "runner");
  url.searchParams.set("token", RUNNER_TOKEN);
  url.searchParams.set("nodeId", NODE_ID);
  url.searchParams.set("nodeName", NODE_NAME);
  url.searchParams.set("platform", `${os.platform()}/${os.arch()}`);

  console.log(`[runner] connecting to ${url.origin}${url.pathname} as ${NODE_NAME} (${NODE_ID})...`);
  ws = new WebSocket(url.toString());

  ws.on("open", () => {
    reconnectDelay = 1500;
    console.log(`[runner] CONNECTED! Node "${NODE_NAME}" is online and ready.`);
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

    if (msg.type === "run_task") {
      console.log(`[runner] task ${msg.taskId.slice(0, 8)} -> room=${msg.roomId} bot=${msg.botId} model=${msg.model}`);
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

    if (msg.type === "reset_room") {
      let changed = false;
      for (const key of Object.keys(sessions)) {
        if (key.startsWith(`${msg.roomId}::`)) {
          delete sessions[key];
          changed = true;
        }
      }
      if (changed) saveSessions();
      console.log(`[runner] reset local sessions for room=${msg.roomId}`);
    }
  });

  ws.on("close", (code, reason) => {
    console.warn(`[runner] disconnected (code=${code}, reason=${reason?.toString() || ""}), retrying in ${reconnectDelay}ms...`);
    setTimeout(connectRelay, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.5, 10000);
  });

  ws.on("error", (err) => {
    console.warn(`[runner] ws error: ${err.message}`);
  });
}

connectRelay();
