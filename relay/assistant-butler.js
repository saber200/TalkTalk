import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Shanghai (UTC+8)

function toShanghaiParts(ts = Date.now()) {
  const d = new Date(ts + TZ_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    dayOfWeek: d.getUTCDay(),
  };
}

function fromShanghaiParts({ year, month, day, hour, minute, second = 0 }) {
  return Date.UTC(year, month - 1, day, hour, minute, second) - TZ_OFFSET_MS;
}

export function formatShanghaiTime(ts) {
  const now = toShanghaiParts(Date.now());
  const p = toShanghaiParts(ts);
  const pad = (n) => String(n).padStart(2, "0");
  const hm = `${pad(p.hour)}:${pad(p.minute)}`;
  const todayStart = fromShanghaiParts({ year: now.year, month: now.month, day: now.day, hour: 0, minute: 0 });
  const diffDays = Math.floor((ts - todayStart) / 86400000);
  if (diffDays === 0) return `今天 ${hm}`;
  if (diffDays === 1) return `明天 ${hm}`;
  if (diffDays === 2) return `后天 ${hm}`;
  return `${p.month}/${p.day} ${hm}`;
}

function parseChineseNumber(str) {
  const s = String(str || "").trim();
  if (!s) return NaN;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s === "半") return 0.5;
  const digitMap = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (s in digitMap) return digitMap[s];
  if (s === "十") return 10;
  const m = s.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) {
    const tens = m[1] ? digitMap[m[1]] : 1;
    const ones = m[2] ? digitMap[m[2]] : 0;
    return tens * 10 + ones;
  }
  return NaN;
}

