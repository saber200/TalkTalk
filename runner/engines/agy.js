import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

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

export function createAgyEngine({
  agyBin,
  agyMode = "",
  agySkipPermissions = true,
  getActiveSlotId,
  buildEnvForSlot,
  describeStepType,
}) {
  const id = "antigravity";
  const name = "Antigravity (agy)";
  const installCmd = "Antigravity 官方安装包自带 agy CLI";
  const description = "可选 Google Antigravity 官方 CLI：提供 Gemini 4 全系模型与原生本机工具/浏览器能力。";

  function buildSlotEnv(extra = {}) {
    const slotId = typeof getActiveSlotId === "function" ? getActiveSlotId() : "default";
    const base = typeof buildEnvForSlot === "function" ? buildEnvForSlot(slotId) : process.env;
    return { ...base, ...extra };
  }

  async function detect() {
    return await new Promise((resolve) => {
      const proc = spawn(agyBin, ["--version"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
      let out = "";
      let err = "";
      const timer = setTimeout(() => killChildTree(proc), 5000);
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
          installed: false,
          version: "",
          binPath: agyBin,
          lastOutput: "未检测到官方 agy CLI（可选）",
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
          binPath: agyBin,
          lastOutput: ver || (code === 0 ? "已就绪" : `退出码 ${code}`),
        });
      });
    });
  }

  function listModels() {
    return ["gemini-*"];
  }

  function runTurn({
    model,
    prompt,
    cwd,
    sessionId,
    envExtra = {},
    displayActor = "助理",
    onStatus,
    onThinking,
    onDelta,
    onSessionId,
    onResetSession,
    onDone,
    onError,
  }) {
    const args = [
      "--model",
      model || "gemini-4-neon-medium",
      "--output-format",
      "stream-json",
    ];
    if (agyMode) {
      args.push("--mode", agyMode);
    }
    if (agySkipPermissions) {
      args.push("--dangerously-skip-permissions");
    }
    if (sessionId) {
      args.push("--conversation", String(sessionId));
    }
    args.push(`-p=${prompt}`);

    const startTs = Date.now();
    const child = spawn(agyBin, args, {
      cwd: cwd || os.homedir(),
      env: buildSlotEnv(envExtra),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });

    let stdoutBuf = "";
    let stderrBuf = "";
    let textAcc = "";
    let doneSent = false;

    // Live transcript.jsonl tailer for streaming model thinking steps
    let trackedConvId = sessionId || null;
    let transcriptPath = trackedConvId
      ? path.join(os.homedir(), ".gemini", "antigravity-cli", "brain", trackedConvId, ".system_generated", "logs", "transcript.jsonl")
      : "";
    let transcriptOffset = 0;
    if (transcriptPath && fs.existsSync(transcriptPath)) {
      try {
        transcriptOffset = fs.statSync(transcriptPath).size || 0;
      } catch {}
    }
    let transcriptLineRem = "";
    const seenThinkingSteps = new Set();

    const pollTranscriptThinking = () => {
      if (!trackedConvId) return;
      if (!transcriptPath) {
        transcriptPath = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain", trackedConvId, ".system_generated", "logs", "transcript.jsonl");
      }
      if (!fs.existsSync(transcriptPath)) return;
      let statSize = 0;
      try {
        statSize = fs.statSync(transcriptPath).size || 0;
      } catch {
        return;
      }
      if (statSize <= transcriptOffset) return;
      const toRead = Math.min(statSize - transcriptOffset, 256 * 1024);
      const buf = Buffer.alloc(toRead);
      let fd = null;
      try {
        fd = fs.openSync(transcriptPath, "r");
        const bytesRead = fs.readSync(fd, buf, 0, toRead, transcriptOffset);
        transcriptOffset += bytesRead;
        const chunkStr = transcriptLineRem + buf.toString("utf8", 0, bytesRead);
        const lines = chunkStr.split(/\r?\n/);
        transcriptLineRem = lines.pop() || "";
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed || !trimmed.startsWith("{")) continue;
          let obj;
          try {
            obj = JSON.parse(trimmed);
          } catch {
            continue;
          }
          const stepKey = `${obj.step_index ?? ""}:${obj.created_at ?? ""}`;
          if (typeof obj.thinking === "string" && obj.thinking.trim() && !seenThinkingSteps.has(stepKey)) {
            seenThinkingSteps.add(stepKey);
            const parts = [obj.thinking.trim()];
            if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) {
              const toolNames = obj.tool_calls
                .map((t) => t?.name || t?.tool_name || "")
                .filter(Boolean)
                .slice(0, 4);
              if (toolNames.length > 0) {
                parts.push(`→ 执行动作：${toolNames.join("、")}`);
              }
            }
            onThinking?.(parts.join("\n") + "\n\n");
          }
        }
      } catch {
        // ignore transient read lock
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {}
        }
      }
    };

    let thinkingPollTimer = setInterval(pollTranscriptThinking, 600);
    const stopThinkingTail = () => {
      try {
        pollTranscriptThinking();
      } catch {}
      if (thinkingPollTimer) {
        clearInterval(thinkingPollTimer);
        thinkingPollTimer = null;
      }
    };

    const trackCid = (cid) => {
      if (!cid) return;
      if (!trackedConvId) {
        trackedConvId = cid;
        transcriptPath = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain", cid, ".system_generated", "logs", "transcript.jsonl");
        transcriptOffset = 0;
      }
      onSessionId?.(cid);
    };

    const emitDone = (finalText, reportedDurationSec) => {
      if (doneSent) return;
      doneSent = true;
      stopThinkingTail();
      const wallSec = Math.max(0.1, (Date.now() - startTs) / 1000);
      const safeDurationSec =
        typeof reportedDurationSec === "number" && reportedDurationSec > 0 && reportedDurationSec <= wallSec * 3 + 30
          ? reportedDurationSec
          : wallSec;
      onDone?.({
        text: finalText || textAcc || "（无文本输出）",
        durationSec: safeDurationSec,
      });
    };

    const emitError = (errText) => {
      if (doneSent) return;
      doneSent = true;
      stopThinkingTail();
      onError?.(errText, textAcc);
    };

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("{")) return;
      let ev;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        return;
      }

      if (ev.event === "init" && ev.conversation_id) {
        trackCid(ev.conversation_id);
        onStatus?.(`${displayActor} 思考中...`);
        return;
      }

      if (ev.event === "step_update" && ev.step_update) {
        const su = ev.step_update;
        if (su.conversation_id) trackCid(su.conversation_id);
        if (su.step_type === "agent_response") {
          if (su.text_delta) {
            textAcc += su.text_delta;
            onDelta?.(su.text_delta);
          }
        } else if (su.step_type && su.step_type !== "user_input") {
          const label = describeStepType ? describeStepType(su.tool_name || su.step_type) : "";
          if (label) onStatus?.(label);
        }
        return;
      }

      if (ev.event === "result" && ev.result) {
        const r = ev.result;
        if (r.conversation_id) trackCid(r.conversation_id);
        if (r.status && r.status !== "SUCCESS") {
          const errMsg = String(r.error || r.response || `agy status: ${r.status}`);
          if (sessionId && /conversation|not found|invalid/i.test(errMsg)) {
            onResetSession?.();
          }
          emitError(errMsg);
        } else {
          const finalResp = (r.response || textAcc || "").trim();
          if (!finalResp && Array.isArray(r.denied_actions) && r.denied_actions.length > 0) {
            const deniedList = r.denied_actions
              .map((a) => a.display_name || a.action || "unknown")
              .join(", ");
            emitError(
              `工具权限被 agy 拦截（${deniedList}），非交互模式无法弹窗审批。请确认 Runner 已开启 --dangerously-skip-permissions 或检查 settings.json 权限配置。`
            );
            return;
          }
          emitDone(r.response || textAcc, r.duration_seconds);
        }
      }
    };

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      let nl;
      while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, nl);
        stdoutBuf = stdoutBuf.slice(nl + 1);
        handleLine(line);
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });

    child.on("error", (err) => {
      emitError(`未检测到或无法启动官方 Antigravity CLI (${agyBin})：${err.message}。可在设置中心切换 OpenCode / Codex / Claude Code 或云端 API。`);
    });

    child.on("close", (code, signal) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      if (doneSent) return;
      if (signal === "SIGTERM" || signal === "SIGKILL") {
        emitDone(textAcc ? `${textAcc}\n\n（已手动停止）` : "（已停止生成）");
        return;
      }
      if (code === 0) {
        emitDone(textAcc);
      } else {
        if (sessionId && /conversation|not found|invalid/i.test(stderrBuf)) {
          onResetSession?.();
        }
        emitError(stderrBuf.trim() || `agy 退出码 ${code}`);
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

  async function summarize({ prompt, model, timeoutMs = 65_000 }) {
    const st = await detect();
    if (!st.installed) {
      return { supported: false, ok: false, error: "agy 未安装" };
    }
    const startTs = Date.now();
    const args = [
      "--output-format",
      "text",
      "--disable-slash-commands",
      "--effort",
      "low",
      "--print-timeout",
      "65s",
    ];
    if (model && typeof model === "string" && model.trim() && !model.includes(":")) {
      args.push("--model", model.trim());
    }
    args.push(`-p=${prompt}`);

    return await new Promise((resolve) => {
      let finished = false;
      const done = (res) => {
        if (finished) return;
        finished = true;
        resolve(res);
      };

      let child;
      try {
        child = spawn(agyBin, args, {
          cwd: os.tmpdir(),
          env: buildSlotEnv(),
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
          shell: false,
        });
      } catch (err) {
        done({ supported: true, ok: false, error: `启动 agy 压缩失败: ${err.message}` });
        return;
      }

      let outBuf = "";
      let errBuf = "";
      const timer = setTimeout(() => {
        killChildTree(child);
        done({ supported: true, ok: false, error: "agy AI 压缩超时（65s）" });
      }, timeoutMs);

      child.stdout.on("data", (c) => (outBuf += c.toString("utf8")));
      child.stderr.on("data", (c) => (errBuf += c.toString("utf8")));
      child.on("error", (err) => {
        clearTimeout(timer);
        done({ supported: true, ok: false, error: err.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const durationSec = Number(((Date.now() - startTs) / 1000).toFixed(1));
        const cleaned = outBuf.trim();
        if (code === 0 && cleaned.length >= 20) {
          done({ supported: true, ok: true, summary: cleaned, durationSec, engineId: id });
        } else {
          done({
            supported: true,
            ok: false,
            error: (errBuf.trim() || `agy exited ${code}`).slice(0, 200),
            durationSec,
          });
        }
      });
    });
  }

  function update({ onProgress, onDone }) {
    onProgress?.("正在后台静默检查官方 Antigravity CLI 更新...");
    const child = spawn(agyBin, ["update"], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("error", (e) => onDone?.({ ok: false, summary: `静默更新失败：${e.message}` }));
    child.on("close", (code) => {
      const summary = (out || err || "").trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 160);
      onDone?.({
        ok: code === 0,
        summary: summary || (code === 0 ? "已是最新版本" : `退出码 ${code}`),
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
  };
}
