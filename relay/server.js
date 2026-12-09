import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const BOTS_DIR = path.resolve(__dirname, "..", "bots");
const DATA_DIR = path.join(__dirname, "data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const SECRET_FILE = path.join(DATA_DIR, "session_secret");

const PORT = Number(process.env.TALKTALK_PORT || 3100);
const BASE_PATH = (process.env.TALKTALK_BASE_PATH || "/talk").replace(/\/+$/, "");
const RUNNER_TOKEN = process.env.TALKTALK_RUNNER_TOKEN || "";

if (!RUNNER_TOKEN) {
  console.error("[relay] FATAL: TALKTALK_RUNNER_TOKEN must be set.");
  process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });

// Persistent HMAC signing secret for 90-day user sessions
function loadOrCreateSecret() {
  if (process.env.TALKTALK_SESSION_SECRET) return process.env.TALKTALK_SESSION_SECRET;
  if (fs.existsSync(SECRET_FILE)) {
    const s = fs.readFileSync(SECRET_FILE, "utf8").trim();
    if (s.length >= 32) return s;
  }
  const s = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
  return s;
}

const SESSION_SECRET = loadOrCreateSecret();
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

// ---- User Store (scrypt salted hash) ----
function loadUsers() {
  try {
    if (fs.existsSync(USERS_FILE)) {
      const arr = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
      if (Array.isArray(arr)) return arr;
    }
  } catch (err) {
    console.warn("[relay] failed to read users:", err.message);
  }
  return [];
}

let users = loadUsers();

function saveUsers() {
  const tmp = USERS_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, USERS_FILE);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const [salt, expectedHex] = String(stored || "").split(":");
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function signSessionToken(user) {
  const payload = Buffer.from(
    JSON.stringify({
      uid: user.id,
      username: user.username,
      ver: user.tokenVersion || 1,
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.exp || data.exp < Date.now()) return null;
    const user = users.find((u) => u.id === data.uid && (u.tokenVersion || 1) === data.ver);
    return user || null;
  } catch {
    return null;
  }
}

function readJsonBody(req, maxBytes = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

// ---- Bots, Rooms & Models ----
function loadBots() {
  if (!fs.existsSync(BOTS_DIR)) return [];
  const files = fs.readdirSync(BOTS_DIR).filter((f) => f.endsWith(".json")).sort();
  const bots = files.map((f) => {
    const raw = JSON.parse(fs.readFileSync(path.join(BOTS_DIR, f), "utf8"));
    return {
      id: raw.id,
      name: raw.name,
      alias: raw.alias || [],
      avatar: raw.avatar || "🤖",
      color: raw.color || "#6c7cff",
      role: raw.role || "",
      bio: raw.bio || "",
      defaultModel: raw.defaultModel || "gemini-4-neon-medium",
      isCommander: Boolean(raw.isCommander),
    };
  });
  bots.sort((a, b) => (b.isCommander ? 1 : 0) - (a.isCommander ? 1 : 0));
  return bots;
}

const BOTS = loadBots();

const ROOMS = [
  {
    id: "hq",
    type: "group",
    name: "指挥部",
    avatar: "🏛️",
    subtitle: "伊迪丝总指挥 · 马斯克待命",
    botIds: BOTS.map((b) => b.id),
  },
  ...BOTS.map((b) => ({
    id: `dm:${b.id}`,
    type: "dm",
    name: b.name,
    avatar: b.avatar,
    subtitle: b.role,
    botIds: [b.id],
    botId: b.id,
  })),
];

const MODELS = [
  { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
  { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
  { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)" },
  { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)" },
];

function loadHistory() {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch (err) {
    console.warn("[relay] failed to read history:", err.message);
  }
  return {};
}

const historyByRoom = loadHistory();
// Ensure every room has monotonic seq numbers for cross-device incremental handoff
const roomSeq = {};
for (const [rId, arr] of Object.entries(historyByRoom)) {
  let maxSeq = 0;
  for (const m of arr) {
    if (typeof m.seq === "number" && m.seq > maxSeq) {
      maxSeq = m.seq;
    } else {
      maxSeq += 1;
      m.seq = maxSeq;
    }
  }
  roomSeq[rId] = maxSeq;
}

function nextSeq(roomId) {
  roomSeq[roomId] = (roomSeq[roomId] || 0) + 1;
  return roomSeq[roomId];
}

let saveTimer = null;

function scheduleSaveHistory() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = HISTORY_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(historyByRoom, null, 2));
      fs.renameSync(tmp, HISTORY_FILE);
    } catch (err) {
      console.warn("[relay] failed to save history:", err.message);
    }
  }, 400);
}

