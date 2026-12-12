import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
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

export function resolveOpenCodeBin() {
  if (process.env.OPENCODE_BIN && fs.existsSync(process.env.OPENCODE_BIN)) {
    return process.env.OPENCODE_BIN;
  }

  const home = os.homedir();
  const candidates = [];

  if (IS_WIN) {
    const pathDirs = [
      ...getExtraBinDirs(),
      ...String(process.env.PATH || process.env.Path || "").split(";").filter(Boolean),
    ];
    for (const dir of pathDirs) {
      candidates.push(path.join(dir, "node_modules", "@opencode", "cli", "bin", "opencode.exe"));
      candidates.push(path.join(dir, "node_modules", "opencode-ai", "bin", "opencode.exe"));
      candidates.push(path.join(dir, "opencode.exe"));
    }
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    candidates.push(path.join(appData, "npm", "node_modules", "@opencode", "cli", "bin", "opencode.exe"));
    candidates.push(path.join(appData, "npm", "node_modules", "opencode-ai", "bin", "opencode.exe"));
    candidates.push(path.join(home, ".opencode", "bin", "opencode.exe"));
    // Common scoop node path
    const nodeDir = path.dirname(process.execPath);
    candidates.push(path.join(nodeDir, "bin", "node_modules", "@opencode", "cli", "bin", "opencode.exe"));
    candidates.push(path.join(nodeDir, "node_modules", "@opencode", "cli", "bin", "opencode.exe"));
  } else {
    candidates.push(
      path.join(home, ".opencode", "bin", "opencode"),
      path.join(home, ".local", "bin", "opencode"),
      "/opt/homebrew/bin/opencode",
      "/usr/local/bin/opencode"
    );
  }

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) return c;
    } catch {}
  }

  // Fallback via where / which
  try {
    const probe = spawnSync(IS_WIN ? "where" : "which", ["opencode"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
    });
    if (probe.status === 0 && probe.stdout) {
      const lines = probe.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      for (const line of lines) {
        if (IS_WIN && (line.endsWith(".cmd") || line.endsWith(".ps1"))) {
          const dir = path.dirname(line);
          const exe1 = path.join(dir, "node_modules", "@opencode", "cli", "bin", "opencode.exe");
          const exe2 = path.join(dir, "node_modules", "opencode-ai", "bin", "opencode.exe");
          if (fs.existsSync(exe1)) return exe1;
          if (fs.existsSync(exe2)) return exe2;
        }
        if (fs.existsSync(line) && (!IS_WIN || line.endsWith(".exe"))) {
          return line;
        }
      }
    }
  } catch {}

  return "";
}

