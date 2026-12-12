import fs from "node:fs";
import path from "node:path";

export const ANTIGRAVITY_MODELS = [
  { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)", provider: "antigravity" },
  { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)", provider: "antigravity" },
  { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)", provider: "antigravity" },
  { id: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)", provider: "antigravity" },
  { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)", provider: "antigravity" },
  { id: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)", provider: "antigravity" },
  { id: "gemini-4-hydrogen-low", label: "Gemini 4 Hydrogen (Low)", provider: "antigravity" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)", provider: "antigravity" },
  { id: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)", provider: "antigravity" },
];

// Fallback only. The real Codex list is generated from each device's
// ~/.codex/models_cache.json catalog (see buildCodexModelsFromCatalog).
export const CODEX_CLI_MODELS = [
  { id: "codex:gpt-6-luna-low", label: "GPT-6 Luna · Codex (Low)", provider: "codex" },
  { id: "codex:gpt-6-luna-medium", label: "GPT-6 Luna · Codex (Medium)", provider: "codex" },
  { id: "codex:gpt-6-luna-high", label: "GPT-6 Luna · Codex (High)", provider: "codex" },
  { id: "codex:gpt-5.6-luna-low", label: "GPT-5.6 Luna · Codex (Low)", provider: "codex" },
  { id: "codex:gpt-5.6-luna-medium", label: "GPT-5.6 Luna · Codex (Medium)", provider: "codex" },
  { id: "codex:gpt-5.6-luna-high", label: "GPT-5.6 Luna · Codex (High)", provider: "codex" },
];

// The composer UI exposes exactly three effort steps, so we only surface
// catalogs' low/medium/high variants and keep deeper levels out of the list.
const CODEX_UI_EFFORTS = ["low", "medium", "high"];
const EFFORT_TITLES = { low: "Low", medium: "Medium", high: "High" };

function prettyCodexName(name) {
  const text = String(name || "").trim();
  if (!text) return "Codex";
  return text
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^GPT (\d)/i, "GPT-$1")
    .trim();
}

/**
 * Turn a runner-reported Codex model catalog (models_cache.json entries)
 * into composer-ready model ids. Visible entries win; hidden legacy ones
 * are used only when the account exposes nothing publicly.
 */
