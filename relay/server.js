import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { Server as SocketIOServer } from "socket.io";
import { createAssistantButler, formatShanghaiTime } from "./assistant-butler.js";
import { createModelProvidersManager, CODEX_CLI_MODELS, buildCodexModelsFromCatalog } from "./model-providers.js";
import { createProactiveBrain } from "./proactive-brain.js";
import { createMobileHub } from "./mobile-hub.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const BOTS_DIR = path.resolve(__dirname, "..", "bots");
const DATA_DIR = path.join(__dirname, "data");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const DOCS_DIR = path.join(DATA_DIR, "docs");
const CLOUD_SKILLS_DIR = path.join(DATA_DIR, "skills");
const CLOUD_SKILLS_CATALOG_FILE = path.join(DATA_DIR, "skills-catalog.json");
const PLUGINS_DIR = path.join(DATA_DIR, "plugins");
const PLUGINS_STATE_FILE = path.join(DATA_DIR, "plugins-state.json");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const HANDOFFS_FILE = path.join(DATA_DIR, "handoffs.json");
const PROJECTS_FILE = path.join(DATA_DIR, "projects.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const DEVICES_FILE = path.join(DATA_DIR, "devices.json");
const SECRET_FILE = path.join(DATA_DIR, "session_secret");
const SHORTCUT_VOICE_FILE = path.join(DATA_DIR, "shortcut-voice.json");
const GLOBAL_AGY_ACCOUNT_FILE = path.join(DATA_DIR, "global-agy-account.json");

const PORT = Number(process.env.TALKTALK_PORT || 3100);
const BASE_PATH = (process.env.TALKTALK_BASE_PATH || "/talk").replace(/\/+$/, "");
// Optional legacy static runner token (deprecated in favor of cloud-managed per-device tokens)
const LEGACY_RUNNER_TOKEN = (process.env.TALKTALK_RUNNER_TOKEN || "").trim();

// Hindsight Cloud Memory API (co-located on 127.0.0.1:8888 in cloud; overridable via env)
const HINDSIGHT_API_URL = (process.env.HINDSIGHT_API_URL || "http://127.0.0.1:8888").replace(/\/+$/, "");
const HINDSIGHT_BANK_ID = (process.env.HINDSIGHT_BANK_ID || "antigravity").trim();
const HINDSIGHT_API_TOKEN = (process.env.HINDSIGHT_API_TOKEN || "").trim();

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(DOCS_DIR, { recursive: true });
fs.mkdirSync(CLOUD_SKILLS_DIR, { recursive: true });
fs.mkdirSync(PLUGINS_DIR, { recursive: true });

function normalizeDocPathForKey(raw) {
  let s = String(raw || "").trim();
  s = s.replace(/#L\d+(?:-L?\d+)?$/i, "");
  if (s.startsWith("file://")) {
    try {
      s = decodeURIComponent(s.replace(/^file:\/\//i, ""));
    } catch {
      s = s.replace(/^file:\/\//i, "");
    }
  }
  s = s.replace(/\\/g, "/");
  if (/^\/[a-zA-Z]:\//.test(s)) s = s.slice(1);
  if (/^[a-zA-Z]:\//.test(s)) s = s[0].toLowerCase() + s.slice(1);
  return s;
}

function docCacheFilePath(nodeId, rawPath) {
  const norm = normalizeDocPathForKey(rawPath);
  const hash = crypto.createHash("sha1").update(`${nodeId || "any"}::${norm}`).digest("hex");
  return path.join(DOCS_DIR, `${hash}.json`);
}

function saveDocCache(nodeId, rawPath, record) {
  try {
    const file = docCacheFilePath(nodeId, rawPath);
    fs.writeFileSync(file, JSON.stringify(record, null, 2), "utf8");
  } catch (err) {
    console.warn("[relay] failed to save doc cache:", err.message);
  }
}

function readDocCache(nodeId, rawPath) {
  try {
    const file = docCacheFilePath(nodeId, rawPath);
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    }
  } catch {}
  return null;
}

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

// ---- Hindsight Cloud Memory Proxy ----
async function hindsightRequest(apiPath, options = {}) {
  const url = `${HINDSIGHT_API_URL}${apiPath}`;
  const headers = {
    Accept: "application/json",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(HINDSIGHT_API_TOKEN ? { Authorization: `Bearer ${HINDSIGHT_API_TOKEN}` } : {}),
    ...(options.headers || {}),
  };
  const resp = await fetch(url, {
    ...options,
    headers,
    signal: AbortSignal.timeout(15000),
  });
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!resp.ok) {
    const detail = (json && (json.detail || json.error || json.message)) || text || `HTTP ${resp.status}`;
    const err = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
    err.statusCode = resp.status;
    throw err;
  }
  return json;
}

function parseEntitiesField(raw) {
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  if (typeof raw === "string" && raw.trim()) {
    return raw.split(",").map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

function makeShortLabel(text, maxLen = 28) {
  const clean = String(text || "").split("|")[0].replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1) + "…";
}

async function fetchMemoryGraphData() {
  const bankEnc = encodeURIComponent(HINDSIGHT_BANK_ID);
  const [listData, graphData] = await Promise.all([
    hindsightRequest(`/v1/default/banks/${bankEnc}/memories/list?limit=2000`),
    hindsightRequest(`/v1/default/banks/${bankEnc}/graph?limit=2000`),
  ]);

  const items = Array.isArray(listData?.items) ? listData.items : [];
  const rawEdges = Array.isArray(graphData?.edges) ? graphData.edges : [];

  const nodeMap = new Map();
  const tagCounts = new Map();
  const byType = { observation: 0, world: 0, experience: 0 };
  let validCount = 0;
  let invalidatedCount = 0;

  for (const item of items) {
    const id = String(item.id || "");
    if (!id) continue;
    const factType = item.fact_type || "world";
    const state = item.state || "valid";
    const tags = Array.isArray(item.tags) ? item.tags.filter(Boolean) : [];
    const entities = parseEntitiesField(item.entities);
    const sourceMemoryIds = Array.isArray(item.source_memory_ids)
      ? item.source_memory_ids.map(String)
      : [];

    if (factType === "observation") byType.observation += 1;
    else if (factType === "experience") byType.experience += 1;
    else byType.world += 1;

    if (state === "invalidated") invalidatedCount += 1;
    else validCount += 1;

    for (const t of tags) {
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }

    nodeMap.set(id, {
      id,
      label: makeShortLabel(item.text, 26),
      text: String(item.text || ""),
      factType,
      context: item.context || "",
      date: item.date || item.mentioned_at || item.updated_at || "",
      mentionedAt: item.mentioned_at || null,
      occurredStart: item.occurred_start || null,
      occurredEnd: item.occurred_end || null,
      entities,
      tags,
      state,
      invalidationReason: item.invalidation_reason || null,
      documentId: item.document_id || null,
      sourceMemoryIds,
      degree: 0,
    });
  }

  // Merge edges: 1) derived edges from observation.source_memory_ids
  const edgeDedup = new Map();
  for (const node of nodeMap.values()) {
    for (const srcId of node.sourceMemoryIds) {
      if (!nodeMap.has(srcId) || srcId === node.id) continue;
      const key = `derived:${node.id}->${srcId}`;
      if (!edgeDedup.has(key)) {
        edgeDedup.set(key, {
          id: key,
          source: node.id,
          target: srcId,
          linkType: "derived",
          weight: 1.0,
          entityName: "",
        });
      }
    }
  }

  // 2) native graph edges from Hindsight
  for (const raw of rawEdges) {
    const d = raw?.data || raw;
    if (!d) continue;
    const source = String(d.source || "");
    const target = String(d.target || "");
    if (!source || !target || source === target) continue;
    if (!nodeMap.has(source) || !nodeMap.has(target)) continue;

    const linkType = String(d.linkType || "semantic");
    const weight = Number(d.weight ?? 0.5);
    const entityName = String(d.entityName || "");
    const directed = linkType === "caused_by" || linkType === "derived";
    const [a, b] = directed ? [source, target] : source < target ? [source, target] : [target, source];
    const key = `${linkType}:${a}<->${b}`;
    const existing = edgeDedup.get(key);
    if (!existing || weight > existing.weight) {
      edgeDedup.set(key, {
        id: key,
        source: a,
        target: b,
        linkType,
        weight,
        entityName: entityName || existing?.entityName || "",
      });
    } else if (entityName && existing.entityName && !existing.entityName.includes(entityName)) {
      existing.entityName = `${existing.entityName}, ${entityName}`;
    }
  }

  // Prune ultra-dense non-structural edges per node to keep the network legible & fast
  const allEdges = Array.from(edgeDedup.values());
  const structural = [];
  const soft = [];
  for (const e of allEdges) {
    if (e.linkType === "derived" || e.linkType === "caused_by") {
      structural.push(e);
    } else {
      soft.push(e);
    }
  }
  soft.sort((a, b) => b.weight - a.weight);

  const perNodeTypeCount = new Map();
  const MAX_PER_NODE_TYPE = { entity: 8, semantic: 6, temporal: 4 };
  const keptEdges = [...structural];

  for (const e of soft) {
    const cap = MAX_PER_NODE_TYPE[e.linkType] || 6;
    const kA = `${e.source}:${e.linkType}`;
    const kB = `${e.target}:${e.linkType}`;
    const cA = perNodeTypeCount.get(kA) || 0;
    const cB = perNodeTypeCount.get(kB) || 0;
    if (cA >= cap && cB >= cap) continue;
    perNodeTypeCount.set(kA, cA + 1);
    perNodeTypeCount.set(kB, cB + 1);
    keptEdges.push(e);
  }

  const edgeCounts = { derived: 0, caused_by: 0, entity: 0, semantic: 0, temporal: 0 };
  for (const e of keptEdges) {
    edgeCounts[e.linkType] = (edgeCounts[e.linkType] || 0) + 1;
    const nA = nodeMap.get(e.source);
    const nB = nodeMap.get(e.target);
    if (nA) nA.degree += 1;
    if (nB) nB.degree += 1;
  }

  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 24)
    .map(([tag, count]) => ({ tag, count }));

  return {
    bankId: HINDSIGHT_BANK_ID,
    fetchedAt: new Date().toISOString(),
    nodes: Array.from(nodeMap.values()),
    edges: keptEdges,
    stats: {
      total: nodeMap.size,
      valid: validCount,
      invalidated: invalidatedCount,
      byType,
      topTags,
      edgeCounts,
    },
  };
}

// ---- Cloud-Hosted Unified Skills Registry ----
const DEFAULT_SKILL_META = {
  "jimeng-drama": {
    category: "影视与短片创作",
    hint: "短剧/漫剧全流程：剧本、分镜、角色场景图与成片",
  },
  "dreamina-canvas-cli": {
    category: "影视与短片创作",
    hint: "即梦画布创作：文生图、图生图、文生视频与配音音乐",
  },
  "libtv-cli": {
    category: "影视与短片创作",
    hint: "LibTV 官方 CLI：画布、节点、模型与素材管理",
  },
  "laotang-storycraft-zh": {
    category: "影视与短片创作",
    hint: "中文故事与剧本创作：构思、扩写、续写与剧本诊断",
  },
  "导演运镜与机位构图": {
    category: "影视与短片创作",
    hint: "剧本/提示词转专业机位、运镜与竖屏 9:16 分镜方案",
  },
  "video-link-analyzer": {
    category: "影视与短片创作",
    hint: "B站/抖音/小红书/YouTube 链接拉片与竞品拆解",
  },
  "huashu-nuwa": {
    category: "思维视角与人物蒸馏",
    hint: "女娲造人：深度调研并蒸馏人物思维框架生成专属 Skill",
  },
  "elon-musk-perspective": {
    category: "思维视角与人物蒸馏",
    hint: "马斯克视角：第一性原理、成本拆解与五步算法分析",
  },
  "tim-burton-perspective": {
    category: "思维视角与人物蒸馏",
    hint: "蒂姆·波顿美学视角：强轮廓视觉意象与暗黑童话分镜顾问",
  },
  "douyin-open-cli": {
    category: "平台运营与效率工具",
    hint: "抖音开放平台 CLI：作品分析、评论查询与 AI 分身管理",
  },
  "skill-distiller": {
    category: "平台运营与效率工具",
    hint: "审查、精简与脱水重构外部或冗长的 SKILL.md 文档",
  },
  "tencent-lighthouse-expert": {
    category: "平台运营与效率工具",
    hint: "腾讯云轻量应用服务器（Lighthouse）运维与管理专家",
  },
};

const SKILL_CATEGORY_ORDER = [
  "影视与短片创作",
  "思维视角与人物蒸馏",
  "平台运营与效率工具",
  "其他云端技能",
];

function parseSkillMdMeta(filePath, fallbackName) {
  try {
    const raw = fs.readFileSync(filePath, "utf8").slice(0, 4096);
    const fmMatch = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) return { name: fallbackName, description: "" };
    const block = fmMatch[1];
    let name = fallbackName;
    const nameMatch = block.match(/^name:\s*(.+)$/m);
    if (nameMatch) name = nameMatch[1].trim().replace(/^["']|["']$/g, "");
    let description = "";
    const lines = block.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^description:\s*(.*)$/);
      if (m) {
        const parts = [];
        const first = m[1].trim();
        if (first && first !== "|" && first !== ">") parts.push(first.replace(/^["']|["']$/g, ""));
        for (let j = i + 1; j < lines.length; j++) {
          if (/^\s+/.test(lines[j])) parts.push(lines[j].trim());
          else break;
        }
        description = parts.join(" ").replace(/\s+/g, " ").trim();
        break;
      }
    }
    if (description.length > 52) {
      const cut = description.search(/[。；;!！\n]/);
      description = cut > 8 && cut <= 54 ? description.slice(0, cut) : description.slice(0, 50) + "…";
    }
    return { name: name || fallbackName, description };
  } catch {
    return { name: fallbackName, description: "" };
  }
}

function loadSkillCatalogOverrides() {
  try {
    if (fs.existsSync(CLOUD_SKILLS_CATALOG_FILE)) {
      return JSON.parse(fs.readFileSync(CLOUD_SKILLS_CATALOG_FILE, "utf8")) || {};
    }
  } catch {}
  return {};
}

function loadCloudSkills() {
  if (!fs.existsSync(CLOUD_SKILLS_DIR)) return [];
  const overrides = loadSkillCatalogOverrides();
  const entries = fs.readdirSync(CLOUD_SKILLS_DIR, { withFileTypes: true });
  const skills = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith(".") || ent.name.startsWith("@")) continue;
    const skillMd = path.join(CLOUD_SKILLS_DIR, ent.name, "SKILL.md");
    if (!fs.existsSync(skillMd)) continue;
    const parsed = parseSkillMdMeta(skillMd, ent.name);
    const preset = overrides[ent.name] || overrides[parsed.name] || DEFAULT_SKILL_META[ent.name] || DEFAULT_SKILL_META[parsed.name] || {};
    skills.push({
      id: ent.name,
      name: parsed.name || ent.name,
      category: preset.category || "其他云端技能",
      description: preset.hint || parsed.description || "云端托管自建技能",
      source: "cloud",
    });
  }
  skills.sort((a, b) => {
    const ca = SKILL_CATEGORY_ORDER.indexOf(a.category);
    const cb = SKILL_CATEGORY_ORDER.indexOf(b.category);
    const oa = ca === -1 ? 99 : ca;
    const ob = cb === -1 ? 99 : cb;
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name, "zh-CN");
  });
  return skills;
}

function resolveCloudSkillForText(userText) {
  const m = String(userText || "").trim().match(/^\/([^\s/]+)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const cmdName = m[1].trim();
  const restArgs = (m[2] || "").trim();
  const all = loadCloudSkills();
  const matched = all.find(
    (s) => s.id.toLowerCase() === cmdName.toLowerCase() || s.name.toLowerCase() === cmdName.toLowerCase()
  );
  if (!matched) return null;
  const skillDir = path.join(CLOUD_SKILLS_DIR, matched.id);
  const skillMd = path.join(skillDir, "SKILL.md");
  if (!fs.existsSync(skillMd)) return null;
  try {
    const content = fs.readFileSync(skillMd, "utf8").slice(0, 48000);
    return {
      id: matched.id,
      name: matched.name,
      category: matched.category,
      description: matched.description,
      content,
      userArgs: restArgs,
    };
  } catch {
    return null;
  }
}

// ---- Cloud-Hosted Modular Plugin System (Capabilities + Controlled UI Slots) ----
const FOCUS_PANEL_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 18px;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
    background: transparent; color: #1c1917;
  }
  @media (prefers-color-scheme: dark) {
    body { color: #f5f3ef; }
    .card { background: rgba(255,255,255,0.04) !important; border-color: rgba(255,255,255,0.09) !important; }
    textarea { background: rgba(0,0,0,0.22) !important; color: #f5f3ef !important; border-color: rgba(255,255,255,0.1) !important; }
    .muted { color: #9c968e !important; }
    button.sec { background: rgba(255,255,255,0.08) !important; color: #e7e5e4 !important; }
  }
  .card {
    border: 1px solid rgba(28,25,23,0.09); border-radius: 18px;
    background: rgba(255,255,255,0.75); padding: 16px; margin-bottom: 14px;
  }
  .title { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
  .muted { font-size: 12px; color: #78716c; }
  .timer { font-size: 42px; font-weight: 600; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; margin: 10px 0 14px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  button {
    border: 0; border-radius: 999px; padding: 7px 14px; font-size: 12.5px; font-weight: 500;
    cursor: pointer; transition: opacity .15s ease, transform .15s ease;
  }
  button:active { transform: scale(0.96); }
  button.pri { background: #c27835; color: #fff; }
  button.sec { background: rgba(28,25,23,0.07); color: #292524; }
  textarea {
    width: 100%; min-height: 180px; border-radius: 12px; border: 1px solid rgba(28,25,23,0.1);
    padding: 10px 12px; font-size: 13px; line-height: 1.65; resize: vertical; outline: none;
    background: rgba(255,255,255,0.85); color: #1c1917;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="title">专注番茄钟（UI 插件沙盒示范）</div>
    <div class="muted">由插件 muse-focus-studio 注入右侧工作栏，沙盒隔离运行，卸载即干净消失。</div>
    <div id="clock" class="timer">25:00</div>
    <div class="row">
      <button class="pri" id="toggle">开始专注</button>
      <button class="sec" id="reset">重置 25:00</button>
      <button class="sec" id="short">休息 05:00</button>
    </div>
  </div>
  <div class="card">
    <div class="title">灵感速记便签（自动本地保存）</div>
    <textarea id="note" placeholder="随时记下灵感、台词或待办，自动保存在本机..."></textarea>
    <div class="row" style="margin-top:10px">
      <button class="sec" id="sendToChat">发送到 TalkTalk 输入框</button>
    </div>
  </div>
<script>
  let left = 25 * 60, timer = null;
  const clock = document.getElementById("clock");
  const toggleBtn = document.getElementById("toggle");
  const render = () => {
    const m = String(Math.floor(left / 60)).padStart(2, "0");
    const s = String(left % 60).padStart(2, "0");
    clock.textContent = m + ":" + s;
  };
  toggleBtn.onclick = () => {
    if (timer) { clearInterval(timer); timer = null; toggleBtn.textContent = "继续专注"; return; }
    toggleBtn.textContent = "暂停";
    timer = setInterval(() => {
      if (left > 0) { left--; render(); }
      else { clearInterval(timer); timer = null; toggleBtn.textContent = "完成！再来一轮"; }
    }, 1000);
  };
  document.getElementById("reset").onclick = () => { clearInterval(timer); timer = null; left = 25 * 60; toggleBtn.textContent = "开始专注"; render(); };
  document.getElementById("short").onclick = () => { clearInterval(timer); timer = null; left = 5 * 60; toggleBtn.textContent = "开始休息"; render(); };
  const note = document.getElementById("note");
  note.value = localStorage.getItem("tt_plugin_focus_note") || "";
  note.oninput = () => localStorage.setItem("tt_plugin_focus_note", note.value);
  document.getElementById("sendToChat").onclick = () => {
    if (!note.value.trim()) return;
    window.parent.postMessage({ type: "talktalk_plugin_insert_prompt", text: note.value.trim() }, "*");
  };
  render();
</script>
</body>
</html>`;

const BUILTIN_PLUGIN_SEEDS = [
  {
    id: "creative-studio",
    manifest: {
      id: "creative-studio",
      name: "影视与短片创作包",
      version: "1.0.0",
      description: "整合即梦漫剧、即梦画布、LibTV、故事创作、导演运镜与视频拉片 6 大技能，并在输入框注入快捷创作按钮。",
      category: "能力包",
      permissionLevel: "L2",
      permissionSummary: "读写本地创作素材与调用生图/视频 CLI（扣积分或花钱前必先确认）",
      defaultEnabled: true,
      defaultScopes: ["all"],
      capabilities: {
        skills: [
          "jimeng-drama",
          "dreamina-canvas-cli",
          "libtv-cli",
          "laotang-storycraft-zh",
          "导演运镜与机位构图",
          "video-link-analyzer",
        ],
        mcpServers: [],
      },
      ui: {
        composerTools: [
          {
            id: "quick-video-analyze",
            label: "拉片拆解",
            icon: "Film",
            promptTemplate: "/video-link-analyzer 帮我拉一下这个视频并拆解它的前3秒钩子与节奏：",
          },
          {
            id: "quick-storyboard",
            label: "导演分镜",
            icon: "Clapperboard",
            promptTemplate: "/导演运镜与机位构图 帮我把这段剧情翻译成竖屏 9:16 分镜与机位方案：",
          },
        ],
      },
    },
  },
  {
    id: "thinking-advisors",
    manifest: {
      id: "thinking-advisors",
      name: "思维视角与人物蒸馏包",
      version: "1.0.0",
      description: "打包女娲造人、马斯克第一性原理视角与蒂姆·波顿暗黑美学视角，一键切入大师思维框架。",
      category: "能力包",
      permissionLevel: "L1",
      permissionSummary: "只读思维框架与深度分析（不改本地文件、不扣费）",
      defaultEnabled: true,
      defaultScopes: ["all"],
      capabilities: {
        skills: ["huashu-nuwa", "elon-musk-perspective", "tim-burton-perspective"],
        mcpServers: [],
      },
      ui: {
        composerTools: [
          {
            id: "quick-first-principles",
            label: "第一性原理",
            icon: "Orbit",
            promptTemplate: "/elon-musk-perspective 请用第一性原理和成本结构帮我拆解这个问题：",
          },
        ],
      },
    },
  },
  {
    id: "ops-efficiency",
    manifest: {
      id: "ops-efficiency",
      name: "平台运营与运维工具包",
      version: "1.0.0",
      description: "打包抖音开放平台 CLI、腾讯云轻量服务器运维专家与 Skill 脱水重构器。",
      category: "能力包",
      permissionLevel: "L3",
      permissionSummary: "涉及云主机运维与平台接口调用（变更/外发/删除操作受硬审批约束）",
      defaultEnabled: true,
      defaultScopes: ["all"],
      capabilities: {
        skills: ["douyin-open-cli", "tencent-lighthouse-expert", "skill-distiller"],
        mcpServers: [],
      },
      ui: {},
    },
  },
  {
    id: "muse-focus-studio",
    manifest: {
      id: "muse-focus-studio",
      name: "暖砂胶片皮肤 & 专注工作台",
      version: "1.0.0",
      description: "界面可编辑插槽示范插件：启用后立即热切换暖砂胶片配色，并在顶栏和右侧工作栏注入沙盒「专注番茄钟与灵感便签」。",
      category: "界面扩展",
      permissionLevel: "L1",
      permissionSummary: "仅修改 CSS 主题变量与挂载隔离沙盒右侧面板，零代码侵入主进程",
      defaultEnabled: false,
      defaultScopes: ["all"],
      capabilities: {
        skills: [],
        mcpServers: [],
      },
      ui: {
        themeTokens: {
          light: {
            "--bg-canvas": "#f9f4ec",
            "--bg-sidebar": "#f0e7da",
            "--bg-surface": "#fffdf9",
            "--bg-bubble-user": "#2c221b",
          },
          dark: {
            "--bg-canvas": "#14110f",
            "--bg-sidebar": "#1b1613",
            "--bg-surface": "#231d19",
            "--bg-bubble-user": "#f3e5d3",
            "--text-bubble-user": "#1b1613",
          },
        },
        headerActions: [
          {
            id: "open-focus-panel",
            label: "专注台",
            icon: "Timer",
            actionType: "open_panel",
            panelId: "muse-focus-studio:focus-board",
          },
        ],
        rightPanelTabs: [
          {
            id: "muse-focus-studio:focus-board",
            label: "专注台",
            icon: "Timer",
            entry: "focus.html",
          },
        ],
      },
    },
    files: {
      "focus.html": FOCUS_PANEL_HTML,
    },
  },
];

function ensureBuiltinPluginsSeeded() {
  for (const seed of BUILTIN_PLUGIN_SEEDS) {
    const dir = path.join(PLUGINS_DIR, seed.id);
    const manifestPath = path.join(dir, "plugin.json");
    if (!fs.existsSync(manifestPath)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(manifestPath, JSON.stringify(seed.manifest, null, 2), "utf8");
    }
    if (seed.files) {
      for (const [fname, content] of Object.entries(seed.files)) {
        const fpath = path.join(dir, fname);
        if (!fs.existsSync(fpath)) {
          fs.writeFileSync(fpath, content, "utf8");
        }
      }
    }
  }
}

ensureBuiltinPluginsSeeded();

function loadPluginStates() {
  try {
    if (fs.existsSync(PLUGINS_STATE_FILE)) {
      return JSON.parse(fs.readFileSync(PLUGINS_STATE_FILE, "utf8")) || {};
    }
  } catch {}
  return {};
}

function savePluginStates(stateObj) {
  const tmp = PLUGINS_STATE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(stateObj, null, 2), "utf8");
  fs.renameSync(tmp, PLUGINS_STATE_FILE);
}

function loadPlugins() {
  if (!fs.existsSync(PLUGINS_DIR)) return [];
  const states = loadPluginStates();
  const entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true });
  const list = [];

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
    const manifestPath = path.join(PLUGINS_DIR, ent.name, "plugin.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const id = String(m.id || ent.name).trim();
      const saved = states[id] || {};
      const enabled =
        typeof saved.enabled === "boolean"
          ? saved.enabled
          : m.defaultEnabled !== false;
      const scopes = Array.isArray(saved.scopes) && saved.scopes.length > 0
        ? saved.scopes
        : Array.isArray(m.defaultScopes) && m.defaultScopes.length > 0
          ? m.defaultScopes
          : ["all"];

      const ui = m.ui && typeof m.ui === "object" ? m.ui : {};
      const rightPanelTabs = Array.isArray(ui.rightPanelTabs)
        ? ui.rightPanelTabs.map((t) => ({
            ...t,
            url: t.entry
              ? `/api/plugins/${encodeURIComponent(id)}/panel/${encodeURIComponent(t.entry)}`
              : t.url || "",
          }))
        : [];

      list.push({
        id,
        name: String(m.name || id),
        version: String(m.version || "1.0.0"),
        description: String(m.description || ""),
        category: String(m.category || "能力包"),
        permissionLevel: String(m.permissionLevel || "L1"),
        permissionSummary: String(m.permissionSummary || ""),
        enabled,
        scopes,
        capabilities: {
          skills: Array.isArray(m.capabilities?.skills) ? m.capabilities.skills : [],
          mcpServers: Array.isArray(m.capabilities?.mcpServers) ? m.capabilities.mcpServers : [],
        },
        ui: {
          themeTokens: ui.themeTokens || null,
          headerActions: Array.isArray(ui.headerActions) ? ui.headerActions : [],
          composerTools: Array.isArray(ui.composerTools) ? ui.composerTools : [],
          rightPanelTabs,
        },
      });
    } catch (err) {
      console.warn("[relay] failed to parse plugin:", ent.name, err.message);
    }
  }

  list.sort((a, b) => {
    if (a.category !== b.category) return a.category === "能力包" ? -1 : 1;
    return a.name.localeCompare(b.name, "zh-CN");
  });
  return list;
}

function isPluginActiveForSession(plugin, session) {
  if (!plugin || !plugin.enabled) return false;
  const scopes = Array.isArray(plugin.scopes) ? plugin.scopes : ["all"];
  if (scopes.includes("all")) return true;
  if (!session) return false;
  if (session.kind === "workspace") return scopes.includes("workspace");
  if (session.kind === "assistant" && session.botId) {
    return scopes.includes(`assistant:${session.botId}`);
  }
  return false;
}

function isSkillAllowedByPlugins(skillId, skillName, session) {
  const plugins = loadPlugins();
  const owners = plugins.filter((p) =>
    (p.capabilities?.skills || []).some(
      (s) => s.toLowerCase() === String(skillId).toLowerCase() || s.toLowerCase() === String(skillName).toLowerCase()
    )
  );
  // If a skill isn't owned by any plugin package, allow it by default
  if (owners.length === 0) return true;
  // Otherwise at least one owning plugin must be enabled and mounted for this session
  return owners.some((p) => isPluginActiveForSession(p, session));
}

function broadcastPlugins() {
  broadcastClients({ type: "plugins_update", plugins: loadPlugins() });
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
// Clean up any stale streaming=true zombie bubbles left behind from previous crashes/restarts
let cleanedZombies = 0;
for (const [rId, arr] of Object.entries(historyByRoom)) {
  if (!Array.isArray(arr)) continue;
  for (let i = arr.length - 1; i >= 0; i--) {
    const m = arr[i];
    if (m && m.streaming) {
      cleanedZombies += 1;
      if (!String(m.text || "").trim()) {
        arr.splice(i, 1);
      } else {
        m.streaming = false;
        m.statusText = "";
      }
    }
  }
}
if (cleanedZombies > 0) {
  console.log(`[relay] cleaned ${cleanedZombies} stale streaming zombie bubble(s) on boot`);
}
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
  archived = false,
  ideConvId = null,
  ideSyncedCount = 0,
  compactedContext = null,
  createdAt = Date.now(),
  updatedAt = Date.now(),
}) {
  const prefix = kind === "assistant" ? `as_${botId || "bot"}` : "ws";
  const cleanNodeId = nodeId ? String(nodeId).trim().slice(0, 64) : null;
  const cleanProject = kind === "workspace" && project ? String(project).trim().slice(0, 64) : null;
  const cleanProjectPath = kind === "workspace" && projectPath ? String(projectPath).trim().slice(0, 512) : null;
  const obj = {
    id: id || `${prefix}_${crypto.randomBytes(5).toString("hex")}`,
    kind: kind === "assistant" ? "assistant" : "workspace",
    botId: kind === "assistant" ? botId : null,
    invokeBotId: kind === "workspace" ? invokeBotId || null : null,
    nodeId: cleanNodeId,
    project: cleanProject,
    projectPath: cleanProjectPath,
    title: String(title || "新对话").trim().slice(0, 48) || "新对话",
    customTitle: Boolean(customTitle),
    archived: Boolean(archived),
    createdAt,
    updatedAt,
  };
  if (ideConvId) {
    obj.ideConvId = String(ideConvId);
    obj.ideSyncedCount = Number(ideSyncedCount) || 0;
  }
  if (compactedContext && typeof compactedContext === "object" && compactedContext.summary) {
    obj.compactedContext = compactedContext;
  }
  return obj;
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

// ---- Session Handoff Traceability Store (for cross-session transfer & future visual management) ----
function loadHandoffs() {
  try {
    if (fs.existsSync(HANDOFFS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HANDOFFS_FILE, "utf8"));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.warn("[relay] failed to read handoffs:", err.message);
  }
  return [];
}

const handoffsList = loadHandoffs();
let handoffsSaveTimer = null;

function scheduleSaveHandoffs() {
  if (handoffsSaveTimer) return;
  handoffsSaveTimer = setTimeout(() => {
    handoffsSaveTimer = null;
    try {
      const tmp = HANDOFFS_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(handoffsList, null, 2));
      fs.renameSync(tmp, HANDOFFS_FILE);
    } catch (err) {
      console.warn("[relay] failed to save handoffs:", err.message);
    }
  }, 300);
}

function publicHandoffs(limit = 200) {
  return [...handoffsList]
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit);
}

function broadcastHandoffs() {
  broadcastClients({ type: "handoffs_update", handoffs: publicHandoffs() });
}

function sanitizeTextForHandoff(rawText) {
  let s = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!s) return "";
  // Collapse long fenced code blocks (>6 lines) so handoff never explodes token budget
  s = s.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, body) => {
    const lines = String(body || "").split("\n");
    if (lines.length <= 6 && match.length <= 320) return match;
    return `[代码块${lang ? `:${lang}` : ""}，已折叠 ${lines.length} 行]`;
  });
  // Collapse redundant blank lines
  s = s.replace(/\n{3,}/g, "\n\n").trim();
  return s;
}

function clipText(text, maxLen) {
  const s = String(text || "").trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, Math.max(0, maxLen - 1)).trimEnd() + "…";
}

function formatMessageForHandoff(m) {
  const cleaned = sanitizeTextForHandoff(m?.text);
  const atts = Array.isArray(m?.attachments) ? m.attachments : [];
  if (atts.length === 0) return cleaned;
  const names = atts.map((a) => a?.filename || "image").join(", ");
  const imgTag = `[附带 ${atts.length} 张图片: ${names}]`;
  return cleaned ? `${cleaned} ${imgTag}` : imgTag;
}

function compressSessionForHandoff(sourceSession, rawMessages, note = "") {
  const valid = (Array.isArray(rawMessages) ? rawMessages : []).filter(
    (m) =>
      m &&
      (m.role === "user" || m.role === "assistant") &&
      !m.streaming &&
      (String(m.text || "").trim().length > 0 ||
        (Array.isArray(m.attachments) && m.attachments.length > 0))
  );

  // Collect up to 4 most recent image attachments so the target assistant can inspect them directly
  const collectedAttachments = [];
  const seenAttIds = new Set();
  for (let i = valid.length - 1; i >= 0 && collectedAttachments.length < 4; i--) {
    const atts = Array.isArray(valid[i].attachments) ? valid[i].attachments : [];
    for (let j = atts.length - 1; j >= 0 && collectedAttachments.length < 4; j--) {
      const att = atts[j];
      const key = att?.id || att?.url;
      if (!key || seenAttIds.has(key)) continue;
      seenAttIds.add(key);
      collectedAttachments.unshift(att);
    }
  }

  const originalChars = valid.reduce((sum, m) => sum + formatMessageForHandoff(m).length, 0);
  const seqFrom = valid.length > 0 ? valid[0].seq || 1 : 0;
  const seqTo = valid.length > 0 ? valid[valid.length - 1].seq || valid.length : 0;

  if (valid.length === 0) {
    return {
      empty: true,
      summary: "",
      includedTurns: 0,
      originalChars: 0,
      compressedChars: 0,
      savedPercent: 0,
      attachments: [],
      seqRange: { from: 0, to: 0 },
    };
  }

  const firstUser = valid.find((m) => m.role === "user") || valid[0];
  const recentCount = Math.min(6, valid.length);
  const recentMsgs = valid.slice(-recentCount);
  const recentIds = new Set(recentMsgs.map((m) => m.id));

  // Extract high-signal decision/conclusion lines from middle messages (not in recent slice)
  const middleMsgs = valid.filter((m) => m.id !== firstUser.id && !recentIds.has(m.id));
  const signalRegex = /(结论|决定|拍板|确定|方案|规则|TODO|待办|下一步|问题|原因|搞定|完成|需要|要求|压缩|追溯|方案|偏好|核心|总结)/i;
  const keyPoints = [];
  let keyPointsBudget = 560;
  for (const m of middleMsgs) {
    if (keyPoints.length >= 6 || keyPointsBudget <= 60) break;
    const cleaned = formatMessageForHandoff(m);
    const lines = cleaned
      .split("\n")
      .map((l) => l.replace(/^[-*•\d.)\s#]+/, "").trim())
      .filter((l) => l.length >= 8 && !l.startsWith("|"));
    const picked = lines.find((l) => signalRegex.test(l)) || lines[0];
    if (!picked) continue;
    const speaker = m.role === "user" ? "老板" : m.botName || "工作台";
    const item = `- ${speaker}：${clipText(picked, 110)}`;
    if (item.length <= keyPointsBudget) {
      keyPoints.push(item);
      keyPointsBudget -= item.length;
    }
  }

  const sections = [];
  const sourceMetaParts = [
    `来源会话：${sourceSession.title || "未命名会话"}`,
    sourceSession.project ? `项目：${sourceSession.project}` : null,
    `原消息数：${valid.length} 条`,
  ].filter(Boolean);
  sections.push(`【交接概况】${sourceMetaParts.join(" · ")}`);

  if (!recentIds.has(firstUser.id)) {
    const firstClean = formatMessageForHandoff(firstUser);
    sections.push(`【起因背景】\n老板：${clipText(firstClean, 220)}`);
  }

  if (keyPoints.length > 0) {
    sections.push(`【中段关键要点（已压缩 ${middleMsgs.length} 条）】\n${keyPoints.join("\n")}`);
  }

  const recentLines = recentMsgs.map((m) => {
    const speaker = m.role === "user" ? "老板" : m.botName || "工作台";
    const cleaned = formatMessageForHandoff(m);
    const maxPerMsg = m.role === "user" ? 220 : 280;
    return `- **${speaker}**：${clipText(cleaned, maxPerMsg)}`;
  });
  sections.push(`【最近对话脉络（最近 ${recentMsgs.length} 条）】\n${recentLines.join("\n")}`);

  const cleanNote = String(note || "").trim();
  if (cleanNote) {
    sections.push(`【老板交接附言】\n${clipText(cleanNote, 300)}`);
  }

  let summary = sections.join("\n\n");
  if (summary.length > 2200) {
    summary = clipText(summary, 2200);
  }
  const compressedChars = summary.length;
  const savedPercent =
    originalChars > 0
      ? Math.max(0, Math.min(99, Math.round((1 - compressedChars / originalChars) * 100)))
      : 0;

  return {
    empty: false,
    summary,
    includedTurns: valid.length,
    originalChars,
    compressedChars,
    savedPercent,
    attachments: collectedAttachments,
    seqRange: { from: seqFrom, to: seqTo },
  };
}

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
const engineStatusByNode = {};
const activeApiControllers = new Map();
let lastAssistantUserChatAt = 0;

const providersMgr = createModelProvidersManager({ dataDir: DATA_DIR });

function hasAnyOnlineRunnerWithEngine(engineId) {
  for (const r of runners.values()) {
    if (engineStatusByNode[r.nodeId]?.[engineId]?.installed) return true;
  }
  return false;
}

function getCodexModelsFromRunners() {
  const catalog = [];
  const seen = new Set();
  for (const perNode of Object.values(engineStatusByNode)) {
    const st = perNode?.codex;
    if (!st?.installed) continue;
    for (const m of Array.isArray(st.models) ? st.models : []) {
      const slug = String(m?.slug || "").trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      catalog.push(m);
    }
  }
  return buildCodexModelsFromCatalog(catalog);
}

function getClaudeModelsFromRunners() {
  const seen = new Set();
  const list = [];
  for (const r of runners.values()) {
    const st = engineStatusByNode[r.nodeId]?.claude;
    if (!st?.installed || !st?.loggedIn) continue;
    for (const m of Array.isArray(st.models) ? st.models : []) {
      const slug = String(m?.slug || "").trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      list.push({
        id: `claude:${slug}`,
        label: m.label || `Claude ${slug} · Claude Code`,
        provider: "claude",
      });
    }
  }
  return list;
}

function getDynamicEnabledModels() {
  let baseModels = [...providersMgr.getEnabledModels()];

  // If online runners have finished probing and NONE of them has Antigravity (`agy`) installed,
  // auto-hide Antigravity models when other engines/APIs are available (true zero-coupling for non-agy users).
  const onlineRunners = Array.from(runners.values());
  const probedAgyRunners = onlineRunners.filter(
    (r) => engineStatusByNode[r.nodeId]?.antigravity !== undefined
  );
  const anyAgyInstalled = probedAgyRunners.some(
    (r) => engineStatusByNode[r.nodeId]?.antigravity?.installed
  );

  const extraModels = [];
  if (hasAnyOnlineRunnerWithEngine("codex")) {
    const dynamic = getCodexModelsFromRunners();
    const codexModels = dynamic.length ? dynamic : CODEX_CLI_MODELS;
    for (const m of codexModels) {
      extraModels.push(m);
    }
  }
  for (const m of getClaudeModelsFromRunners()) {
    extraModels.push(m);
  }

  if (probedAgyRunners.length > 0 && !anyAgyInstalled) {
    const nonAgy = baseModels.filter((m) => m.provider !== "antigravity");
    if (nonAgy.length + extraModels.length > 0) {
      baseModels = nonAgy;
    }
  }

  return [...baseModels, ...extraModels];
}

function broadcastProvidersAndModels() {
  broadcastClients({
    type: "providers_update",
    providers: providersMgr.publicProviders(),
    models: getDynamicEnabledModels(),
  });
}

function broadcastEngineStatus() {
  broadcastClients({
    type: "engine_status_update",
    engineStatusByNode,
  });
}

function broadcastProactive(proactiveState) {
  broadcastClients({
    type: "proactive_update",
    proactive: proactiveState,
  });
}

function broadcastReminders(list) {
  broadcastClients({ type: "reminders_update", reminders: list });
}

const butler = createAssistantButler({
  dataDir: DATA_DIR,
  hindsightRequest,
  hindsightBankId: HINDSIGHT_BANK_ID,
  onRemindersChanged: (list) => broadcastReminders(list),
  onReminderFired: async (rem) => {
    let targetSess = rem.sessionId ? findSession(rem.sessionId) : null;
    if (!targetSess) {
      targetSess =
        sessionsList.find((s) => s.kind === "assistant" && s.botId === rem.botId && !s.archived) ||
        sessionsList.find((s) => s.kind === "assistant" && !s.archived) ||
        null;
    }
    if (!targetSess) return;
    const bot = BOTS.find((b) => b.id === (targetSess.botId || rem.botId)) || BOTS[0];
    const repeatText =
      rem.repeat === "daily" ? "每天重复" : rem.repeat === "weekly" ? "每周重复" : "一次性提醒";
    const reminderCard = {
      reminderId: rem.id,
      title: rem.title,
      content: rem.content,
      repeatText,
      firedAt: Date.now(),
    };

    // Retrieve relevant memories from cloud Hindsight before delivering the reminder
    const recalled = await butler.recallForReminder(rem);

    // Check if an online runner is available so the assistant can deliver a processed, contextual follow-up
    const lockedNodeId = targetSess.nodeId || null;
    const onlineRunner = lockedNodeId ? runners.get(lockedNodeId) || null : pickRunner(null);

    if (onlineRunner) {
      const memBlock =
        recalled.length > 0
          ? recalled.map((line) => `- ${line}`).join("\n")
          : "- （暂无额外关联历史记忆）";
      const promptForAgent = [
        "[云端定时提醒已到点 · 主动触达模式]",
        `提醒事项：${rem.content}`,
        rem.sourceText ? `当初聊起这件事的原话：${rem.sourceText}` : "",
        `云端 Hindsight 自动检索到的相关背景：\n${memBlock}`,
        "请立刻以你的身份和自然语气主动提醒老板，并直接带上你结合背景提前处理好的内容（如行动要点、草稿、前情提要或下一步建议；若是简单生活小事如喝水，温暖简短提醒即可，别硬凑长文；涉及花钱/外发/删除只给草稿请老板拍板）。",
      ]
        .filter(Boolean)
        .join("\n");

      broadcastClients({
        type: "reminder_fired",
        reminder: rem,
        sessionId: targetSess.id,
      });

      await dispatchTurn({
        session: targetSess,
        nodeId: onlineRunner.nodeId,
        model: null,
        userText: promptForAgent,
        senderLabel: "云端定时管家",
        interrupt: false,
        reminderCard,
      });
      return;
    }

    // Fallback when no desktop/handheld runner is online: still deliver enriched reminder with recalled context
    const fallbackLines = [`⏰ 老板，到点提醒啦：${rem.content}`];
    if (rem.sourceText && rem.sourceText !== rem.content) {
      fallbackLines.push(`\n当初原话：${rem.sourceText}`);
    }
    if (recalled.length > 0) {
      fallbackLines.push(`\n相关背景记忆：\n${recalled.slice(0, 2).map((l) => `• ${l}`).join("\n")}`);
    }
    fallbackLines.push("\n（当前掌机和 Mac 均离线，先由云端为你同步背景提醒）");

    const cardMsg = appendMessage(targetSess.id, {
      id: crypto.randomUUID(),
      sessionId: targetSess.id,
      roomId: targetSess.id,
      role: "assistant",
      botId: bot ? bot.id : "edith",
      botName: bot ? bot.name : "伊迪丝",
      botAvatar: bot ? bot.avatar : "🤖",
      text: fallbackLines.join(""),
      reminderCard,
      streaming: false,
      createdAt: Date.now(),
    });
    targetSess.updatedAt = Date.now();
    scheduleSaveSessions();
    broadcastSessions();
    broadcastClients({ type: "message_new", message: cardMsg });
    broadcastClients({
      type: "reminder_fired",
      reminder: rem,
      sessionId: targetSess.id,
      message: cardMsg,
    });
  },
});

const proactiveBrain = createProactiveBrain({
  dataDir: DATA_DIR,
  getGatekeeperProvider: () => {
    const ds = providersMgr.getProviderRawConfig("deepseek");
    if (ds?.apiKey && String(ds.apiKey).trim()) {
      return { baseUrl: ds.baseUrl || "https://api.deepseek.com/v1", apiKey: ds.apiKey.trim(), model: "deepseek-flash" };
    }
    const glm = providersMgr.getProviderRawConfig("glm");
    if (glm?.apiKey && String(glm.apiKey).trim()) {
      return { baseUrl: glm.baseUrl || "https://open.bigmodel.cn/api/paas/v4", apiKey: glm.apiKey.trim(), model: "glm-4.5-flash" };
    }
    return null;
  },
  getLastUserChatAt: () => lastAssistantUserChatAt,
  onStateChanged: (st) => broadcastProactive(st),
  onProactiveTrigger: async (loop, decision) => {
    let targetSess = loop.sourceSessionId ? findSession(loop.sourceSessionId) : null;
    if (!targetSess) {
      targetSess =
        sessionsList.find((s) => s.kind === "assistant" && s.botId === (loop.botId || "edith") && !s.archived) ||
        sessionsList.find((s) => s.kind === "assistant" && !s.archived) ||
        null;
    }
    if (!targetSess) return;
    const recalled = await butler.recallForReminder({
      content: `${loop.title} ${loop.summary}`,
      sourceText: loop.sourceText || "",
    });
    const memBlock =
      recalled.length > 0
        ? recalled.map((l) => `- ${l}`).join("\n")
        : "- （暂无额外关联历史记忆）";
    const promptForAgent = [
      "[Muse 主动大脑触发 · 主动敲门跟进]",
      `未闭环事项：${loop.title}`,
      `事项背景：${loop.summary}`,
      `时间窗：${loop.timeWindow} · 触发理由（${decision.score}/10）：${decision.reason}`,
      decision.angle ? `建议切入角度与准备内容：${decision.angle}` : "",
      `云端 Hindsight 检索到的相关历史记忆：\n${memBlock}`,
      "请你以小七（伊迪丝）平时自然活泼的口吻主动敲老板：",
      "1. 像贴心私人助理一样自然顺口提起这件事（不要生硬说“系统门控触发”）；",
      "2. 直接附上你提前整理好的行动要点、草稿或下一步选项，让老板扫一眼就能拍板；",
      "3. 简短精炼，涉及花钱/外发/删除只给草稿请老板确认。",
    ]
      .filter(Boolean)
      .join("\n");

    const lockedNodeId = targetSess.nodeId || null;
    const onlineRunner = lockedNodeId ? runners.get(lockedNodeId) || null : pickRunner(null);
    const fallbackModel = !onlineRunner && providersMgr.getProviderRawConfig("deepseek")?.apiKey
      ? "deepseek:deepseek-flash"
      : null;

    if (onlineRunner || fallbackModel) {
      await dispatchTurn({
        session: targetSess,
        nodeId: onlineRunner ? onlineRunner.nodeId : null,
        model: fallbackModel,
        userText: promptForAgent,
        senderLabel: "云端主动大脑",
        interrupt: false,
        proactiveCard: {
          loopId: loop.id,
          title: loop.title,
          timeWindow: loop.timeWindow,
          score: decision.score,
        },
      });
    }
  },
});

const mobileHub = createMobileHub({
  dataDir: DATA_DIR,
  getProvider: () => {
    const ds = providersMgr.getProviderRawConfig("deepseek");
    if (ds?.apiKey && String(ds.apiKey).trim()) {
      return {
        baseUrl: ds.baseUrl || "https://api.deepseek.com/v1",
        apiKey: ds.apiKey.trim(),
        model: "deepseek-flash",
      };
    }
    const glm = providersMgr.getProviderRawConfig("glm");
    if (glm?.apiKey && String(glm.apiKey).trim()) {
      return {
        baseUrl: glm.baseUrl || "https://open.bigmodel.cn/api/paas/v4",
        apiKey: glm.apiKey.trim(),
        model: "glm-4.5-flash",
      };
    }
    return null;
  },
  getContextSnapshot: () => ({
    recentSessions: sessionsList
      .filter((s) => !s.archived)
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 10)
      .map((s) => s.title),
    openLoops: (proactiveBrain.publicState().loops || [])
      .filter((l) => l.status === "open")
      .slice(0, 8)
      .map((l) => `${l.title}（${l.timeWindow || "近期"}）`),
    reminders: (butler.publicReminders() || [])
      .filter((r) => r.status === "pending")
      .slice(0, 8)
      .map((r) => r.title || r.content),
  }),
});
const pendingFileActionRequests = new Map();
const pendingCompressRequests = new Map();
// In-memory only (never persisted to disk): nodeId -> { available, reason, message, updatedAt, accounts }
const accountsByNode = {};
const lastAutoAlignByNode = new Map();

function loadGlobalAgyAccount() {
  try {
    if (fs.existsSync(GLOBAL_AGY_ACCOUNT_FILE)) {
      const obj = JSON.parse(fs.readFileSync(GLOBAL_AGY_ACCOUNT_FILE, "utf8"));
      if (obj && typeof obj.activeEmail === "string") {
        return { activeEmail: obj.activeEmail.trim().toLowerCase(), updatedAt: Number(obj.updatedAt || 0) };
      }
    }
  } catch {}
  return { activeEmail: "", updatedAt: 0 };
}

let globalAgyAccount = loadGlobalAgyAccount();

function saveGlobalAgyAccount() {
  try {
    fs.writeFileSync(GLOBAL_AGY_ACCOUNT_FILE, JSON.stringify(globalAgyAccount, null, 2), "utf8");
  } catch (err) {
    console.warn("[relay] failed to save global agy account:", err.message);
  }
}

function alignRunnerToGlobalAgyAccount(runner, { force = false } = {}) {
  const targetEmail = String(globalAgyAccount.activeEmail || "").trim().toLowerCase();
  if (!runner || !targetEmail) return { matched: false, alreadyAligned: false };
  const state = accountsByNode[runner.nodeId];
  const list = Array.isArray(state?.accounts) ? state.accounts : [];
  const matched = list.find((a) => String(a?.email || "").trim().toLowerCase() === targetEmail);
  if (!matched) return { matched: false, alreadyAligned: false };
  if (matched.isCurrent) return { matched: true, alreadyAligned: true };

  const prevTs = lastAutoAlignByNode.get(runner.nodeId) || 0;
  if (!force && Date.now() - prevTs < 15_000) {
    return { matched: true, alreadyAligned: false, throttled: true };
  }
  lastAutoAlignByNode.set(runner.nodeId, Date.now());
  safeSend(runner.ws, {
    type: "switch_account",
    accountId: String(matched.id),
    requestId: crypto.randomUUID(),
  });
  return { matched: true, alreadyAligned: false, dispatched: true };
}

function buildStructuredCompressPrompt({ sourceTitle, sourceProject, messages, note }) {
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
  let transcript = transcriptLines.join("\n\n");
  if (transcript.length > 24000) {
    transcript = `${transcript.slice(0, 6000)}\n\n...（中段较早记录已省略，保留首尾高信号上下文）...\n\n${transcript.slice(-17000)}`;
  }
  const focusBlock = note
    ? `\n【高优保真焦点（特别附言）】\n${note}\n你必须确保与上述焦点直接相关的所有细节、决定、数字、路径和约束被完整保留，不可遗漏。\n`
    : "";
  return [
    "你是 TalkTalk 的专业上下文压缩引擎。你的任务是将下面的对话记录蒸馏为一份高密度结构化交接单，交给下一轮 AI 助理无缝接力。",
    "严格规则：",
    "1. 严禁输出任何寒暄或解释性废话，直接输出交接单正文。",
    "2. 必须使用简洁的中文 Markdown，按以下 6 个固定小节组织（无内容的小节可写「无」或省略，绝不编造）：",
    "   - **1. 任务目标**",
    "   - **2. 已完成进展**",
    "   - **3. 关键事实与上下文**",
    "   - **4. 踩坑与已修问题**",
    "   - **5. 红线与偏好约束**",
    "   - **6. 下一步待办**",
    "3. 总字数控制在 600–1600 中文字之间，保留具体文件名、参数、数字、报错原文和因果逻辑。",
    focusBlock,
    `【来源信息】会话：${sourceTitle || "未命名会话"}${sourceProject ? ` · 项目：${sourceProject}` : ""} · 共 ${Array.isArray(messages) ? messages.length : 0} 条有效消息`,
    "",
    "【原始对话记录】",
    transcript,
  ].join("\n");
}

function getCloudCompressApiConfig() {
  const ds = providersMgr.getProviderRawConfig("deepseek");
  if (ds?.apiKey && String(ds.apiKey).trim()) {
    return {
      providerName: "DeepSeek 官方云端压缩",
      baseUrl: (ds.baseUrl || "https://api.deepseek.com/v1").replace(/\/+$/, ""),
      apiKey: ds.apiKey.trim(),
      model: "deepseek-flash",
    };
  }
  const glm = providersMgr.getProviderRawConfig("glm");
  if (glm?.apiKey && String(glm.apiKey).trim()) {
    return {
      providerName: "智谱 GLM 官方云端压缩",
      baseUrl: (glm.baseUrl || "https://open.bigmodel.cn/api/paas/v4").replace(/\/+$/, ""),
      apiKey: glm.apiKey.trim(),
      model: "glm-5.3-flash",
    };
  }
  return null;
}

async function compressViaCloudOfficialApi(payload) {
  const apiCfg = getCloudCompressApiConfig();
  if (!apiCfg) {
    return { ok: false, error: "未配置云端官方 API Key（DeepSeek / GLM）" };
  }
  const t0 = Date.now();
  const prompt = buildStructuredCompressPrompt(payload);
  const resp = await fetch(`${apiCfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiCfg.apiKey}`,
    },
    body: JSON.stringify({
      model: apiCfg.model,
      temperature: 0.2,
      messages: [{ role: "user", content: prompt }],
      stream: false,
    }),
    signal: AbortSignal.timeout(55_000),
  });
  if (!resp.ok) {
    const errTxt = await resp.text().catch(() => "");
    return { ok: false, error: `云端压缩 HTTP ${resp.status}: ${errTxt.slice(0, 120)}` };
  }
  const data = await resp.json();
  const summary = String(data?.choices?.[0]?.message?.content || "").trim();
  if (summary.length < 20) {
    return { ok: false, error: "云端压缩返回内容过短" };
  }
  return {
    ok: true,
    summary,
    durationSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    via: apiCfg.providerName,
  };
}

async function compressContextUnified(runner, payload) {
  let runnerErr = "";
  if (runner) {
    try {
      const res = await requestRunnerCompress(runner, payload);
      if (res && res.ok && String(res.summary || "").trim()) {
        return res;
      }
      runnerErr = res?.error || "本机 CLI 压缩未返回结果";
    } catch (err) {
      runnerErr = err?.message || "本机 CLI 压缩失败";
    }
  }
  const cloudRes = await compressViaCloudOfficialApi(payload).catch((e) => ({
    ok: false,
    error: e?.message || "云端压缩异常",
  }));
  if (cloudRes?.ok) return cloudRes;
  return {
    ok: false,
    error: [runnerErr, cloudRes?.error].filter(Boolean).join("；") || "无可用 AI 压缩引擎",
  };
}

function requestRunnerCompress(runner, payload, timeoutMs = 68_000) {
  return new Promise((resolve, reject) => {
    const reqId = crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingCompressRequests.delete(reqId);
      reject(new Error("本机 AI 压缩超时"));
    }, timeoutMs);
    pendingCompressRequests.set(reqId, { resolve, reject, timer });
    safeSend(runner.ws, { type: "compress_context", reqId, ...payload });
  });
}

function getModelContextLimit(modelId) {
  const id = String(modelId || "").toLowerCase();
  if (id.includes("gemini")) return 1_000_000;
  if (id.includes("claude")) return 200_000;
  if (id.startsWith("deepseek") || id.startsWith("glm")) return 128_000;
  return 128_000;
}

function estimateTextTokens(text) {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
    else other++;
  }
  return Math.ceil(cjk * 0.72 + other * 0.28);
}

function estimateSessionActiveTokens(sess) {
  const msgs = getRoomMessages(sess.id);
  const since = sess.compactedContext?.compactedAt || 0;
  let used = 1800;
  if (since > 0 && sess.compactedContext?.compressedChars) {
    used += Math.ceil(sess.compactedContext.compressedChars * 0.65);
  }
  for (const m of msgs) {
    if (!m || m.streaming) continue;
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (since > 0 && (m.createdAt || 0) <= since) continue;
    used += estimateTextTokens(String(m.text || "")) + 24;
    if (Array.isArray(m.attachments) && m.attachments.length > 0) {
      used += m.attachments.length * 1024;
    }
  }
  return used;
}

const activeAutoCompactSessions = new Set();

function runSessionCompact({
  sess,
  focusNote = "",
  model = null,
  nodeId = null,
  autoTriggered = false,
  excludeMsgId = null,
  thresholdPct = 85,
}) {
  if (!sess || activeAutoCompactSessions.has(sess.id)) return;
  const since = sess.compactedContext?.compactedAt || 0;
  const priorMsgs = getRoomMessages(sess.id).filter(
    (m) => m.id !== excludeMsgId && (!since || (m.createdAt || 0) > since)
  );
  const extracted = extractValidHandoffMessages(priorMsgs);
  const effectiveBotId = sess.kind === "assistant" ? sess.botId : sess.invokeBotId || null;
  const bot = effectiveBotId ? BOTS.find((b) => b.id === effectiveBotId) || null : null;

  if (extracted.valid.length < 2 || extracted.originalChars < 300) {
    if (!autoTriggered) {
      const replyMsg = appendMessage(sess.id, {
        id: crypto.randomUUID(),
        sessionId: sess.id,
        roomId: sess.id,
        role: "assistant",
        botId: bot ? bot.id : null,
        botName: bot ? bot.name : "工作台",
        text: "当前会话上下文还很轻（不足 2 轮或 300 字），暂不需要压缩。",
        createdAt: Date.now(),
      });
      broadcastClients({ type: "message_new", message: replyMsg });
    }
    return;
  }

  const compressRunner = pickCompressRunner(nodeId || sess.nodeId || null);
  const cloudApiCfg = getCloudCompressApiConfig();
  if (!compressRunner && !cloudApiCfg) {
    if (!autoTriggered) {
      const errMsg = appendMessage(sess.id, {
        id: crypto.randomUUID(),
        sessionId: sess.id,
        roomId: sess.id,
        role: "assistant",
        botId: bot ? bot.id : null,
        botName: bot ? bot.name : "工作台",
        error: true,
        text: "⚠️ 当前没有在线的本地 CLI 引擎，也未配置云端 DeepSeek/GLM API Key，暂时无法执行 AI 结构化压缩。",
        createdAt: Date.now(),
      });
      broadcastClients({ type: "message_new", message: errMsg });
    }
    return;
  }

  activeAutoCompactSessions.add(sess.id);
  const startTs = Date.now();
  const statusMsgId = crypto.randomUUID();
  const compressActorName = compressRunner ? compressRunner.nodeName : cloudApiCfg.providerName;
  const statusMsg = appendMessage(sess.id, {
    id: statusMsgId,
    sessionId: sess.id,
    roomId: sess.id,
    role: "assistant",
    botId: bot ? bot.id : null,
    botName: bot ? bot.name : "工作台",
    text: "",
    streaming: true,
    statusText: autoTriggered
      ? `上下文已达 ${thresholdPct}% 上限，${compressActorName} 正在自动生成结构化压缩摘要...`
      : `${compressActorName} 正在用 AI 生成结构化压缩摘要（${extracted.valid.length} 条对话）...`,
    createdAt: startTs,
  });
  broadcastClients({ type: "message_new", message: statusMsg });

  (async () => {
    try {
      const res = await compressContextUnified(compressRunner, {
        sourceTitle: sess.title || "未命名会话",
        sourceProject: sess.project || null,
        messages: extracted.valid.map((m) => ({
          role: m.role,
          botName: m.botName || null,
          text: m.text || "",
          attachments: Array.isArray(m.attachments)
            ? m.attachments.map((a) => ({ filename: a.filename || "image" }))
            : [],
        })),
        note: focusNote,
        model: model || null,
      });
      const sec = Number(((Date.now() - startTs) / 1000).toFixed(1));
      if (!res || !res.ok || !String(res.summary || "").trim()) {
        throw new Error(res?.error || "AI 压缩返回为空");
      }
      const summaryText = String(res.summary).trim();
      const compressedChars = summaryText.length;
      const savedPercent =
        extracted.originalChars > 0
          ? Math.max(0, Math.min(99, Math.round((1 - compressedChars / extracted.originalChars) * 100)))
          : 0;

      const targetRunner = (sess.nodeId && runners.get(sess.nodeId)) || compressRunner;
      if (targetRunner) {
        safeSend(targetRunner.ws, {
          type: "reset_session",
          sessionId: sess.id,
          roomId: sess.id,
        });
      }

      sess.compactedContext = {
        summary: summaryText,
        compactedAt: Date.now(),
        originalChars: extracted.originalChars,
        compressedChars,
        savedPercent,
        injected: false,
      };
      sess.updatedAt = Date.now();
      scheduleSaveSessions();
      broadcastSessions();

      const heading = autoTriggered
        ? `✨ **已达 ${thresholdPct}% 上下文上限，自动压缩完成**（原 ${extracted.valid.length} 条 · ${extracted.originalChars} → ${compressedChars} 字 · 省 ${savedPercent}% · 耗时 ${sec}s）`
        : `✨ **上下文压缩完成**（原 ${extracted.valid.length} 条 · ${extracted.originalChars} → ${compressedChars} 字 · 省 ${savedPercent}% · 耗时 ${sec}s）`;
      const finalText = [
        heading,
        `底层旧对话已轻装重置，下一条消息将自动携带以下结构化摘要无缝接力：`,
        `---`,
        summaryText,
      ].join("\n\n");

      const doneMsg = appendMessage(sess.id, {
        id: statusMsgId,
        text: finalText,
        streaming: false,
        statusText: "",
        durationSec: sec,
      });
      broadcastClients({
        type: "message_done",
        sessionId: sess.id,
        roomId: sess.id,
        messageId: statusMsgId,
        text: finalText,
        durationSec: sec,
        message: doneMsg,
      });
    } catch (err) {
      const sec = Number(((Date.now() - startTs) / 1000).toFixed(1));
      const errText = `⚠️ AI 上下文压缩失败：${err.message}`;
      appendMessage(sess.id, {
        id: statusMsgId,
        text: errText,
        streaming: false,
        statusText: "",
        error: true,
        durationSec: sec,
      });
      broadcastClients({
        type: "message_error",
        sessionId: sess.id,
        roomId: sess.id,
        messageId: statusMsgId,
        error: errText,
      });
    } finally {
      activeAutoCompactSessions.delete(sess.id);
    }
  })();
}

function maybeAutoCompactSession(sess, modelId, nodeId) {
  if (!sess) return;
  const threshold = Number.isFinite(sess.autoCompactThreshold) ? sess.autoCompactThreshold : 85;
  if (threshold <= 0) return;
  const limit = getModelContextLimit(modelId);
  const used = estimateSessionActiveTokens(sess);
  const pct = (used / limit) * 100;
  if (pct >= threshold) {
    console.log(`[relay] session ${sess.id} reached ${pct.toFixed(1)}% of ${limit} tokens (>= ${threshold}%), triggering auto-compact`);
    runSessionCompact({
      sess,
      focusNote: "",
      model: modelId || null,
      nodeId: nodeId || sess.nodeId || null,
      autoTriggered: true,
      thresholdPct: threshold,
    });
  }
}

function pickCompressRunner(preferredNodeId = null) {
  if (preferredNodeId) {
    const preferred = runners.get(preferredNodeId);
    if (preferred && preferred.capabilities?.llmCompress) return preferred;
  }
  for (const r of runners.values()) {
    if (r && r.capabilities?.llmCompress) return r;
  }
  return null;
}

function extractValidHandoffMessages(rawMessages) {
  const valid = (Array.isArray(rawMessages) ? rawMessages : []).filter(
    (m) =>
      m &&
      (m.role === "user" || m.role === "assistant") &&
      !m.streaming &&
      (String(m.text || "").trim().length > 0 ||
        (Array.isArray(m.attachments) && m.attachments.length > 0))
  );
  const attachments = [];
  const seenAttIds = new Set();
  for (let i = valid.length - 1; i >= 0 && attachments.length < 4; i--) {
    const atts = Array.isArray(valid[i].attachments) ? valid[i].attachments : [];
    for (let j = atts.length - 1; j >= 0 && attachments.length < 4; j--) {
      const att = atts[j];
      const key = att?.id || att?.url;
      if (!key || seenAttIds.has(key)) continue;
      seenAttIds.add(key);
      attachments.unshift(att);
    }
  }
  const originalChars = valid.reduce((sum, m) => sum + formatMessageForHandoff(m).length, 0);
  const seqFrom = valid.length > 0 ? valid[0].seq || 1 : 0;
  const seqTo = valid.length > 0 ? valid[valid.length - 1].seq || valid.length : 0;
  return { valid, attachments, originalChars, seqRange: { from: seqFrom, to: seqTo } };
}

function buildVerbatimHandoff(sourceSession, extracted, note = "") {
  const lines = extracted.valid.map((m) => {
    const speaker = m.role === "user" ? "老板" : m.botName || "工作台";
    return `- **${speaker}**：${formatMessageForHandoff(m)}`;
  });
  const sections = [
    `【交接概况】来源会话：${sourceSession.title || "未命名会话"}${sourceSession.project ? ` · 项目：${sourceSession.project}` : ""} · 原文无损直传（${extracted.valid.length} 条）`,
    lines.join("\n"),
  ];
  if (note) {
    sections.push(`【老板交接附言】\n${note}`);
  }
  const summary = sections.join("\n\n");
  return {
    empty: false,
    summary,
    includedTurns: extracted.valid.length,
    originalChars: extracted.originalChars,
    compressedChars: summary.length,
    savedPercent: 0,
    compressionMode: "verbatim",
    attachments: extracted.attachments,
    seqRange: extracted.seqRange,
  };
}

function requestRunnerFileAction(runner, action, filePath) {
  return new Promise((resolve, reject) => {
    const reqId = crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingFileActionRequests.delete(reqId);
      reject(new Error("设备响应文件操作超时"));
    }, 10_000);
    pendingFileActionRequests.set(reqId, { resolve, reject, timer });
    safeSend(runner.ws, { type: "file_action", reqId, action, filePath });
  });
}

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
  broadcastClients({
    type: "accounts_update",
    accountsByNode,
    activeAgyEmail: globalAgyAccount.activeEmail || null,
  });
}

function safeSend(ws, payload) {
  if (!ws) return;
  if (ws.__isSocketIO) {
    if (ws.connected) ws.emit("msg", payload);
    return;
  }
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

const shortcutVoiceWaiters = new Map();

function loadShortcutVoiceStore() {
  try {
    if (fs.existsSync(SHORTCUT_VOICE_FILE)) {
      const obj = JSON.parse(fs.readFileSync(SHORTCUT_VOICE_FILE, "utf8"));
      if (obj && typeof obj === "object") return obj;
    }
  } catch {}
  return {};
}

function saveShortcutVoiceStore(store) {
  try {
    fs.writeFileSync(SHORTCUT_VOICE_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
  } catch (err) {
    console.warn("[relay] failed to save shortcut voice config:", err.message);
  }
}

function getOrCreateShortcutVoiceConfig(userId) {
  const store = loadShortcutVoiceStore();
  let cfg = store[userId];
  if (!cfg || !cfg.token) {
    cfg = {
      token: `sv_${crypto.randomBytes(16).toString("hex")}`,
      botId: cfg?.botId || "edith",
      nodeId: cfg?.nodeId || "",
      updatedAt: Date.now(),
    };
    store[userId] = cfg;
    saveShortcutVoiceStore(store);
  }
  return cfg;
}

function findUserByShortcutVoiceToken(token) {
  const clean = String(token || "").trim();
  if (!clean) return null;
  const store = loadShortcutVoiceStore();
  for (const [userId, cfg] of Object.entries(store)) {
    if (cfg && cfg.token === clean) {
      const user = users.find((u) => u.id === userId) || null;
      if (user) return { user, cfg };
    }
  }
  return null;
}

function formatReplyForSpeech(raw) {
  let s = String(raw || "").trim();
  s = s.replace(/```[\s\S]*?```/g, "（代码片段略）");
  s = s.replace(/`([^`]+)`/g, "$1");
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  s = s.replace(/^#{1,6}\s+/gm, "");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
  s = s.replace(/\*([^*]+)\*/g, "$1");
  s = s.replace(/^\s*[-*+]\s+/gm, "");
  s = s.replace(/\n{3,}/g, "\n\n").trim();
  return s;
}

function readRawBody(req, maxBytes = 64 * 1024) {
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
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function broadcastClients(payload) {
  if (payload && payload.type === "message_done" && payload.taskId && shortcutVoiceWaiters.has(payload.taskId)) {
    const waiter = shortcutVoiceWaiters.get(payload.taskId);
    shortcutVoiceWaiters.delete(payload.taskId);
    try {
      waiter({ ok: !payload.error, text: payload.text || "" });
    } catch {}
  }
  const data = JSON.stringify(payload);
  for (const ws of clients) {
    if (ws.__isSocketIO) {
      if (ws.connected) ws.emit("msg", payload);
    } else if (ws.readyState === 1) {
      ws.send(data);
    }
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

async function dispatchTurn({ session, nodeId, model, userText, userSeq = null, senderLabel = "老板", attachments = [], interrupt = false, reminderCard = null, proactiveCard = null, permissionPreset = "fast" }) {
  const lockedNodeId = session.nodeId || null;
  const sessionId = session.id;
  const effectiveBotId = session.kind === "assistant" ? session.botId : session.invokeBotId || null;
  const bot = effectiveBotId ? BOTS.find((b) => b.id === effectiveBotId) || null : null;
  const sessionKey = session.kind === "assistant" ? `${sessionId}::${bot ? bot.id : "assistant"}` : `${sessionId}::workspace`;
  const invokedAssistant = session.kind === "workspace" && Boolean(bot);
  const isAutomatedTurn = senderLabel !== "老板" || Boolean(reminderCard) || Boolean(proactiveCard);
  let effectiveModelId = model || bot?.defaultModel || "gemini-4-neon-medium";
  if (isAutomatedTurn && String(effectiveModelId).startsWith("claude:")) {
    // Gate 4 Anti-Ban Hard Lock: NEVER use a consumer Claude Pro/Max subscription for background cron/proactive tasks
    effectiveModelId = "gemini-4-neon-medium";
  }
  const isCodexModel = String(effectiveModelId).startsWith("codex:");
  const isClaudeModel = String(effectiveModelId).startsWith("claude:");

  let runner = lockedNodeId ? runners.get(lockedNodeId) || null : pickRunner(nodeId);
  if (isCodexModel && (!runner || !engineStatusByNode[runner.nodeId]?.codex?.installed)) {
    const codexRunner = Array.from(runners.values()).find(
      (r) => engineStatusByNode[r.nodeId]?.codex?.installed
    );
    if (codexRunner && !lockedNodeId) {
      runner = codexRunner;
    }
  }
  if (isClaudeModel && (!runner || !engineStatusByNode[runner.nodeId]?.claude?.installed)) {
    const claudeRunner = Array.from(runners.values()).find(
      (r) => engineStatusByNode[r.nodeId]?.claude?.installed
    );
    if (claudeRunner && !lockedNodeId) {
      runner = claudeRunner;
    }
  }

  const resolvedApi = providersMgr.resolveApiModel(effectiveModelId);
  const runnerHasOpenCode = Boolean(runner && engineStatusByNode[runner.nodeId]?.opencode?.installed);
  const routeApiViaOpenCode = Boolean(
    resolvedApi && resolvedApi.enabled && resolvedApi.apiKey && runnerHasOpenCode
  );

  // Cloud Official API path (DeepSeek / GLM):
  // - If online runner has optional OpenCode CLI installed, route to local Runner via OpenCode for full agent tools!
  // - Otherwise gracefully degrade to direct cloud API chat (works even when all local devices are offline).
  if (resolvedApi && !routeApiViaOpenCode) {
    if (!resolvedApi.enabled || !resolvedApi.apiKey) {
      const errMsg = appendMessage(sessionId, {
        id: crypto.randomUUID(),
        sessionId,
        roomId: sessionId,
        role: "system",
        text: `${resolvedApi.providerName} 尚未启用或未配置官方 API Key，请前往「设置中心 → 模型与引擎」配置。`,
        createdAt: Date.now(),
      });
      broadcastClients({ type: "message_new", message: errMsg });
      return;
    }

    const taskId = crypto.randomUUID();
    const messageId = crypto.randomUUID();
    let autoCreatedReminder = null;
    let suggestedReminder = null;
    let confirmedByReplyReminder = null;
    let recalledContext = "";
    let recalledCount = 0;

    if (session.kind === "assistant" && senderLabel === "老板") {
      lastAssistantUserChatAt = Date.now();
      if (butler.isConfirmYesText(userText)) {
        const pendingSug = butler.findLatestPendingSuggestionForSession(sessionId);
        if (pendingSug) {
          const res = butler.confirmSuggestion(pendingSug.id);
          if (res) {
            confirmedByReplyReminder = res.reminder;
            const origList = getRoomMessages(sessionId);
            const origMsg = origList.find((m) => m.id === pendingSug.messageId);
            if (origMsg?.suggestedReminder) {
              const updatedSug = {
                ...origMsg.suggestedReminder,
                status: "confirmed",
                reminderId: res.reminder.id,
              };
              appendMessage(sessionId, { id: pendingSug.messageId, suggestedReminder: updatedSug });
              broadcastClients({
                type: "message_meta_update",
                sessionId,
                messageId: pendingSug.messageId,
                suggestedReminder: updatedSug,
              });
            }
          }
        }
      }
      if (!confirmedByReplyReminder) {
        const parsedRem = butler.parseNaturalReminder(userText);
        if (parsedRem) {
          autoCreatedReminder = butler.createReminder({
            sessionId,
            botId: bot ? bot.id : session.botId || "edith",
            title: parsedRem.title,
            content: parsedRem.content,
            sourceText: parsedRem.sourceText,
            triggerAt: parsedRem.triggerAt,
            repeat: parsedRem.repeat,
            wakeAssistant: true,
            source: "chat",
          });
        } else {
          const detected = butler.detectImplicitReminder(userText);
          if (detected) {
            suggestedReminder = butler.savePendingSuggestion(
              sessionId,
              bot ? bot.id : session.botId || "edith",
              messageId,
              detected
            );
          }
        }
      }
      const injected = await butler.buildAutoInjectContext({
        session,
        userText,
        autoCreatedReminder,
        suggestedReminder,
        confirmedByReplyReminder,
      });
      recalledContext = injected.contextText || "";
      recalledCount = injected.recalledCount || 0;
    }

    const botMsg = appendMessage(sessionId, {
      id: messageId,
      sessionId,
      roomId: sessionId,
      role: "assistant",
      botId: bot ? bot.id : null,
      botName: bot ? bot.name : "工作台",
      botAvatar: bot ? bot.avatar : "💻",
      invokedAssistant,
      nodeId: "cloud-api",
      nodeName: resolvedApi.providerName,
      model: effectiveModelId,
      recalledCount: recalledCount > 0 ? recalledCount : undefined,
      reminderCard: reminderCard || undefined,
      proactiveCard: proactiveCard || undefined,
      autoReminder: (autoCreatedReminder || confirmedByReplyReminder)
        ? {
            id: (autoCreatedReminder || confirmedByReplyReminder).id,
            timeLabel: formatShanghaiTime((autoCreatedReminder || confirmedByReplyReminder).triggerAt),
            content: (autoCreatedReminder || confirmedByReplyReminder).content,
            repeat: (autoCreatedReminder || confirmedByReplyReminder).repeat,
            cancelled: false,
          }
        : undefined,
      suggestedReminder: suggestedReminder
        ? {
            id: suggestedReminder.id,
            timeLabel: suggestedReminder.timeLabel,
            content: suggestedReminder.content,
            triggerAt: suggestedReminder.triggerAt,
            repeat: suggestedReminder.repeat,
            status: "pending_confirm",
          }
        : undefined,
      text: "",
      statusText: `正在直连 ${resolvedApi.providerName}...`,
      streaming: true,
      taskId,
      createdAt: Date.now(),
    });
    broadcastClients({ type: "message_new", message: botMsg });

    const recentHistory = getRoomMessages(sessionId)
      .filter((m) => m.id !== messageId && !m.streaming && (m.role === "user" || m.role === "assistant") && m.text)
      .slice(-20);
    // Exclude the last message if it equals current userText (already passed separately)
    if (recentHistory.length > 0 && recentHistory[recentHistory.length - 1].role === "user" && recentHistory[recentHistory.length - 1].text === userText) {
      recentHistory.pop();
    }

    const systemParts = [];
    if (bot?.systemPrompt) systemParts.push(bot.systemPrompt);
    else systemParts.push("你是老板的智能助手，请全程使用简洁清晰的中文回复。");
    systemParts.push(
      "[运行模式硬约束] 你当前运行在「云端官方 API 纯对话模式」，没有本机终端、文件读写、代码修改或服务器部署等任何工具权限。若老板要求你查看/修改本地代码、执行命令或部署上线，请直白提醒老板切换到「Gemini（Antigravity 本机引擎）」执行，严禁输出任何工具调用标签（如 DSML / XML / function_call）或假装已经修改/部署完成。"
    );
    if (recalledContext) systemParts.push(recalledContext);

    const controller = new AbortController();
    activeApiControllers.set(taskId, controller);
    const startTs = Date.now();
    let accText = "";
    let accThinking = "";

    providersMgr
      .streamOfficialApiChat({
        resolved: resolvedApi,
        systemPrompt: systemParts.join("\n\n"),
        historyMessages: recentHistory,
        userText,
        signal: controller.signal,
        onThinking: (delta) => {
          accThinking += delta;
          broadcastClients({
            type: "message_thinking",
            sessionId,
            roomId: sessionId,
            messageId,
            taskId,
            delta,
            thinking: accThinking,
          });
        },
        onChunk: (delta) => {
          accText += delta;
          broadcastClients({
            type: "message_chunk",
            sessionId,
            roomId: sessionId,
            messageId,
            taskId,
            delta,
            text: accText,
          });
        },
      })
      .then(({ text, thinking }) => {
        activeApiControllers.delete(taskId);
        const durationSec = Number(((Date.now() - startTs) / 1000).toFixed(1));
        const finalText = text || accText || "（模型未返回内容）";
        appendMessage(sessionId, {
          id: messageId,
          text: finalText,
          thinking: thinking || accThinking || undefined,
          streaming: false,
          statusText: "",
          durationSec,
          error: false,
        });
        session.updatedAt = Date.now();
        scheduleSaveSessions();
        broadcastSessions();
        broadcastClients({
          type: "message_done",
          sessionId,
          roomId: sessionId,
          messageId,
          taskId,
          text: finalText,
          thinking: thinking || accThinking || undefined,
          durationSec,
          error: false,
        });
        if (session.kind === "assistant" && senderLabel === "老板" && userText) {
          butler
            .maybeSilentRetain({ session, messageId, userText, replyText: finalText })
            .then((autoMemory) => {
              if (!autoMemory) return;
              appendMessage(sessionId, { id: messageId, autoMemory });
              broadcastClients({ type: "message_meta_update", sessionId, messageId, autoMemory });
            })
            .catch(() => {});
          proactiveBrain
            .analyzeTurnForOpenLoops({ session, userText, replyText: finalText })
            .catch(() => {});
        }
      })
      .catch((err) => {
        activeApiControllers.delete(taskId);
        const durationSec = Number(((Date.now() - startTs) / 1000).toFixed(1));
        const isAbort = err?.name === "AbortError";
        const finalText = isAbort ? (accText || "（已停止生成）") : `⚠️ ${err.message || "官方 API 调用失败"}`;
        appendMessage(sessionId, {
          id: messageId,
          text: finalText,
          thinking: accThinking || undefined,
          streaming: false,
          statusText: isAbort ? "" : "执行失败",
          durationSec,
          error: !isAbort,
        });
        broadcastClients({
          type: "message_done",
          sessionId,
          roomId: sessionId,
          messageId,
          taskId,
          text: finalText,
          thinking: accThinking || undefined,
          durationSec,
          error: !isAbort,
        });
      });

    return { taskId, messageId };
  }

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

  // Assistant-only: explicit reminder OR implicit todo confirmation OR reply-confirmation + pre-turn Hindsight recall
  let autoCreatedReminder = null;
  let suggestedReminder = null;
  let confirmedByReplyReminder = null;
  let recalledContext = "";
  let recalledCount = 0;
  if (session.kind === "assistant" && senderLabel === "老板") {
    lastAssistantUserChatAt = Date.now();
    // A) Did boss just say "好/定吧/确认" to a pending reminder suggestion in this session?
    if (butler.isConfirmYesText(userText)) {
      const pendingSug = butler.findLatestPendingSuggestionForSession(sessionId);
      if (pendingSug) {
        const res = butler.confirmSuggestion(pendingSug.id);
        if (res) {
          confirmedByReplyReminder = res.reminder;
          // Update the original message's suggestedReminder badge to confirmed
          const origList = getRoomMessages(sessionId);
          const origMsg = origList.find((m) => m.id === pendingSug.messageId);
          if (origMsg?.suggestedReminder) {
            const updatedSug = {
              ...origMsg.suggestedReminder,
              status: "confirmed",
              reminderId: res.reminder.id,
            };
            appendMessage(sessionId, { id: pendingSug.messageId, suggestedReminder: updatedSug });
            broadcastClients({
              type: "message_meta_update",
              sessionId,
              messageId: pendingSug.messageId,
              suggestedReminder: updatedSug,
            });
          }
        }
      }
    }

    // B) Explicit reminder ("1分钟后提醒我喝水")
    if (!confirmedByReplyReminder) {
      const parsedRem = butler.parseNaturalReminder(userText);
      if (parsedRem) {
        autoCreatedReminder = butler.createReminder({
          sessionId,
          botId: bot ? bot.id : session.botId || "edith",
          title: parsedRem.title,
          content: parsedRem.content,
          sourceText: parsedRem.sourceText,
          triggerAt: parsedRem.triggerAt,
          repeat: parsedRem.repeat,
          wakeAssistant: true,
          source: "chat",
        });
      } else {
        // C) Implicit future todo ("明天下午要给朋友看幕间") -> ask boss first before scheduling!
        const detected = butler.detectImplicitReminder(userText);
        if (detected) {
          suggestedReminder = butler.savePendingSuggestion(
            sessionId,
            bot ? bot.id : session.botId || "edith",
            messageId,
            detected
          );
        }
      }
    }

    const injected = await butler.buildAutoInjectContext({
      session,
      userText,
      autoCreatedReminder,
      suggestedReminder,
      confirmedByReplyReminder,
    });
    recalledContext = injected.contextText || "";
    recalledCount = injected.recalledCount || 0;
  }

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
    nodeName: isCodexModel
      ? `${runner.nodeName} · Codex`
      : isClaudeModel
        ? `${runner.nodeName} · Claude Code`
        : routeApiViaOpenCode
          ? `${runner.nodeName} · OpenCode`
          : runner.nodeName,
    model: effectiveModelId,
    syncedCount: missedMessages.length,
    recalledCount: recalledCount > 0 ? recalledCount : undefined,
    reminderCard: reminderCard || undefined,
    proactiveCard: proactiveCard || undefined,
    autoReminder: (autoCreatedReminder || confirmedByReplyReminder)
      ? {
          id: (autoCreatedReminder || confirmedByReplyReminder).id,
          timeLabel: formatShanghaiTime((autoCreatedReminder || confirmedByReplyReminder).triggerAt),
          content: (autoCreatedReminder || confirmedByReplyReminder).content,
          repeat: (autoCreatedReminder || confirmedByReplyReminder).repeat,
          cancelled: false,
        }
      : undefined,
    suggestedReminder: suggestedReminder
      ? {
          id: suggestedReminder.id,
          timeLabel: suggestedReminder.timeLabel,
          content: suggestedReminder.content,
          triggerAt: suggestedReminder.triggerAt,
          repeat: suggestedReminder.repeat,
          status: "pending_confirm",
        }
      : undefined,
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
    sessionKind: session.kind,
    sessionKey,
    botId: bot ? bot.id : null,
    nodeId: runner.nodeId,
    messageId,
    replySeq: botMsg.seq,
    model: botMsg.model,
    userText: senderLabel === "老板" ? userText : "",
    textAcc: "",
  });
  runner.busyTasks.add(taskId);
  broadcastNodes();

  // Hydrate image attachments from UPLOADS_DIR so the target Runner can save locally for agy read_file
  const runnerAttachments = [];
  if (Array.isArray(attachments) && attachments.length > 0) {
    for (const att of attachments.slice(0, 4)) {
      const safeId = path.basename(String(att.id || ""));
      if (!safeId) continue;
      const diskPath = path.join(UPLOADS_DIR, safeId);
      if (diskPath.startsWith(UPLOADS_DIR) && fs.existsSync(diskPath)) {
        try {
          const buf = fs.readFileSync(diskPath);
          runnerAttachments.push({
            id: safeId,
            filename: String(att.filename || safeId),
            mime: String(att.mime || "image/png"),
            dataBase64: buf.toString("base64"),
          });
        } catch (err) {
          console.warn("[relay] failed to read attachment for runner:", safeId, err.message);
        }
      }
    }
  }

  // Hydrate cloud-hosted skill if user invoked /<cloud-skill> (respecting plugin power switch & scopes)
  const rawCloudSkill = resolveCloudSkillForText(userText);
  const cloudSkill =
    rawCloudSkill && isSkillAllowedByPlugins(rawCloudSkill.id, rawCloudSkill.name, session)
      ? rawCloudSkill
      : null;

  // Inject permission preset guidance when balanced/strict is selected
  let effectiveRecalledContext = recalledContext || "";
  if (session.compactedContext && !session.compactedContext.injected && session.compactedContext.summary) {
    const compactHeader = `[当前会话已完成 Antigravity 结构化上下文压缩，底层对话已轻装重置。请直接基于以下交接摘要无缝继续对话，不要复读摘要或重新寒暄]\n${session.compactedContext.summary}`;
    effectiveRecalledContext = effectiveRecalledContext
      ? `${compactHeader}\n\n${effectiveRecalledContext}`
      : compactHeader;
    session.compactedContext = { ...session.compactedContext, injected: true };
    scheduleSaveSessions();
  }
  if (permissionPreset === "balanced") {
    const note = "[权限策略：平衡模式] 只读与常规开发可直接执行；在执行高危命令、批量改动或影响系统状态的操作前，先简要说明并向老板确认。";
    effectiveRecalledContext = effectiveRecalledContext ? `${note}\n\n${effectiveRecalledContext}` : note;
  } else if (permissionPreset === "strict") {
    const note = "[权限策略：严格模式] 仅只读查询可直接执行；任何文件修改、删除或终端写入命令前，必须先列出变更清单并等待老板明确批准后再动手。";
    effectiveRecalledContext = effectiveRecalledContext ? `${note}\n\n${effectiveRecalledContext}` : note;
  }

  safeSend(runner.ws, {
    type: "run_task",
    taskId,
    sessionId,
    roomId: sessionId,
    sessionKind: session.kind,
    sessionKey,
    botId: bot ? bot.id : null,
    model: botMsg.model,
    engineId: isCodexModel ? "codex" : isClaudeModel ? "claude" : routeApiViaOpenCode ? "opencode" : "antigravity",
    apiProviderConfig: routeApiViaOpenCode
      ? {
          providerId: resolvedApi.providerId,
          providerName: resolvedApi.providerName,
          baseUrl: resolvedApi.baseUrl,
          apiKey: resolvedApi.apiKey,
          rawModel: resolvedApi.rawModel,
          label: resolvedApi.label,
        }
      : undefined,
    project: session.project || null,
    projectPath: session.projectPath || null,
    userText,
    recalledContext: effectiveRecalledContext || undefined,
    attachments: runnerAttachments,
    cloudSkill,
    interrupt: Boolean(interrupt),
    senderLabel,
    targetSeq: botMsg.seq,
    missedMessages,
    totalMissedCount: allValid.length,
  });

  return { taskId, messageId };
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

  if (msg.type === "cli_engine_status" && msg.engineId) {
    if (!engineStatusByNode[runner.nodeId]) engineStatusByNode[runner.nodeId] = {};
    engineStatusByNode[runner.nodeId][msg.engineId] = {
      engineId: msg.engineId,
      name: String(msg.name || msg.engineId),
      optional: msg.optional !== false,
      supportsLogin: Boolean(msg.supportsLogin),
      loggedIn: Boolean(msg.loggedIn),
      authSummary: String(msg.authSummary || ""),
      installCmd: String(msg.installCmd || ""),
      description: String(msg.description || ""),
      installed: Boolean(msg.installed),
      version: String(msg.version || ""),
      binPath: String(msg.binPath || ""),
      models: Array.isArray(msg.models) ? msg.models.slice(0, 60) : [],
      safeguard: msg.safeguard && typeof msg.safeguard === "object" ? msg.safeguard : (engineStatusByNode[runner.nodeId]?.[msg.engineId]?.safeguard || null),
      platform: runner.platform,
      nodeName: runner.nodeName,
      updating: Boolean(msg.updating),
      lastOutput: String(msg.lastOutput || ""),
      updatedAt: Date.now(),
    };
    broadcastEngineStatus();
    if (msg.engineId === "codex" || msg.engineId === "claude" || msg.engineId === "antigravity") {
      broadcastProvidersAndModels();
    }
    return;
  }

  if (msg.type === "cli_engine_action_result") {
    broadcastClients({
      type: "toast",
      level: msg.ok ? "success" : "error",
      text: msg.message || (msg.ok ? "引擎操作完成" : "引擎操作失败"),
    });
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

  if (msg.type === "file_action_result" && msg.reqId) {
    const pending = pendingFileActionRequests.get(msg.reqId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingFileActionRequests.delete(msg.reqId);
      pending.resolve(msg);
    }
    return;
  }

  if (msg.type === "runner_capabilities") {
    runner.capabilities = { ...(runner.capabilities || {}), ...(msg.capabilities || {}) };
    return;
  }

  if (msg.type === "compress_context_result" && msg.reqId) {
    const pending = pendingCompressRequests.get(msg.reqId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingCompressRequests.delete(msg.reqId);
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
    if (!globalAgyAccount.activeEmail) {
      const cur = accountsByNode[runner.nodeId].accounts.find((a) => a?.isCurrent && a?.email);
      if (cur?.email) {
        globalAgyAccount = { activeEmail: String(cur.email).trim().toLowerCase(), updatedAt: Date.now() };
        saveGlobalAgyAccount();
      }
    } else {
      alignRunnerToGlobalAgyAccount(runner, { force: false });
    }
    broadcastAccounts();
    return;
  }

  if (msg.type === "doc_snapshot") {
    const content = typeof msg.content === "string" ? msg.content : "";
    const filePath = String(msg.filePath || msg.rawHref || "").trim();
    if (!filePath || !content || content.length > 600_000) return;
    const record = {
      nodeId: runner.nodeId,
      nodeName: runner.nodeName,
      filePath,
      filename: String(msg.filename || path.basename(filePath.replace(/\\/g, "/")) || "document.md"),
      ext: String(msg.ext || path.extname(filePath).toLowerCase() || ".md"),
      content,
      cachedAt: Date.now(),
      updatedAt: Number(msg.updatedAt) || Date.now(),
    };
    saveDocCache(runner.nodeId, filePath, record);
    if (msg.rawHref && msg.rawHref !== filePath) {
      saveDocCache(runner.nodeId, msg.rawHref, record);
    }
    return;
  }

  if (msg.type === "auto_compact_done") {
    broadcastClients({
      type: "toast",
      level: "info",
      text: `✨ ${msg.actorName || "助理"} 已自动整理压缩长对话上下文（${msg.beforeMb}MB → ${msg.afterMb}MB），保持秒回状态`,
    });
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

  if (msg.type === "ide_conversations_synced") {
    if (msg.error) {
      broadcastClients({
        type: "toast",
        level: "error",
        text: `从 ${runner.nodeName} 同步 Antigravity 对话失败：${msg.error}`,
      });
      return;
    }
    const convs = Array.isArray(msg.conversations) ? msg.conversations : [];
    let created = 0;
    let updated = 0;
    for (const conv of convs) {
      if (!conv || !conv.ideConvId || !Array.isArray(conv.messages) || conv.messages.length === 0) continue;
      const ideConvId = String(conv.ideConvId).trim();
      const displayTitle = `${conv.pinned ? "📌 " : ""}${String(conv.title || ideConvId.slice(0, 8)).trim()}`.slice(0, 80);
      let sess = sessionsList.find((s) => s.ideConvId === ideConvId && s.nodeId === runner.nodeId);
      let isNew = false;
      if (!sess) {
        sess = createSessionObj({
          kind: "workspace",
          nodeId: runner.nodeId,
          project: "Antigravity 桌面同步",
          title: displayTitle,
          customTitle: true,
          updatedAt: Number(conv.updatedAt) || Date.now(),
        });
        sess.ideConvId = ideConvId;
        sess.ideSyncedCount = 0;
        sessionsList.push(sess);
        created += 1;
        isNew = true;
      } else {
        if (sess.title !== displayTitle) sess.title = displayTitle;
        if (Number(conv.updatedAt) > (sess.updatedAt || 0)) {
          sess.updatedAt = Number(conv.updatedAt);
        }
      }

      const prevCount = Number(sess.ideSyncedCount || 0);
      const msgs = conv.messages;
      let addedAny = false;
      if (msgs.length > prevCount) {
        const slice = msgs.slice(prevCount);
        for (let i = 0; i < slice.length; i++) {
          const m = slice[i];
          const idx = prevCount + i;
          const isUser = m.role === "user";
          appendMessage(sess.id, {
            id: `ide_${ideConvId.slice(0, 8)}_${idx}`,
            role: isUser ? "user" : "assistant",
            botId: isUser ? null : "workspace",
            botName: isUser ? null : "Antigravity 桌面端",
            nodeName: runner.nodeName,
            text: String(m.text || ""),
            createdAt: Number(m.createdAt) || Date.now(),
            streaming: false,
            error: false,
          });
          addedAny = true;
        }
        sess.ideSyncedCount = msgs.length;
        if (!isNew && addedAny) updated += 1;
      }

      if (isNew || addedAny) {
        broadcastClients({
          type: "session_history",
          sessionId: sess.id,
          roomId: sess.id,
          messages: historyByRoom[sess.id] || [],
        });
      }
    }

    if (created > 0 || updated > 0) {
      scheduleSaveSessions();
      broadcastSessions();
    }
    broadcastClients({
      type: "toast",
      level: "success",
      text:
        convs.length === 0
          ? `${runner.nodeName} 暂无未归档的 Antigravity 桌面对话`
          : `已从 ${runner.nodeName} 同步 Antigravity 对话：新增 ${created} 条，更新 ${updated} 条（共 ${convs.length} 条未归档）`,
    });
    return;
  }

  if (msg.type === "ide_conversations_synced") {
    if (msg.error) {
      broadcastClients({
        type: "toast",
        level: "error",
        text: `从 ${runner.nodeName} 同步 Antigravity 对话失败：${msg.error}`,
      });
      return;
    }
    const convs = Array.isArray(msg.conversations) ? msg.conversations : [];
    let created = 0;
    let updated = 0;
    for (const conv of convs) {
      if (!conv || !conv.ideConvId || !Array.isArray(conv.messages) || conv.messages.length === 0) continue;
      const ideConvId = String(conv.ideConvId).trim();
      const displayTitle = `${conv.pinned ? "📌 " : ""}${String(conv.title || ideConvId.slice(0, 8)).trim()}`.slice(0, 80);
      let sess = sessionsList.find((s) => s.ideConvId === ideConvId && s.nodeId === runner.nodeId);
      let isNew = false;
      if (!sess) {
        sess = createSessionObj({
          kind: "workspace",
          nodeId: runner.nodeId,
          project: "Antigravity 桌面同步",
          title: displayTitle,
          customTitle: true,
          updatedAt: Number(conv.updatedAt) || Date.now(),
        });
        sess.ideConvId = ideConvId;
        sess.ideSyncedCount = 0;
        sessionsList.push(sess);
        created += 1;
        isNew = true;
      } else {
        if (sess.title !== displayTitle) sess.title = displayTitle;
        if (Number(conv.updatedAt) > (sess.updatedAt || 0)) {
          sess.updatedAt = Number(conv.updatedAt);
        }
      }

      const prevCount = Number(sess.ideSyncedCount || 0);
      const msgs = conv.messages;
      let addedAny = false;
      if (msgs.length > prevCount) {
        const slice = msgs.slice(prevCount);
        for (let i = 0; i < slice.length; i++) {
          const m = slice[i];
          const idx = prevCount + i;
          const isUser = m.role === "user";
          appendMessage(sess.id, {
            id: `ide_${ideConvId.slice(0, 8)}_${idx}`,
            role: isUser ? "user" : "assistant",
            botId: isUser ? null : "workspace",
            botName: isUser ? null : "Antigravity 桌面端",
            nodeName: runner.nodeName,
            text: String(m.text || ""),
            createdAt: Number(m.createdAt) || Date.now(),
            streaming: false,
            error: false,
          });
          addedAny = true;
        }
        sess.ideSyncedCount = msgs.length;
        if (!isNew && addedAny) updated += 1;
      }

      if (isNew || addedAny) {
        broadcastClients({
          type: "session_history",
          sessionId: sess.id,
          roomId: sess.id,
          messages: historyByRoom[sess.id] || [],
        });
      }
    }

    if (created > 0 || updated > 0) {
      scheduleSaveSessions();
      broadcastSessions();
    }
    broadcastClients({
      type: "toast",
      level: "success",
      text:
        convs.length === 0
          ? `${runner.nodeName} 暂无未归档的 Antigravity 桌面对话`
          : `已从 ${runner.nodeName} 同步 Antigravity 对话：新增 ${created} 条，更新 ${updated} 条（共 ${convs.length} 条未归档）`,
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

  if (msg.type === "task_thinking") {
    const delta = String(msg.delta || "");
    if (!delta) return;
    task.thinkingAcc = ((task.thinkingAcc || "") + delta).slice(-20000);
    broadcastClients({
      type: "message_thinking",
      sessionId: task.sessionId,
      roomId: task.sessionId,
      messageId: task.messageId,
      taskId: task.taskId,
      delta,
      thinking: task.thinkingAcc,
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

  if (msg.type === "task_interrupted") {
    runner.busyTasks.delete(task.taskId);
    activeTasks.delete(task.taskId);
    broadcastNodes();

    const partialText = String(msg.text || task.textAcc || "").trim();
    if (!partialText) {
      // Silently remove empty placeholder bubble for seamless interruption
      const list = historyByRoom[task.sessionId];
      if (Array.isArray(list)) {
        const idx = list.findIndex((m) => m.id === task.messageId);
        if (idx >= 0) {
          list.splice(idx, 1);
          scheduleSaveHistory();
        }
      }
      broadcastClients({
        type: "message_remove",
        sessionId: task.sessionId,
        roomId: task.sessionId,
        messageId: task.messageId,
      });
    } else {
      const donePatch = {
        id: task.messageId,
        sessionId: task.sessionId,
        roomId: task.sessionId,
        text: partialText,
        thinking: task.thinkingAcc || undefined,
        streaming: false,
        statusText: "",
        durationSec: msg.durationSec || null,
        error: false,
      };
      appendMessage(task.sessionId, donePatch);
      broadcastClients({
        type: "message_done",
        sessionId: task.sessionId,
        roomId: task.sessionId,
        messageId: task.messageId,
        taskId: task.taskId,
        text: partialText,
        thinking: task.thinkingAcc || undefined,
        durationSec: msg.durationSec || null,
        error: false,
      });
    }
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
      thinking: task.thinkingAcc || undefined,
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
      thinking: task.thinkingAcc || undefined,
      durationSec: msg.durationSec || null,
      error: msg.type === "task_error",
    });

    // Assistant-only: silent background memory extraction (non-blocking)
    if (msg.type === "task_done" && sess && sess.kind === "assistant" && task.userText) {
      butler
        .maybeSilentRetain({
          session: sess,
          messageId: task.messageId,
          userText: task.userText,
          replyText: finalText,
        })
        .then((autoMemory) => {
          if (!autoMemory) return;
          appendMessage(task.sessionId, {
            id: task.messageId,
            autoMemory,
          });
          broadcastClients({
            type: "message_meta_update",
            sessionId: task.sessionId,
            messageId: task.messageId,
            autoMemory,
          });
        })
        .catch((err) => {
          console.warn("[butler] async retain error:", err.message);
        });
      proactiveBrain
        .analyzeTurnForOpenLoops({
          session: sess,
          userText: task.userText,
          replyText: finalText,
        })
        .catch(() => {});
    }

    if (msg.type === "task_done" && sess) {
      maybeAutoCompactSession(sess, task.model || null, task.nodeId || runner.nodeId || null);
    }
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

  if (msg.type === "sync_ide_conversations") {
    const nodeId = String(msg.nodeId || "").trim();
    const requestId = crypto.randomBytes(6).toString("hex");
    if (nodeId) {
      const target = runners.get(nodeId);
      if (!target) {
        safeSend(ws, { type: "toast", level: "error", text: "目标设备当前不在线，无法同步 Antigravity 对话" });
        return;
      }
      safeSend(target.ws, { type: "sync_ide_conversations", requestId });
      return;
    }
    let count = 0;
    for (const r of runners.values()) {
      safeSend(r.ws, { type: "sync_ide_conversations", requestId });
      count += 1;
    }
    if (count === 0) {
      safeSend(ws, { type: "toast", level: "error", text: "当前没有在线的执行设备，无法同步" });
    }
    return;
  }

  if (msg.type === "sync_ide_conversations") {
    const nodeId = String(msg.nodeId || "").trim();
    const requestId = crypto.randomBytes(6).toString("hex");
    if (nodeId) {
      const target = runners.get(nodeId);
      if (!target) {
        safeSend(ws, { type: "toast", level: "error", text: "目标设备当前不在线，无法同步 Antigravity 对话" });
        return;
      }
      safeSend(target.ws, { type: "sync_ide_conversations", requestId });
      return;
    }
    let count = 0;
    for (const r of runners.values()) {
      safeSend(r.ws, { type: "sync_ide_conversations", requestId });
      count += 1;
    }
    if (count === 0) {
      safeSend(ws, { type: "toast", level: "error", text: "当前没有在线的执行设备，无法同步" });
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

  if (msg.type === "switch_global_agy_account" && msg.email) {
    const targetEmail = String(msg.email).trim().toLowerCase();
    if (!targetEmail) return;
    globalAgyAccount = { activeEmail: targetEmail, updatedAt: Date.now() };
    saveGlobalAgyAccount();
    broadcastAccounts();

    const switchedNodes = [];
    const missingNodes = [];
    for (const runner of runners.values()) {
      const res = alignRunnerToGlobalAgyAccount(runner, { force: true });
      if (res.matched) {
        switchedNodes.push(runner.nodeName);
      } else {
        missingNodes.push(runner.nodeName);
      }
    }
    if (switchedNodes.length > 0) {
      const missingNote = missingNodes.length > 0 ? `（${missingNodes.join("、")} 暂未登录此号）` : "";
      safeSend(ws, {
        type: "toast",
        level: "success",
        text: `已全局下发切换至 ${targetEmail}：${switchedNodes.join("、")} 已同步${missingNote}`,
      });
    } else {
      safeSend(ws, {
        type: "toast",
        level: "info",
        text: `已设全局默认账号为 ${targetEmail}，设备上线后将自动同步`,
      });
    }
    return;
  }

  if (msg.type === "refresh_all_accounts") {
    for (const runner of runners.values()) {
      safeSend(runner.ws, { type: "refresh_accounts" });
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

  if (msg.type === "add_agy_account" && msg.nodeId) {
    const runner = runners.get(String(msg.nodeId));
    if (!runner) {
      safeSend(ws, { type: "toast", level: "error", text: "目标设备当前不在线，无法添加官方账号" });
      return;
    }
    safeSend(runner.ws, {
      type: "add_agy_account",
      label: typeof msg.label === "string" ? msg.label.trim().slice(0, 40) : "",
      requestId: crypto.randomUUID(),
    });
    safeSend(ws, {
      type: "toast",
      level: "info",
      text: `已在「${runner.nodeName}」发起官方 agy login，请在目标设备浏览器完成授权登录`,
    });
    return;
  }

  if (msg.type === "remove_agy_account" && msg.nodeId && msg.accountId) {
    const runner = runners.get(String(msg.nodeId));
    if (!runner) {
      safeSend(ws, { type: "toast", level: "error", text: "目标设备当前不在线，无法移除账号槽位" });
      return;
    }
    safeSend(runner.ws, {
      type: "remove_agy_account",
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

  if (msg.type === "handoff_session") {
    const sourceSess = findSession(msg.sourceSessionId);
    const targetBot = BOTS.find((b) => b.id === msg.targetBotId);
    if (!sourceSess || !targetBot) {
      safeSend(ws, { type: "toast", level: "error", text: "源会话或目标助理不存在，无法移交" });
      return;
    }

    const allSourceMsgs = getRoomMessages(sourceSess.id);
    const selectedIds = Array.isArray(msg.messageIds)
      ? msg.messageIds.map((x) => String(x || "").trim()).filter(Boolean)
      : [];
    const sourceMsgs =
      selectedIds.length > 0
        ? allSourceMsgs.filter((m) => selectedIds.includes(m.id))
        : allSourceMsgs;
    const note = String(msg.note || "").trim().slice(0, 400);
    const extracted = extractValidHandoffMessages(sourceMsgs);
    if (extracted.valid.length === 0) {
      safeSend(ws, {
        type: "toast",
        level: "error",
        text: selectedIds.length > 0 ? "选中的气泡没有可移交的内容" : "当前会话还没有可移交的对话内容",
      });
      return;
    }

    (async () => {
      let compressed = null;
      const VERBATIM_CHAR_THRESHOLD = 600;

      if (extracted.originalChars < VERBATIM_CHAR_THRESHOLD) {
        compressed = buildVerbatimHandoff(sourceSess, extracted, note);
      } else {
        const compressRunner = pickCompressRunner(msg.nodeId || sourceSess.nodeId || null);
        const cloudApiCfg = getCloudCompressApiConfig();
        if (compressRunner || cloudApiCfg) {
          safeSend(ws, {
            type: "toast",
            level: "info",
            text: `正在用 AI 生成结构化交接单（${extracted.valid.length} 条对话）...`,
          });
          try {
            const res = await compressContextUnified(compressRunner, {
              sourceTitle: sourceSess.title || "未命名会话",
              sourceProject: sourceSess.project || null,
              messages: extracted.valid.map((m) => ({
                role: m.role,
                botName: m.botName || null,
                text: m.text || "",
                attachments: Array.isArray(m.attachments)
                  ? m.attachments.map((a) => ({ filename: a.filename || "image" }))
                  : [],
              })),
              note,
              model: msg.model || null,
            });
            if (res && res.ok && String(res.summary || "").trim()) {
              const summaryText = String(res.summary).trim();
              const compressedChars = summaryText.length;
              const savedPercent =
                extracted.originalChars > 0
                  ? Math.max(0, Math.min(99, Math.round((1 - compressedChars / extracted.originalChars) * 100)))
                  : 0;
              compressed = {
                empty: false,
                summary: summaryText,
                includedTurns: extracted.valid.length,
                originalChars: extracted.originalChars,
                compressedChars,
                savedPercent,
                compressionMode: "llm",
                attachments: extracted.attachments,
                seqRange: extracted.seqRange,
              };
            }
          } catch (err) {
            console.warn("[relay] LLM handoff compression failed, falling back:", err.message);
          }
        }
        if (!compressed) {
          const fallback = compressSessionForHandoff(sourceSess, sourceMsgs, note);
          compressed = { ...fallback, compressionMode: "fallback" };
        }
      }

      const targetSessionMode = msg.targetSessionMode === "new" ? "new" : "existing";
      let targetSess = null;

      if (targetSessionMode === "existing") {
        if (msg.targetSessionId) {
          const explicit = findSession(msg.targetSessionId);
          if (explicit && explicit.kind === "assistant" && explicit.botId === targetBot.id && !explicit.archived) {
            targetSess = explicit;
          }
        }
        if (!targetSess) {
          const candidates = sessionsList
            .filter((s) => s.kind === "assistant" && s.botId === targetBot.id && !s.archived)
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
          targetSess = candidates[0] || null;
        }
      }

      if (!targetSess) {
        const preferredRunner = pickRunner(msg.nodeId || sourceSess.nodeId || null);
        targetSess = createSessionObj({
          kind: "assistant",
          botId: targetBot.id,
          nodeId: preferredRunner?.nodeId || sourceSess.nodeId || null,
          title: `移交：${sourceSess.title || "会话"}`.slice(0, 48),
          customTitle: true,
        });
        sessionsList.push(targetSess);
      }

      const handoffId = `ho_${crypto.randomBytes(5).toString("hex")}`;
      const now = Date.now();
      const sourceDev = sourceSess.nodeId ? devices.find((d) => d.nodeId === sourceSess.nodeId) : null;
      const sourceNodeName = sourceDev?.nodeName || null;

      const handoffCardData = {
        id: handoffId,
        sourceSessionId: sourceSess.id,
        sourceSessionTitle: sourceSess.title || "未命名会话",
        sourceSessionKind: sourceSess.kind,
        sourceProject: sourceSess.project || null,
        sourceNodeName,
        sourceMessageCount: compressed.includedTurns,
        originalChars: compressed.originalChars,
        compressedChars: compressed.compressedChars,
        savedPercent: compressed.savedPercent,
        compressionMode: compressed.compressionMode || "fallback",
        note,
        summary: compressed.summary,
        createdAt: now,
      };

      const cardMsg = appendMessage(targetSess.id, {
        id: crypto.randomUUID(),
        sessionId: targetSess.id,
        roomId: targetSess.id,
        role: "user",
        text: `[会话移交 #${handoffId}] 来自「${sourceSess.title || "未命名会话"}」\n\n${compressed.summary}`,
        attachments: compressed.attachments.length > 0 ? compressed.attachments : undefined,
        handoff: handoffCardData,
        createdAt: now,
      });
      broadcastClients({ type: "message_new", message: cardMsg });

      const modeLabel =
        compressed.compressionMode === "verbatim"
          ? "原文直传"
          : compressed.compressionMode === "llm"
            ? `AI 结构化压缩省 ${compressed.savedPercent}%`
            : `压缩省 ${compressed.savedPercent}%`;

      // Record traceable breadcrumb in source session as well
      const sourceTraceMsg = appendMessage(sourceSess.id, {
        id: crypto.randomUUID(),
        sessionId: sourceSess.id,
        roomId: sourceSess.id,
        role: "system",
        text: `已将本会话移交给「${targetBot.name}」（原 ${compressed.includedTurns} 条 · ${modeLabel}）`,
        handoffRef: {
          id: handoffId,
          direction: "outgoing",
          targetBotId: targetBot.id,
          targetBotName: targetBot.name,
          targetSessionId: targetSess.id,
          targetSessionTitle: targetSess.title,
          targetMessageId: cardMsg.id,
          savedPercent: compressed.savedPercent,
          createdAt: now,
        },
        createdAt: now,
      });
      broadcastClients({ type: "message_new", message: sourceTraceMsg });

      if (!targetSess.customTitle && targetSess.title === "新对话") {
        targetSess.title = `移交：${sourceSess.title || "会话"}`.slice(0, 48);
      }
      targetSess.updatedAt = now;
      sourceSess.updatedAt = now;
      scheduleSaveSessions();
      broadcastSessions();

      // Auto-trigger target assistant to acknowledge and pick up the conversation
      const handoffPrompt = [
        `[会话移交指令 · 溯源ID: ${handoffId}]`,
        `老板刚刚将会话「${sourceSess.title || "未命名会话"}」移交给你，希望在你这里继续推进这件事。`,
        compressed.compressionMode === "verbatim"
          ? `以下是原始对话上下文（共 ${compressed.includedTurns} 条，原文无损直传）：`
          : `以下是结构化交接单（原 ${compressed.includedTurns} 条对话，${modeLabel}）：`,
        `---`,
        compressed.summary,
        `---`,
        note
          ? `老板特别附言：「${note}」。请先简明确认已接手（2–4 句话概括核心现状，不要整段复读摘要），并直接回应老板的附言或给出下一步建议。`
          : `请先用 2–4 句话简明确认你已接手这件事（概括当前聊到的核心状态，不要把上面的摘要照搬复读一遍），并问问老板接下来想先推进哪一步。`,
      ].join("\n");

      const dispatchRes = dispatchTurn({
        session: targetSess,
        nodeId: msg.nodeId || targetSess.nodeId || null,
        model: msg.model || null,
        userText: handoffPrompt,
        userSeq: cardMsg.seq,
        senderLabel: "老板",
        attachments: compressed.attachments,
        interrupt: true,
      });

      const handoffRecord = {
        id: handoffId,
        sourceSessionId: sourceSess.id,
        sourceSessionTitle: sourceSess.title || "未命名会话",
        sourceSessionKind: sourceSess.kind,
        sourceNodeId: sourceSess.nodeId || null,
        sourceNodeName,
        sourceProject: sourceSess.project || null,
        sourceMessageCount: compressed.includedTurns,
        sourceSeqRange: compressed.seqRange,
        targetBotId: targetBot.id,
        targetBotName: targetBot.name,
        targetSessionId: targetSess.id,
        targetSessionTitle: targetSess.title,
        targetSessionMode,
        targetMessageId: cardMsg.id,
        targetReplyMessageId: dispatchRes?.messageId || null,
        compression: {
          strategy:
            compressed.compressionMode === "llm"
              ? "llm_antigravity_structured"
              : compressed.compressionMode === "verbatim"
                ? "verbatim_passthrough"
                : "deterministic_fallback",
          originalChars: compressed.originalChars,
          compressedChars: compressed.compressedChars,
          savedPercent: compressed.savedPercent,
          includedTurns: compressed.includedTurns,
        },
        note,
        summary: compressed.summary,
        createdAt: now,
        createdBy: user?.username || "owner",
      };

      handoffsList.push(handoffRecord);
      if (handoffsList.length > 500) handoffsList.splice(0, handoffsList.length - 500);
      scheduleSaveHandoffs();
      broadcastHandoffs();

      safeSend(ws, {
        type: "handoff_created",
        handoff: handoffRecord,
        targetSession: targetSess,
      });
      safeSend(ws, {
        type: "toast",
        level: "success",
        text: `已移交给「${targetBot.name}」（${modeLabel}）`,
      });
    })();
    return;
  }

  if (msg.type === "archive_session") {
    const sess = findSession(msg.sessionId);
    if (!sess) return;
    sess.archived = Boolean(msg.archived);
    sess.updatedAt = Date.now();
    scheduleSaveSessions();
    broadcastSessions();
    safeSend(ws, {
      type: "toast",
      level: "info",
      text: sess.archived ? `已归档「${sess.title}」` : `已恢复「${sess.title}」`,
    });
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

    scheduleSaveSessions();
    broadcastClients({ type: "session_deleted", sessionId: removed.id });
    broadcastSessions();
    return;
  }

  if (msg.type === "send_message") {
    const targetId = msg.sessionId || msg.roomId;
    let sess = targetId ? findSession(targetId) : null;
    const text = String(msg.text || "").trim();
    const rawAttachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    const attachments = rawAttachments
      .slice(0, 4)
      .map((a) => {
        const safeId = path.basename(String(a?.id || ""));
        if (!safeId) return null;
        return {
          id: safeId,
          filename: String(a?.filename || safeId).slice(0, 120),
          mime: String(a?.mime || "image/png").slice(0, 64),
          url: `/api/upload/${encodeURIComponent(safeId)}`,
        };
      })
      .filter(Boolean);
    if (!text && attachments.length === 0) return;

    // Lazy session creation: atomically materialize a draft session on its first real message
    if (!sess && msg.draftSession && typeof msg.draftSession === "object") {
      const draft = msg.draftSession;
      const kind = draft.kind === "assistant" ? "assistant" : "workspace";
      let botId = null;
      if (kind === "assistant") {
        const bot = BOTS.find((b) => b.id === draft.botId);
        if (!bot) return;
        botId = bot.id;
      }
      const invokeBotId =
        kind === "workspace" && draft.invokeBotId && BOTS.some((b) => b.id === draft.invokeBotId)
          ? draft.invokeBotId
          : null;
      const nodeId = draft.nodeId
        ? String(draft.nodeId).trim().slice(0, 64)
        : msg.nodeId
          ? String(msg.nodeId).trim().slice(0, 64)
          : null;
      const project =
        kind === "workspace" && draft.project ? String(draft.project).trim().slice(0, 64) : null;
      let projectPath =
        kind === "workspace" && draft.projectPath
          ? String(draft.projectPath).trim().slice(0, 512)
          : null;
      if (kind === "workspace" && nodeId && project && !projectPath) {
        const found = (projectsByNode[nodeId] || []).find((p) => p.name === project);
        if (found?.path) projectPath = found.path;
      }
      sess = createSessionObj({
        kind,
        botId,
        invokeBotId,
        nodeId,
        project,
        projectPath,
        title: text ? makeTitleFromText(text) : "图片对话",
        customTitle: false,
      });
      sessionsList.push(sess);
      scheduleSaveSessions();
      broadcastSessions();
      safeSend(ws, { type: "session_created", session: sess });
    }

    if (!sess) return;

    if (sess.kind === "workspace" && Object.prototype.hasOwnProperty.call(msg, "invokeBotId")) {
      sess.invokeBotId = msg.invokeBotId && BOTS.some((b) => b.id === msg.invokeBotId) ? msg.invokeBotId : null;
    }

    const hadMessages = getRoomMessages(sess.id).some((m) => m.role === "user");
    if (!sess.customTitle && !hadMessages) {
      sess.title = text ? makeTitleFromText(text) : "图片对话";
    }
    sess.updatedAt = Date.now();
    scheduleSaveSessions();
    broadcastSessions();

    if (typeof msg.autoCompactThreshold === "number" && Number.isFinite(msg.autoCompactThreshold)) {
      sess.autoCompactThreshold = Math.max(0, Math.min(95, Math.round(msg.autoCompactThreshold)));
    }

    const userMsg = appendMessage(sess.id, {
      id: crypto.randomUUID(),
      sessionId: sess.id,
      roomId: sess.id,
      role: "user",
      text,
      attachments: attachments.length > 0 ? attachments : undefined,
      createdAt: Date.now(),
    });
    broadcastClients({ type: "message_new", message: userMsg });

    // Unified /compact command: runs the exact same Antigravity-style LLM structured compression as handoff
    const compactMatch = attachments.length === 0 ? text.match(/^\/compact(?:\s+([\s\S]+))?$/i) : null;
    if (compactMatch) {
      const focusNote = String(compactMatch[1] || "").trim().slice(0, 400);
      runSessionCompact({
        sess,
        focusNote,
        model: msg.model || null,
        nodeId: msg.nodeId || sess.nodeId || null,
        autoTriggered: false,
        excludeMsgId: userMsg.id,
      });
      return;
    }

    // Assistant mode defaults to seamless interrupt (personal agent feel);
    // Workspace mode only interrupts when explicitly requested (e.g. clicking "Send Now" on queued message)
    const shouldInterrupt = sess.kind === "assistant" ? true : Boolean(msg.interrupt);

    dispatchTurn({
      session: sess,
      nodeId: msg.nodeId || null,
      model: msg.model || null,
      userText: text || "请查看我发送的图片并回复。",
      userSeq: userMsg.seq,
      senderLabel: "老板",
      attachments,
      interrupt: shouldInterrupt,
      permissionPreset: typeof msg.permissionPreset === "string" ? msg.permissionPreset : "fast",
    });
    return;
  }

  if (msg.type === "cancel_task") {
    const apiCtrl = activeApiControllers.get(msg.taskId);
    if (apiCtrl) {
      apiCtrl.abort();
      activeApiControllers.delete(msg.taskId);
      return;
    }
    const task = activeTasks.get(msg.taskId);
    if (!task) return;
    const runner = runners.get(task.nodeId);
    if (runner) safeSend(runner.ws, { type: "cancel_task", taskId: task.taskId });
    return;
  }

  if (msg.type === "set_proactive_enabled") {
    proactiveBrain.setEnabled(Boolean(msg.enabled));
    safeSend(ws, {
      type: "toast",
      level: "info",
      text: msg.enabled ? "Muse 主动大脑已开启（每 30 分钟作息护栏巡检）" : "Muse 主动大脑已暂停",
    });
    return;
  }

  if (msg.type === "run_proactive_sweep") {
    safeSend(ws, { type: "toast", level: "info", text: "正在运行主动大脑巡检评估..." });
    proactiveBrain.runProactiveSweep({ manual: true }).then((res) => {
      safeSend(ws, {
        type: "toast",
        level: res.triggered ? "success" : "info",
        text: res.reason || (res.triggered ? "已触发主动跟进" : "当前暂无需打扰"),
      });
    });
    return;
  }

  if (msg.type === "complete_open_loop" && msg.loopId) {
    const done = proactiveBrain.updateLoopStatus(String(msg.loopId), "done", "老板手动标记已完成");
    if (done) safeSend(ws, { type: "toast", level: "success", text: `已闭环：${done.title}` });
    return;
  }

  if (msg.type === "dismiss_open_loop" && msg.loopId) {
    const dis = proactiveBrain.updateLoopStatus(String(msg.loopId), "dismissed", "老板选择不再跟进");
    if (dis) safeSend(ws, { type: "toast", level: "info", text: `已忽略：${dis.title}` });
    return;
  }

  if (msg.type === "delete_open_loop" && msg.loopId) {
    proactiveBrain.deleteLoop(String(msg.loopId));
    return;
  }

  if (msg.type === "update_model_provider" && msg.providerId) {
    const res = providersMgr.updateProvider(String(msg.providerId), {
      enabled: msg.enabled,
      apiKey: msg.apiKey,
      baseUrl: msg.baseUrl,
    });
    if (!res.ok) {
      safeSend(ws, { type: "toast", level: "error", text: res.error || "保存失败" });
      return;
    }
    broadcastProvidersAndModels();
    safeSend(ws, { type: "toast", level: "success", text: "模型渠道配置已安全保存" });
    return;
  }

  if (msg.type === "test_model_provider" && msg.providerId) {
    const pid = String(msg.providerId);
    providersMgr.testProvider(pid).then((res) => {
      safeSend(ws, {
        type: "provider_test_result",
        providerId: pid,
        ok: res.ok,
        latencyMs: res.latencyMs || null,
        error: res.error || "",
      });
      safeSend(ws, {
        type: "toast",
        level: res.ok ? "success" : "error",
        text: res.ok
          ? `连接成功（${res.model} · ${res.latencyMs}ms）`
          : `连接测试失败：${res.error}`,
      });
    });
    return;
  }

  if (msg.type === "check_cli_engine") {
    const targetNodeId = String(msg.nodeId || "").trim();
    const engineId = String(msg.engineId || "antigravity");
    if (targetNodeId && runners.has(targetNodeId)) {
      safeSend(runners.get(targetNodeId).ws, { type: "check_cli_engine", engineId });
    } else {
      for (const r of runners.values()) {
        safeSend(r.ws, { type: "check_cli_engine", engineId });
      }
    }
    return;
  }

  if (msg.type === "update_cli_engine") {
    const targetNodeId = String(msg.nodeId || "").trim();
    const engineId = String(msg.engineId || "antigravity");
    const targetRunner = targetNodeId ? runners.get(targetNodeId) : pickRunner(null);
    if (!targetRunner) {
      safeSend(ws, { type: "toast", level: "error", text: "当前没有在线的执行设备，无法静默更新引擎" });
      return;
    }
    if (!engineStatusByNode[targetRunner.nodeId]) engineStatusByNode[targetRunner.nodeId] = {};
    engineStatusByNode[targetRunner.nodeId][engineId] = {
      ...(engineStatusByNode[targetRunner.nodeId][engineId] || { engineId }),
      updating: true,
      lastOutput: `正在后台静默检查并安装/更新 ${engineId}...`,
      updatedAt: Date.now(),
    };
    broadcastEngineStatus();
    safeSend(targetRunner.ws, { type: "update_cli_engine", engineId });
    return;
  }

  if (msg.type === "uninstall_cli_engine") {
    const targetNodeId = String(msg.nodeId || "").trim();
    const engineId = String(msg.engineId || "").trim();
    const targetRunner = targetNodeId ? runners.get(targetNodeId) : pickRunner(null);
    if (!targetRunner || !engineId) {
      safeSend(ws, { type: "toast", level: "error", text: "当前没有在线的执行设备，无法卸载引擎" });
      return;
    }
    if (!engineStatusByNode[targetRunner.nodeId]) engineStatusByNode[targetRunner.nodeId] = {};
    engineStatusByNode[targetRunner.nodeId][engineId] = {
      ...(engineStatusByNode[targetRunner.nodeId][engineId] || { engineId }),
      updating: true,
      lastOutput: `正在后台静默卸载 ${engineId}...`,
      updatedAt: Date.now(),
    };
    broadcastEngineStatus();
    safeSend(targetRunner.ws, { type: "uninstall_cli_engine", engineId });
    return;
  }

  if (msg.type === "login_cli_engine") {
    const targetNodeId = String(msg.nodeId || "").trim();
    const engineId = String(msg.engineId || "").trim();
    const targetRunner = targetNodeId ? runners.get(targetNodeId) : pickRunner(null);
    if (!targetRunner || !engineId) {
      safeSend(ws, { type: "toast", level: "error", text: "当前没有在线的执行设备，无法发起登录" });
      return;
    }
    if (!engineStatusByNode[targetRunner.nodeId]) engineStatusByNode[targetRunner.nodeId] = {};
    engineStatusByNode[targetRunner.nodeId][engineId] = {
      ...(engineStatusByNode[targetRunner.nodeId][engineId] || { engineId }),
      updating: true,
      lastOutput: `正在打开浏览器进行 ${engineId} 登录授权...`,
      updatedAt: Date.now(),
    };
    broadcastEngineStatus();
    safeSend(targetRunner.ws, { type: "login_cli_engine", engineId });
    return;
  }

  if (msg.type === "configure_claude_safeguard") {
    const targetNodeId = String(msg.nodeId || "").trim();
    const targetRunner = targetNodeId ? runners.get(targetNodeId) : pickRunner(null);
    if (!targetRunner) {
      safeSend(ws, { type: "toast", level: "error", text: "当前没有在线的执行设备，无法配置防封护盾" });
      return;
    }
    safeSend(targetRunner.ws, {
      type: "configure_claude_safeguard",
      dedicatedProxy: typeof msg.dedicatedProxy === "string" ? msg.dedicatedProxy : undefined,
      resetRegionLock: Boolean(msg.resetRegionLock),
    });
    return;
  }

  if (msg.type === "undo_auto_memory") {
    const sessionId = String(msg.sessionId || "").trim();
    const messageId = String(msg.messageId || "").trim();
    const documentId = String(msg.documentId || "").trim();
    if (!sessionId || !messageId || !documentId) return;
    butler
      .undoAutoMemory(documentId)
      .then((res) => {
        if (!res.ok) {
          safeSend(ws, { type: "toast", level: "error", text: `撤销记忆失败：${res.error || "未知错误"}` });
          return;
        }
        const list = getRoomMessages(sessionId);
        const existing = list.find((m) => m.id === messageId);
        const updatedAutoMemory = existing?.autoMemory
          ? { ...existing.autoMemory, undone: true }
          : { id: "", documentId, category: "已撤销", summary: "", tags: [], createdAt: Date.now(), undone: true };
        appendMessage(sessionId, { id: messageId, autoMemory: updatedAutoMemory });
        broadcastClients({
          type: "message_meta_update",
          sessionId,
          messageId,
          autoMemory: updatedAutoMemory,
        });
        safeSend(ws, { type: "toast", level: "success", text: "已从云端记忆库撤销该条自动记忆" });
      })
      .catch((err) => {
        safeSend(ws, { type: "toast", level: "error", text: `撤销记忆失败：${err.message}` });
      });
    return;
  }

  if (msg.type === "create_reminder") {
    const triggerAt = Number(msg.triggerAt);
    const content = String(msg.content || msg.title || "").trim();
    if (!content || !Number.isFinite(triggerAt) || triggerAt <= Date.now() - 60000) {
      safeSend(ws, { type: "toast", level: "error", text: "请填写有效的提醒内容和未来时间" });
      return;
    }
    const created = butler.createReminder({
      sessionId: msg.sessionId || "",
      botId: msg.botId || "edith",
      title: msg.title || content.slice(0, 32),
      content,
      triggerAt,
      repeat: msg.repeat || "none",
      wakeAssistant: Boolean(msg.wakeAssistant),
      source: "manual",
    });
    safeSend(ws, {
      type: "toast",
      level: "success",
      text: `已设好云端提醒（${formatShanghaiTime(created.triggerAt)}）`,
    });
    return;
  }

  if (msg.type === "confirm_suggested_reminder" && msg.suggestionId) {
    const res = butler.confirmSuggestion(String(msg.suggestionId));
    if (!res) {
      safeSend(ws, { type: "toast", level: "info", text: "该提醒建议已处理或已过期" });
      return;
    }
    const sid = String(msg.sessionId || res.suggestion.sessionId || "");
    const mid = String(msg.messageId || res.suggestion.messageId || "");
    if (sid && mid) {
      const list = getRoomMessages(sid);
      const existing = list.find((m) => m.id === mid);
      const updatedSug = existing?.suggestedReminder
        ? { ...existing.suggestedReminder, status: "confirmed", reminderId: res.reminder.id }
        : {
            id: res.suggestion.id,
            timeLabel: formatShanghaiTime(res.reminder.triggerAt),
            content: res.reminder.content,
            triggerAt: res.reminder.triggerAt,
            repeat: res.reminder.repeat,
            status: "confirmed",
            reminderId: res.reminder.id,
          };
      appendMessage(sid, { id: mid, suggestedReminder: updatedSug });
      broadcastClients({
        type: "message_meta_update",
        sessionId: sid,
        messageId: mid,
        suggestedReminder: updatedSug,
      });
    }
    safeSend(ws, {
      type: "toast",
      level: "success",
      text: `已定好提醒（${formatShanghaiTime(res.reminder.triggerAt)}），到点我会整理好内容来找你`,
    });
    return;
  }

  if (msg.type === "dismiss_suggested_reminder" && msg.suggestionId) {
    const sug = butler.dismissSuggestion(String(msg.suggestionId));
    const sid = String(msg.sessionId || sug?.sessionId || "");
    const mid = String(msg.messageId || sug?.messageId || "");
    if (sid && mid) {
      const list = getRoomMessages(sid);
      const existing = list.find((m) => m.id === mid);
      if (existing?.suggestedReminder) {
        const updatedSug = { ...existing.suggestedReminder, status: "dismissed" };
        appendMessage(sid, { id: mid, suggestedReminder: updatedSug });
        broadcastClients({
          type: "message_meta_update",
          sessionId: sid,
          messageId: mid,
          suggestedReminder: updatedSug,
        });
      }
    }
    return;
  }

  if (msg.type === "complete_reminder" && msg.reminderId) {
    const done = butler.completeReminder(String(msg.reminderId));
    if (done) {
      safeSend(ws, { type: "toast", level: "success", text: `已完成提醒：${done.title}` });
    }
    return;
  }

  if (msg.type === "reopen_reminder" && msg.reminderId) {
    const reopened = butler.reopenReminder(String(msg.reminderId), msg.triggerAt);
    if (reopened) {
      safeSend(ws, {
        type: "toast",
        level: "success",
        text: `已重新安排提醒（${formatShanghaiTime(reopened.triggerAt)}）`,
      });
    }
    return;
  }

  if (msg.type === "cancel_reminder" && msg.reminderId) {
    const cancelled = butler.cancelReminder(String(msg.reminderId));
    if (cancelled && msg.sessionId && msg.messageId) {
      const list = getRoomMessages(String(msg.sessionId));
      const existing = list.find((m) => m.id === String(msg.messageId));
      if (existing?.autoReminder) {
        const updatedRem = { ...existing.autoReminder, cancelled: true };
        appendMessage(String(msg.sessionId), { id: String(msg.messageId), autoReminder: updatedRem });
        broadcastClients({
          type: "message_meta_update",
          sessionId: String(msg.sessionId),
          messageId: String(msg.messageId),
          autoReminder: updatedRem,
        });
      }
    }
    safeSend(ws, { type: "toast", level: "info", text: "已取消该条云端提醒" });
    return;
  }

  if (msg.type === "delete_reminder" && msg.reminderId) {
    butler.deleteReminder(String(msg.reminderId));
    safeSend(ws, { type: "toast", level: "info", text: "已删除该条提醒记录" });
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

  // ---- Authenticated Cloud-Cached Document Viewer API ----
  if (relPath === "/api/doc" && req.method === "GET") {
    const queryToken = parsed.searchParams.get("token") || "";
    const user = getBearerUser(req) || verifySessionToken(queryToken);
    if (!user) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }

    const nodeId = parsed.searchParams.get("nodeId") || "";
    const rawPath = (parsed.searchParams.get("path") || "").replace(/#L\d+(?:-L?\d+)?$/i, "");
    const forceRefresh = parsed.searchParams.get("refresh") === "1";
    if (!rawPath) {
      sendJson(res, 400, { ok: false, error: "缺少文件路径" });
      return;
    }

    const cached = !forceRefresh ? readDocCache(nodeId, rawPath) : null;
    if (cached && typeof cached.content === "string") {
      sendJson(res, 200, {
        ok: true,
        source: "cloud_cache",
        filename: cached.filename,
        ext: cached.ext,
        filePath: cached.filePath,
        nodeName: cached.nodeName || "",
        content: cached.content,
        cachedAt: cached.cachedAt,
      });
      return;
    }

    // Try live fetch from target runner (or any online runner if nodeId omitted)
    const runner = (nodeId && runners.get(nodeId)) || (!nodeId ? Array.from(runners.values())[0] : null);
    if (!runner) {
      const fallbackCache = readDocCache(nodeId, rawPath);
      if (fallbackCache && typeof fallbackCache.content === "string") {
        sendJson(res, 200, {
          ok: true,
          source: "cloud_cache",
          filename: fallbackCache.filename,
          ext: fallbackCache.ext,
          filePath: fallbackCache.filePath,
          nodeName: fallbackCache.nodeName || "",
          content: fallbackCache.content,
          cachedAt: fallbackCache.cachedAt,
        });
        return;
      }
      sendJson(res, 503, { ok: false, error: "该文档尚未缓存到云端，且来源设备当前不在线" });
      return;
    }

    try {
      const chunk = await requestRunnerMediaChunk(runner, rawPath, 0, 512 * 1024 - 1);
      if (!chunk.ok) {
        sendJson(res, chunk.status || 404, { ok: false, error: chunk.error || "无法读取该文档" });
        return;
      }
      const content = Buffer.from(chunk.dataBase64 || "", "base64").toString("utf8");
      const norm = normalizeDocPathForKey(rawPath);
      const filename = path.basename(norm) || "document.md";
      const ext = path.extname(filename).toLowerCase() || ".txt";
      const record = {
        nodeId: runner.nodeId,
        nodeName: runner.nodeName,
        filePath: rawPath,
        filename,
        ext,
        content,
        cachedAt: Date.now(),
        updatedAt: Date.now(),
      };
      saveDocCache(runner.nodeId, rawPath, record);
      if (nodeId && nodeId !== runner.nodeId) saveDocCache(nodeId, rawPath, record);
      sendJson(res, 200, {
        ok: true,
        source: "live",
        filename,
        ext,
        filePath: rawPath,
        nodeName: runner.nodeName,
        content,
        cachedAt: record.cachedAt,
      });
    } catch (err) {
      sendJson(res, 504, { ok: false, error: err.message || "读取文档超时" });
    }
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

  // ---- Authenticated Speech-to-Text API (GLM Official ASR -> Cloud Free faster-whisper fallback) ----
  if (relPath === "/api/stt" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req, 15 * 1024 * 1024);
      const rawB64 = String(body.dataBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
      if (!rawB64) {
        sendJson(res, 400, { error: "录音内容为空" });
        return;
      }
      const wavBuf = Buffer.from(rawB64, "base64");
      if (!wavBuf.length || wavBuf.length > 12 * 1024 * 1024) {
        sendJson(res, 400, { error: "单段录音不能超过 12MB" });
        return;
      }

      // Engine 1: Prefer official Zhipu GLM-ASR if user configured a GLM API Key
      const glmCfg = providersMgr.getProviderRawConfig("glm");
      if (glmCfg?.apiKey && String(glmCfg.apiKey).trim()) {
        try {
          const baseUrl = String(glmCfg.baseUrl || "https://open.bigmodel.cn/api/paas/v4").replace(/\/+$/, "");
          const form = new FormData();
          form.append("model", "glm-asr");
          form.append("stream", "false");
          form.append("file", new Blob([wavBuf], { type: "audio/wav" }), "voice.wav");
          const resp = await fetch(`${baseUrl}/audio/transcriptions`, {
            method: "POST",
            headers: { Authorization: `Bearer ${String(glmCfg.apiKey).trim()}` },
            body: form,
            signal: AbortSignal.timeout(25000),
          });
          if (resp.ok) {
            const j = await resp.json();
            const text = String(j?.text || "").trim();
            sendJson(res, 200, { text, engine: "glm-asr" });
            return;
          }
        } catch (err) {
          console.warn("[stt] GLM ASR fallback to local whisper:", err.message);
        }
      }

      // Engine 2: Free cloud faster-whisper worker
      const pyBin = process.env.TALKTALK_STT_PYTHON || "/home/ubuntu/talktalk-relay/stt-venv/bin/python";
      const workerScript = path.join(__dirname, "stt-worker.py");
      if (!fs.existsSync(pyBin) || !fs.existsSync(workerScript)) {
        sendJson(res, 503, { error: "云端免费语音模型正在初始化中（也可在设置中心填智谱 GLM 官方 Key 秒开识别）" });
        return;
      }
      const tmpWav = path.join(os.tmpdir(), `tt-stt-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.wav`);
      fs.writeFileSync(tmpWav, wavBuf);
      try {
        const result = await new Promise((resolve, reject) => {
          const child = spawn(pyBin, [workerScript, tmpWav], {
            stdio: ["ignore", "pipe", "pipe"],
            env: { ...process.env, HF_ENDPOINT: process.env.HF_ENDPOINT || "https://hf-mirror.com" },
          });
          let out = "";
          let err = "";
          const timer = setTimeout(() => {
            try { child.kill("SIGKILL"); } catch {}
            reject(new Error("语音识别超时，请缩短单段录音重试"));
          }, 60000);
          child.stdout.on("data", (d) => (out += d.toString("utf8")));
          child.stderr.on("data", (d) => (err += d.toString("utf8")));
          child.on("error", (e) => {
            clearTimeout(timer);
            reject(e);
          });
          child.on("close", () => {
            clearTimeout(timer);
            const lines = out.trim().split(/\r?\n/).filter(Boolean);
            const last = lines[lines.length - 1] || "";
            try {
              const parsed = JSON.parse(last);
              if (parsed.ok) resolve(parsed);
              else reject(new Error(parsed.error || err || "语音识别失败"));
            } catch {
              reject(new Error(err.trim().slice(-200) || "语音识别返回异常"));
            }
          });
        });
        sendJson(res, 200, { text: String(result.text || "").trim(), engine: "faster-whisper" });
      } finally {
        try { fs.unlinkSync(tmpWav); } catch {}
      }
    } catch (err) {
      sendJson(res, 500, { error: err.message || "语音转文字失败" });
    }
    return;
  }

  // ---- iPhone Action Button / Shortcut Voice APIs ----
  if (relPath === "/api/shortcut/voice/config" && req.method === "GET") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    const cfg = getOrCreateShortcutVoiceConfig(user.id);
    sendJson(res, 200, {
      token: cfg.token,
      botId: cfg.botId || "edith",
      nodeId: cfg.nodeId || "",
      bots: BOTS.map((b) => ({ id: b.id, name: b.name, role: b.role })),
      devices: publicDevices().map((d) => ({
        nodeId: d.nodeId,
        nodeName: d.nodeName,
        online: Boolean(d.online),
      })),
    });
    return;
  }

  if (relPath === "/api/shortcut/voice/config" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const store = loadShortcutVoiceStore();
      const cur = getOrCreateShortcutVoiceConfig(user.id);
      const nextBotId =
        typeof body.botId === "string" && BOTS.some((b) => b.id === body.botId)
          ? body.botId
          : cur.botId || "edith";
      const nextNodeId =
        typeof body.nodeId === "string" ? body.nodeId.trim() : cur.nodeId || "";
      const nextToken = body.resetToken
        ? `sv_${crypto.randomBytes(16).toString("hex")}`
        : cur.token;
      store[user.id] = {
        token: nextToken,
        botId: nextBotId,
        nodeId: nextNodeId,
        updatedAt: Date.now(),
      };
      saveShortcutVoiceStore(store);
      sendJson(res, 200, {
        token: nextToken,
        botId: nextBotId,
        nodeId: nextNodeId,
        bots: BOTS.map((b) => ({ id: b.id, name: b.name, role: b.role })),
        devices: publicDevices().map((d) => ({
          nodeId: d.nodeId,
          nodeName: d.nodeName,
          online: Boolean(d.online),
        })),
      });
    } catch (err) {
      sendJson(res, 400, { error: err.message || "配置更新失败" });
    }
    return;
  }

  if (relPath === "/api/shortcut/voice" && (req.method === "POST" || req.method === "GET")) {
    const key = parsed.searchParams.get("key") || "";
    const wantJson = parsed.searchParams.get("format") === "json";
    let authUser = null;
    let voiceCfg = null;
    if (key) {
      const matched = findUserByShortcutVoiceToken(key);
      if (matched) {
        authUser = matched.user;
        voiceCfg = matched.cfg;
      }
    }
    if (!authUser) {
      const bearerUser = getBearerUser(req);
      if (bearerUser) {
        authUser = bearerUser;
        voiceCfg = getOrCreateShortcutVoiceConfig(bearerUser.id);
      }
    }
    if (!authUser) {
      if (wantJson) sendJson(res, 401, { ok: false, error: "专属语音口令无效或已重置，请在 TalkTalk 设置里重新复制" });
      else {
        res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("专属语音口令无效或已重置，请在 TalkTalk 设置里重新复制链接。");
      }
      return;
    }

    try {
      let inputText = String(parsed.searchParams.get("text") || "").trim();
      if (!inputText && req.method === "POST") {
        const raw = await readRawBody(req, 128 * 1024);
        const ct = String(req.headers["content-type"] || "").toLowerCase();
        if (ct.includes("application/json")) {
          const j = JSON.parse(raw || "{}");
          inputText = String(j.text || j.prompt || j.message || "").trim();
        } else if (ct.includes("application/x-www-form-urlencoded")) {
          const sp = new URLSearchParams(raw);
          inputText = String(sp.get("text") || sp.get("prompt") || "").trim();
        } else {
          try {
            const j = JSON.parse(raw);
            inputText = String(j.text || j.prompt || raw || "").trim();
          } catch {
            inputText = String(raw || "").trim();
          }
        }
      }

      if (!inputText) {
        const msg = "没有听清内容，请再说一次。";
        if (wantJson) sendJson(res, 400, { ok: false, error: msg });
        else {
          res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(msg);
        }
        return;
      }

      const targetBotId =
        parsed.searchParams.get("botId") ||
        voiceCfg?.botId ||
        "edith";
      const targetBot = BOTS.find((b) => b.id === targetBotId) || BOTS[0];
      const preferredNodeId = String(
        parsed.searchParams.get("nodeId") || voiceCfg?.nodeId || ""
      ).trim();

      if (preferredNodeId && !runners.has(preferredNodeId)) {
        const dev = devices.find((d) => d.nodeId === preferredNodeId);
        const devName = dev?.nodeName || preferredNodeId;
        const offlineMsg = `你指定的设备「${devName}」当前不在线，请先打开那台电脑上的 TalkTalk，或在设置里把一键语音目标设备切回自动。`;
        if (wantJson) sendJson(res, 503, { ok: false, error: offlineMsg });
        else {
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(offlineMsg);
        }
        return;
      }

      const onlineRunner = preferredNodeId ? runners.get(preferredNodeId) : pickRunner(null);

      // Pick the most recent active assistant session for this bot (matching preferred node when specified)
      const candidates = sessionsList
        .filter((s) => s.kind === "assistant" && s.botId === targetBot.id && !s.archived)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      let sess = preferredNodeId
        ? candidates.find((s) => s.nodeId === preferredNodeId) || null
        : (onlineRunner
            ? candidates.find((s) => !s.nodeId || s.nodeId === onlineRunner.nodeId)
            : null) ||
          candidates[0] ||
          null;

      if (!sess) {
        sess = createSessionObj({
          kind: "assistant",
          botId: targetBot.id,
          nodeId: preferredNodeId || onlineRunner?.nodeId || null,
          title: "主会话",
        });
        sessionsList.push(sess);
        scheduleSaveSessions();
        broadcastSessions();
      }

      const userMsg = appendMessage(sess.id, {
        id: crypto.randomUUID(),
        sessionId: sess.id,
        roomId: sess.id,
        role: "user",
        text: inputText,
        createdAt: Date.now(),
      });
      broadcastClients({ type: "message_new", message: userMsg });

      const dispatchRes = await dispatchTurn({
        session: sess,
        nodeId: preferredNodeId || sess.nodeId || onlineRunner?.nodeId || null,
        model: parsed.searchParams.get("model") || targetBot.defaultModel || "gemini-4-neon-medium",
        userText: inputText,
        userSeq: userMsg.seq,
        senderLabel: "老板",
        interrupt: true,
      });

      if (!dispatchRes?.taskId) {
        const fallbackMsg = "当前没有在线的电脑节点，请先打开电脑上的 TalkTalk 桌面端再试。";
        if (wantJson) sendJson(res, 503, { ok: false, error: fallbackMsg, sessionId: sess.id });
        else {
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(fallbackMsg);
        }
        return;
      }

      const result = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          shortcutVoiceWaiters.delete(dispatchRes.taskId);
          resolve({
            ok: false,
            text: "思考超时了，我会在聊天窗口继续处理，你稍后打开 TalkTalk 看结果就行。",
          });
        }, 90000);
        shortcutVoiceWaiters.set(dispatchRes.taskId, (resObj) => {
          clearTimeout(timer);
          resolve(resObj);
        });
      });

      const speechText = formatReplyForSpeech(result.text) || "处理完成了。";
      if (wantJson) {
        sendJson(res, 200, {
          ok: Boolean(result.ok),
          reply: speechText,
          rawReply: result.text,
          sessionId: sess.id,
          botName: targetBot.name,
        });
      } else {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(speechText);
      }
    } catch (err) {
      const errMsg = `语音请求出错：${err.message || "未知错误"}`;
      if (wantJson) sendJson(res, 500, { ok: false, error: errMsg });
      else {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(errMsg);
      }
    }
    return;
  }

  // ---- Authenticated User Image Upload & Serving APIs ----
  if (relPath === "/api/upload" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req, 18 * 1024 * 1024);
      const mime = String(body.mime || "").toLowerCase().trim();
      const allowedExts = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/jpg": "jpg",
        "image/webp": "webp",
        "image/gif": "gif",
      };
      const ext = allowedExts[mime];
      if (!ext) {
        sendJson(res, 400, { error: "目前仅支持 PNG / JPG / WEBP / GIF 图片" });
        return;
      }
      const rawB64 = String(body.dataBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
      if (!rawB64) {
        sendJson(res, 400, { error: "图片内容为空" });
        return;
      }
      const buf = Buffer.from(rawB64, "base64");
      if (!buf.length || buf.length > 12 * 1024 * 1024) {
        sendJson(res, 400, { error: "单张图片不能超过 12MB" });
        return;
      }
      const id = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
      const fullPath = path.join(UPLOADS_DIR, id);
      fs.writeFileSync(fullPath, buf);
      const filename = String(body.filename || `image.${ext}`).slice(0, 120);
      sendJson(res, 200, {
        id,
        filename,
        mime,
        size: buf.length,
        url: `/api/upload/${encodeURIComponent(id)}`,
      });
    } catch (err) {
      sendJson(res, 400, { error: err.message || "图片上传失败" });
    }
    return;
  }

  if (relPath.startsWith("/api/upload/") && req.method === "GET") {
    const queryToken = parsed.searchParams.get("token") || "";
    const user = getBearerUser(req) || verifySessionToken(queryToken);
    if (!user) {
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Unauthorized");
      return;
    }
    const rawName = decodeURIComponent(relPath.slice("/api/upload/".length));
    const safeName = path.basename(rawName);
    const fullPath = path.join(UPLOADS_DIR, safeName);
    if (!safeName || !fullPath.startsWith(UPLOADS_DIR) || !fs.existsSync(fullPath)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const imgMime =
      ext === ".png"
        ? "image/png"
        : ext === ".webp"
          ? "image/webp"
          : ext === ".gif"
            ? "image/gif"
            : "image/jpeg";
    res.writeHead(200, {
      "Content-Type": imgMime,
      "Cache-Control": "private, max-age=86400",
    });
    fs.createReadStream(fullPath).pipe(res);
    return;
  }

  // ---- Authenticated Device Local File Action API (Reveal in Finder/Explorer, Open) ----
  if (relPath === "/api/file/action" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const nodeId = String(body.nodeId || "").trim();
      const action = String(body.action || "").trim();
      const filePath = String(body.path || "").trim();
      if (!filePath || !["reveal", "open"].includes(action)) {
        sendJson(res, 400, { error: "参数无效" });
        return;
      }
      const runner = (nodeId && runners.get(nodeId)) || pickRunner(nodeId);
      if (!runner) {
        sendJson(res, 503, { error: "目标设备当前不在线，无法执行本机定位" });
        return;
      }
      const result = await requestRunnerFileAction(runner, action, filePath);
      if (!result?.ok) {
        sendJson(res, 400, { error: result?.error || "文件操作失败" });
        return;
      }
      sendJson(res, 200, { ok: true, message: result.message || "已完成" });
    } catch (err) {
      sendJson(res, 502, { error: err.message || "文件操作失败" });
    }
    return;
  }

  // ---- Authenticated Handoffs Traceability API ----
  if (relPath === "/api/handoffs" && req.method === "GET") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    const filterSessionId = parsed.searchParams.get("sessionId") || "";
    const filterBotId = parsed.searchParams.get("botId") || "";
    let items = publicHandoffs(500);
    if (filterSessionId) {
      items = items.filter(
        (h) => h.sourceSessionId === filterSessionId || h.targetSessionId === filterSessionId
      );
    }
    if (filterBotId) {
      items = items.filter((h) => h.targetBotId === filterBotId);
    }
    sendJson(res, 200, { handoffs: items, total: items.length });
    return;
  }

  // ---- Authenticated Cloud Plugins APIs ----
  if (relPath === "/api/plugins" && req.method === "GET") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    sendJson(res, 200, { plugins: loadPlugins() });
    return;
  }

  if (relPath === "/api/plugins/state" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const id = String(body.id || "").trim();
      if (!id) {
        sendJson(res, 400, { error: "缺少插件 id" });
        return;
      }
      const states = loadPluginStates();
      const prev = states[id] || {};
      const next = { ...prev };
      if (typeof body.enabled === "boolean") next.enabled = body.enabled;
      if (Array.isArray(body.scopes)) {
        next.scopes = body.scopes.map((s) => String(s).trim()).filter(Boolean);
        if (next.scopes.length === 0) next.scopes = ["all"];
      }
      states[id] = next;
      savePluginStates(states);
      const updated = loadPlugins();
      broadcastPlugins();
      sendJson(res, 200, { ok: true, plugins: updated });
    } catch (err) {
      sendJson(res, 400, { error: err.message || "更新插件状态失败" });
    }
    return;
  }

  if (relPath.startsWith("/api/plugins/") && relPath.includes("/panel/") && req.method === "GET") {
    const queryToken = parsed.searchParams.get("token") || "";
    const user = getBearerUser(req) || verifySessionToken(queryToken);
    if (!user) {
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Unauthorized");
      return;
    }
    const rest = relPath.slice("/api/plugins/".length);
    const [pluginIdRaw, marker, ...fileParts] = rest.split("/");
    const pluginId = path.basename(decodeURIComponent(pluginIdRaw || ""));
    const fileName = path.basename(decodeURIComponent(fileParts.join("/") || ""));
    if (marker !== "panel" || !pluginId || !fileName) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }
    const pluginDir = path.join(PLUGINS_DIR, pluginId);
    const fullPath = path.join(pluginDir, fileName);
    if (!fullPath.startsWith(pluginDir) || !fs.existsSync(fullPath)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
    });
    fs.createReadStream(fullPath).pipe(res);
    return;
  }

  // ---- Authenticated Cloud Skills API ----
  if (relPath === "/api/skills" && req.method === "GET") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    sendJson(res, 200, { skills: loadCloudSkills() });
    return;
  }

  // ---- Authenticated Mobile Hub APIs (Feed & Ideas) ----
  if (relPath === "/api/mobile/hub" && req.method === "GET") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    sendJson(res, 200, mobileHub.getPublicState());
    return;
  }

  if (relPath === "/api/mobile/feed/prompt" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req, 16 * 1024);
      const next = mobileHub.setFeedPrompt(body.prompt || "");
      sendJson(res, 200, next);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (relPath === "/api/mobile/feed/generate" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req, 16 * 1024).catch(() => ({}));
      const next = await mobileHub.generateFeed(body?.prompt || "");
      sendJson(res, 200, next);
    } catch (err) {
      sendJson(res, 502, { error: err.message || "动态生成失败" });
    }
    return;
  }

  if (relPath === "/api/mobile/feed/like" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req, 8 * 1024);
      const next = mobileHub.toggleLikeFeed(String(body.id || ""));
      sendJson(res, 200, next || mobileHub.getPublicState());
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (relPath === "/api/mobile/ideas/generate" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const next = await mobileHub.generateIdeas();
      sendJson(res, 200, next);
    } catch (err) {
      sendJson(res, 502, { error: err.message || "点子生成失败" });
    }
    return;
  }

  if (relPath === "/api/mobile/ideas/dismiss" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req, 8 * 1024);
      const next = mobileHub.dismissIdea(String(body.id || ""));
      sendJson(res, 200, next);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  // ---- Authenticated Hindsight Memory Graph APIs ----
  if (relPath === "/api/memory/graph" && req.method === "GET") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const data = await fetchMemoryGraphData();
      sendJson(res, 200, data);
    } catch (err) {
      sendJson(res, 502, { error: `记忆库连接失败：${err.message}` });
    }
    return;
  }

  if (relPath === "/api/memory/item" && req.method === "PATCH") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req, 64 * 1024);
      const memoryId = String(body.memoryId || "").trim();
      if (!memoryId) {
        sendJson(res, 400, { error: "缺少 memoryId" });
        return;
      }
      const payload = {};
      if (typeof body.text === "string") payload.text = body.text;
      if (typeof body.context === "string") payload.context = body.context;
      if (typeof body.factType === "string" && (body.factType === "world" || body.factType === "experience")) {
        payload.fact_type = body.factType;
      }
      if (Array.isArray(body.entities)) {
        payload.entities = body.entities.map((e) => String(e).trim()).filter(Boolean);
        payload.resolve_entities = body.resolveEntities === true;
      }
      if (Object.keys(payload).length === 0) {
        sendJson(res, 400, { error: "没有可更新的字段" });
        return;
      }
      const result = await hindsightRequest(
        `/v1/default/banks/${encodeURIComponent(HINDSIGHT_BANK_ID)}/memories/${encodeURIComponent(memoryId)}`,
        {
          method: "PATCH",
          body: JSON.stringify(payload),
        }
      );
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      sendJson(res, err.statusCode || 502, { error: err.message || "更新记忆失败" });
    }
    return;
  }

  if (relPath === "/api/memory/invalidate" && req.method === "POST") {
    const user = getBearerUser(req);
    if (!user) {
      sendJson(res, 401, { error: "请先登录" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const memoryId = String(body.memoryId || "").trim();
      if (!memoryId) {
        sendJson(res, 400, { error: "缺少 memoryId" });
        return;
      }
      const restore = body.restore === true;
      const payload = {
        state: restore ? "valid" : "invalidated",
      };
      if (!restore && typeof body.reason === "string" && body.reason.trim()) {
        payload.reason = body.reason.trim();
      }
      const result = await hindsightRequest(
        `/v1/default/banks/${encodeURIComponent(HINDSIGHT_BANK_ID)}/memories/${encodeURIComponent(memoryId)}`,
        {
          method: "PATCH",
          body: JSON.stringify(payload),
        }
      );
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      sendJson(res, err.statusCode || 502, { error: err.message || "状态更新失败" });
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

const RECONNECT_GRACE_INTERVAL_MS = 10_000;
const RECONNECT_GRACE_MAX_ATTEMPTS = 7;
const reconnectingRunners = new Map(); // nodeId -> { timer, attempt, nodeName, device, busyTasks: Set }

function clearReconnectGrace(nodeId, recovered = false) {
  const rec = reconnectingRunners.get(nodeId);
  if (!rec) return;
  clearInterval(rec.timer);
  reconnectingRunners.delete(nodeId);
  if (recovered) {
    console.log(`[relay] runner reconnected within grace window: ${rec.nodeName} (${nodeId}, attempt ${rec.attempt}/${RECONNECT_GRACE_MAX_ATTEMPTS})`);
    for (const taskId of rec.busyTasks) {
      const task = activeTasks.get(taskId);
      if (!task) continue;
      activeTasks.delete(taskId);
      const text = task.textAcc
        ? `${task.textAcc}\n\n（${rec.nodeName} 已自动重连恢复）`
        : `✅ ${rec.nodeName} 已自动重连上线，上一条消息因闪断未执行，请直接重发一次即可。`;
      appendMessage(task.sessionId, { id: task.messageId, sessionId: task.sessionId, roomId: task.sessionId, text, streaming: false, error: false });
      broadcastClients({ type: "message_done", sessionId: task.sessionId, roomId: task.sessionId, messageId: task.messageId, taskId, text, error: false });
    }
  }
}

function finalizeRunnerOffline(nodeId, nodeName, device, busyTasks, reasonLabel) {
  if (device) {
    device.lastSeenAt = Date.now();
    saveDevices();
  }
  console.log(`[relay] runner offline (final): ${nodeName} (${nodeId}) - ${reasonLabel}`);
  for (const taskId of busyTasks) {
    const task = activeTasks.get(taskId);
    if (task) {
      activeTasks.delete(taskId);
      const text = task.textAcc
        ? `${task.textAcc}\n\n⚠️ （${nodeName} ${reasonLabel}，输出中断）`
        : `⚠️ ${nodeName} ${reasonLabel}，已彻底断开连接。`;
      appendMessage(task.sessionId, { id: task.messageId, sessionId: task.sessionId, roomId: task.sessionId, text, streaming: false, error: true });
      broadcastClients({ type: "message_done", sessionId: task.sessionId, roomId: task.sessionId, messageId: task.messageId, taskId, text, error: true });
    }
  }
  broadcastNodes();
  broadcastDevices();
}

function startRunnerReconnectGrace(runner, device, replacedOrRevoked = false) {
  const { nodeId, nodeName } = runner;
  const busyTasks = new Set(runner.busyTasks);
  if (replacedOrRevoked) {
    clearReconnectGrace(nodeId, false);
    finalizeRunnerOffline(nodeId, nodeName, device, busyTasks, "连接已断开");
    return;
  }

  // Merge any already-tracked busyTasks if re-entering grace
  const existing = reconnectingRunners.get(nodeId);
  if (existing) {
    clearInterval(existing.timer);
    for (const tid of existing.busyTasks) busyTasks.add(tid);
  }

  const state = {
    nodeId,
    nodeName,
    device,
    busyTasks,
    attempt: 1,
    timer: null,
  };

  const notifyGraceStatus = () => {
    const statusText = `${nodeName} 临时断线，等待重连（${state.attempt}/${RECONNECT_GRACE_MAX_ATTEMPTS}）...`;
    for (const taskId of state.busyTasks) {
      const task = activeTasks.get(taskId);
      if (task) {
        broadcastClients({
          type: "message_status",
          sessionId: task.sessionId,
          roomId: task.sessionId,
          messageId: task.messageId,
          taskId,
          statusText,
        });
      }
    }
  };

  console.log(`[relay] runner disconnected, entering reconnect grace (${RECONNECT_GRACE_MAX_ATTEMPTS}x${RECONNECT_GRACE_INTERVAL_MS / 1000}s): ${nodeName} (${nodeId})`);
  notifyGraceStatus();

  state.timer = setInterval(() => {
    if (runners.has(nodeId)) {
      clearReconnectGrace(nodeId, true);
      return;
    }
    state.attempt += 1;
    if (state.attempt > RECONNECT_GRACE_MAX_ATTEMPTS) {
      clearInterval(state.timer);
      reconnectingRunners.delete(nodeId);
      finalizeRunnerOffline(
        nodeId,
        nodeName,
        device,
        state.busyTasks,
        `重连超时（已等待 ${RECONNECT_GRACE_MAX_ATTEMPTS} 次 / ${(RECONNECT_GRACE_MAX_ATTEMPTS * RECONNECT_GRACE_INTERVAL_MS) / 1000} 秒）`
      );
      return;
    }
    console.log(`[relay] waiting runner reconnect (${state.attempt}/${RECONNECT_GRACE_MAX_ATTEMPTS}): ${nodeName} (${nodeId})`);
    notifyGraceStatus();
  }, RECONNECT_GRACE_INTERVAL_MS);

  reconnectingRunners.set(nodeId, state);
}

server.on("upgrade", (req, socket, head) => {
  const parsed = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const relPath = stripBase(parsed.pathname);
  // Let Socket.IO handle its own WebSocket upgrade requests
  if (relPath.startsWith("/socket.io")) {
    return;
  }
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
      clearReconnectGrace(nodeId, true);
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

      ws.on("close", (code) => {
        if (runners.get(nodeId)?.ws === ws) {
          runners.delete(nodeId);
          const isImmediate = code === 4000 || code === 4003;
          startRunnerReconnectGrace(runner, device, isImmediate);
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
        handoffs: publicHandoffs(),
        reminders: butler.publicReminders(),
        proactive: proactiveBrain.publicState(),
        projects: projectsByNode,
        cloudSkills: loadCloudSkills(),
        plugins: loadPlugins(),
        accountsByNode,
        activeAgyEmail: globalAgyAccount.activeEmail || null,
        models: getDynamicEnabledModels(),
        providers: providersMgr.publicProviders(),
        engineStatusByNode,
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
      runners.delete(nodeId);
      const dev = runner.deviceId ? devices.find((d) => d.deviceId === runner.deviceId) : null;
      startRunnerReconnectGrace(runner, dev, false);
      try { runner.ws.terminate(); } catch {}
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

// ---- Socket.IO Server (auto fallback polling<->ws + 2m connectionStateRecovery) ----
function wrapSocketIOAdapter(socket) {
  socket.__isSocketIO = true;
  socket.close = () => {
    try { socket.disconnect(true); } catch {}
  };
  socket.terminate = () => {
    try { socket.disconnect(true); } catch {}
  };
  return socket;
}

const io = new SocketIOServer(server, {
  path: `${BASE_PATH}/socket.io`,
  cors: { origin: "*" },
  maxHttpBufferSize: 16 * 1024 * 1024,
  pingInterval: 20_000,
  pingTimeout: 45_000,
  connectionStateRecovery: {
    maxDisconnectionDuration: 2 * 60 * 1000,
    skipMiddlewares: false,
  },
});

io.use((socket, next) => {
  const auth = socket.handshake.auth || {};
  const query = socket.handshake.query || {};
  const role = String(auth.role || query.role || "").trim();
  const token = String(auth.token || query.token || "").trim();

  if (role === "runner") {
    const device = findActiveDeviceByToken(token);
    let legacyAuthed = false;
    if (!device && LEGACY_RUNNER_TOKEN && token) {
      const a = Buffer.from(token);
      const b = Buffer.from(LEGACY_RUNNER_TOKEN);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        legacyAuthed = true;
      }
    }
    if (!device && !legacyAuthed) {
      return next(new Error("UNAUTHORIZED_RUNNER"));
    }
    socket.data.role = "runner";
    socket.data.device = device || null;
    socket.data.nodeId = String(device?.nodeId || auth.nodeId || query.nodeId || crypto.randomUUID()).slice(0, 64);
    socket.data.nodeName = String(auth.nodeName || query.nodeName || device?.nodeName || socket.data.nodeId).slice(0, 64);
    socket.data.platform = String(auth.platform || query.platform || device?.platform || "unknown").slice(0, 32);
    return next();
  }

  if (role === "client") {
    const user = verifySessionToken(token);
    if (!user) {
      return next(new Error("UNAUTHORIZED_CLIENT"));
    }
    socket.data.role = "client";
    socket.data.user = user;
    return next();
  }

  return next(new Error("INVALID_ROLE"));
});

io.on("connection", (rawSocket) => {
  const socket = wrapSocketIOAdapter(rawSocket);
  const { role } = socket.data;

  if (role === "runner") {
    const { device, nodeId, nodeName, platform } = socket.data;
    if (device) {
      device.nodeName = nodeName;
      device.platform = platform;
      device.lastSeenAt = Date.now();
      saveDevices();
    }

    const prev = runners.get(nodeId);
    if (prev && prev.ws !== socket) {
      try { prev.ws.close(4000, "replaced"); } catch {}
    }

    const runner = {
      ws: socket,
      deviceId: device?.deviceId || null,
      ephemeral: Boolean(device?.ephemeral),
      nodeId,
      nodeName,
      platform,
      connectedAt: Date.now(),
      lastPong: Date.now(),
      busyTasks: new Set(),
      cursors: new Map(),
      transport: "socket.io",
    };
    runners.set(nodeId, runner);
    clearReconnectGrace(nodeId, true);
    console.log(`[relay] runner online [socket.io]: ${nodeName} (${nodeId}, ${platform})${device ? ` [device:${device.tokenPrefix}]` : " [legacy]"}`);
    safeSend(socket, { type: "welcome", nodeId, deviceId: runner.deviceId, bots: BOTS.map((b) => b.id) });
    broadcastNodes();
    broadcastDevices();

    socket.on("msg", (payload, ack) => {
      runner.lastPong = Date.now();
      try {
        const parsedMsg = typeof payload === "string" ? JSON.parse(payload) : payload;
        if (parsedMsg && typeof parsedMsg === "object") {
          handleRunnerEvent(runner, parsedMsg);
        }
        if (typeof ack === "function") ack({ ok: true });
      } catch (err) {
        console.warn("[relay] bad runner socket.io msg:", err.message);
        if (typeof ack === "function") ack({ ok: false, error: err.message });
      }
    });

    socket.on("disconnect", (reason) => {
      if (runners.get(nodeId)?.ws === socket) {
        runners.delete(nodeId);
        const isImmediate = reason === "server namespace disconnect";
        startRunnerReconnectGrace(runner, device, isImmediate);
        broadcastNodes();
        broadcastDevices();
      }
    });
    return;
  }

  if (role === "client") {
    const { user } = socket.data;
    clients.add(socket);
    safeSend(socket, {
      type: "bootstrap",
      user: { id: user.id, username: user.username, role: user.role },
      bots: BOTS,
      sessions: publicSessions(),
      handoffs: publicHandoffs(),
      reminders: butler.publicReminders(),
      proactive: proactiveBrain.publicState(),
      projects: projectsByNode,
      cloudSkills: loadCloudSkills(),
      plugins: loadPlugins(),
      accountsByNode,
      activeAgyEmail: globalAgyAccount.activeEmail || null,
      models: getDynamicEnabledModels(),
      providers: providersMgr.publicProviders(),
      engineStatusByNode,
      nodes: publicNodes(),
      devices: publicDevices(),
      pendingPairings: publicPendingPairings(),
      history: historyByRoom,
    });

    socket.on("msg", (payload, ack) => {
      try {
        const parsedMsg = typeof payload === "string" ? JSON.parse(payload) : payload;
        if (parsedMsg && typeof parsedMsg === "object") {
          handleClientEvent(socket, user, parsedMsg);
        }
        if (typeof ack === "function") ack({ ok: true });
      } catch (err) {
        console.warn("[relay] bad client socket.io msg:", err.message);
        if (typeof ack === "function") ack({ ok: false, error: err.message });
      }
    });

    socket.on("disconnect", () => {
      clients.delete(socket);
    });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  butler.startHeartbeat();
  proactiveBrain.startHeartbeat();
  console.log(`[relay] TalkTalk Relay listening on http://127.0.0.1:${PORT}${BASE_PATH}`);
  console.log(`[relay] Users initialized: ${users.length} | Bots: ${BOTS.map((b) => `${b.avatar} ${b.name}`).join(", ")}`);
});