function buildInlineConfig(apiProviderConfig) {
  const rawModel = String(apiProviderConfig?.rawModel || "deepseek-flash").trim();
  const baseUrl = String(apiProviderConfig?.baseUrl || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const apiKey = String(apiProviderConfig?.apiKey || "").trim();
  const label = String(apiProviderConfig?.label || rawModel);

  return JSON.stringify({
    provider: {
      "talktalk-api": {
        npm: "@ai-sdk/openai-compatible",
        name: apiProviderConfig?.providerName || "TalkTalk API",
        options: {
          baseURL: baseUrl,
          apiKey,
        },
        models: {
          [rawModel]: {
            name: label,
          },
        },
      },
    },
  });
}

function describeToolCall(toolName) {
  const t = String(toolName || "").toLowerCase();
  if (/bash|shell|cmd|terminal/.test(t)) return "正在执行终端命令...";
  if (/read|cat|view/.test(t)) return "正在读取文件内容...";
  if (/edit|write|patch/.test(t)) return "正在修改文件...";
  if (/grep|glob|find|search|list/.test(t)) return "正在检索代码与目录...";
  if (/web|fetch/.test(t)) return "正在获取网络信息...";
  return toolName ? `正在调用工具 ${toolName}...` : "正在调用本机工具...";
}

export function createOpenCodeEngine() {
  const id = "opencode";
  const name = "OpenCode CLI";
  const installCmd = "npm install -g @opencode/cli";
  const description = "可选通用 Agent CLI：隐性托管 DeepSeek / 智谱 GLM 等官方 API，赋予完整文件/终端/部署能力（未安装时自动降级云端纯聊）。";

  async function detect() {
    const binPath = resolveOpenCodeBin();
    if (!binPath) {
      return {
        engineId: id,
        name,
        optional: true,
        installCmd,
        description,
        installed: false,
        version: "",
        binPath: "",
        lastOutput: "未安装（可选）· 可一键安装或自动降级云端纯聊",
      };
    }

    return await new Promise((resolve) => {
      const proc = spawn(binPath, ["--version"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        killChildTree(proc);
      }, 6000);
      proc.stdout.on("data", (d) => (out += d.toString("utf8")));
      proc.stderr.on("data", (d) => (err += d.toString("utf8")));
      proc.on("error", (e) => {
        clearTimeout(timer);
        resolve({
          engineId: id,
          name,
          optional: true,
          installCmd,
          description,
          installed: false,
          version: "",
          binPath,
          lastOutput: e.message || "无法启动 opencode",
        });
      });
      proc.on("close", (code) => {
        clearTimeout(timer);
        const ver = (out || err || "").trim().split(/\r?\n/)[0] || "";
        resolve({
          engineId: id,
          name,
          optional: true,
          installCmd,
          description,
          installed: code === 0,
          version: code === 0 ? ver : "",
          binPath,
          lastOutput: ver || (code === 0 ? "已就绪" : `退出码 ${code}`),
        });
      });
    });
  }

  function listModels() {
    return ["deepseek:*", "glm:*"];
  }

  function runTurn({
    taskId,
    prompt,
    cwd,
    sessionId,
    apiProviderConfig,
    envExtra = {},
    onStatus,
    onThinking,
    onDelta,
    onSessionId,
    onDone,
    onError,
  }) {
    const binPath = resolveOpenCodeBin();
    if (!binPath) {
      onError?.("本机尚未安装可选引擎 OpenCode CLI（请先在设置中心安装或切换云端模式）");
      return { child: null, cancel: () => {} };
    }
    if (!apiProviderConfig?.apiKey || !apiProviderConfig?.rawModel) {
      onError?.("缺少官方 API Key 或模型配置，无法唤醒 OpenCode 托管执行");
      return { child: null, cancel: () => {} };
    }

    const startTs = Date.now();
    const rawModel = String(apiProviderConfig.rawModel).trim();
    const inlineCfg = buildInlineConfig(apiProviderConfig);

    // Avoid Windows command-line length limit (~32KB) by writing long prompts to a temp file
    let tempPromptFile = null;
    const args = [
      "run",
      "--standalone",
      "--auto",
      "--archived",
      "--format",
      "json",
      "--thinking",
      "--model",
      `talktalk-api/${rawModel}`,
    ];
    if (sessionId) {
      args.push("--session", String(sessionId));
    }
    const cleanPrompt = String(prompt || "").trim();
    if (cleanPrompt.length > 5000) {
      const tmpDir = path.join(os.tmpdir(), "talktalk-opencode-prompts");
      fs.mkdirSync(tmpDir, { recursive: true });
      tempPromptFile = path.join(tmpDir, `prompt-${crypto.randomBytes(6).toString("hex")}.txt`);
      fs.writeFileSync(tempPromptFile, cleanPrompt, "utf8");
      args.push("--file", tempPromptFile, "请阅读并严格执行附带任务文件中的完整指令并直接回复老板。");
    } else {
      args.push(cleanPrompt);
    }

    const cleanupTemp = () => {
      if (tempPromptFile) {
        try { fs.unlinkSync(tempPromptFile); } catch {}
        tempPromptFile = null;
      }
    };

    const child = spawn(binPath, args, {
      cwd: cwd || os.homedir(),
      env: {
        ...process.env,
        ...envExtra,
        OPENCODE_CONFIG_CONTENT: inlineCfg,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });

    let stdoutBuf = "";
    let stderrBuf = "";
    let textAcc = "";
    let lastPartTextById = new Map();
    let doneSent = false;

    const handleJsonEvent = (ev) => {
      if (!ev || typeof ev !== "object") return;
      const sid = ev.sessionID || ev.sessionId || ev.part?.sessionID || ev.info?.sessionID;
      if (sid && typeof sid === "string") {
        onSessionId?.(sid);
      }

      const evType = String(ev.type || "").toLowerCase();

      // OpenCode v2 JSON event stream shapes
      if (evType === "error") {
        const msg = ev.error?.data?.message || ev.error?.message || ev.message || JSON.stringify(ev.error || ev);
        if (!doneSent) {
          doneSent = true;
          cleanupTemp();
          onError?.(`OpenCode 执行出错：${msg}`);
        }
        return;
      }

      if (evType === "text" || evType === "message.part.updated" || evType === "part") {
        const part = ev.part || ev;
        const partType = String(part.type || evType).toLowerCase();
        const partId = part.id || "default";

        if (partType === "text") {
          const delta = typeof ev.delta === "string" ? ev.delta : "";
          const fullPartText = typeof part.text === "string" ? part.text : "";
          if (delta) {
            textAcc += delta;
            onDelta?.(delta);
          } else if (fullPartText) {
            const prev = lastPartTextById.get(partId) || "";
            if (fullPartText.startsWith(prev)) {
              const diff = fullPartText.slice(prev.length);
              if (diff) {
                textAcc += diff;
                onDelta?.(diff);
              }
            } else if (fullPartText !== prev) {
              textAcc += fullPartText;
              onDelta?.(fullPartText);
            }
            lastPartTextById.set(partId, fullPartText);
          }
          return;
        }

        if (partType === "reasoning" || partType === "thinking") {
          const delta = typeof ev.delta === "string" ? ev.delta : "";
          const fullReasoning = typeof part.text === "string" ? part.text : "";
          if (delta) {
            onThinking?.(delta);
          } else if (fullReasoning) {
            const prev = lastPartTextById.get(`think:${partId}`) || "";
            const diff = fullReasoning.startsWith(prev) ? fullReasoning.slice(prev.length) : fullReasoning;
            if (diff) onThinking?.(diff);
            lastPartTextById.set(`think:${partId}`, fullReasoning);
          }
          return;
        }

        if (partType === "tool" || partType === "tool_use" || partType === "tool-invocation") {
          const toolName = part.tool || part.name || part.state?.title || "";
          onStatus?.(describeToolCall(toolName));
          return;
        }
      }

      if (evType === "reasoning" || evType === "thinking") {
        const txt = ev.delta || ev.text || ev.part?.text || "";
        if (txt) onThinking?.(txt);
        return;
      }

      if (evType === "tool_use" || evType === "tool_call" || evType === "tool") {
        const toolName = ev.tool || ev.part?.tool || ev.name || "";
        onStatus?.(describeToolCall(toolName));
        return;
      }

      if (evType === "step_start") {
        onStatus?.("OpenCode 正在规划执行步骤...");
        return;
      }

      // Generic fallback if event directly carries content/text
      if (typeof ev.content === "string" && ev.content && !ev.part) {
        textAcc += ev.content;
        onDelta?.(ev.content);
      }
    };

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith("{")) {
          try {
            handleJsonEvent(JSON.parse(line));
            continue;
          } catch {}
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      cleanupTemp();
      if (doneSent) return;
      doneSent = true;
      onError?.(`无法启动 OpenCode CLI：${err.message}`);
    });

    child.on("close", (code, signal) => {
      cleanupTemp();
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
          text: textAcc.trim() || "（执行完成，无文本输出）",
          durationSec,
        });
      } else {
        const detail = (stderrBuf || stdoutBuf || "").trim().slice(-600);
        onError?.(
          signal
            ? `任务已中止 (${signal})`
            : `OpenCode 执行失败 (code ${code})${detail ? `：${detail}` : ""}`
        );
      }
    });

    return {
      child,
      cancel: () => {
        cleanupTemp();
        killChildTree(child);
      },
    };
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
    const registryArgs = ["--registry=https://registry.npmmirror.com"];
    onProgress?.("正在后台静默安装/更新可选引擎 OpenCode CLI (@opencode/cli)...");
    const child = spawn(npmBin, ["install", "-g", "@opencode/cli@latest", ...registryArgs], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: IS_WIN,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("error", (e) => {
      onDone?.({ ok: false, summary: `安装/更新失败：${e.message}` });
    });
    child.on("close", (code) => {
      const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
      onDone?.({
        ok: code === 0,
        summary: summary || (code === 0 ? "OpenCode CLI 安装/更新完成" : `退出码 ${code}`),
      });
    });
  }

  function uninstall({ onProgress, onDone }) {
    const npmBin = resolveNpmBin();
    const env = buildEnrichedEnv();
    onProgress?.("正在后台静默卸载可选引擎 OpenCode CLI...");
    const child = spawn(npmBin, ["uninstall", "-g", "@opencode/cli", "opencode-ai"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: IS_WIN,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("error", (e) => {
      onDone?.({ ok: false, summary: `卸载失败：${e.message}` });
    });
    child.on("close", (code) => {
      const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
      onDone?.({
        ok: code === 0,
        summary: summary || (code === 0 ? "OpenCode CLI 已卸载" : `退出码 ${code}`),
      });
    });
  }

  return {
    id,
    name,
    optional: true,
    installCmd,
    description,
    detect,
    listModels,
    runTurn,
    cancel,
    summarize,
    update,
    uninstall,
  };
}
