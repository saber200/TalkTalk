import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { buildEnrichedEnv, getExtraBinDirs, resolveNpmBin } from "./npm-utils.js";
import {
  buildSanitizedClaudeEnv,
  enforceClaudePreFlight,
  loadSafeguardState,
  probeClaudeEgress,
  publicSafeguardView,
  saveSafeguardState,
  updateClaudeSafeguardConfig,
} from "./claude-safeguard.js";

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

export function resolveClaudeBin() {
  if (process.env.CLAUDE_BIN && fs.existsSync(process.env.CLAUDE_BIN)) {
    return process.env.CLAUDE_BIN;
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
      const full = path.join(dir, `claude${ext}`);
      try {
        if (fs.existsSync(full)) return full;
      } catch {}
    }
  }

  try {
    const res = spawnSync(IS_WIN ? "where" : "which", ["claude"], {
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

function buildModelsForSubscription(loggedIn, subscriptionType) {
  if (!loggedIn) return [];
  const sub = String(subscriptionType || "").toLowerCase();
  const isProOrAbove = !sub || /pro|max|team|enterprise|api|console|anthropic/i.test(sub);
  const models = [
    { slug: "sonnet", label: "Claude Sonnet · Claude Code", description: "均衡主力编程与全能模型" },
    { slug: "haiku", label: "Claude Haiku · Claude Code", description: "极速轻量 · 高频快答" },
  ];
  if (isProOrAbove) {
    models.unshift({
      slug: "opus",
      label: "Claude Opus · Claude Code",
      description: "旗舰深度推理 · 复杂工程架构",
    });
  }
  return models;
}

function describeClaudeTool(name) {
  const t = String(name || "").toLowerCase();
  if (/bash|shell/.test(t)) return "Claude 正在执行终端命令...";
  if (/read/.test(t)) return "Claude 正在读取文件...";
  if (/edit|write|multiedit/.test(t)) return "Claude 正在修改文件...";
  if (/grep|glob|ls/.test(t)) return "Claude 正在检索代码...";
  if (/web|fetch|search/.test(t)) return "Claude 正在检索网络...";
  return name ? `Claude 正在调用 ${name}...` : "Claude 正在调用工具...";
}

export function createClaudeEngine() {
  const id = "claude";
  const name = "Claude Code CLI";
  const npmPkg = "@anthropic-ai/claude-code";
  const installCmd = "npm install -g @anthropic-ai/claude-code";
  const description = "可选 Anthropic 官方 CLI：登录 Claude Pro / Max 或 Console 账号后即可直接调用 Claude Opus / Sonnet / Haiku。";

  async function checkLoginStatus(binPath, state) {
    if (!binPath) return { loggedIn: false, authSummary: "未安装", subscriptionType: "" };
    const { env } = buildSanitizedClaudeEnv(buildEnrichedEnv(), state);
    return await new Promise((resolve) => {
      const proc = spawn(binPath, ["auth", "status"], {
        env,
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
        resolve({ loggedIn: false, authSummary: "未登录", subscriptionType: "" });
      });
      proc.on("close", (code) => {
        clearTimeout(timer);
        const raw = (out || err || "").trim();
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch {}
        if (parsed && typeof parsed === "object") {
          const loggedIn = Boolean(parsed.loggedIn);
          const sub = String(parsed.subscriptionType || parsed.authMethod || "");
          resolve({
            loggedIn,
            subscriptionType: sub,
            authSummary: loggedIn
              ? `已登录${sub ? ` (${sub})` : ""}`
              : "未登录（请点击登录账号）",
          });
          return;
        }
        const loggedIn = code === 0 && !/not logged in|false/i.test(raw);
        resolve({
          loggedIn,
          subscriptionType: "",
          authSummary: loggedIn ? (raw.split(/\r?\n/)[0] || "已登录") : "未登录（请点击登录账号）",
        });
      });
    });
  }

  async function getFreshOrCachedSafeguard(forceProbe = false) {
    const st = loadSafeguardState();
    const ageMs = st.lastAudit?.checkedAt ? Date.now() - st.lastAudit.checkedAt : Infinity;
    if (forceProbe || !st.lastAudit || ageMs > 5 * 60 * 1000) {
      const audit = await probeClaudeEgress(st);
      st.lastAudit = audit;
      saveSafeguardState(st);
    }
    return { state: st, safeguard: publicSafeguardView(st) };
  }

  async function detect({ forceAudit = false } = {}) {
    const { state: sgState, safeguard } = await getFreshOrCachedSafeguard(forceAudit);
    const binPath = resolveClaudeBin();
    if (!binPath) {
      return {
        engineId: id,
        name,
        optional: true,
        supportsLogin: true,
        loggedIn: false,
        authSummary: "",
        models: [],
        safeguard,
        installCmd,
        description,
        installed: false,
        version: "",
        binPath: "",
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
        resolve({ ok: false, ver: "", msg: e.message || "无法启动 claude" });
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
        models: [],
        safeguard,
        installCmd,
        description,
        installed: false,
        version: "",
        binPath,
        lastOutput: verRes.msg,
      };
    }

    const auth = await checkLoginStatus(binPath, sgState);
    const models = buildModelsForSubscription(auth.loggedIn, auth.subscriptionType);
    return {
      engineId: id,
      name,
      optional: true,
      supportsLogin: true,
      loggedIn: auth.loggedIn,
      authSummary: auth.authSummary,
      models,
      safeguard,
      installCmd,
      description,
      installed: true,
      version: verRes.ver,
      binPath,
      lastOutput: auth.loggedIn
        ? `${verRes.ver} · ${auth.authSummary}${models.length ? ` · ${models.length} 个可用模型` : ""}`
        : `${verRes.ver} · 未登录`,
    };
  }

  function listModels() {
    return ["claude:opus", "claude:sonnet", "claude:haiku"];
  }

  async function login({ onProgress, onDone }) {
    const binPath = resolveClaudeBin();
    if (!binPath) {
      onDone?.({ ok: false, summary: "请先安装 Claude Code CLI" });
      return;
    }
    onProgress?.("🛡️ 防封护盾正在预检出口地区与代理纯净度...");
    const pre = await enforceClaudePreFlight();
    if (!pre.allowed) {
      onDone?.({
        ok: false,
        summary: `🛡️ ${pre.audit.summary}`,
      });
      return;
    }
    const { env } = buildSanitizedClaudeEnv(buildEnrichedEnv(), pre.state);
    onProgress?.(
      `🛡️ 护盾放行 [${pre.audit.country} · ${pre.audit.ip}]，正在打开浏览器进行 Anthropic 官方 OAuth 登录...`
    );
    const child = spawn(binPath, ["auth", "login"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => killChildTree(child), 180_000);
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
        summary: summary || (code === 0 ? "Claude Code 登录成功" : `登录未完成（退出码 ${code}）`),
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
    const binPath = resolveClaudeBin();
    if (!binPath) {
      onError?.("本机尚未安装 Claude Code CLI，请先前往「设置中心 → 模型」下载安装。");
      return { child: null, cancel: () => {} };
    }

    const startTs = Date.now();
    let rawModel = String(model || "claude:sonnet").trim();
    if (rawModel.startsWith("claude:")) rawModel = rawModel.slice("claude:".length);
    rawModel = rawModel.replace(/-(low|medium|high)$/i, "") || "sonnet";
    const workDir = cwd || os.homedir();

    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--dangerously-skip-permissions",
      "--model",
      rawModel,
    ];
    if (sessionId) {
      args.push("--resume", String(sessionId));
    }

    const handle = {
      child: null,
      cancelled: false,
      cancel: () => {
        handle.cancelled = true;
        if (handle.child) killChildTree(handle.child);
      },
    };

    (async () => {
      onStatus?.("🛡️ Claude 防封护盾正在预检出口 IP 与地区锁...");
      const pre = await enforceClaudePreFlight();
      if (handle.cancelled) return;
      if (!pre.allowed) {
        onError?.(`🛡️ ${pre.audit.summary}`);
        return;
      }

      const { env, strippedVars } = buildSanitizedClaudeEnv(buildEnrichedEnv(envExtra), pre.state);
      if (strippedVars.length > 0) {
        onStatus?.(`🛡️ 已自动剥离高危第三方反代环境变量 (${strippedVars.join(", ")})，正在唤醒 Claude...`);
      } else {
        onStatus?.(`🛡️ 护盾已锁定 [${pre.audit.country}] 出口，正在唤醒 Claude (${rawModel})...`);
      }

      const child = spawn(binPath, args, {
        cwd: workDir,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
      });
      handle.child = child;
      if (handle.cancelled) {
        killChildTree(child);
        return;
      }

      try {
        child.stdin.write(String(prompt || "").trim() + "\n");
        child.stdin.end();
      } catch {}

      let stdoutBuf = "";
      let stderrBuf = "";
      let textAcc = "";
      let thinkingAcc = "";
      let doneSent = false;

      const handleJsonEvent = (ev) => {
        if (!ev || typeof ev !== "object") return;
        if (ev.session_id) {
          onSessionId?.(String(ev.session_id));
        }

        if (ev.type === "system" && ev.subtype === "init") {
          onStatus?.(`Claude (${rawModel}) 正在思考...`);
          return;
        }

        if (ev.type === "assistant" && Array.isArray(ev.message?.content)) {
          for (const block of ev.message.content) {
            if (!block || typeof block !== "object") continue;
            if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking) {
              const full = block.thinking;
              const diff = full.startsWith(thinkingAcc) ? full.slice(thinkingAcc.length) : full;
              if (diff) {
                thinkingAcc = full.startsWith(thinkingAcc) ? full : thinkingAcc + full;
                onThinking?.(diff);
              }
            } else if (block.type === "tool_use") {
              onStatus?.(describeClaudeTool(block.name));
            } else if (block.type === "text" && typeof block.text === "string" && block.text) {
              const full = block.text;
              const diff = full.startsWith(textAcc) ? full.slice(textAcc.length) : full;
              if (diff) {
                textAcc = full.startsWith(textAcc) ? full : textAcc + diff;
                onDelta?.(diff);
              }
            }
          }
          return;
        }

        if (ev.type === "result") {
          if (ev.is_error) {
            if (!doneSent) {
              doneSent = true;
              onError?.(`Claude Code 执行出错：${ev.result || "未知错误"}`);
            }
          } else if (typeof ev.result === "string" && ev.result && !textAcc) {
            textAcc = ev.result;
            onDelta?.(ev.result);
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
        onError?.(`无法启动 Claude Code CLI：${err.message}`);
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
            text: textAcc.trim() || "（Claude Code 执行完成，无文本输出）",
            durationSec,
          });
        } else {
          const detail = (stderrBuf || stdoutBuf || "").trim().slice(-600);
          if (/login|unauthorized|401|not logged in|authentication/i.test(detail)) {
            onError?.("Claude Code 尚未登录或授权已过期，请前往「设置中心 → 模型」点击「登录账号」后再试。");
          } else {
            onError?.(
              signal
                ? `任务已中止 (${signal})`
                : `Claude Code 执行失败 (code ${code})${detail ? `：${detail}` : ""}`
            );
          }
        }
      });
    })().catch((err) => {
      onError?.(`Claude 防封护盾预检异常：${err?.message || err}`);
    });

    return handle;
  }

  function cancel(child) {
    killChildTree(child);
  }

  async function summarize() {
    return { supported: false };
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

  async function configureSafeguard(patch = {}) {
    return await updateClaudeSafeguardConfig(patch);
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
    configureSafeguard,
  };
}
