import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { buildEnrichedEnv, getExtraBinDirs, resolveNpmBin } from "./npm-utils.js";

const IS_WIN = process.platform === "win32";

function probeBinary(binName) {
  const dirs = getExtraBinDirs();
  const exts = IS_WIN ? [".cmd", ".exe", ".bat"] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, `${binName}${ext}`);
      try {
        if (fs.existsSync(full)) return full;
      } catch {}
    }
  }
  try {
    const res = spawnSync(IS_WIN ? "where" : "which", [binName], {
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
      return preferred || "";
    }
  } catch {}
  return "";
}

function createOptionalProbeEngine({ id, name, binName, npmPkg, installCmd, description }) {
  async function detect() {
    const binPath = probeBinary(binName);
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
        lastOutput: "未安装（可选）",
      };
    }

    return await new Promise((resolve) => {
      const proc = spawn(binPath, ["--version"], {
        env: buildEnrichedEnv(),
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
      });
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        try { proc.kill(); } catch {}
      }, 4500);
      proc.stdout.on("data", (d) => (out += d.toString("utf8")));
      proc.stderr.on("data", (d) => (err += d.toString("utf8")));
      proc.on("error", () => {
        clearTimeout(timer);
        resolve({
          engineId: id,
          name,
          optional: true,
          installCmd,
          description,
          installed: true,
          version: "",
          binPath,
          lastOutput: "已检测到可执行文件",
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

  return {
    id,
    name,
    optional: true,
    supportsLogin: id === "claude",
    installCmd,
    description,
    detect,
    listModels: () => [],
    login: ({ onProgress, onDone }) => {
      const binPath = probeBinary(binName);
      if (!binPath) {
        onDone?.({ ok: false, summary: `请先安装 ${name}` });
        return;
      }
      onProgress?.(`正在唤起 ${name} 官方登录流程...`);
      const child = spawn(binPath, ["auth", "login"], {
        env: buildEnrichedEnv(),
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: IS_WIN && /\.(cmd|bat)$/i.test(binPath),
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d.toString("utf8")));
      child.stderr.on("data", (d) => (err += d.toString("utf8")));
      child.on("error", (e) => onDone?.({ ok: false, summary: `启动登录失败：${e.message}` }));
      child.on("close", (code) => {
        const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
        onDone?.({ ok: code === 0, summary: summary || (code === 0 ? `${name} 登录完成` : `退出码 ${code}`) });
      });
    },
    runTurn: ({ onError }) => {
      onError?.(`${name} 当前仅作可选探测插槽，尚未启用直接执行`);
      return { child: null, cancel: () => {} };
    },
    cancel: () => {},
    summarize: async () => ({ supported: false }),
    update: ({ onProgress, onDone }) => {
      if (!npmPkg) {
        onDone?.({ ok: false, summary: `请手动运行可选安装命令：${installCmd}` });
        return;
      }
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
      child.on("error", (e) => {
        onDone?.({ ok: false, summary: `安装/更新失败：${e.message}` });
      });
      child.on("close", (code) => {
        const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
        onDone?.({
          ok: code === 0,
          summary: summary || (code === 0 ? `${name} 安装/更新完成` : `退出码 ${code}`),
        });
      });
    },
    uninstall: ({ onProgress, onDone }) => {
      if (!npmPkg) {
        onDone?.({ ok: false, summary: `不支持自动卸载 ${name}` });
        return;
      }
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
      child.on("error", (e) => {
        onDone?.({ ok: false, summary: `卸载失败：${e.message}` });
      });
      child.on("close", (code) => {
        const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
        onDone?.({
          ok: code === 0,
          summary: summary || (code === 0 ? `${name} 已卸载` : `退出码 ${code}`),
        });
      });
    },
  };
}

export function createOptionalCliProbes() {
  return [
    createOptionalProbeEngine({
      id: "claude",
      name: "Claude Code CLI",
      binName: "claude",
      npmPkg: "@anthropic-ai/claude-code",
      installCmd: "npm install -g @anthropic-ai/claude-code",
      description: "可选 CLI 引擎插槽（探测本机是否已装 Anthropic Claude Code，非必装）。",
    }),
  ];
}