function appendMessage(roomId, msg) {
  if (!historyByRoom[roomId]) historyByRoom[roomId] = [];
  const arr = historyByRoom[roomId];
  const idx = arr.findIndex((m) => m.id === msg.id);
  if (idx >= 0) {
    arr[idx] = { ...arr[idx], ...msg };
    scheduleSaveHistory();
    return arr[idx];
  }
  const withSeq = { ...msg, seq: typeof msg.seq === "number" ? msg.seq : nextSeq(roomId) };
  arr.push(withSeq);
  if (arr.length > 1000) arr.splice(0, arr.length - 1000);
  scheduleSaveHistory();
  return withSeq;
}

function getRoomMessages(roomId) {
  return historyByRoom[roomId] || [];
}

// Connected sockets
const clients = new Set();
const runners = new Map();
const activeTasks = new Map();

function safeSend(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastClients(payload) {
  const data = JSON.stringify(payload);
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

function publicNodes() {
  return Array.from(runners.values()).map((r) => ({
    nodeId: r.nodeId,
    nodeName: r.nodeName,
    platform: r.platform,
    online: true,
    busy: r.busyTasks.size > 0,
    connectedAt: r.connectedAt,
  }));
}

function broadcastNodes() {
  broadcastClients({ type: "nodes_update", nodes: publicNodes() });
}

function pickRunner(preferredNodeId) {
  if (preferredNodeId && runners.has(preferredNodeId)) {
    return runners.get(preferredNodeId);
  }
  const all = Array.from(runners.values());
  if (!all.length) return null;
  return all.find((r) => /win|handheld|掌机/i.test(`${r.platform} ${r.nodeName}`)) || all[0];
}

function detectTargetBot(room, text) {
  if (room.type === "dm") return room.botId;
  const trimmed = String(text || "").trim();
  for (const bot of BOTS) {
    const names = [bot.name, bot.id, ...(bot.alias || [])];
    for (const n of names) {
      const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`@${escaped}(?:\\s|$|[，。！？,:：])`, "i").test(trimmed)) {
        return bot.id;
      }
    }
  }
  const commander = BOTS.find((b) => b.isCommander) || BOTS[0];
  return commander.id;
}

function dispatchBotTurn({ roomId, botId, nodeId, model, userText, userSeq = null, senderLabel = "老板", chainDepth = 0 }) {
  const runner = pickRunner(nodeId);
  const bot = BOTS.find((b) => b.id === botId) || BOTS[0];
  const room = ROOMS.find((r) => r.id === roomId) || ROOMS[0];

  if (!runner) {
    const errMsg = appendMessage(roomId, {
      id: crypto.randomUUID(),
      roomId,
      role: "system",
      text: "当前没有在线的执行机器（家里掌机或 Mac 都未连接）。请先在掌机或 Mac 启动 TalkTalk Runner。",
      createdAt: Date.now(),
    });
    broadcastClients({ type: "message_new", message: errMsg });
    return;
  }

  const taskId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const sessionKey = `${roomId}::${bot.id}`;
  const cursorInfo = runner.cursors?.get(sessionKey) || { lastSeenSeq: 0, hasConv: false };
  const cutoffSeq = userSeq || (roomSeq[roomId] || 0) + 1;

  // Compute missed messages since this runner last saw this (room, bot) session
  const allValid = getRoomMessages(roomId).filter(
    (m) =>
      m.id !== messageId &&
      typeof m.seq === "number" &&
      m.seq > (cursorInfo.lastSeenSeq || 0) &&
      m.seq < cutoffSeq &&
      (m.role === "user" || (m.role === "assistant" && m.text))
  );
  const missedMessages = allValid.slice(-30).map((m) => ({
    seq: m.seq,
    role: m.role,
    speaker: m.role === "user" ? "老板" : m.botName || m.botId,
    nodeName: m.nodeName || "",
    text: m.text,
  }));

  const botMsg = appendMessage(roomId, {
    id: messageId,
    roomId,
    role: "assistant",
    botId: bot.id,
    botName: bot.name,
    botAvatar: bot.avatar,
    nodeId: runner.nodeId,
    nodeName: runner.nodeName,
    model: model || bot.defaultModel,
    syncedCount: missedMessages.length,
    text: "",
    statusText:
      missedMessages.length > 0
        ? `${runner.nodeName} 正在接力同步 ${missedMessages.length} 条跨机上下文...`
        : `正在连接 ${runner.nodeName}...`,
    streaming: true,
    taskId,
    createdAt: Date.now(),
  });

  broadcastClients({ type: "message_new", message: botMsg });

  activeTasks.set(taskId, {
    taskId,
    roomId,
    botId: bot.id,
    nodeId: runner.nodeId,
    messageId,
    replySeq: botMsg.seq,
    model: botMsg.model,
    chainDepth,
    textAcc: "",
  });
  runner.busyTasks.add(taskId);
  broadcastNodes();

  safeSend(runner.ws, {
    type: "run_task",
    taskId,
    roomId,
    roomType: room.type,
    botId: bot.id,
    model: botMsg.model,
    userText,
    senderLabel,
    targetSeq: botMsg.seq,
    missedMessages,
    totalMissedCount: allValid.length,
  });
}

