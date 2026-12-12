import { spawn, spawnSync } from "node:child_process";

const IS_WIN = process.platform === "win32";

function probeBinary(binName) {
  try {
    const res = spawnSync(IS_WIN ? "where" : "which", [binName], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
    });
    if (res.status === 0 && res.stdout) {
      return res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || "";
    }
  } catch {}
  return "";
}

function createOptionalProbeEngine({ id, name, binName, installCmd, description }) {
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
    installCmd,
    description,
    detect,
    listModels: () => [],
    runTurn: ({ onError }) => {
      onError?.(`${name} 当前仅作可选探测插槽，尚未启用直接执行`);
      return { child: null, cancel: () => {} };
    },
    cancel: () => {},
    summarize: async () => ({ supported: false }),
    update: ({ onDone }) => {
      onDone?.({ ok: false, summary: `请手动运行可选安装命令：${installCmd}` });
    },
  };
}

export function createOptionalCliProbes() {
  return [
    createOptionalProbeEngine({
      id: "claude",
      name: "Claude Code CLI",
      binName: "claude",
      installCmd: "npm install -g @anthropic-ai/claude-code",
      description: "可选 CLI 引擎插槽（探测本机是否已装 Anthropic Claude Code，非必装）。",
    }),
    createOptionalProbeEngine({
      id: "codex",
      name: "OpenAI Codex CLI",
      binName: "codex",
      installCmd: "npm install -g @openai/codex",
      description: "可选 CLI 引擎插槽（探测本机是否已装 OpenAI Codex CLI，非必装）。",
    }),
  ];
}