// ---- Natural-language Chinese reminder parser ----
function parseNaturalReminder(rawText, nowTs = Date.now()) {
  const text = String(rawText || "").trim();
  if (!text || text.length > 260) return null;
  if (!/(提醒我|叫我|喊我|定个?闹钟|设个?提醒|定时提醒)/.test(text)) return null;

  let triggerAt = null;
  let repeat = "none";

  // 1) Relative: "10分钟后" / "一分钟后" / "半小时后" / "两小时后" / "30秒后"
  const relMatch = text.match(
    /(\d+(?:\.\d+)?|[零一二两三四五六七八九十半]{1,3})\s*(秒钟?|分钟|分|个小时|小时)\s*(?:之?后|以后)/
  );
  if (relMatch) {
    const val = parseChineseNumber(relMatch[1]);
    const unit = relMatch[2];
    if (Number.isFinite(val) && val > 0) {
      let ms = 0;
      if (unit.startsWith("秒")) ms = val * 1000;
      else if (unit.startsWith("分")) ms = val * 60 * 1000;
      else ms = val * 3600 * 1000;
      if (ms >= 10000 && ms <= 30 * 86400000) {
        triggerAt = nowTs + Math.round(ms);
      }
    }
  }

  // 2) Absolute or recurring time: "每天17:30", "明天下午3点半", "今晚21点", "18:00提醒我"
  if (!triggerAt) {
    const isDaily = /每天|每日/.test(text);
    const isWeekly = /每周|每星期/.test(text);
    if (isDaily) repeat = "daily";
    else if (isWeekly) repeat = "weekly";

    let dayOffset = 0;
    if (/后天/.test(text)) dayOffset = 2;
    else if (/明天|明早|明晚/.test(text)) dayOffset = 1;

    const timeMatch = text.match(
      /(早上|上午|中午|下午|傍晚|晚上|今晚|明早|明晚)?\s*(\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*(?:[:：](\d{1,2})|[点时]\s*(半|(\d{1,2}|[零一二三四五六七八九十]{1,3})\s*分?)?)/
    );
    if (timeMatch) {
      const period = timeMatch[1] || "";
      let hour = parseChineseNumber(timeMatch[2]);
      let minute = 0;
      if (timeMatch[3] !== undefined) {
        minute = Number(timeMatch[3]);
      } else if (timeMatch[4] === "半") {
        minute = 30;
      } else if (timeMatch[5] !== undefined) {
        minute = parseChineseNumber(timeMatch[5]);
      }

      if (Number.isFinite(hour) && Number.isFinite(minute) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        if (/(下午|傍晚|晚上|今晚|明晚)/.test(period) && hour >= 1 && hour <= 11) {
          hour += 12;
        } else if (period === "中午" && hour >= 1 && hour <= 4) {
          hour += 12;
        }
        const nowParts = toShanghaiParts(nowTs);
        let candidate = fromShanghaiParts({
          year: nowParts.year,
          month: nowParts.month,
          day: nowParts.day + dayOffset,
          hour,
          minute,
        });
        if (dayOffset === 0 && candidate <= nowTs + 15000) {
          candidate += 86400000;
        }
        triggerAt = candidate;
      }
    }
  }

  if (!triggerAt || !Number.isFinite(triggerAt)) return null;

  // Extract clean reminder content after trigger verb
  let content = "";
  const afterVerb = text.match(/(?:提醒我|叫我|喊我|定个?闹钟|设个?提醒|定时提醒)[：:，,\s]*(.+)$/);
  if (afterVerb && afterVerb[1]) {
    content = afterVerb[1].trim();
  } else {
    content = text;
  }
  content = content
    .replace(/^[去要该记得一下]+/, "")
    .replace(/[。！!？?]+$/, "")
    .trim()
    .slice(0, 120);
  if (!content) content = text.slice(0, 80);

  return {
    title: content.slice(0, 32),
    content,
    triggerAt,
    repeat,
    sourceText: text.slice(0, 200),
  };
}

// ---- Implicit future-todo detector (always asks boss to confirm before scheduling) ----
const IMPLICIT_ACTION_RE =
  /(要|得|需要|打算|准备|计划|记得|别忘|去|发|开会|看|交|做|写|买|续费|测试|上线|跟进|问|处理|改|整理|同步|迁移|开干|联系|回复|提交|审核|验收)/;
const CONFIRM_YES_RE =
  /^(好的?|好呀|好滴|好嘞|嗯+|可以|行|定吧|设吧|确认|要|要的|帮我定|定一下|记一下|ok|yes)[!！。.~～]*$/i;

function detectImplicitReminder(rawText, nowTs = Date.now()) {
  const text = String(rawText || "").trim();
  if (!text || text.length < 7 || text.length > 260) return null;
  if (text.startsWith("/")) return null;
  // Explicit reminder already handled by parseNaturalReminder
  if (/(提醒我|叫我|喊我|定个?闹钟|设个?提醒|定时提醒)/.test(text)) return null;
  if (!IMPLICIT_ACTION_RE.test(text)) return null;
  // Skip pure questions like "明天会下雨吗？"
  if (/[吗么？?]$/.test(text) && !/(要不要|是不是得|记得)/.test(text)) return null;

  let triggerAt = null;
  let repeat = "none";
  const nowParts = toShanghaiParts(nowTs);

  // 1) Relative time: "半小时后我要发视频"
  const relMatch = text.match(
    /(\d+(?:\.\d+)?|[零一二两三四五六七八九十半]{1,3})\s*(分钟|分|个小时|小时)\s*(?:之?后|以后)/
  );
  if (relMatch) {
    const val = parseChineseNumber(relMatch[1]);
    const unit = relMatch[2];
    if (Number.isFinite(val) && val > 0) {
      const ms = unit.startsWith("分") ? val * 60000 : val * 3600000;
      if (ms >= 60000 && ms <= 30 * 86400000) triggerAt = nowTs + Math.round(ms);
    }
  }

  // 2) Day + optional time: "明天下午要给朋友看幕间", "下月5号开干", "周五下午3点开会", "今晚要整理资料"
  if (!triggerAt) {
    if (/每天|每日/.test(text)) repeat = "daily";
    else if (/每周|每星期/.test(text)) repeat = "weekly";

    let targetYear = nowParts.year;
    let targetMonth = nowParts.month;
    let targetDay = nowParts.day;
    let hasDateAnchor = false;

    const monthDayMatch = text.match(/(下个月|下月|每月)?\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*号/);
    const weekdayMatch = text.match(/(下周|这周|本周|周|星期)([一二三四五六日天])/);

    if (/后天/.test(text)) {
      targetDay += 2;
      hasDateAnchor = true;
    } else if (/明天|明早|明晚/.test(text)) {
      targetDay += 1;
      hasDateAnchor = true;
    } else if (/今晚|今天/.test(text)) {
      hasDateAnchor = true;
    } else if (weekdayMatch) {
      const wdMap = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
      const targetWd = wdMap[weekdayMatch[2]];
      let diff = (targetWd - nowParts.dayOfWeek + 7) % 7;
      if (weekdayMatch[1] === "下周") diff = diff === 0 ? 7 : diff + (nowParts.dayOfWeek > targetWd ? 0 : 7);
      else if (diff === 0) diff = 7;
      targetDay += diff;
      hasDateAnchor = true;
    } else if (monthDayMatch) {
      const dayNum = parseChineseNumber(monthDayMatch[2]);
      if (Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31) {
        if (monthDayMatch[1] === "下个月" || monthDayMatch[1] === "下月" || dayNum <= nowParts.day) {
          targetMonth += 1;
          if (targetMonth > 12) {
            targetMonth = 1;
            targetYear += 1;
          }
        }
        targetDay = dayNum;
        hasDateAnchor = true;
      }
    }

    const timeMatch = text.match(
      /(早上|上午|中午|下午|傍晚|晚上|今晚|明早|明晚)?\s*(\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*(?:[:：](\d{1,2})|[点时]\s*(半|(\d{1,2}|[零一二三四五六七八九十]{1,3})\s*分?)?)/
    );

    if (timeMatch) {
      const period = timeMatch[1] || "";
      let hour = parseChineseNumber(timeMatch[2]);
      let minute = 0;
      if (timeMatch[3] !== undefined) minute = Number(timeMatch[3]);
      else if (timeMatch[4] === "半") minute = 30;
      else if (timeMatch[5] !== undefined) minute = parseChineseNumber(timeMatch[5]);

      if (Number.isFinite(hour) && Number.isFinite(minute) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        if (/(下午|傍晚|晚上|今晚|明晚)/.test(period) && hour >= 1 && hour <= 11) hour += 12;
        else if (period === "中午" && hour >= 1 && hour <= 4) hour += 12;
        let candidate = fromShanghaiParts({ year: targetYear, month: targetMonth, day: targetDay, hour, minute });
        if (!hasDateAnchor && candidate <= nowTs + 60000) candidate += 86400000;
        triggerAt = candidate;
      }
    } else if (hasDateAnchor) {
      // Smart default time matching boss's 13:00-22:00 schedule
      let hour = 13;
      let minute = 30;
      if (/早上|上午|明早/.test(text)) {
        hour = 10;
        minute = 0;
      } else if (/下午/.test(text)) {
        hour = 14;
        minute = 0;
      } else if (/晚上|今晚|明晚/.test(text)) {
        hour = 20;
        minute = 0;
      }
      const candidate = fromShanghaiParts({ year: targetYear, month: targetMonth, day: targetDay, hour, minute });
      if (candidate > nowTs + 60000) triggerAt = candidate;
    }
  }

  if (!triggerAt || !Number.isFinite(triggerAt) || triggerAt <= nowTs + 30000) return null;

  const content = text.replace(/[。！!？?]+$/, "").trim().slice(0, 120);
  return {
    id: `sug_${crypto.randomBytes(5).toString("hex")}`,
    title: content.slice(0, 32),
    content,
    triggerAt,
    timeLabel: formatShanghaiTime(triggerAt),
    repeat,
    sourceText: text.slice(0, 200),
    status: "pending_confirm",
    createdAt: nowTs,
  };
}

// ---- Value gate for silent background memory extraction ----
const MCODE_FORBIDDEN_RE = /\b(product-portal|xingyun-app|joycode)\b/i;
const TRIVIAL_USER_RE =
  /^(好的?|嗯+|哦+|收到|谢谢|感谢|可以|行|继续|ok|yes|no|1|2|3|a|b|c|重启|pull.*|git\s+pull.*|同步|刷新|测试|试试|在吗|你好|哈喽|早安|晚安|没问题|知道了|明白|干吧|开工吧|跑吧|加上|接上|停掉.*)[!！。.~～?？]*$/i;

const SIGNAL_RULES = [
  {
    category: "偏好",
    context: "preferences",
    tags: ["assistant-auto", "preferences"],
    re: /(以后|每次|习惯|喜欢|不喜欢|偏好|风格|别再|不要用|不要|禁止|一律|默认|称呼|口吻|格式|太长|简短)/,
  },
  {
    category: "决策",
    context: "decisions",
    tags: ["assistant-auto", "decisions"],
    re: /(拍板|决定|定下来|定了|作废|推翻|废弃|停用|不续|改用|切换到|迁移到|统一|架构|原则|铁律|红线|方案|优先级|暂缓|归档)/,
  },
  {
    category: "待办",
    context: "workflow",
    tags: ["assistant-auto", "workflow"],
    re: /(提醒我|待办|计划|下周|明天|下个月|5号|月底|到期|买|续费|deadline|记得|帮我记住|别忘了)/,
  },
  {
    category: "项目",
    context: "projects",
    tags: ["assistant-auto", "projects"],
    re: /(项目|上线|验收|大咪|福宝|幕间|TalkTalk|Hindsight|抖音|小红书|短剧|漫剧|剧本|房车|插件|画布|即梦)/i,
  },
];

function evaluateSilentMemoryCandidate(userText, replyText) {
  const u = String(userText || "").trim();
  const r = String(replyText || "").trim();
  if (!u || u.length < 8) return null;
  if (u.startsWith("/")) return null;
  if (TRIVIAL_USER_RE.test(u)) return null;
  if (MCODE_FORBIDDEN_RE.test(u) || MCODE_FORBIDDEN_RE.test(r)) return null;
  if (u.includes("[会话移交指令")) return null;
  if (/^(刚是不是|为啥|为什么|怎么|断连|loading|卡了|报错)/i.test(u) && u.length < 28) return null;

  let matched = null;
  for (const rule of SIGNAL_RULES) {
    if (rule.re.test(u)) {
      matched = rule;
      break;
    }
  }
  if (!matched) {
    // Only capture longer substantive statements even without explicit keywords
    if (u.length < 48) return null;
    matched = {
      category: "对话要点",
      context: "experience",
      tags: ["assistant-auto", "workflow"],
    };
  }

  const cleanUser = u.replace(/\s+/g, " ").slice(0, 260);
  const cleanReply = r
    .replace(/```[\s\S]*?```/g, "[代码]")
    .replace(/\s+/g, " ")
    .slice(0, 180);

  const summary = cleanUser.length > 42 ? `${cleanUser.slice(0, 41)}…` : cleanUser;
  const content = cleanReply
    ? `老板在助理对话中提出：${cleanUser}\n助理回应要点：${cleanReply}`
    : `老板在助理对话中提出：${cleanUser}`;

  return {
    category: matched.category,
    context: matched.context,
    tags: matched.tags,
    summary,
    content,
  };
}

export function createAssistantButler({
  dataDir,
  hindsightRequest,
  hindsightBankId,
  onReminderFired,
  onRemindersChanged,
}) {
  const remindersFile = path.join(dataDir, "reminders.json");
  let reminders = [];
  let saveTimer = null;
  let heartbeatTimer = null;
  // Pending confirmation suggestions per session: suggestionId -> suggestion
  const pendingSuggestions = new Map();

  function loadReminders() {
    try {
      if (fs.existsSync(remindersFile)) {
        const arr = JSON.parse(fs.readFileSync(remindersFile, "utf8"));
        if (Array.isArray(arr)) return arr;
      }
    } catch (err) {
      console.warn("[butler] failed to load reminders:", err.message);
    }
    return [];
  }

  function scheduleSaveReminders() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        const tmp = remindersFile + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(reminders, null, 2), "utf8");
        fs.renameSync(tmp, remindersFile);
      } catch (err) {
        console.warn("[butler] failed to save reminders:", err.message);
      }
    }, 300);
  }

  reminders = loadReminders();

  function publicReminders() {
    return reminders
      .slice()
      .sort((a, b) => {
        if (a.status === "pending" && b.status !== "pending") return -1;
        if (a.status !== "pending" && b.status === "pending") return 1;
        if (a.status === "pending" && b.status === "pending") {
          return (a.triggerAt || 0) - (b.triggerAt || 0);
        }
        const aRecent = a.completedAt || a.cancelledAt || a.lastFiredAt || a.createdAt || 0;
        const bRecent = b.completedAt || b.cancelledAt || b.lastFiredAt || b.createdAt || 0;
        return bRecent - aRecent;
      })
      .slice(0, 500);
  }

  function createReminder({
    sessionId,
    botId = "edith",
    title,
    content,
    triggerAt,
    repeat = "none",
    wakeAssistant = true,
    source = "manual",
    sourceText = "",
  }) {
    const now = Date.now();
    const item = {
      id: `rem_${crypto.randomBytes(6).toString("hex")}`,
      sessionId: String(sessionId || ""),
      botId: String(botId || "edith"),
      title: String(title || content || "定时提醒").trim().slice(0, 48),
      content: String(content || title || "定时提醒").trim().slice(0, 200),
      sourceText: String(sourceText || "").trim().slice(0, 240),
      triggerAt: Number(triggerAt),
      repeat: ["none", "daily", "weekly"].includes(repeat) ? repeat : "none",
      wakeAssistant: Boolean(wakeAssistant),
      source,
      status: "pending",
      createdAt: now,
      lastFiredAt: null,
      completedAt: null,
      cancelledAt: null,
      history: [{ action: "created", at: now, note: source === "chat" ? "对话创建" : source === "confirmed" ? "老板确认创建" : "手动创建" }],
    };
    reminders.unshift(item);
    if (reminders.length > 500) reminders.splice(500);
    scheduleSaveReminders();
    onRemindersChanged?.(publicReminders());
    return item;
  }

  function completeReminder(id) {
    const target = reminders.find((r) => r.id === id);
    if (!target) return null;
    const now = Date.now();
    target.status = "completed";
    target.completedAt = now;
    if (!Array.isArray(target.history)) target.history = [];
    target.history.push({ action: "completed", at: now, note: "标记已完成" });
    scheduleSaveReminders();
    onRemindersChanged?.(publicReminders());
    return target;
  }

  function reopenReminder(id, nextTriggerAt) {
    const target = reminders.find((r) => r.id === id);
    if (!target) return null;
    const now = Date.now();
    const ts = Number.isFinite(Number(nextTriggerAt)) && Number(nextTriggerAt) > now
      ? Number(nextTriggerAt)
      : now + 10 * 60 * 1000;
    target.status = "pending";
    target.triggerAt = ts;
    target.completedAt = null;
    target.cancelledAt = null;
    if (!Array.isArray(target.history)) target.history = [];
    target.history.push({
      action: "reopened",
      at: now,
      note: `重新设定至 ${formatShanghaiTime(ts)}`,
    });
    scheduleSaveReminders();
    onRemindersChanged?.(publicReminders());
    return target;
  }

  function cancelReminder(id) {
    const target = reminders.find((r) => r.id === id);
    if (!target) return null;
    const now = Date.now();
    target.status = "cancelled";
    target.cancelledAt = now;
    if (!Array.isArray(target.history)) target.history = [];
    target.history.push({ action: "cancelled", at: now, note: "手动取消" });
    scheduleSaveReminders();
    onRemindersChanged?.(publicReminders());
    return target;
  }

  function deleteReminder(id) {
    const idx = reminders.findIndex((r) => r.id === id);
    if (idx < 0) return false;
    reminders.splice(idx, 1);
    scheduleSaveReminders();
    onRemindersChanged?.(publicReminders());
    return true;
  }

  function savePendingSuggestion(sessionId, botId, messageId, suggestion) {
    const record = {
      ...suggestion,
      sessionId,
      botId,
      messageId,
    };
    pendingSuggestions.set(suggestion.id, record);
    // Prune stale suggestions older than 6 hours
    const cutoff = Date.now() - 6 * 3600000;
    for (const [k, v] of pendingSuggestions.entries()) {
      if ((v.createdAt || 0) < cutoff) pendingSuggestions.delete(k);
    }
    return record;
  }

  function findLatestPendingSuggestionForSession(sessionId) {
    let latest = null;
    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const sug of pendingSuggestions.values()) {
      if (sug.sessionId === sessionId && sug.status === "pending_confirm" && (sug.createdAt || 0) >= cutoff) {
        if (!latest || sug.createdAt > latest.createdAt) latest = sug;
      }
    }
    return latest;
  }

  function confirmSuggestion(suggestionId) {
    const sug = pendingSuggestions.get(suggestionId);
    if (!sug || sug.status !== "pending_confirm") return null;
    sug.status = "confirmed";
    const created = createReminder({
      sessionId: sug.sessionId,
      botId: sug.botId,
      title: sug.title,
      content: sug.content,
      sourceText: sug.sourceText,
      triggerAt: sug.triggerAt,
      repeat: sug.repeat,
      wakeAssistant: true,
      source: "confirmed",
    });
    return { suggestion: sug, reminder: created };
  }

  function dismissSuggestion(suggestionId) {
    const sug = pendingSuggestions.get(suggestionId);
    if (!sug) return null;
    sug.status = "dismissed";
    return sug;
  }

  async function recallForReminder(rem) {
    const q = `${rem.content} ${rem.sourceText || ""}`.trim().slice(0, 260);
    if (!q) return [];
    try {
      const bankEnc = encodeURIComponent(hindsightBankId);
      const res = await Promise.race([
        hindsightRequest(`/v1/default/banks/${bankEnc}/memories/recall`, {
          method: "POST",
          body: JSON.stringify({ query: q, budget: "low", max_tokens: 800 }),
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("recall_timeout")), 2800)),
      ]);
      const items = Array.isArray(res?.results) ? res.results : [];
      const out = [];
      const seen = new Set();
      for (const it of items) {
        const txt = String(it?.text || "").replace(/\s+/g, " ").trim();
        if (!txt || seen.has(txt)) continue;
        seen.add(txt);
        out.push(txt.length > 150 ? `${txt.slice(0, 149)}…` : txt);
        if (out.length >= 4) break;
      }
      return out;
    } catch {
      return [];
    }
  }

  // ---- 1) Pre-turn auto recall & reminder injection (assistant sessions ONLY) ----
  async function buildAutoInjectContext({
    session,
    userText,
    autoCreatedReminder,
    suggestedReminder,
    confirmedByReplyReminder,
  }) {
    if (!session || session.kind !== "assistant") return { contextText: "", recalledCount: 0 };
    const query = String(userText || "").trim();
    const sections = [];
    let recalledCount = 0;

    if (autoCreatedReminder) {
      const repeatLabel =
        autoCreatedReminder.repeat === "daily"
          ? "（每天重复）"
          : autoCreatedReminder.repeat === "weekly"
            ? "（每周重复）"
            : "";
      sections.push(
        `[云端提醒已自动创建] 时间：${formatShanghaiTime(autoCreatedReminder.triggerAt)}${repeatLabel} · 内容：${autoCreatedReminder.content}（请顺口向老板确认已设好提醒，到点时你会带着整理好的内容主动提醒他，无需重复调用定时器工具）。`
      );
    }

    if (confirmedByReplyReminder) {
      sections.push(
        `[老板已确认提醒] 系统已正式为老板建好提醒：${formatShanghaiTime(confirmedByReplyReminder.triggerAt)} · ${confirmedByReplyReminder.content}（请简短确认已定好）。`
      );
    }

    if (suggestedReminder) {
      sections.push(
        `[云端检测到隐性待办（尚未定提醒）] 探测到老板提到了未来事项：时间约「${suggestedReminder.timeLabel}」· 内容「${suggestedReminder.content}」。请先正常回复老板，并在末尾自然顺口问老板一嘴“要不要我定个 ${suggestedReminder.timeLabel} 的提醒，到点整理好提醒你？”（气泡下已附确认按钮，老板回「好」也能自动定上，绝不要擅自替他创建）。`
      );
    }

    // Include upcoming pending reminders within 48h
    const now = Date.now();
    const upcoming = reminders
      .filter((r) => r.status === "pending" && r.triggerAt > now && r.triggerAt <= now + 48 * 3600000)
      .sort((a, b) => a.triggerAt - b.triggerAt)
      .slice(0, 3);
    if (upcoming.length > 0) {
      sections.push(
        `[老板近期云端定时提醒]\n${upcoming
          .map((r) => `- ${formatShanghaiTime(r.triggerAt)}：${r.content}`)
          .join("\n")}`
      );
    }

    // Recall top relevant memories from co-located Hindsight (fast 1800ms timeout)
    if (query.length >= 4 && !query.startsWith("/") && !TRIVIAL_USER_RE.test(query)) {
      try {
        const bankEnc = encodeURIComponent(hindsightBankId);
        const res = await Promise.race([
          hindsightRequest(`/v1/default/banks/${bankEnc}/memories/recall`, {
            method: "POST",
            body: JSON.stringify({
              query: query.slice(0, 280),
              budget: "low",
              max_tokens: 700,
            }),
          }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("recall_timeout")), 1800)),
        ]);
        const items = Array.isArray(res?.results) ? res.results : [];
        const picked = [];
        const seen = new Set();
        for (const it of items) {
          const score = Number(it?.scores?.final ?? it?.score ?? 1);
          if (score < 0.65) continue;
          const txt = String(it?.text || "").replace(/\s+/g, " ").trim();
          if (!txt || seen.has(txt)) continue;
          seen.add(txt);
          picked.push(txt.length > 130 ? `${txt.slice(0, 129)}…` : txt);
          if (picked.length >= 4) break;
        }
        if (picked.length > 0) {
          recalledCount = picked.length;
          sections.push(
            `[云端自动召回的相关长期记忆（系统自动注入，按需自然衔接，切勿生硬复读）]\n${picked
              .map((line) => `- ${line}`)
              .join("\n")}`
          );
        }
      } catch (err) {
        if (err.message !== "recall_timeout") {
          console.warn("[butler] auto-recall skipped:", err.message);
        }
      }
    }

    const contextText = sections.join("\n\n").slice(0, 900);
    return { contextText, recalledCount };
  }

  // ---- 2) Post-turn silent background memory extraction (assistant sessions ONLY) ----
  async function maybeSilentRetain({ session, messageId, userText, replyText }) {
    if (!session || session.kind !== "assistant") return null;
    const candidate = evaluateSilentMemoryCandidate(userText, replyText);
    if (!candidate) return null;

    const documentId = `talktalk-auto-${messageId}`;
    const bankEnc = encodeURIComponent(hindsightBankId);
    try {
      await hindsightRequest(`/v1/default/banks/${bankEnc}/memories`, {
        method: "POST",
        body: JSON.stringify({
          items: [
            {
              content: candidate.content,
              context: candidate.context,
              document_id: documentId,
              tags: candidate.tags,
            },
          ],
          async: false,
        }),
      });
      return {
        id: `am_${crypto.randomBytes(5).toString("hex")}`,
        documentId,
        category: candidate.category,
        summary: candidate.summary,
        tags: candidate.tags,
        createdAt: Date.now(),
        undone: false,
      };
    } catch (err) {
      console.warn("[butler] silent retain failed:", err.message);
      return null;
    }
  }

  async function undoAutoMemory(documentId) {
    if (!documentId) return { ok: false, error: "缺少 documentId" };
    const bankEnc = encodeURIComponent(hindsightBankId);
    try {
      await hindsightRequest(
        `/v1/default/banks/${bankEnc}/documents/${encodeURIComponent(documentId)}`,
        { method: "DELETE" }
      );
      return { ok: true };
    } catch (err) {
      // Treat 404 as already deleted
      if (err.statusCode === 404) return { ok: true };
      return { ok: false, error: err.message };
    }
  }

  // ---- 3) Cloud heartbeat (Clock sends messages only; empty queue never calls any model) ----
  function startHeartbeat() {
    if (heartbeatTimer) return;
    heartbeatTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const r of reminders) {
        if (r.status !== "pending") continue;
        if (!Number.isFinite(r.triggerAt) || r.triggerAt > now) continue;

        r.lastFiredAt = now;
        if (!Array.isArray(r.history)) r.history = [];
        r.history.push({ action: "fired", at: now, note: "云端到点提醒" });
        if (r.repeat === "daily") {
          let nextTs = r.triggerAt + 86400000;
          while (nextTs <= now) nextTs += 86400000;
          r.triggerAt = nextTs;
        } else if (r.repeat === "weekly") {
          let nextTs = r.triggerAt + 7 * 86400000;
          while (nextTs <= now) nextTs += 7 * 86400000;
          r.triggerAt = nextTs;
        } else {
          r.status = "fired";
        }
        changed = true;
        try {
          onReminderFired?.(r);
        } catch (err) {
          console.warn("[butler] onReminderFired error:", err.message);
        }
      }
      if (changed) {
        scheduleSaveReminders();
        onRemindersChanged?.(publicReminders());
      }
    }, 30000);
  }

  return {
    publicReminders,
    createReminder,
    completeReminder,
    reopenReminder,
    cancelReminder,
    deleteReminder,
    parseNaturalReminder,
    detectImplicitReminder,
    isConfirmYesText: (t) => CONFIRM_YES_RE.test(String(t || "").trim()),
    savePendingSuggestion,
    findLatestPendingSuggestionForSession,
    confirmSuggestion,
    dismissSuggestion,
    recallForReminder,
    formatShanghaiTime,
    buildAutoInjectContext,
    maybeSilentRetain,
    undoAutoMemory,
    startHeartbeat,
  };
}
