import { createAgyEngine } from "./agy.js";
import { createOpenCodeEngine } from "./opencode.js";
import { createCodexEngine } from "./codex.js";
import { createClaudeEngine } from "./claude.js";

/**
 * Pluggable CLI Engine Registry (zero hard-coupling to any single CLI).
 * Each adapter implements the 6-method EngineAdapter contract:
 *   detect(), listModels(), runTurn(), cancel(), summarize(), update()
 */
export function createEngineRegistry({ agyOptions = null, agyAdapter = null } = {}) {
  const engines = new Map();
  const agy = agyAdapter || (agyOptions ? createAgyEngine(agyOptions) : null);
  if (agy) {
    engines.set(agy.id, agy);
  }
  const openCode = createOpenCodeEngine();
  engines.set(openCode.id, openCode);

  const claude = createClaudeEngine();
  engines.set(claude.id, claude);

  const codex = createCodexEngine();
  engines.set(codex.id, codex);

  function listEngines() {
    return Array.from(engines.values());
  }

  function getEngine(engineId) {
    return engines.get(String(engineId || "").trim()) || null;
  }

  async function detectAll() {
    const all = listEngines();
    return await Promise.all(
      all.map(async (eng) => {
        try {
          return await eng.detect();
        } catch (err) {
          return {
            engineId: eng.id,
            name: eng.name,
            optional: eng.optional !== false,
            installCmd: eng.installCmd || "",
            description: eng.description || "",
            installed: false,
            version: "",
            binPath: "",
            lastOutput: err?.message || "探测失败",
          };
        }
      })
    );
  }

  function resolveEngineForTask(msg) {
    const explicit = String(msg?.engineId || "").trim();
    if (explicit && engines.has(explicit)) return engines.get(explicit);
    const modelStr = String(msg?.model || "").trim();
    if (modelStr.startsWith("codex:") && engines.has("codex")) return engines.get("codex");
    if (modelStr.startsWith("claude:") && engines.has("claude")) return engines.get("claude");
    if (msg?.apiProviderConfig?.apiKey) return engines.get("opencode");
    return engines.get("antigravity") || listEngines()[0] || null;
  }

  async function summarizeWithBestEngine({ prompt, model, timeoutMs = 65_000 }) {
    const order = ["antigravity", "codex"];
    const errors = [];
    for (const eid of order) {
      const eng = engines.get(eid);
      if (!eng || typeof eng.summarize !== "function") continue;
      try {
        const res = await eng.summarize({ prompt, model, timeoutMs });
        if (res?.ok && res.summary) {
          return res;
        }
        if (res?.error) errors.push(`${eid}: ${res.error}`);
      } catch (err) {
        errors.push(`${eid}: ${err?.message || err}`);
      }
    }
    return {
      ok: false,
      error: errors.join(" | ") || "本机暂无已登录的可用压缩 CLI 引擎",
    };
  }

  return {
    listEngines,
    getEngine,
    detectAll,
    resolveEngineForTask,
    summarizeWithBestEngine,
  };
}
