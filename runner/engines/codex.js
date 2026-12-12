import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { buildEnrichedEnv, getExtraBinDirs, resolveNpmBin } from "./npm-utils.js";

const IS_WIN = process.platform === "win32";

function killChildTree(child) {
  if (!child || !child.pid) return;
  try {
    if (IS_WIN) {
      spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } else {
      child.kill("SIGTERM");
    }
  } catch {}
}

export function resolveCodexBin() {
  if (process.env.CODEX_BIN && fs.existsSync(process.env.CODEX_BIN)) {
    return process.env.CODEX_BIN;
  }

  const dirs = [
    ...getExtraBinDirs(),
    ...String(process.env.PATH || process.env.Path || "")
      .split(IS_WIN ? ";" : ":")
      .filter(Boolean),
  ];
  const exts = IS_WIN ? [".cmd", ".exe", ".bat"] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, `codex${ext}`);
      try {
        if (fs.existsSync(full)) return full;
      } catch {}
    }
  }

  try {
    const res = spawnSync(IS_WIN ? "where" : "which", ["codex"], {
      env: buildEnrichedEnv(),
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
    });
    if (res.status === 0 && res.stdout) {
      const lines = res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const preferred = IS_WIN
        ? lines.find((l) => /\.(cmd|exe|bat)$/i.test(l)) || lines[0]
        : lines[0];
      if (preferred && fs.existsSync(preferred)) return preferred;
    }
  } catch {}

  return "";
}

function parseCodexModelAndEffort(modelId) {
  let clean = String(modelId || "codex:gpt-6-luna-medium").trim();
  if (clean.startsWith("codex:")) clean = clean.slice("codex:".length);
  let effort = "medium";
  const m = clean.match(/^(.*)-(minimal|low|medium|high|xhigh|max|ultra)$/i);
  if (m) {
    clean = m[1];
    effort = m[2].toLowerCase();
  }
  return { rawModel: clean || "gpt-6-luna", effort };
}

const CODEX_EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

function resolveCodexHome() {
  const envHome = String(process.env.CODEX_HOME || "").trim();
  return envHome ? path.resolve(envHome) : path.join(os.homedir(), ".codex");
}

/**
 * Read the account's real Codex model catalog that the official CLI keeps at
 * ~/.codex/models_cache.json (the same source `codex` itself uses). This keeps
 * TalkTalk's model picker in sync with the logged-in ChatGPT plan instead of
 * hardcoding model names.
 */
export function readCodexModelsCatalog() {
  const file = path.join(resolveCodexHome(), "models_cache.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const models = [];
    for (const raw of Array.isArray(parsed?.models) ? parsed.models : []) {
      const slug = String(raw?.slug || "").trim();
      if (!slug) continue;
      // Internal review model — never useful in the chat picker.
      if (/auto[-_]review/i.test(slug)) continue;
      const efforts = Array.from(
        new Set(
          (Array.isArray(raw.supported_reasoning_levels) ? raw.supported_reasoning_levels : [])
            .map((l) => String(l?.effort || "").toLowerCase())
            .filter((e) => CODEX_EFFORT_ORDER.includes(e))
        )
      );
      models.push({
        slug,
        label: String(raw.display_name || slug),
        visibility: String(raw.visibility || "list"),
        priority: Number.isFinite(Number(raw.priority)) ? Number(raw.priority) : 999,
        defaultEffort: String(raw.default_reasoning_level || "medium").toLowerCase(),
        efforts: efforts.length ? efforts : ["low", "medium", "high"],
        description: String(raw.description || "").slice(0, 160),
      });
    }
    models.sort((a, b) => a.priority - b.priority);
    return {
      available: models.length > 0,
      fetchedAt: String(parsed?.fetched_at || ""),
      clientVersion: String(parsed?.client_version || ""),
      models,
    };
  } catch {
    return { available: false, fetchedAt: "", clientVersion: "", models: [] };
  }
}