function handleRunnerEvent(runner, msg) {
  if (msg.type === "pong") {
    runner.lastPong = Date.now();
    return;
  }

  if (msg.type === "sync_cursors" && msg.cursors && typeof msg.cursors === "object") {
    for (const [key, info] of Object.entries(msg.cursors)) {
      runner.cursors.set(key, {
        lastSeenSeq: Number(info?.lastSeenSeq || 0),
        hasConv: Boolean(info?.hasConv),
      });
    }
    return;
  }

  const task = activeTasks.get(msg.taskId);
  if (!task) return;

  if (msg.type === "task_status") {
    broadcastClients({
      type: "message_status",
      roomId: task.roomId,
      messageId: task.messageId,
      taskId: task.taskId,
      statusText: msg.statusText || "",
    });
    return;
  }

  if (msg.type === "task_delta") {
    task.textAcc += msg.delta || "";
    broadcastClients({
      type: "message_delta",
      roomId: task.roomId,
      messageId: task.messageId,
      taskId: task.taskId,
      delta: msg.delta || "",
      statusText: msg.statusText || "",
    });
    return;
  }

  if (msg.type === "task_done" || msg.type === "task_error") {
    runner.busyTasks.delete(task.taskId);
    activeTasks.delete(task.taskId);
    broadcastNodes();

    let finalText =
      msg.type === "task_done"
        ? msg.text || task.textAcc || ""
        : `⚠️ 执行出错：${msg.error || "未知错误"}`;
    let followUpCall = null;

    const room = ROOMS.find((r) => r.id === task.roomId);
    if (msg.type === "task_done" && room?.type === "group" && task.chainDepth < 1) {
      const match = finalText.match(/\[\[CALL:([a-z0-9_-]+):([\s\S]+?)\]\]\s*$/i);
      if (match) {
        const targetId = match[1].toLowerCase();
        const promptForTarget = match[2].trim();
        if (targetId !== task.botId && BOTS.some((b) => b.id === targetId)) {
          followUpCall = { targetId, promptForTarget };
          finalText = finalText.replace(match[0], "").trim();
        }
      }
    }

    if (msg.type === "task_done") {
      runner.cursors.set(`${task.roomId}::${task.botId}`, {
        lastSeenSeq: task.replySeq,
        hasConv: true,
      });
    }

    const donePatch = {
      id: task.messageId,
      roomId: task.roomId,
      text: finalText,
      streaming: false,
      statusText: msg.type === "task_done" ? "" : "执行失败",
      durationSec: msg.durationSec || null,
      error: msg.type === "task_error",
    };
    appendMessage(task.roomId, donePatch);
    broadcastClients({
      type: "message_done",
      roomId: task.roomId,
      messageId: task.messageId,
      taskId: task.taskId,
      text: finalText,
      durationSec: msg.durationSec || null,
      error: msg.type === "task_error",
    });

    if (followUpCall) {
      const caller = BOTS.find((b) => b.id === task.botId);
      dispatchBotTurn({
        roomId: task.roomId,
        botId: followUpCall.targetId,
        nodeId: task.nodeId,
        model: task.model,
        userText: `（总指挥 ${caller?.name || "伊迪丝"} 在群里邀请你接力拆解）\n${followUpCall.promptForTarget}`,
        userSeq: task.replySeq + 1,
        senderLabel: caller?.name || "伊迪丝",
        chainDepth: task.chainDepth + 1,
      });
    }
  }
}

