import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Shanghai (UTC+8)
const MCODE_FORBIDDEN_RE = /\b(product-portal|xingyun-app|joycode)\b/i;
const TRIVIAL_RE =
  /^(好的?|嗯+|哦+|收到|谢谢|感谢|可以|行|继续|ok|yes|no|1|2|3|a|b|c|\?|？|重启|pull.*|同步|刷新|测试|试试|在吗|你好|晚安|早安)[!！。.~～?？]*$/i;

function getShanghaiNow(ts = Date.now()) {
  const d = new Date(ts + TZ_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, "0");
  const wdNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: wdNames[d.getUTCDay()],
    formatted: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} (${wdNames[d.getUTCDay()]})`,
  };
}

export function createProactiveBrain({
  dataDir,
  getGatekeeperProvider,
  getLastUserChatAt,
  onProactiveTrigger,
  onStateChanged,
}) {
  const filePath = path.join(dataDir, "open-loops.json");

  function defaultState() {
    return {
      enabled: true,
      activeHours: { start: 10, end: 22.5 }, // 10:00 - 22:30 Asia/Shanghai
      lastSweepAt: null,
      lastSweepResult: "",
      loops: [],
    };
  }

  function loadState() {
    const base = defaultState();
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        if (parsed && typeof parsed === "object") {
          base.enabled = parsed.enabled !== false;
          if (parsed.activeHours) base.activeHours = { ...base.activeHours, ...parsed.activeHours };
          base.lastSweepAt = parsed.lastSweepAt || null;
          base.lastSweepResult = parsed.lastSweepResult || "";
          if (Array.isArray(parsed.loops)) base.loops = parsed.loops;
        }
      }
    } catch (err) {
      console.warn("[proactive] failed to load open-loops.json:", err.message);
    }
    return base;
  }

  let state = loadState();
  let saveTimer = null;
  let sweepTimer = null;
  let sweeping = false;

  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        const tmp = `${filePath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
        fs.renameSync(tmp, filePath);
      } catch (err) {
        console.warn("[proactive] failed to save open-loops.json:", err.message);
      }
    }, 300);
  }

  function publicState() {
    const sortedLoops = state.loops
      .slice()
      .sort((a, b) => {
        if (a.status === "open" && b.status !== "open") return -1;
        if (a.status !== "open" && b.status === "open") return 1;
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
      })
      .slice(0, 120);
    return {
      enabled: state.enabled,
      activeHours: state.activeHours,
      lastSweepAt: state.lastSweepAt,
      lastSweepResult: state.lastSweepResult,
      loops: sortedLoops,
    };
  }

  function notifyChanged() {
    scheduleSave();
    onStateChanged?.(publicState());
  }

  function setEnabled(enabled) {
    state.enabled = Boolean(enabled);
    notifyChanged();
    return publicState();
  }

  function updateLoopStatus(loopId, status, note = "") {
    const target = state.loops.find((l) => l.id === loopId);
    if (!target) return null;
    target.status = status;
    target.updatedAt = Date.now();
    if (status === "done") target.completedAt = Date.now();
    if (note) {
      if (!Array.isArray(target.history)) target.history = [];
      target.history.push({ at: Date.now(), action: status, note });
    }
    notifyChanged();
    return target;
  }

  function deleteLoop(loopId) {
    const idx = state.loops.findIndex((l) => l.id === loopId);
    if (idx < 0) return false;
    state.loops.splice(idx, 1);
    notifyChanged();
    return true;
  }

  async function callGatekeeperJson(systemPrompt, userPrompt) {
    const prov = getGatekeeperProvider?.();
    if (!prov || !prov.apiKey) return null;
    const baseUrl = String(prov.baseUrl || "https://api.deepseek.com/v1").replace(/\/+$/, "");
    const model = prov.model || "deepseek-flash";
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${prov.apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 500,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(18000),
    });
    if (!resp.ok) {
      throw new Error(`Gatekeeper HTTP ${resp.status}`);
    }
    const data = await resp.json();
    const raw = data?.choices?.[0]?.message?.content || "";
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      const m = raw.match(/\{[\s\S]*\}/);
      return m ? JSON.parse(m[0]) : null;
    }
  }

  // ---- 1) Post-turn background Open-Loop extraction & auto-closure ----
  async function analyzeTurnForOpenLoops({ session, userText, replyText }) {
    if (!state.enabled) return null;
    if (!session || session.kind !== "assistant") return null;
    const u = String(userText || "").trim();
    const r = String(replyText || "").trim();
    if (!u || u.length < 7 || u.startsWith("/") || TRIVIAL_RE.test(u)) return null;
    if (MCODE_FORBIDDEN_RE.test(u) || MCODE_FORBIDDEN_RE.test(r)) return null;

    const nowInfo = getShanghaiNow();
    const existingOpen = state.loops
      .filter((l) => l.status === "open")
      .slice(0, 12)
      .map((l) => ({ id: l.id, title: l.title, timeWindow: l.timeWindow, summary: l.summary }));

    const sys = [
      "你是个人助理后台的「未闭环事项（Open Loops）提取器」，模仿 Meta Muse 的状态追踪机制。",
      "你的任务是从老板和助理的最新一轮对话中：",
      "1) 判断是否产生了值得记住并在合适时机主动跟进的「未闭环事项」（例如：老板提到今晚/明天/周末/下周/某天要做某事、还在纠结某个决定、等某个条件就绪后再推进、计划给朋友看某项目等）。",
      "2) 注意：如果老板只是随便寒暄、已经立刻做完的事、或者纯问答没有后续动作，不要强行提取（newLoop 设为 null）。",
      "3) 同时检查【当前已有的未闭环事项】，如果老板在本轮对话里明确表示某件事已经做完/取消/放弃，把对应 id 放进 closeIds。",
      "严格输出 JSON：",
      '{"newLoop": null | {"title": "16字以内标题", "summary": "60字以内背景与目标", "timeWindow": "模糊时间窗如 今晚/明天下午/本周末/下月初/随时", "urgency": 1到10的整数, "suggestedPingHint": "建议在什么时间点或场景主动找老板"}, "closeIds": ["已完成事项id"]}',
    ].join("\n");

    const usr = [
      `当前时间：${nowInfo.formatted}`,
      `当前已有未闭环事项：${JSON.stringify(existingOpen)}`,
      `老板刚才说：${u.slice(0, 400)}`,
      `助理回复摘要：${r.slice(0, 300)}`,
    ].join("\n\n");

    try {
      const parsed = await callGatekeeperJson(sys, usr);
      if (!parsed || typeof parsed !== "object") return null;
      let changed = false;
      let createdLoop = null;

      // Auto-close completed loops
      if (Array.isArray(parsed.closeIds)) {
        for (const cid of parsed.closeIds) {
          const hit = state.loops.find((l) => l.id === cid && l.status === "open");
          if (hit) {
            hit.status = "done";
            hit.completedAt = Date.now();
            hit.updatedAt = Date.now();
            if (!Array.isArray(hit.history)) hit.history = [];
            hit.history.push({ at: Date.now(), action: "done", note: "对话中检测到已自然闭环" });
            changed = true;
          }
        }
      }

      // Add new open loop (deduplicate similar title)
      const nl = parsed.newLoop;
      if (nl && typeof nl === "object" && String(nl.title || "").trim()) {
        const title = String(nl.title).trim().slice(0, 36);
        const dup = state.loops.find(
          (l) => l.status === "open" && (l.title === title || l.title.includes(title) || title.includes(l.title))
        );
        if (dup) {
          dup.summary = String(nl.summary || dup.summary).trim().slice(0, 140);
          dup.timeWindow = String(nl.timeWindow || dup.timeWindow).trim().slice(0, 32);
          dup.urgency = Math.max(1, Math.min(10, Number(nl.urgency) || dup.urgency || 6));
          dup.suggestedPingHint = String(nl.suggestedPingHint || dup.suggestedPingHint || "").trim().slice(0, 100);
          dup.updatedAt = Date.now();
          changed = true;
        } else {
          const now = Date.now();
          createdLoop = {
            id: `loop_${crypto.randomBytes(5).toString("hex")}`,
            title,
            summary: String(nl.summary || title).trim().slice(0, 140),
            timeWindow: String(nl.timeWindow || "近期").trim().slice(0, 32),
            urgency: Math.max(1, Math.min(10, Number(nl.urgency) || 6)),
            suggestedPingHint: String(nl.suggestedPingHint || "").trim().slice(0, 100),
            sourceSessionId: session.id,
            botId: session.botId || "edith",
            sourceText: u.slice(0, 220),
            status: "open",
            pingCount: 0,
            lastPingAt: null,
            cooldownUntil: now + 35 * 60 * 1000, // At least 35 min before first proactive ping
            createdAt: now,
            updatedAt: now,
            completedAt: null,
            history: [{ at: now, action: "created", note: `从对话中感知到未闭环事项（${String(nl.timeWindow || "近期")}）` }],
          };
          state.loops.unshift(createdLoop);
          if (state.loops.length > 200) state.loops.splice(200);
          changed = true;
        }
      }

      if (changed) notifyChanged();
      return createdLoop;
    } catch (err) {
      console.warn("[proactive] analyzeTurnForOpenLoops skipped:", err.message);
      return null;
    }
  }

  // ---- 2) Periodic Proactive Heartbeat + Gatekeeper Scoring ----
  async function runProactiveSweep({ manual = false } = {}) {
    if (sweeping) return { ok: false, reason: "巡检正在进行中" };
    if (!manual && !state.enabled) return { ok: false, reason: "主动大脑已关闭" };

    const now = Date.now();
    const nowInfo = getShanghaiNow(now);
    const curHourFloat = nowInfo.hour + nowInfo.minute / 60;

    // Quiet hours guard (never disturb during sleep unless manually tested)
    const startH = Number(state.activeHours?.start ?? 10);
    const endH = Number(state.activeHours?.end ?? 22.5);
    if (!manual && (curHourFloat < startH || curHourFloat > endH)) {
      return { ok: true, skipped: true, reason: "非活跃作息时段，静默守夜" };
    }

    // Recent chat guard (don't interrupt while boss is actively chatting)
    const lastChatAt = Number(getLastUserChatAt?.() || 0);
    if (!manual && lastChatAt > 0 && now - lastChatAt < 20 * 60 * 1000) {
      return { ok: true, skipped: true, reason: "老板刚聊过天，暂不打扰" };
    }

    // Empty queue guard: zero open loops ready -> zero LLM calls!
    const candidates = state.loops.filter(
      (l) =>
        l.status === "open" &&
        (l.pingCount || 0) < 3 &&
        (manual || !l.cooldownUntil || l.cooldownUntil <= now)
    );
    if (candidates.length === 0) {
      state.lastSweepAt = now;
      state.lastSweepResult = "当前无待跟进未闭环事项（零消耗跳过）";
      notifyChanged();
      return { ok: true, triggered: false, reason: state.lastSweepResult };
    }

    sweeping = true;
    try {
      const sys = [
        "你是个人 AI 助理（伊迪丝/小七）的「主动触达门控（Proactive Gatekeeper）」，对标 Meta Muse。",
        "给你当前时间、老板作息习惯（每天约 13:00-22:00 精力最旺）以及待跟进的【未闭环事项列表】。",
        "请你严格判断是否应该【就是现在】主动发一条消息给老板：",
        "- 只有当某件事的时间窗刚好到了/临近截止/现在提醒价值极高且不会显得唐突时，才打高分（>= 8）并设 shouldPing=true。",
        "- 如果时间还早（比如明天或下周的事，现在没必要催）或价值不够高，坚决设 shouldPing=false（宁缺毋滥，绝不烦人！）。",
        "- 每次巡检最多只挑 1 件最值得现在说的高价值事项。",
        "严格输出 JSON：",
        '{"shouldPing": true或false, "loopId": "选中事项的id或null", "score": 1到10整数, "reason": "简短中文判断理由", "angle": "如果触达，建议小七用什么自然切入点并顺手帮老板准备什么内容"}',
      ].join("\n");

      const usr = [
        `当前时间：${nowInfo.formatted}`,
        manual ? "（注：老板正在手动测试巡检，如确有合适事项可按正常标准评估）" : "",
        `距老板上次发消息已过去：${lastChatAt ? Math.round((now - lastChatAt) / 60000) + " 分钟" : "较久"}`,
        `待评估未闭环事项：\n${JSON.stringify(
          candidates.slice(0, 10).map((l) => ({
            id: l.id,
            title: l.title,
            summary: l.summary,
            timeWindow: l.timeWindow,
            urgency: l.urgency,
            suggestedPingHint: l.suggestedPingHint,
            pingCount: l.pingCount || 0,
            createdHoursAgo: Number(((now - (l.createdAt || now)) / 3600000).toFixed(1)),
          })),
          null,
          2
        )}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const decision = await callGatekeeperJson(sys, usr);
      state.lastSweepAt = now;

      if (!decision || !decision.shouldPing || Number(decision.score || 0) < 8 || !decision.loopId) {
        const reason = decision?.reason || "当前时间点暂无需打扰老板";
        state.lastSweepResult = `静默放过（最高分 ${decision?.score ?? 0}/10）：${reason}`;
        notifyChanged();
        return { ok: true, triggered: false, reason: state.lastSweepResult };
      }

      const picked = candidates.find((l) => l.id === decision.loopId);
      if (!picked) {
        state.lastSweepResult = "门控未命中有效事项，继续静默";
        notifyChanged();
        return { ok: true, triggered: false, reason: state.lastSweepResult };
      }

      picked.pingCount = (picked.pingCount || 0) + 1;
      picked.lastPingAt = now;
      picked.cooldownUntil = now + 6 * 3600 * 1000; // 6-hour cooldown after pinging
      picked.updatedAt = now;
      if (!Array.isArray(picked.history)) picked.history = [];
      picked.history.push({
        at: now,
        action: "pinged",
        note: `主动大脑放行（${decision.score}/10）：${decision.reason || "时机合适"}`,
      });
      state.lastSweepResult = `已主动触达「${picked.title}」（${decision.score}/10）`;
      notifyChanged();

      await onProactiveTrigger?.(picked, {
        score: decision.score,
        reason: decision.reason || "",
        angle: decision.angle || "",
      });

      return { ok: true, triggered: true, loop: picked, reason: state.lastSweepResult };
    } catch (err) {
      state.lastSweepAt = now;
      state.lastSweepResult = `巡检跳过：${err.message}`;
      notifyChanged();
      return { ok: false, reason: err.message };
    } finally {
      sweeping = false;
    }
  }

  function startHeartbeat() {
    if (sweepTimer) return;
    // Sweep every 30 minutes (empty queue = 0 LLM calls)
    sweepTimer = setInterval(() => {
      runProactiveSweep({ manual: false }).catch((err) => {
        console.warn("[proactive] sweep error:", err.message);
      });
    }, 30 * 60 * 1000);
  }

  return {
    publicState,
    setEnabled,
    updateLoopStatus,
    deleteLoop,
    analyzeTurnForOpenLoops,
    runProactiveSweep,
    startHeartbeat,
  };
}