export function buildCodexModelsFromCatalog(catalogModels) {
  const list = Array.isArray(catalogModels) ? catalogModels.filter((m) => m && m.slug) : [];
  if (!list.length) return [];
  const visible = list.filter((m) => String(m.visibility || "") === "list");
  const picked = (visible.length ? visible : list)
    .slice()
    .sort((a, b) => (Number(a.priority ?? 999) - Number(b.priority ?? 999)));

  const out = [];
  const seen = new Set();
  for (const m of picked) {
    const slug = String(m.slug).trim();
    const supported = Array.isArray(m.efforts)
      ? m.efforts.map((e) => String(e || "").toLowerCase())
      : [];
    const efforts = CODEX_UI_EFFORTS.filter((e) => supported.includes(e));
    const finalEfforts = efforts.length ? efforts : ["medium"];
    const baseLabel = prettyCodexName(m.label || m.display_name || slug);
    for (const effort of finalEfforts) {
      const id = `codex:${slug}-${effort}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, label: `${baseLabel} · Codex (${EFFORT_TITLES[effort] || effort})`, provider: "codex" });
    }
  }
  return out;
}

export const OFFICIAL_API_PROVIDERS = {
  deepseek: {
    id: "deepseek",
    name: "DeepSeek 官方 API",
    kind: "api",
    baseUrl: "https://api.deepseek.com/v1",
    docsUrl: "https://platform.deepseek.com/api_keys",
    description: "直连 DeepSeek 官方接口，国内低延迟，支持 V4 Pro 与 V4.1 Flash；设备离线也能在手机上随时聊。",
    models: [
      { id: "deepseek:deepseek-v4-pro", rawModel: "deepseek-v4-pro", label: "DeepSeek V4 Pro (官方)", provider: "deepseek" },
      { id: "deepseek:deepseek-flash", rawModel: "deepseek-flash", label: "DeepSeek V4.1 Flash (官方)", provider: "deepseek" },
    ],
  },
  glm: {
    id: "glm",
    name: "智谱 GLM 官方 API",
    kind: "api",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    docsUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
    description: "直连智谱 AI 官方开放平台，国内直连稳定高速，支持 GLM-5.4 与 GLM-5.3 Flash 极速模型。",
    models: [
      { id: "glm:glm-5.4", rawModel: "glm-5.4", label: "GLM-5.4 (智谱官方)", provider: "glm" },
      { id: "glm:glm-5.3-flash", rawModel: "glm-5.3-flash", label: "GLM-5.3 Flash (智谱官方)", provider: "glm" },
    ],
  },
};

function maskApiKey(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.length <= 8) return `${s.slice(0, 2)}****`;
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

export function createModelProvidersManager({ dataDir }) {
  const filePath = path.join(dataDir, "model-providers.json");

  function defaultState() {
    return {
      antigravity: {
        enabled: true,
      },
      deepseek: {
        enabled: false,
        apiKey: "",
        baseUrl: OFFICIAL_API_PROVIDERS.deepseek.baseUrl,
        updatedAt: null,
      },
      glm: {
        enabled: false,
        apiKey: "",
        baseUrl: OFFICIAL_API_PROVIDERS.glm.baseUrl,
        updatedAt: null,
      },
    };
  }

  function loadState() {
    const base = defaultState();
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        if (parsed && typeof parsed === "object") {
          if (parsed.antigravity) base.antigravity = { ...base.antigravity, ...parsed.antigravity };
          if (parsed.deepseek) base.deepseek = { ...base.deepseek, ...parsed.deepseek };
          if (parsed.glm) base.glm = { ...base.glm, ...parsed.glm };
        }
      }
    } catch (err) {
      console.warn("[providers] failed to load model-providers.json:", err.message);
    }
    return base;
  }

  let state = loadState();

  function saveState() {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  }

  function publicProviders() {
    return [
      {
        id: "antigravity",
        name: "Gemini 官方 Antigravity",
        kind: "cli",
        enabled: state.antigravity?.enabled !== false,
        complianceNote: "100% 官方合规通道：通过本机官方 agy CLI 原生执行，继承你的官方账号额度与本地工具能力，绝不走反代。",
        hasKey: true,
        keyPreview: "",
        baseUrl: "",
        models: ANTIGRAVITY_MODELS.map((m) => ({ id: m.id, label: m.label, provider: m.provider })),
      },
      ...Object.values(OFFICIAL_API_PROVIDERS).map((def) => {
        const cfg = state[def.id] || {};
        const hasKey = Boolean(String(cfg.apiKey || "").trim());
        return {
          id: def.id,
          name: def.name,
          kind: "api",
          enabled: Boolean(cfg.enabled) && hasKey,
          hasKey,
          keyPreview: hasKey ? maskApiKey(cfg.apiKey) : "",
          baseUrl: cfg.baseUrl || def.baseUrl,
          docsUrl: def.docsUrl,
          description: def.description,
          updatedAt: cfg.updatedAt || null,
          models: def.models.map((m) => ({ id: m.id, label: m.label, provider: m.provider })),
        };
      }),
    ];
  }

  function getEnabledModels() {
    const list = [];
    if (state.antigravity?.enabled !== false) {
      for (const m of ANTIGRAVITY_MODELS) {
        list.push({ id: m.id, label: m.label, provider: "antigravity" });
      }
    }
    for (const def of Object.values(OFFICIAL_API_PROVIDERS)) {
      const cfg = state[def.id];
      if (cfg?.enabled && String(cfg.apiKey || "").trim()) {
        for (const m of def.models) {
          list.push({ id: m.id, label: m.label, provider: def.id });
        }
      }
    }
    return list;
  }

  function updateProvider(providerId, patch = {}) {
    if (providerId === "antigravity") {
      if (typeof patch.enabled === "boolean") {
        state.antigravity.enabled = patch.enabled;
      }
      saveState();
      return { ok: true };
    }
    const def = OFFICIAL_API_PROVIDERS[providerId];
    if (!def) return { ok: false, error: "不支持的模型渠道" };
    const cur = state[providerId] || { enabled: false, apiKey: "", baseUrl: def.baseUrl };
    if (typeof patch.apiKey === "string") {
      const trimmed = patch.apiKey.trim();
      if (trimmed === "__CLEAR__") {
        cur.apiKey = "";
        cur.enabled = false;
      } else if (trimmed.length > 0) {
        cur.apiKey = trimmed;
        if (typeof patch.enabled !== "boolean") cur.enabled = true;
      }
    }
    if (typeof patch.baseUrl === "string" && patch.baseUrl.trim()) {
      const cleanUrl = patch.baseUrl.trim().replace(/\/+$/, "");
      if (/^https?:\/\//i.test(cleanUrl)) cur.baseUrl = cleanUrl;
    }
    if (typeof patch.enabled === "boolean") {
      cur.enabled = patch.enabled && Boolean(cur.apiKey);
    }
    cur.updatedAt = Date.now();
    state[providerId] = cur;
    saveState();
    return { ok: true };
  }

  function resolveApiModel(modelId) {
    let id = String(modelId || "").trim();
    if (!id) return null;
    // Strip accidental thinking-effort suffixes (e.g. deepseek:deepseek-v4.1-flash-medium)
    if (id.includes(":")) {
      id = id.replace(/-(low|medium|high)$/i, "");
    }
    // Compatibility aliases for legacy / renamed DeepSeek IDs
    const ALIAS_MAP = {
      "deepseek:deepseek-v4.1-flash": "deepseek:deepseek-flash",
      "deepseek:deepseek-v4-flash": "deepseek:deepseek-flash",
      "deepseek:deepseek-chat": "deepseek:deepseek-flash",
      "deepseek:deepseek-reasoner": "deepseek:deepseek-v4-pro",
    };
    if (ALIAS_MAP[id]) id = ALIAS_MAP[id];

    for (const def of Object.values(OFFICIAL_API_PROVIDERS)) {
      const hit = def.models.find((m) => m.id === id);
      if (hit) {
        const cfg = state[def.id] || {};
        return {
          providerId: def.id,
          providerName: def.name,
          baseUrl: (cfg.baseUrl || def.baseUrl).replace(/\/+$/, ""),
          apiKey: String(cfg.apiKey || "").trim(),
          enabled: Boolean(cfg.enabled),
          rawModel: hit.rawModel,
          label: hit.label,
        };
      }
    }
    return null;
  }

  async function testProvider(providerId) {
    const def = OFFICIAL_API_PROVIDERS[providerId];
    if (!def) return { ok: false, error: "仅支持测试官方 API 渠道" };
    const cfg = state[providerId] || {};
    const apiKey = String(cfg.apiKey || "").trim();
    if (!apiKey) return { ok: false, error: "请先填写并保存官方 API Key" };
    const baseUrl = (cfg.baseUrl || def.baseUrl).replace(/\/+$/, "");
    const testModel = def.models[0].rawModel;
    const t0 = Date.now();
    try {
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: testModel,
          messages: [{ role: "user", content: "Reply OK" }],
          max_tokens: 8,
          stream: false,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const text = await resp.text();
      if (!resp.ok) {
        let msg = `HTTP ${resp.status}`;
        try {
          const j = JSON.parse(text);
          msg = j?.error?.message || j?.message || msg;
        } catch {}
        return { ok: false, error: msg };
      }
      return { ok: true, latencyMs: Date.now() - t0, model: testModel };
    } catch (err) {
      return { ok: false, error: err.message || "连接超时或失败" };
    }
  }

  async function streamOfficialApiChat({
    resolved,
    systemPrompt,
    historyMessages,
    userText,
    signal,
    onThinking,
    onChunk,
  }) {
    const messages = [];
    if (systemPrompt && systemPrompt.trim()) {
      messages.push({ role: "system", content: systemPrompt.trim() });
    }
    for (const m of historyMessages || []) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      const content = String(m.text || "").trim();
      if (!content) continue;
      messages.push({ role: m.role, content: content.slice(0, 6000) });
    }
    messages.push({ role: "user", content: String(userText || "").trim() });

    const resp = await fetch(`${resolved.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resolved.apiKey}`,
      },
      body: JSON.stringify({
        model: resolved.rawModel,
        messages,
        stream: true,
      }),
      signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      let detail = `HTTP ${resp.status}`;
      try {
        const j = JSON.parse(errText);
        detail = j?.error?.message || j?.message || detail;
      } catch {}
      throw new Error(`${resolved.providerName} 调用失败：${detail}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buf = "";
    let fullText = "";
    let fullThinking = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith("data:")) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === "[DONE]") continue;
        let parsed = null;
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          continue;
        }
        const delta = parsed?.choices?.[0]?.delta;
        if (!delta) continue;
        const reasoning = delta.reasoning_content || delta.reasoning || "";
        if (reasoning) {
          fullThinking += reasoning;
          onThinking?.(reasoning);
        }
        const content = delta.content || "";
        if (content) {
          fullText += content;
          onChunk?.(content);
        }
      }
    }

    return { text: fullText, thinking: fullThinking };
  }

  function getProviderRawConfig(providerId) {
    return state[providerId] ? { ...state[providerId] } : null;
  }

  return {
    publicProviders,
    getEnabledModels,
    updateProvider,
    resolveApiModel,
    getProviderRawConfig,
    testProvider,
    streamOfficialApiChat,
  };
}