function handleClientEvent(ws, msg) {
  if (msg.type === "send_message") {
    const room = ROOMS.find((r) => r.id === msg.roomId);
    const text = String(msg.text || "").trim();
    if (!room || !text) return;

    const userMsg = appendMessage(room.id, {
      id: crypto.randomUUID(),
      roomId: room.id,
      role: "user",
      text,
      createdAt: Date.now(),
    });
    broadcastClients({ type: "message_new", message: userMsg });

    const botId = detectTargetBot(room, text);
    dispatchBotTurn({
      roomId: room.id,
      botId,
      nodeId: msg.nodeId || null,
      model: msg.model || null,
      userText: text,
      userSeq: userMsg.seq,
      senderLabel: "老板",
      chainDepth: 0,
    });
    return;
  }

  if (msg.type === "cancel_task") {
    const task = activeTasks.get(msg.taskId);
    if (!task) return;
    const runner = runners.get(task.nodeId);
    if (runner) safeSend(runner.ws, { type: "cancel_task", taskId: task.taskId });
    return;
  }

  if (msg.type === "reset_room") {
    const room = ROOMS.find((r) => r.id === msg.roomId);
    if (!room) return;
    historyByRoom[room.id] = [];
    roomSeq[room.id] = 0;
    scheduleSaveHistory();
    for (const r of runners.values()) {
      for (const k of Array.from(r.cursors.keys())) {
        if (k.startsWith(`${room.id}::`)) r.cursors.delete(k);
      }
      safeSend(r.ws, { type: "reset_room", roomId: room.id });
    }
    broadcastClients({ type: "room_reset", roomId: room.id });
    return;
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function stripBase(urlPathname) {
  if (BASE_PATH && urlPathname === BASE_PATH) return "/";
  if (BASE_PATH && urlPathname.startsWith(BASE_PATH + "/")) {
    return urlPathname.slice(BASE_PATH.length) || "/";
  }
  return urlPathname;
}

function getBearerUser(req) {
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) return null;
  return verifySessionToken(auth.slice(7).trim());
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const relPath = stripBase(parsed.pathname);

  if (relPath === "/health") {
    sendJson(res, 200, {
      ok: true,
      initialized: users.length > 0,
      nodes: publicNodes().length,
      clients: clients.size,
    });
    return;
  }

  // ---- Auth APIs ----
  if (relPath === "/api/auth/status" && req.method === "GET") {
    sendJson(res, 200, { initialized: users.length > 0 });
    return;
  }

  if (relPath === "/api/auth/setup" && req.method === "POST") {
    if (users.length > 0) {
      sendJson(res, 403, { error: "管理员账号已创建，请直接登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      if (username.length < 2 || username.length > 32) {
        sendJson(res, 400, { error: "用户名长度需在 2–32 个字符之间" });
        return;
      }
      if (password.length < 4 || password.length > 128) {
        sendJson(res, 400, { error: "密码长度至少 4 位" });
        return;
      }
      const user = {
        id: crypto.randomUUID(),
        username,
        role: "owner",
        passwordHash: hashPassword(password),
        tokenVersion: 1,
        createdAt: new Date().toISOString(),
      };
      users.push(user);
      saveUsers();
      console.log(`[relay] owner account initialized: ${username}`);
      const token = signSessionToken(user);
      sendJson(res, 200, { token, user: { id: user.id, username: user.username, role: user.role } });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (relPath === "/api/auth/login" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const user = users.find((u) => u.username.toLowerCase() === username.toLowerCase());
      if (!user || !verifyPassword(password, user.passwordHash)) {
        sendJson(res, 401, { error: "用户名或密码不正确" });
        return;
      }
      const token = signSessionToken(user);
      sendJson(res, 200, { token, user: { id: user.id, username: user.username, role: user.role } });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (relPath === "/api/auth/password" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const oldPassword = String(body.oldPassword || "");
      const newPassword = String(body.newPassword || "");
      if (!verifyPassword(oldPassword, user.passwordHash)) {
        sendJson(res, 400, { error: "原密码不正确" });
        return;
      }
      if (newPassword.length < 4 || newPassword.length > 128) {
        sendJson(res, 400, { error: "新密码至少 4 位" });
        return;
      }
      user.passwordHash = hashPassword(newPassword);
      user.tokenVersion = (user.tokenVersion || 1) + 1;
      saveUsers();
      const token = signSessionToken(user);
      sendJson(res, 200, { ok: true, token });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  // ---- Static Files ----
  let fileRel = relPath === "/" ? "/index.html" : relPath;
  const safePath = path.normalize(fileRel).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const ext = path.extname(fullPath);
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-cache",
  });
  fs.createReadStream(fullPath).pipe(res);
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const parsed = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const relPath = stripBase(parsed.pathname);
  if (relPath !== "/ws") {
    socket.destroy();
    return;
  }

  const role = parsed.searchParams.get("role");
  if (role === "runner") {
    const token = parsed.searchParams.get("token") || "";
    if (token !== RUNNER_TOKEN) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const nodeId = (parsed.searchParams.get("nodeId") || crypto.randomUUID()).slice(0, 64);
      const nodeName = (parsed.searchParams.get("nodeName") || nodeId).slice(0, 64);
      const platform = (parsed.searchParams.get("platform") || "unknown").slice(0, 32);

      const prev = runners.get(nodeId);
      if (prev && prev.ws !== ws) {
        try { prev.ws.close(4000, "replaced"); } catch {}
      }

      const runner = {
        ws,
        nodeId,
        nodeName,
        platform,
        connectedAt: Date.now(),
        lastPong: Date.now(),
        busyTasks: new Set(),
        cursors: new Map(),
      };
      runners.set(nodeId, runner);
      console.log(`[relay] runner online: ${nodeName} (${nodeId}, ${platform})`);
      safeSend(ws, { type: "welcome", nodeId, bots: BOTS.map((b) => b.id) });
      broadcastNodes();

      ws.on("message", (buf) => {
        try {
          handleRunnerEvent(runner, JSON.parse(buf.toString("utf8")));
        } catch (err) {
          console.warn("[relay] bad runner msg:", err.message);
        }
      });

      ws.on("close", () => {
        if (runners.get(nodeId)?.ws === ws) {
          runners.delete(nodeId);
          console.log(`[relay] runner offline: ${nodeName} (${nodeId})`);
          for (const taskId of runner.busyTasks) {
            const task = activeTasks.get(taskId);
            if (task) {
              activeTasks.delete(taskId);
              const text = task.textAcc
                ? `${task.textAcc}\n\n⚠️ （${nodeName} 临时断线，输出中断）`
                : `⚠️ ${nodeName} 断开了连接。`;
              appendMessage(task.roomId, { id: task.messageId, roomId: task.roomId, text, streaming: false, error: true });
              broadcastClients({ type: "message_done", roomId: task.roomId, messageId: task.messageId, taskId, text, error: true });
            }
          }
          broadcastNodes();
        }
      });
    });
    return;
  }

  if (role === "client") {
    const token = parsed.searchParams.get("token") || "";
    const user = verifySessionToken(token);
    if (!user) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws);
      safeSend(ws, {
        type: "bootstrap",
        user: { id: user.id, username: user.username, role: user.role },
        bots: BOTS,
        rooms: ROOMS,
        models: MODELS,
        nodes: publicNodes(),
        history: historyByRoom,
      });

      ws.on("message", (buf) => {
        try {
          handleClientEvent(ws, JSON.parse(buf.toString("utf8")));
        } catch (err) {
          console.warn("[relay] bad client msg:", err.message);
        }
      });

      ws.on("close", () => {
        clients.delete(ws);
      });
    });
    return;
  }

  socket.destroy();
});

setInterval(() => {
  const now = Date.now();
  for (const [nodeId, runner] of runners.entries()) {
    if (now - runner.lastPong > 65_000) {
      console.warn(`[relay] runner heartbeat timeout: ${runner.nodeName}`);
      try { runner.ws.terminate(); } catch {}
      runners.delete(nodeId);
      broadcastNodes();
      continue;
    }
    safeSend(runner.ws, { type: "ping", ts: now });
  }
  for (const ws of clients) {
    safeSend(ws, { type: "ping", ts: now });
  }
}, 20_000);

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[relay] TalkTalk Relay listening on http://127.0.0.1:${PORT}${BASE_PATH}`);
  console.log(`[relay] Users initialized: ${users.length} | Bots: ${BOTS.map((b) => `${b.avatar} ${b.name}`).join(", ")}`);
});