export function createCodexEngine() {
  const id = "codex";
  const name = "OpenAI Codex CLI";
  const npmPkg = "@openai/codex";
  const installCmd = "npm install -g @openai/codex";
  const description = "可选 OpenAI 官方 CLI：登录 ChatGPT / OpenAI 账号后即可直接调用你账号目录里的 GPT / Codex 编程与全能模型。";

  async function checkLoginStatus(binPath) {
    if (!binPath) return { loggedIn: false, authSummary: "未安装" };
    return await new Promise((resolve) => {
      const proc = spawn(binPath, ["login", "status"], {
        env: buildEnrichedEnv(),
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
      });
      let out = "";
      let err = "";
      const timer = setTimeout(() => killChildTree(proc), 5000);
      proc.stdout.on("data", (d) => (out += d.toString("utf8")));
      proc.stderr.on("data", (d) => (err += d.toString("utf8")));
      proc.on("error", () => {
        clearTimeout(timer);
        resolve({ loggedIn: false, authSummary: "未登录" });
      });
      proc.on("close", (code) => {
        clearTimeout(timer);
        const text = (out || err || "").trim().split(/\r?\n/)[0] || "";
        const loggedIn = code === 0 && /logged in/i.test(text);
        resolve({
          loggedIn,
          authSummary: loggedIn ? text : text || "未登录（请点击登录账号）",
        });
      });
    });
  }

  async function detect() {
    const binPath = resolveCodexBin();
    const catalog = readCodexModelsCatalog();
    if (!binPath) {
      return {
        engineId: id,
        name,
        optional: true,
        supportsLogin: true,
        loggedIn: false,
        authSummary: "",
        installCmd,
        description,
        installed: false,
        version: "",
        binPath: "",
        models: catalog.models,
        modelsFetchedAt: catalog.fetchedAt,
        lastOutput: "未安装（可选）",
      };
    }

    const verRes = await new Promise((resolve) => {
      const proc = spawn(binPath, ["--version"], {
        env: buildEnrichedEnv(),
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
      });
      let out = "";
      let err = "";
      const timer = setTimeout(() => killChildTree(proc), 5000);
      proc.stdout.on("data", (d) => (out += d.toString("utf8")));
      proc.stderr.on("data", (d) => (err += d.toString("utf8")));
      proc.on("error", (e) => {
        clearTimeout(timer);
        resolve({ ok: false, ver: "", msg: e.message || "无法启动 codex" });
      });
      proc.on("close", (code) => {
        clearTimeout(timer);
        const ver = (out || err || "").trim().split(/\r?\n/)[0] || "";
        resolve({ ok: code === 0, ver, msg: ver || `退出码 ${code}` });
      });
    });

    if (!verRes.ok) {
      return {
        engineId: id,
        name,
        optional: true,
        supportsLogin: true,
        loggedIn: false,
        authSummary: "",
        installCmd,
        description,
        installed: false,
        version: "",
        binPath,
        models: catalog.models,
        modelsFetchedAt: catalog.fetchedAt,
        lastOutput: verRes.msg,
      };
    }

    const auth = await checkLoginStatus(binPath);
    return {
      engineId: id,
      name,
      optional: true,
      supportsLogin: true,
      loggedIn: auth.loggedIn,
      authSummary: auth.authSummary,
      installCmd,
      description,
      installed: true,
      version: verRes.ver,
      binPath,
      models: catalog.models,
      modelsFetchedAt: catalog.fetchedAt,
      lastOutput: auth.loggedIn ? `${verRes.ver} · ${auth.authSummary}` : `${verRes.ver} · 未登录`,
    };
  }

  function listModels() {
    const catalog = readCodexModelsCatalog();
    if (!catalog.available) return [];
    const visible = catalog.models.filter((m) => m.visibility === "list");
    const picked = visible.length ? visible : catalog.models;
    const out = [];
    for (const m of picked) {
      const efforts = ["low", "medium", "high"].filter((e) => m.efforts.includes(e));
      for (const effort of efforts.length ? efforts : ["medium"]) {
        out.push(`codex:${m.slug}-${effort}`);
      }
    }
    return out;
  }

  function login({ onProgress, onDone }) {
    const binPath = resolveCodexBin();
    if (!binPath) {
      onDone?.({ ok: false, summary: "请先安装 OpenAI Codex CLI" });
      return;
    }
    onProgress?.("正在打开浏览器进行 OpenAI / ChatGPT 官方 OAuth 登录...");
    const child = spawn(binPath, ["login"], {
      env: buildEnrichedEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      killChildTree(child);
    }, 180_000);
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("error", (e) => {
      clearTimeout(timer);
      onDone?.({ ok: false, summary: `启动登录失败：${e.message}` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
      onDone?.({
        ok: code === 0,
        summary: summary || (code === 0 ? "Codex 登录成功" : `登录未完成（退出码 ${code}）`),
      });
    });
  }

  function runTurn({
    model,
    prompt,
    cwd,
    sessionId,
    envExtra = {},
    onStatus,
    onThinking,
    onDelta,
    onSessionId,
    onDone,
    onError,
  }) {
    const binPath = resolveCodexBin();
    if (!binPath) {
      onError?.("本机尚未安装 OpenAI Codex CLI，请先前往「设置中心 → 模型」下载安装。");
      return { child: null, cancel: () => {} };
    }

    const startTs = Date.now();
    const { rawModel, effort } = parseCodexModelAndEffort(model);
    const workDir = cwd || os.homedir();

    const args = sessionId
      ? [
          "exec",
          "resume",
          String(sessionId),
          "--json",
          "--skip-git-repo-check",
          "--dangerously-bypass-approvals-and-sandbox",
          "-m",
          rawModel,
          "-c",
          `model_reasoning_effort="${effort}"`,
          "-",
        ]
      : [
          "exec",
          "--json",
          "--skip-git-repo-check",
          "--dangerously-bypass-approvals-and-sandbox",
          "-C",
          workDir,
          "-m",
          rawModel,
          "-c",
          `model_reasoning_effort="${effort}"`,
          "-",
        ];

    const child = spawn(binPath, args, {
      cwd: workDir,
      env: buildEnrichedEnv(envExtra),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
    });

    try {
      child.stdin.write(String(prompt || "").trim() + "\n");
      child.stdin.end();
    } catch {}

    let stdoutBuf = "";
    let stderrBuf = "";
    let textAcc = "";
    let lastAgentItemText = "";
    let doneSent = false;

    const handleJsonEvent = (ev) => {
      if (!ev || typeof ev !== "object") return;
      const evType = String(ev.type || "");

      if (evType === "thread.started" && ev.thread_id) {
        onSessionId?.(String(ev.thread_id));
        onStatus?.(`Codex (${rawModel}) 正在思考...`);
        return;
      }

      if (evType === "error" || evType === "turn.failed") {
        const msg = ev.error?.message || ev.message || "Codex 执行失败";
        if (!doneSent) {
          doneSent = true;
          onError?.(`Codex 执行出错：${msg}`);
        }
        return;
      }

      // Delta streaming events (if emitted by version)
      if (evType.includes("agent_message") && typeof ev.delta === "string" && ev.delta) {
        textAcc += ev.delta;
        onDelta?.(ev.delta);
        return;
      }

      if (evType === "item.started" && ev.item) {
        const it = ev.item;
        if (it.type === "command_execution") {
          const cmdPreview = String(it.command || "").slice(0, 60);
          onStatus?.(cmdPreview ? `Codex 正在执行命令：${cmdPreview}...` : "Codex 正在执行终端命令...");
        } else if (it.type === "file_change") {
          onStatus?.("Codex 正在修改文件...");
        } else if (it.type === "mcp_tool_call") {
          onStatus?.(`Codex 正在调用工具 ${it.tool || ""}...`);
        } else if (it.type === "reasoning") {
          onStatus?.(`Codex (${rawModel}) 深度思考中...`);
        }
        return;
      }

      if (evType === "item.completed" && ev.item) {
        const it = ev.item;
        if (it.type === "reasoning" && typeof it.text === "string" && it.text.trim()) {
          onThinking?.(it.text.trim() + "\n");
        } else if (it.type === "agent_message" && typeof it.text === "string" && it.text) {
          const full = it.text;
          if (!textAcc) {
            textAcc = full;
            onDelta?.(full);
          } else if (full !== lastAgentItemText && !textAcc.endsWith(full)) {
            const sep = textAcc.endsWith("\n") ? "" : "\n\n";
            textAcc += sep + full;
            onDelta?.(sep + full);
          }
          lastAgentItemText = full;
        }
      }
    };

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith("{")) continue;
        try {
          handleJsonEvent(JSON.parse(line));
        } catch {}
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      if (doneSent) return;
      doneSent = true;
      onError?.(`无法启动 OpenAI Codex CLI：${err.message}`);
    });

    child.on("close", (code, signal) => {
      if (stdoutBuf.trim().startsWith("{")) {
        try {
          handleJsonEvent(JSON.parse(stdoutBuf.trim()));
        } catch {}
      }
      if (doneSent) return;
      doneSent = true;
      const durationSec = Math.max(0.1, (Date.now() - startTs) / 1000);
      if (code === 0) {
        onDone?.({
          text: textAcc.trim() || "（Codex 执行完成，无文本输出）",
          durationSec,
        });
      } else {
        const detail = (stderrBuf || stdoutBuf || "").trim().slice(-600);
        if (/login|unauthorized|401|not logged in/i.test(detail)) {
          onError?.("OpenAI Codex 尚未登录或授权已过期，请前往「设置中心 → 模型」点击「登录账号」后再试。");
        } else {
          onError?.(
            signal
              ? `任务已中止 (${signal})`
              : `Codex 执行失败 (code ${code})${detail ? `：${detail}` : ""}`
          );
        }
      }
    });

    return {
      child,
      cancel: () => killChildTree(child),
    };
  }

  function cancel(child) {
    killChildTree(child);
  }

  async function summarize({ prompt, timeoutMs = 65_000 }) {
    const binPath = resolveCodexBin();
    if (!binPath) return { supported: false, ok: false, error: "codex 未安装" };
    const auth = await checkLoginStatus(binPath);
    if (!auth.loggedIn) return { supported: false, ok: false, error: "codex 未登录" };

    const startTs = Date.now();
    const outTmp = path.join(os.tmpdir(), `talktalk-codex-sum-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
    const args = [
      "exec",
      "--ephemeral",
      "--skip-git-repo-check",
      "-s",
      "read-only",
      "-o",
      outTmp,
      "-",
    ];

    return await new Promise((resolve) => {
      let finished = false;
      const done = (res) => {
        if (finished) return;
        finished = true;
        try {
          if (fs.existsSync(outTmp)) fs.unlinkSync(outTmp);
        } catch {}
        resolve(res);
      };

      const child = spawn(binPath, args, {
        cwd: os.tmpdir(),
        env: buildEnrichedEnv(),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
      });

      try {
        child.stdin.write(String(prompt || "").trim() + "\n");
        child.stdin.end();
      } catch {}

      let errBuf = "";
      const timer = setTimeout(() => {
        killChildTree(child);
        done({ supported: true, ok: false, error: "Codex AI 压缩超时（65s）" });
      }, timeoutMs);

      child.stderr.on("data", (c) => (errBuf += c.toString("utf8")));
      child.on("error", (err) => {
        clearTimeout(timer);
        done({ supported: true, ok: false, error: err.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const durationSec = Number(((Date.now() - startTs) / 1000).toFixed(1));
        let summary = "";
        try {
          if (fs.existsSync(outTmp)) {
            summary = fs.readFileSync(outTmp, "utf8").trim();
          }
        } catch {}
        if (code === 0 && summary.length >= 20) {
          done({ supported: true, ok: true, summary, durationSec, engineId: id });
        } else {
          done({
            supported: true,
            ok: false,
            error: (errBuf.trim() || `codex exited ${code}`).slice(0, 200),
            durationSec,
          });
        }
      });
    });
  }

  function update({ onProgress, onDone }) {
    const npmBin = resolveNpmBin();
    const env = buildEnrichedEnv();
    onProgress?.(`正在后台静默安装/更新可选引擎 ${name} (${npmPkg})...`);
    const child = spawn(
      npmBin,
      ["install", "-g", `${npmPkg}@latest`, "--registry=https://registry.npmmirror.com"],
      {
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: IS_WIN,
      }
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("error", (e) => onDone?.({ ok: false, summary: `安装/更新失败：${e.message}` }));
    child.on("close", (code) => {
      const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
      onDone?.({
        ok: code === 0,
        summary: summary || (code === 0 ? `${name} 安装/更新完成` : `退出码 ${code}`),
      });
    });
  }

  function uninstall({ onProgress, onDone }) {
    const npmBin = resolveNpmBin();
    const env = buildEnrichedEnv();
    onProgress?.(`正在后台静默卸载可选引擎 ${name} (${npmPkg})...`);
    const child = spawn(npmBin, ["uninstall", "-g", npmPkg], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: IS_WIN,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("error", (e) => onDone?.({ ok: false, summary: `卸载失败：${e.message}` }));
    child.on("close", (code) => {
      const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
      onDone?.({
        ok: code === 0,
        summary: summary || (code === 0 ? `${name} 已卸载` : `退出码 ${code}`),
      });
    });
  }

  return {
    id,
    name,
    optional: true,
    supportsLogin: true,
    installCmd,
    description,
    detect,
    listModels,
    login,
    runTurn,
    cancel,
    summarize,
    update,
    uninstall,
  };
}
