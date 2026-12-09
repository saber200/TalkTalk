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
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const PROJECTS_FILE = path.join(DATA_DIR, "projects.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const DEVICES_FILE = path.join(DATA_DIR, "devices.json");
const SECRET_FILE = path.join(DATA_DIR, "session_secret");

const PORT = Number(process.env.TALKTALK_PORT || 3100);
const BASE_PATH = (process.env.TALKTALK_BASE_PATH || "/talk").replace(/\/+$/, "");
// Optional legacy static runner token (deprecated in favor of cloud-managed per-device tokens)
const LEGACY_RUNNER_TOKEN = (process.env.TALKTALK_RUNNER_TOKEN || "").trim();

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

// ---- Cloud-Managed Per-Device Credentials & Pairing ----
function loadDevices() {
  try {
    if (fs.existsSync(DEVICES_FILE)) {
      const arr = JSON.parse(fs.readFileSync(DEVICES_FILE, "utf8"));
      if (Array.isArray(arr)) return arr;
    }
  } catch (err) {
    console.warn("[relay] failed to read devices:", err.message);
  }
  return [];
}

let devices = loadDevices();

function saveDevices() {
  const tmp = DEVICES_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(devices, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DEVICES_FILE);
}

function hashToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken || "")).digest("hex");
}

function findActiveDeviceByToken(rawToken) {
  if (!rawToken) return null;
  const target = Buffer.from(hashToken(rawToken), "hex");
  for (const d of devices) {
    if (d.status !== "active" || !d.tokenHash) continue;
    const stored = Buffer.from(d.tokenHash, "hex");
    if (stored.length === target.length && crypto.timingSafeEqual(stored, target)) {
      return d;
    }
  }
  return null;
}

const PAIR_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function generatePairCode() {
  const bytes = crypto.randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += PAIR_CODE_ALPHABET[bytes[i] % PAIR_CODE_ALPHABET.length];
    if (i === 2) out += "-";
  }
  return out;
}

// pairId -> { pairId, pairCode, pollSecretHash, nodeId, nodeName, platform, ephemeral, ip, createdAt, expiresAt, status, issuedToken, deviceId }
const pendingPairings = new Map();
const PAIR_TTL_MS = 10 * 60 * 1000;

function cleanupExpiredPairings() {
  const now = Date.now();
  let changed = false;
  for (const [id, p] of pendingPairings.entries()) {
    if (now > p.expiresAt) {
      pendingPairings.delete(id);
      changed = true;
    }
  }
  return changed;
}

function publicPendingPairings() {
  cleanupExpiredPairings();
  const out = [];
  for (const p of pendingPairings.values()) {
    if (p.status !== "pending") continue;
    out.push({
      pairId: p.pairId,
      pairCode: p.pairCode,
      nodeId: p.nodeId,
      nodeName: p.nodeName,
      platform: p.platform,
      ephemeral: Boolean(p.ephemeral),
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
    });
  }
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

function publicDevices() {
  return devices
    .filter((d) => d.status === "active")
    .map((d) => {
      const runner = runners.get(d.nodeId);
      const online = Boolean(runner && runner.deviceId === d.deviceId);
      return {
        deviceId: d.deviceId,
        nodeId: d.nodeId,
        nodeName: d.nodeName,
        platform: d.platform,
        tokenPrefix: d.tokenPrefix,
        ephemeral: Boolean(d.ephemeral),
        online,
        busy: online ? runner.busyTasks.size > 0 : false,
        createdAt: d.createdAt,
        lastSeenAt: online ? Date.now() : d.lastSeenAt || d.createdAt,
      };
    })
    .sort((a, b) => Number(b.online) - Number(a.online) || (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
}

function approvePairingById(pairId, approverUsername) {
  cleanupExpiredPairings();
  const p = pendingPairings.get(pairId);
  if (!p || p.status !== "pending") {
    return { error: "配对请求不存在或已过期" };
  }

  // Revoke any older active credentials bound to the exact same nodeId so one machine has one active badge
  for (const existing of devices) {
    if (existing.nodeId === p.nodeId && existing.status === "active") {
      existing.status = "revoked";
      existing.revokedAt = Date.now();
    }
  }

  const rawToken = `tk_dev_${crypto.randomBytes(24).toString("hex")}`;
  const device = {
    deviceId: crypto.randomUUID(),
    nodeId: p.nodeId,
    nodeName: p.nodeName,
    platform: p.platform,
    tokenHash: hashToken(rawToken),
    tokenPrefix: rawToken.slice(0, 12),
    ephemeral: Boolean(p.ephemeral),
    status: "active",
    approvedBy: approverUsername || "owner",
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    revokedAt: null,
  };
  devices.push(device);
  saveDevices();

  p.status = "approved";
  p.issuedToken = rawToken;
  p.deviceId = device.deviceId;
  p.expiresAt = Date.now() + 2 * 60 * 1000; // 2 min window for runner poll to pick up once

  console.log(`[relay] device approved: ${device.nodeName} (${device.nodeId}) by ${device.approvedBy}`);
  broadcastDevices();
  return { ok: true, device };
}

function rejectPairingById(pairId) {
  const p = pendingPairings.get(pairId);
  if (!p) return { error: "配对请求不存在" };
  p.status = "rejected";
  p.expiresAt = Date.now() + 30 * 1000;
  broadcastDevices();
  return { ok: true };
}

function revokeDeviceById(deviceId) {
  const d = devices.find((x) => x.deviceId === deviceId && x.status === "active");
  if (!d) return { error: "设备不存在或已吊销" };
  d.status = "revoked";
  d.revokedAt = Date.now();
  saveDevices();

  // Immediately kick live runner if connected with this deviceId
  for (const [nid, runner] of runners.entries()) {
    if (runner.deviceId === d.deviceId) {
      console.log(`[relay] kicking revoked device: ${runner.nodeName} (${nid})`);
      try {
        runner.ws.close(4003, "revoked");
      } catch {}
      runners.delete(nid);
    }
  }
  broadcastNodes();
  broadcastDevices();
  return { ok: true };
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

// ---- Bots, Sessions & Models ----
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

const MODELS = [
  { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)" },
  { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
  { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
  { id: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)" },
  { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
  { id: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)" },
  { id: "gemini-4-hydrogen-low", label: "Gemini 4 Hydrogen (Low)" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)" },
  { id: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)" },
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
// Ensure every session has monotonic seq numbers for cross-device incremental handoff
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

function makeTitleFromText(text) {
  const firstLine = String(text || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((s) => s.trim())
    .find(Boolean) || "新对话";
  return firstLine.length > 18 ? firstLine.slice(0, 18) + "…" : firstLine;
}

function createSessionObj({
  id,
  kind,
  botId = null,
  invokeBotId = null,
  nodeId = null,
  project = null,
  projectPath = null,
  title = "新对话",
  customTitle = false,
  createdAt = Date.now(),
  updatedAt = Date.now(),
}) {
  const prefix = kind === "assistant" ? `as_${botId || "bot"}` : "ws";
  const cleanNodeId = nodeId ? String(nodeId).trim().slice(0, 64) : null;
  const cleanProject = kind === "workspace" && project ? String(project).trim().slice(0, 64) : null;
  const cleanProjectPath = kind === "workspace" && projectPath ? String(projectPath).trim().slice(0, 512) : null;
  return {
    id: id || `${prefix}_${crypto.randomBytes(5).toString("hex")}`,
    kind: kind === "assistant" ? "assistant" : "workspace",
    botId: kind === "assistant" ? botId : null,
    invokeBotId: kind === "workspace" ? invokeBotId || null : null,
    nodeId: cleanNodeId,
    project: cleanProject,
    projectPath: cleanProjectPath,
    title: String(title || "新对话").trim().slice(0, 48) || "新对话",
    customTitle: Boolean(customTitle),
    createdAt,
    updatedAt,
  };
}

// ---- Per-Device Projects Store (scanned by Runner + manually added) ----
function loadProjects() {
  try {
    if (fs.existsSync(PROJECTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROJECTS_FILE, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn("[relay] failed to read projects:", err.message);
  }
  return {};
}

const projectsByNode = loadProjects();
let projectsSaveTimer = null;

function scheduleSaveProjects() {
  if (projectsSaveTimer) return;
  projectsSaveTimer = setTimeout(() => {
    projectsSaveTimer = null;
    try {
      const tmp = PROJECTS_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(projectsByNode, null, 2));
      fs.renameSync(tmp, PROJECTS_FILE);
    } catch (err) {
      console.warn("[relay] failed to save projects:", err.message);
    }
  }, 300);
}

function broadcastProjects() {
  broadcastClients({ type: "projects_update", projects: projectsByNode });
}

function mergeScannedProjects(nodeId, scannedList) {
  if (!nodeId || !Array.isArray(scannedList)) return;
  const existing = Array.isArray(projectsByNode[nodeId]) ? projectsByNode[nodeId] : [];
  const manualList = existing.filter((p) => p && p.manual);
  const manualNames = new Set(manualList.map((p) => p.name));
  const merged = [...manualList];
  const seen = new Set(manualNames);
  for (const item of scannedList) {
    const name = String(item?.name || "").trim().slice(0, 64);
    const p = String(item?.path || "").trim().slice(0, 512);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    merged.push({ name, path: p, manual: false });
  }
  projectsByNode[nodeId] = merged;
  scheduleSaveProjects();
  broadcastProjects();
}

let sessionsSaveTimer = null;
function scheduleSaveSessions() {
  if (sessionsSaveTimer) return;
  sessionsSaveTimer = setTimeout(() => {
    sessionsSaveTimer = null;
    try {
      const tmp = SESSIONS_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(sessionsList, null, 2));
      fs.renameSync(tmp, SESSIONS_FILE);
    } catch (err) {
      console.warn("[relay] failed to save sessions:", err.message);
    }
  }, 300);
}

function loadSessions() {
  let list = [];
  let loadedFromFile = false;
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8"));
      if (Array.isArray(parsed)) {
        list = parsed.map((s) => createSessionObj(s));
        loadedFromFile = true;
      }
    }
  } catch (err) {
    console.warn("[relay] failed to read sessions:", err.message);
  }

  // Smooth migration from legacy fixed dm:<botId> rooms when sessions.json does not exist yet
  if (!loadedFromFile) {
    for (const b of BOTS) {
      const legacyId = `dm:${b.id}`;
      const legacyMsgs = historyByRoom[legacyId];
      if (Array.isArray(legacyMsgs) && legacyMsgs.length > 0) {
        const firstUser = legacyMsgs.find((m) => m.role === "user" && m.text);
        const lastMsg = legacyMsgs[legacyMsgs.length - 1];
        list.push(
          createSessionObj({
            id: legacyId,
            kind: "assistant",
            botId: b.id,
            title: firstUser ? makeTitleFromText(firstUser.text) : "默认对话",
            customTitle: false,
            createdAt: legacyMsgs[0]?.createdAt || Date.now(),
            updatedAt: lastMsg?.createdAt || Date.now(),
          })
        );
      }
    }
  }

  // Ensure at least one workspace session exists
  if (!list.some((s) => s.kind === "workspace")) {
    list.push(createSessionObj({ kind: "workspace", title: "新对话" }));
  }
  // Ensure each assistant has at least one session
  for (const b of BOTS) {
    if (!list.some((s) => s.kind === "assistant" && s.botId === b.id)) {
      list.push(createSessionObj({ kind: "assistant", botId: b.id, title: "新对话" }));
    }
  }

  // Auto-assign legacy sessions without nodeId to their last-used device (or first active device)
  const fallbackDeviceNodeId =
    devices.find((d) => d.status === "active")?.nodeId || null;
  if (fallbackDeviceNodeId) {
    for (const s of list) {
      if (!s.nodeId) {
        const msgs = historyByRoom[s.id] || [];
        const lastWithNode = [...msgs].reverse().find((m) => m && m.nodeId);
        s.nodeId = lastWithNode?.nodeId || fallbackDeviceNodeId;
      }
    }
  }

  return list;
}

const sessionsList = loadSessions();
scheduleSaveSessions();

function findSession(sessionId) {
  return sessionsList.find((s) => s.id === sessionId) || null;
}

function publicSessions() {
  return [...sessionsList].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function broadcastSessions() {
  broadcastClients({ type: "sessions_update", sessions: publicSessions() });
}

function nextSeq(sessionId) {
  roomSeq[sessionId] = (roomSeq[sessionId] || 0) + 1;
  return roomSeq[sessionId];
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

function appendMessage(sessionId, msg) {
  if (!historyByRoom[sessionId]) historyByRoom[sessionId] = [];
  const arr = historyByRoom[sessionId];
  const idx = arr.findIndex((m) => m.id === msg.id);
  if (idx >= 0) {
    arr[idx] = { ...arr[idx], ...msg };
    scheduleSaveHistory();
    return arr[idx];
  }
  const withSeq = {
    ...msg,
    sessionId,
    roomId: sessionId,
    seq: typeof msg.seq === "number" ? msg.seq : nextSeq(sessionId),
  };
  arr.push(withSeq);
  if (arr.length > 1000) arr.splice(0, arr.length - 1000);
  scheduleSaveHistory();
  return withSeq;
}

function getRoomMessages(sessionId) {
  return historyByRoom[sessionId] || [];
}

// Connected sockets
const clients = new Set();
const runners = new Map();
const activeTasks = new Map();
// Pending media chunk requests: reqId -> { resolve, reject, timer }
const pendingMediaRequests = new Map();
// In-memory only (never persisted to disk): nodeId -> { available, reason, message, updatedAt, accounts }
const accountsByNode = {};

function requestRunnerMediaChunk(runner, filePath, start = 0, end = null) {
  return new Promise((resolve, reject) => {
    const reqId = crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingMediaRequests.delete(reqId);
      reject(new Error("读取设备媒体超时"));
    }, 15_000);
    pendingMediaRequests.set(reqId, { resolve, reject, timer });
    safeSend(runner.ws, { type: "media_read", reqId, filePath, start, end });
  });
}

function broadcastAccounts() {
  broadcastClients({ type: "accounts_update", accountsByNode });
}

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
    deviceId: r.deviceId || null,
    nodeName: r.nodeName,
    platform: r.platform,
    ephemeral: Boolean(r.ephemeral),
    online: true,
    busy: r.busyTasks.size > 0,
    connectedAt: r.connectedAt,
  }));
}

function broadcastNodes() {
  broadcastClients({ type: "nodes_update", nodes: publicNodes() });
}

function broadcastDevices() {
  broadcastClients({
    type: "devices_update",
    devices: publicDevices(),
    pendingPairings: publicPendingPairings(),
  });
}

function pickRunner(preferredNodeId) {
  if (preferredNodeId && runners.has(preferredNodeId)) {
    return runners.get(preferredNodeId);
  }
  const all = Array.from(runners.values());
  if (!all.length) return null;
  return all.find((r) => /win|handheld|掌机/i.test(`${r.platform} ${r.nodeName}`)) || all[0];
}

function dispatchTurn({ session, nodeId, model, userText, userSeq = null, senderLabel = "老板" }) {
  const lockedNodeId = session.nodeId || null;
  const runner = lockedNodeId ? runners.get(lockedNodeId) || null : pickRunner(nodeId);
  const sessionId = session.id;
  const effectiveBotId = session.kind === "assistant" ? session.botId : session.invokeBotId || null;
  const bot = effectiveBotId ? BOTS.find((b) => b.id === effectiveBotId) || null : null;
  const sessionKey = session.kind === "assistant" ? `${sessionId}::${bot ? bot.id : "assistant"}` : `${sessionId}::workspace`;
  const invokedAssistant = session.kind === "workspace" && Boolean(bot);

  if (!runner) {
    const lockedDev = lockedNodeId ? devices.find((d) => d.nodeId === lockedNodeId) : null;
    const text = lockedNodeId
      ? `该会话已绑定设备「${lockedDev?.nodeName || lockedNodeId}」，当前设备不在线。请启动该设备的 Runner，或在侧栏将此会话移动到其他在线设备。`
      : "当前没有在线的执行机器（家里掌机或 Mac 都未连接）。请先在掌机或 Mac 启动 TalkTalk Runner。";
    const errMsg = appendMessage(sessionId, {
      id: crypto.randomUUID(),
      sessionId,
      roomId: sessionId,
      role: "system",
      text,
      createdAt: Date.now(),
    });
    broadcastClients({ type: "message_new", message: errMsg });
    return;
  }

  const taskId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const cursorInfo = runner.cursors?.get(sessionKey) || { lastSeenSeq: 0, hasConv: false };
  const cutoffSeq = userSeq || (roomSeq[sessionId] || 0) + 1;

  // Compute missed messages since this runner last saw this session
  const allValid = getRoomMessages(sessionId).filter(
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
    speaker: m.role === "user" ? "老板" : m.botName || m.botId || "工作台",
    nodeName: m.nodeName || "",
    text: m.text,
  }));

  const botMsg = appendMessage(sessionId, {
    id: messageId,
    sessionId,
    roomId: sessionId,
    role: "assistant",
    botId: bot ? bot.id : null,
    botName: bot ? bot.name : "工作台",
    botAvatar: bot ? bot.avatar : "💻",
    invokedAssistant,
    nodeId: runner.nodeId,
    nodeName: runner.nodeName,
    model: model || bot?.defaultModel || "gemini-4-neon-medium",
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
    sessionId,
    roomId: sessionId,
    sessionKey,
    botId: bot ? bot.id : null,
    nodeId: runner.nodeId,
    messageId,
    replySeq: botMsg.seq,
    model: botMsg.model,
    textAcc: "",
  });
  runner.busyTasks.add(taskId);
  broadcastNodes();

  safeSend(runner.ws, {
    type: "run_task",
    taskId,
    sessionId,
    roomId: sessionId,
    sessionKind: session.kind,
    sessionKey,
    botId: bot ? bot.id : null,
    model: botMsg.model,
    project: session.project || null,
    projectPath: session.projectPath || null,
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

  if (msg.type === "sync_projects" && Array.isArray(msg.projects)) {
    mergeScannedProjects(runner.nodeId, msg.projects);
    return;
  }

  if (msg.type === "media_chunk" && msg.reqId) {
    const pending = pendingMediaRequests.get(msg.reqId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingMediaRequests.delete(msg.reqId);
      pending.resolve(msg);
    }
    return;
  }

  if (msg.type === "sync_accounts") {
    accountsByNode[runner.nodeId] = {
      available: Boolean(msg.available),
      reason: String(msg.reason || ""),
      message: String(msg.message || ""),
      updatedAt: Number(msg.updatedAt || Date.now()),
      accounts: Array.isArray(msg.accounts) ? msg.accounts : [],
    };
    broadcastAccounts();
    return;
  }

  if (msg.type === "account_action_result") {
    broadcastClients({
      type: "toast",
      level: msg.ok ? "success" : "error",
      text: String(msg.message || (msg.ok ? "操作成功" : "操作失败")),
    });
    return;
  }

  const task = activeTasks.get(msg.taskId);
  if (!task) return;

  if (msg.type === "task_status") {
    broadcastClients({
      type: "message_status",
      sessionId: task.sessionId,
      roomId: task.sessionId,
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
      sessionId: task.sessionId,
      roomId: task.sessionId,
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

    const finalText =
      msg.type === "task_done"
        ? msg.text || task.textAcc || ""
        : `⚠️ 执行出错：${msg.error || "未知错误"}`;

    if (msg.type === "task_done") {
      runner.cursors.set(task.sessionKey, {
        lastSeenSeq: task.replySeq,
        hasConv: true,
      });
    }

    const donePatch = {
      id: task.messageId,
      sessionId: task.sessionId,
      roomId: task.sessionId,
      text: finalText,
      streaming: false,
      statusText: msg.type === "task_done" ? "" : "执行失败",
      durationSec: msg.durationSec || null,
      error: msg.type === "task_error",
    };
    appendMessage(task.sessionId, donePatch);
    const sess = findSession(task.sessionId);
    if (sess) {
      sess.updatedAt = Date.now();
      scheduleSaveSessions();
      broadcastSessions();
    }
    broadcastClients({
      type: "message_done",
      sessionId: task.sessionId,
      roomId: task.sessionId,
      messageId: task.messageId,
      taskId: task.taskId,
      text: finalText,
      durationSec: msg.durationSec || null,
      error: msg.type === "task_error",
    });
  }
}

function handleClientEvent(ws, user, msg) {
  if (msg.type === "approve_pairing" && msg.pairId) {
    const res = approvePairingById(String(msg.pairId), user?.username);
    if (res.error) safeSend(ws, { type: "toast", level: "error", text: res.error });
    return;
  }

  if (msg.type === "reject_pairing" && msg.pairId) {
    rejectPairingById(String(msg.pairId));
    return;
  }

  if (msg.type === "revoke_device" && msg.deviceId) {
    const res = revokeDeviceById(String(msg.deviceId));
    if (res.error) safeSend(ws, { type: "toast", level: "error", text: res.error });
    return;
  }

  if (msg.type === "create_session") {
    const kind = msg.kind === "assistant" ? "assistant" : "workspace";
    let botId = null;
    if (kind === "assistant") {
      const bot = BOTS.find((b) => b.id === msg.botId);
      if (!bot) return;
      botId = bot.id;
    }
    const invokeBotId =
      kind === "workspace" && msg.invokeBotId && BOTS.some((b) => b.id === msg.invokeBotId)
        ? msg.invokeBotId
        : null;
    const nodeId = msg.nodeId ? String(msg.nodeId).trim().slice(0, 64) : null;
    const project = kind === "workspace" && msg.project ? String(msg.project).trim().slice(0, 64) : null;
    let projectPath = kind === "workspace" && msg.projectPath ? String(msg.projectPath).trim().slice(0, 512) : null;
    if (kind === "workspace" && nodeId && project && !projectPath) {
      const found = (projectsByNode[nodeId] || []).find((p) => p.name === project);
      if (found?.path) projectPath = found.path;
    }
    const customTitle = Boolean(msg.title && String(msg.title).trim());
    const session = createSessionObj({
      kind,
      botId,
      invokeBotId,
      nodeId,
      project,
      projectPath,
      title: customTitle ? String(msg.title).trim() : "新对话",
      customTitle,
    });
    sessionsList.push(session);
    scheduleSaveSessions();
    broadcastSessions();
    safeSend(ws, { type: "session_created", session });
    return;
  }

  if (msg.type === "move_session") {
    const sess = findSession(msg.sessionId);
    if (!sess) return;
    const nextNodeId = msg.nodeId ? String(msg.nodeId).trim().slice(0, 64) : null;
    sess.nodeId = nextNodeId;
    if (sess.kind === "workspace") {
      const nextProject = msg.project ? String(msg.project).trim().slice(0, 64) : null;
      let nextPath = msg.projectPath ? String(msg.projectPath).trim().slice(0, 512) : null;
      if (nextNodeId && nextProject && !nextPath) {
        const found = (projectsByNode[nextNodeId] || []).find((p) => p.name === nextProject);
        if (found?.path) nextPath = found.path;
      }
      sess.project = nextProject;
      sess.projectPath = nextPath;
    }
    scheduleSaveSessions();
    broadcastSessions();
    return;
  }

  if (msg.type === "add_project") {
    const nodeId = String(msg.nodeId || "").trim().slice(0, 64);
    const name = String(msg.name || "").trim().slice(0, 64);
    const projectPath = String(msg.path || "").trim().slice(0, 512);
    if (!nodeId || !name) return;
    if (!Array.isArray(projectsByNode[nodeId])) projectsByNode[nodeId] = [];
    const existing = projectsByNode[nodeId].find((p) => p.name === name);
    if (existing) {
      if (projectPath) existing.path = projectPath;
      existing.manual = true;
    } else {
      projectsByNode[nodeId].unshift({ name, path: projectPath, manual: true });
    }
    scheduleSaveProjects();
    broadcastProjects();
    return;
  }

  if (msg.type === "delete_project") {
    const nodeId = String(msg.nodeId || "").trim().slice(0, 64);
    const name = String(msg.name || "").trim().slice(0, 64);
    if (!nodeId || !name || !Array.isArray(projectsByNode[nodeId])) return;
    projectsByNode[nodeId] = projectsByNode[nodeId].filter((p) => p.name !== name);
    for (const s of sessionsList) {
      if (s.kind === "workspace" && s.nodeId === nodeId && s.project === name) {
        s.project = null;
        s.projectPath = null;
      }
    }
    scheduleSaveProjects();
    scheduleSaveSessions();
    broadcastProjects();
    broadcastSessions();
    return;
  }

  if (msg.type === "refresh_projects") {
    const nodeId = String(msg.nodeId || "").trim();
    if (nodeId && runners.has(nodeId)) {
      safeSend(runners.get(nodeId).ws, { type: "refresh_projects" });
    } else {
      for (const r of runners.values()) {
        safeSend(r.ws, { type: "refresh_projects" });
      }
    }
    return;
  }

  if (msg.type === "refresh_accounts") {
    const nodeId = String(msg.nodeId || "").trim();
    const requestId = crypto.randomUUID();
    if (nodeId && runners.has(nodeId)) {
      safeSend(runners.get(nodeId).ws, {
        type: "refresh_accounts",
        forceRefresh: Boolean(msg.forceRefresh),
        requestId,
      });
    } else {
      for (const r of runners.values()) {
        safeSend(r.ws, {
          type: "refresh_accounts",
          forceRefresh: Boolean(msg.forceRefresh),
          requestId,
        });
      }
    }
    return;
  }

  if (msg.type === "switch_account" && msg.nodeId && msg.accountId) {
    const runner = runners.get(String(msg.nodeId));
    if (!runner) {
      safeSend(ws, { type: "toast", level: "error", text: "目标设备当前不在线，无法远程切号" });
      return;
    }
    safeSend(runner.ws, {
      type: "switch_account",
      accountId: String(msg.accountId),
      requestId: crypto.randomUUID(),
    });
    return;
  }

  if (msg.type === "rename_session") {
    const sess = findSession(msg.sessionId);
    const title = String(msg.title || "").trim().slice(0, 48);
    if (!sess || !title) return;
    sess.title = title;
    sess.customTitle = true;
    scheduleSaveSessions();
    broadcastSessions();
    return;
  }

  if (msg.type === "set_session_invoke_bot") {
    const sess = findSession(msg.sessionId);
    if (!sess || sess.kind !== "workspace") return;
    const nextBotId = msg.botId && BOTS.some((b) => b.id === msg.botId) ? msg.botId : null;
    sess.invokeBotId = nextBotId;
    scheduleSaveSessions();
    broadcastSessions();
    return;
  }

  if (msg.type === "delete_session") {
    const idx = sessionsList.findIndex((s) => s.id === msg.sessionId);
    if (idx < 0) return;
    const [removed] = sessionsList.splice(idx, 1);
    delete historyByRoom[removed.id];
    delete roomSeq[removed.id];
    scheduleSaveHistory();

    for (const r of runners.values()) {
      for (const k of Array.from(r.cursors.keys())) {
        if (k.startsWith(`${removed.id}::`)) r.cursors.delete(k);
      }
      safeSend(r.ws, { type: "reset_room", roomId: removed.id, sessionId: removed.id });
    }

    // Ensure at least one session remains in that bucket
    if (removed.kind === "workspace" && !sessionsList.some((s) => s.kind === "workspace")) {
      sessionsList.push(createSessionObj({ kind: "workspace", nodeId: removed.nodeId || null, title: "新对话" }));
    } else if (
      removed.kind === "assistant" &&
      removed.botId &&
      !sessionsList.some(
        (s) => s.kind === "assistant" && s.botId === removed.botId && (s.nodeId || null) === (removed.nodeId || null)
      )
    ) {
      sessionsList.push(
        createSessionObj({ kind: "assistant", botId: removed.botId, nodeId: removed.nodeId || null, title: "新对话" })
      );
    }

    scheduleSaveSessions();
    broadcastClients({ type: "session_deleted", sessionId: removed.id });
    broadcastSessions();
    return;
  }

  if (msg.type === "send_message") {
    const targetId = msg.sessionId || msg.roomId;
    const sess = findSession(targetId);
    const text = String(msg.text || "").trim();
    if (!sess || !text) return;

    if (sess.kind === "workspace" && Object.prototype.hasOwnProperty.call(msg, "invokeBotId")) {
      sess.invokeBotId = msg.invokeBotId && BOTS.some((b) => b.id === msg.invokeBotId) ? msg.invokeBotId : null;
    }

    const hadMessages = getRoomMessages(sess.id).some((m) => m.role === "user");
    if (!sess.customTitle && !hadMessages) {
      sess.title = makeTitleFromText(text);
    }
    sess.updatedAt = Date.now();
    scheduleSaveSessions();
    broadcastSessions();

    const userMsg = appendMessage(sess.id, {
      id: crypto.randomUUID(),
      sessionId: sess.id,
      roomId: sess.id,
      role: "user",
      text,
      createdAt: Date.now(),
    });
    broadcastClients({ type: "message_new", message: userMsg });

    dispatchTurn({
      session: sess,
      nodeId: msg.nodeId || null,
      model: msg.model || null,
      userText: text,
      userSeq: userMsg.seq,
      senderLabel: "老板",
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

  if (msg.type === "reset_session" || msg.type === "reset_room") {
    const targetId = msg.sessionId || msg.roomId;
    const sess = findSession(targetId);
    if (!sess) return;
    historyByRoom[sess.id] = [];
    roomSeq[sess.id] = 0;
    scheduleSaveHistory();
    for (const r of runners.values()) {
      for (const k of Array.from(r.cursors.keys())) {
        if (k.startsWith(`${sess.id}::`)) r.cursors.delete(k);
      }
      safeSend(r.ws, { type: "reset_room", roomId: sess.id, sessionId: sess.id });
    }
    broadcastClients({ type: "session_reset", sessionId: sess.id, roomId: sess.id });
    return;
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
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

  // ---- Device Pairing APIs (no shared secret required on end-user machines) ----
  if (relPath === "/api/pair/request" && req.method === "POST") {
    try {
      cleanupExpiredPairings();
      if (pendingPairings.size >= 20) {
        sendJson(res, 429, { error: "待审批配对请求过多，请稍后再试" });
        return;
      }
      const body = await readJsonBody(req);
      const nodeId = String(body.nodeId || crypto.randomUUID()).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
      const nodeName = String(body.nodeName || nodeId).trim().slice(0, 64);
      const platform = String(body.platform || "unknown").trim().slice(0, 32);
      const ephemeral = Boolean(body.ephemeral);

      // Deduplicate existing pending request from the same nodeId
      for (const [oldId, oldP] of pendingPairings.entries()) {
        if (oldP.nodeId === nodeId && oldP.status === "pending") {
          pendingPairings.delete(oldId);
        }
      }

      const pairId = crypto.randomUUID();
      const pairCode = generatePairCode();
      const pollSecret = crypto.randomBytes(24).toString("hex");
      const now = Date.now();

      pendingPairings.set(pairId, {
        pairId,
        pairCode,
        pollSecretHash: hashToken(pollSecret),
        nodeId,
        nodeName,
        platform,
        ephemeral,
        createdAt: now,
        expiresAt: now + PAIR_TTL_MS,
        status: "pending",
        issuedToken: null,
        deviceId: null,
      });

      console.log(`[relay] pairing requested: ${nodeName} (${nodeId}, ${platform}) code=${pairCode}${ephemeral ? " [ephemeral]" : ""}`);
      broadcastDevices();
      sendJson(res, 200, { pairId, pairCode, pollSecret, expiresInSec: Math.floor(PAIR_TTL_MS / 1000) });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (relPath === "/api/pair/poll" && req.method === "GET") {
    cleanupExpiredPairings();
    const pairId = parsed.searchParams.get("pairId") || "";
    const pollSecret = parsed.searchParams.get("pollSecret") || "";
    const p = pendingPairings.get(pairId);
    if (!p) {
      sendJson(res, 404, { status: "expired" });
      return;
    }
    const a = Buffer.from(hashToken(pollSecret), "hex");
    const b = Buffer.from(p.pollSecretHash, "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      sendJson(res, 403, { error: "Invalid poll secret" });
      return;
    }
    if (p.status === "pending") {
      sendJson(res, 200, { status: "pending", pairCode: p.pairCode });
      return;
    }
    if (p.status === "rejected") {
      pendingPairings.delete(pairId);
      sendJson(res, 200, { status: "rejected" });
      return;
    }
    if (p.status === "approved" && p.issuedToken) {
      const token = p.issuedToken;
      const deviceId = p.deviceId;
      // One-time pickup: wipe plaintext token from server memory immediately
      p.issuedToken = null;
      pendingPairings.delete(pairId);
      sendJson(res, 200, { status: "approved", deviceId, deviceToken: token });
      return;
    }
    sendJson(res, 410, { status: "expired" });
    return;
  }

  // ---- Authenticated Device Media Streaming Proxy (supports HTTP Range for video/audio seeking) ----
  if (relPath === "/api/media" && req.method === "GET") {
    const queryToken = parsed.searchParams.get("token") || "";
    const user = getBearerUser(req) || verifySessionToken(queryToken);
    if (!user) {
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Unauthorized");
      return;
    }

    const nodeId = parsed.searchParams.get("nodeId") || "";
    const filePath = parsed.searchParams.get("path") || "";
    const download = parsed.searchParams.get("download") === "1";
    const runner = runners.get(nodeId);
    if (!runner) {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Target device offline");
      return;
    }
    if (!filePath) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Missing path");
      return;
    }

    try {
      const rangeHeader = req.headers.range || "";
      const filename = path.basename(filePath.replace(/\\/g, "/")) || "media";
      const disposition = download
        ? `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
        : "inline";

      if (rangeHeader) {
        const m = rangeHeader.match(/bytes=(\d*)-(\d*)/);
        const start = m && m[1] ? Number(m[1]) : 0;
        const requestedEnd = m && m[2] ? Number(m[2]) : null;
        const chunk = await requestRunnerMediaChunk(runner, filePath, start, requestedEnd);
        if (!chunk.ok) {
          res.writeHead(chunk.status || 404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(chunk.error || "Media read failed");
          return;
        }
        const buf = Buffer.from(chunk.dataBase64 || "", "base64");
        res.writeHead(206, {
          "Content-Type": chunk.mime || "application/octet-stream",
          "Content-Length": buf.length,
          "Content-Range": `bytes ${chunk.start}-${chunk.end}/${chunk.size}`,
          "Accept-Ranges": "bytes",
          "Content-Disposition": disposition,
          "Cache-Control": "private, max-age=300",
        });
        res.end(buf);
        return;
      }

      // Full stream (images / downloads / non-range requests) in 1MB chunks
      const first = await requestRunnerMediaChunk(runner, filePath, 0, null);
      if (!first.ok) {
        res.writeHead(first.status || 404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(first.error || "Media read failed");
        return;
      }
      const totalSize = Number(first.size || 0);
      res.writeHead(200, {
        "Content-Type": first.mime || "application/octet-stream",
        "Content-Length": totalSize,
        "Accept-Ranges": "bytes",
        "Content-Disposition": disposition,
        "Cache-Control": "private, max-age=300",
      });
      if (totalSize === 0) {
        res.end();
        return;
      }

      let closed = false;
      req.on("close", () => {
        closed = true;
      });

      const firstBuf = Buffer.from(first.dataBase64 || "", "base64");
      res.write(firstBuf);
      let cursor = first.end + 1;

      while (cursor < totalSize && !closed) {
        const nextChunk = await requestRunnerMediaChunk(runner, filePath, cursor, null);
        if (!nextChunk.ok) break;
        const nextBuf = Buffer.from(nextChunk.dataBase64 || "", "base64");
        if (!nextBuf.length) break;
        res.write(nextBuf);
        cursor = nextChunk.end + 1;
      }
      if (!closed) res.end();
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(err.message || "Media proxy error");
      } else {
        try {
          res.end();
        } catch {}
      }
    }
    return;
  }

  // ---- Authenticated Device Management APIs ----
  if (relPath === "/api/devices" && req.method === "GET") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    sendJson(res, 200, { devices: publicDevices(), pendingPairings: publicPendingPairings() });
    return;
  }

  if (relPath === "/api/devices/approve" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = approvePairingById(String(body.pairId || ""), user.username);
      sendJson(res, result.error ? 400 : 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (relPath === "/api/devices/reject" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = rejectPairingById(String(body.pairId || ""));
      sendJson(res, result.error ? 400 : 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (relPath === "/api/devices/revoke" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = revokeDeviceById(String(body.deviceId || ""));
      sendJson(res, result.error ? 400 : 200, result);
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
    const device = findActiveDeviceByToken(token);
    let legacyAuthed = false;
    if (!device && LEGACY_RUNNER_TOKEN) {
      const a = Buffer.from(token);
      const b = Buffer.from(LEGACY_RUNNER_TOKEN);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        legacyAuthed = true;
      }
    }
    if (!device && !legacyAuthed) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const nodeId = (device?.nodeId || parsed.searchParams.get("nodeId") || crypto.randomUUID()).slice(0, 64);
      const nodeName = (parsed.searchParams.get("nodeName") || device?.nodeName || nodeId).slice(0, 64);
      const platform = (parsed.searchParams.get("platform") || device?.platform || "unknown").slice(0, 32);

      if (device) {
        device.nodeName = nodeName;
        device.platform = platform;
        device.lastSeenAt = Date.now();
        saveDevices();
      }

      const prev = runners.get(nodeId);
      if (prev && prev.ws !== ws) {
        try { prev.ws.close(4000, "replaced"); } catch {}
      }

      const runner = {
        ws,
        deviceId: device?.deviceId || null,
        ephemeral: Boolean(device?.ephemeral),
        nodeId,
        nodeName,
        platform,
        connectedAt: Date.now(),
        lastPong: Date.now(),
        busyTasks: new Set(),
        cursors: new Map(),
      };
      runners.set(nodeId, runner);
      console.log(`[relay] runner online: ${nodeName} (${nodeId}, ${platform})${device ? ` [device:${device.tokenPrefix}]` : " [legacy]"}`);
      safeSend(ws, { type: "welcome", nodeId, deviceId: runner.deviceId, bots: BOTS.map((b) => b.id) });
      broadcastNodes();
      broadcastDevices();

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
          if (device) {
            device.lastSeenAt = Date.now();
            saveDevices();
          }
          console.log(`[relay] runner offline: ${nodeName} (${nodeId})`);
          for (const taskId of runner.busyTasks) {
            const task = activeTasks.get(taskId);
            if (task) {
              activeTasks.delete(taskId);
              const text = task.textAcc
                ? `${task.textAcc}\n\n⚠️ （${nodeName} 临时断线，输出中断）`
                : `⚠️ ${nodeName} 断开了连接。`;
              appendMessage(task.sessionId, { id: task.messageId, sessionId: task.sessionId, roomId: task.sessionId, text, streaming: false, error: true });
              broadcastClients({ type: "message_done", sessionId: task.sessionId, roomId: task.sessionId, messageId: task.messageId, taskId, text, error: true });
            }
          }
          broadcastNodes();
          broadcastDevices();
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
        sessions: publicSessions(),
        projects: projectsByNode,
        accountsByNode,
        models: MODELS,
        nodes: publicNodes(),
        devices: publicDevices(),
        pendingPairings: publicPendingPairings(),
        history: historyByRoom,
      });

      ws.on("message", (buf) => {
        try {
          handleClientEvent(ws, user, JSON.parse(buf.toString("utf8")));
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
  let nodesChanged = false;
  for (const [nodeId, runner] of runners.entries()) {
    if (now - runner.lastPong > 65_000) {
      console.warn(`[relay] runner heartbeat timeout: ${runner.nodeName}`);
      try { runner.ws.terminate(); } catch {}
      runners.delete(nodeId);
      nodesChanged = true;
      continue;
    }
    safeSend(runner.ws, { type: "ping", ts: now });
  }
  if (nodesChanged) {
    broadcastNodes();
    broadcastDevices();
  } else if (cleanupExpiredPairings()) {
    broadcastDevices();
  }
  for (const ws of clients) {
    safeSend(ws, { type: "ping", ts: now });
  }
}, 20_000);

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[relay] TalkTalk Relay listening on http://127.0.0.1:${PORT}${BASE_PATH}`);
  console.log(`[relay] Users initialized: ${users.length} | Bots: ${BOTS.map((b) => `${b.avatar} ${b.name}`).join(", ")}`);
});
