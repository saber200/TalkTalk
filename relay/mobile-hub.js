import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_FEED_PROMPT =
  "AI Agent 与效率工具前沿动态、热门影视新片与预告、独立产品灵感、以及与我当前项目相关的精选简报";

function createSeedState() {
  const now = Date.now();
  return {
    feedPrompt: DEFAULT_FEED_PROMPT,
    lastFeedAt: now,
    lastIdeasAt: now,
    feedItems: [
      {
        id: "seed-feed-1",
        icon: "sparkles",
        badgeTone: "violet",
        title: "TalkTalk 移动端液态玻璃版已就绪",
        summary:
          "现在可以在手机上直接切换对话、动态、点子和目标四个板块。点下方「讨论」可以把任意动态直接带回聊天里深挖。",
        highlight: "液态玻璃版",
        createdAt: now - 18 * 60 * 1000,
        liked: false,
        source: "系统精选",
      },
      {
        id: "seed-feed-2",
        icon: "globe",
        badgeTone: "sky",
        title: "在上方输入框写下你的兴趣，定制专属动态流",
        summary:
          "输入你关心的领域（比如 AI 工具、电影资讯、短剧创作或硬件装备），点击生成即可由云端模型为你整理成极简卡片简报。",
        highlight: "专属动态流",
        createdAt: now - 45 * 60 * 1000,
        liked: false,
        source: "兴趣定制",
      },
    ],
    ideaItems: [
      {
        id: "seed-idea-1",
        icon: "zap",
        badgeTone: "amber",
        category: "效率",
        title: "帮我梳理今天最值得推进的 3 件事",
        summary:
          "我可以结合你最近的对话记录和未闭环事项，帮你排出今天的优先级清单，标出每件事的最小启动动作，确认后再执行。",
        actionPrompt: "请结合我最近的上下文和待办，帮我梳理今天最值得推进的 3 件事，并给出每件事的最小启动动作。",
        dismissed: false,
        createdAt: now - 30 * 60 * 1000,
      },
      {
        id: "seed-idea-2",
        icon: "calendar",
        badgeTone: "emerald",
        category: "日常",
        title: "把每天早报和重点项目巡检设成自动追踪",
        summary:
          "我可以帮你把每天固定要看的 AI 早报、GitHub 高星项目或临近日程统一收进「目标」里，到点自动提醒你不错过。",
        actionPrompt: "帮我规划一套适合我的每日自动早报与重点事项追踪提醒方案，先给我清单确认再创建。",
        dismissed: false,
        createdAt: now - 60 * 60 * 1000,
      },
    ],
  };
}

function extractJsonArray(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf("[");
  const end = candidate.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function callJsonModel(provider, systemPrompt, userPrompt) {
  const baseUrl = String(provider.baseUrl || "").replace(/\/+$/, "");
  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${provider.apiKey}`,
    },
    body: JSON.stringify({
      model: provider.model,
      temperature: 0.7,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`模型返回 ${resp.status}: ${errText.slice(0, 160)}`);
  }
  const data = await resp.json();
  return data?.choices?.[0]?.message?.content || "";
}

export function createMobileHub({ dataDir, getProvider, getContextSnapshot }) {
  const filePath = path.join(dataDir, "mobile-hub.json");

  function loadState() {
    const seed = createSeedState();
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        if (parsed && typeof parsed === "object") {
          return {
            feedPrompt:
              typeof parsed.feedPrompt === "string" && parsed.feedPrompt.trim()
                ? parsed.feedPrompt
                : seed.feedPrompt,
            lastFeedAt: parsed.lastFeedAt || null,
            lastIdeasAt: parsed.lastIdeasAt || null,
            feedItems: Array.isArray(parsed.feedItems) ? parsed.feedItems : seed.feedItems,
            ideaItems: Array.isArray(parsed.ideaItems) ? parsed.ideaItems : seed.ideaItems,
          };
        }
      }
    } catch (err) {
      console.warn("[mobile-hub] failed to load mobile-hub.json:", err.message);
    }
    return seed;
  }

  let state = loadState();

  function saveState() {
    try {
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
      fs.renameSync(tmp, filePath);
    } catch (err) {
      console.warn("[mobile-hub] failed to save mobile-hub.json:", err.message);
    }
  }

  function getPublicState() {
    return {
      feedPrompt: state.feedPrompt,
      lastFeedAt: state.lastFeedAt,
      lastIdeasAt: state.lastIdeasAt,
      feedItems: state.feedItems.slice(0, 40),
      ideaItems: state.ideaItems.filter((item) => !item.dismissed).slice(0, 30),
    };
  }

  function setFeedPrompt(prompt) {
    const clean = String(prompt || "").trim();
    if (clean) {
      state.feedPrompt = clean.slice(0, 400);
      saveState();
    }
    return getPublicState();
  }

  function toggleLikeFeed(feedId) {
    const item = state.feedItems.find((x) => x.id === feedId);
    if (!item) return null;
    item.liked = !item.liked;
    saveState();
    return getPublicState();
  }

  function deleteFeedItem(feedId) {
    state.feedItems = state.feedItems.filter((x) => x.id !== feedId);
    saveState();
    return getPublicState();
  }

  function dismissIdea(ideaId) {
    const item = state.ideaItems.find((x) => x.id === ideaId);
    if (item) {
      item.dismissed = true;
      saveState();
    }
    return getPublicState();
  }

  async function generateFeed(customPrompt) {
    if (customPrompt && String(customPrompt).trim()) {
      state.feedPrompt = String(customPrompt).trim().slice(0, 400);
    }
    const provider = getProvider?.();
    if (!provider) {
      throw new Error("未配置云端模型 API Key（请先在设置中配置 DeepSeek 或 GLM）");
    }

    const ctx = getContextSnapshot?.() || {};
    const recentTitles = (ctx.recentSessions || []).slice(0, 8).join("、");
    const openLoops = (ctx.openLoops || []).slice(0, 6).join("；");

    const systemPrompt = `你是用户的私人 AI 资讯编辑。请根据用户的兴趣方向，生成 4 条精炼、有信息量、口语化、像贴心私人助理写的「动态简报」卡片。
严格输出合法 JSON 数组（不要任何额外解释文字），每条包含：
- "icon": 从 ["sparkles","globe","film","cpu","flame","compass","coffee","book"] 选一个
- "badgeTone": 从 ["violet","sky","amber","emerald","rose"] 选一个
- "title": 12-26字中文标题，吸引人但不标题党
- "summary": 45-95字中文正文，直接给干货结论或行动建议
- "highlight": 正文中值得蓝色高亮的一个短词（3-10字，必须在 summary 中原样出现，没有则空字符串）
- "source": 2-6字来源/栏目标签（如「AI 动态」「效率洞察」「影视 Radar」）`;

    const userPrompt = `当前日期：${new Date().toISOString().slice(0, 10)}
老板的兴趣定制：${state.feedPrompt}
近期活跃会话参考：${recentTitles || "无"}
当前未闭环关注事项：${openLoops || "无"}

请生成 4 条高质量动态卡片（JSON 数组）：`;

    const raw = await callJsonModel(provider, systemPrompt, userPrompt);
    const arr = extractJsonArray(raw);
    if (!arr || arr.length === 0) {
      throw new Error("模型返回格式异常，请稍后重试");
    }

    const now = Date.now();
    const nextItems = arr.slice(0, 6).map((item, idx) => ({
      id: `feed-${crypto.randomBytes(5).toString("hex")}`,
      icon: String(item.icon || "sparkles"),
      badgeTone: String(item.badgeTone || "violet"),
      title: String(item.title || "精选动态").slice(0, 80),
      summary: String(item.summary || "").slice(0, 320),
      highlight: String(item.highlight || "").slice(0, 30),
      source: String(item.source || "AI 精选").slice(0, 20),
      liked: false,
      createdAt: now - idx * 60 * 1000,
    }));

    // 保留用户点赞过的旧动态，新生成的置顶
    const keptLiked = state.feedItems.filter((x) => x.liked);
    state.feedItems = [...nextItems, ...keptLiked].slice(0, 30);
    state.lastFeedAt = now;
    saveState();
    return getPublicState();
  }

  async function generateIdeas() {
    const provider = getProvider?.();
    if (!provider) {
      throw new Error("未配置云端模型 API Key（请先在设置中配置 DeepSeek 或 GLM）");
    }

    const ctx = getContextSnapshot?.() || {};
    const recentTitles = (ctx.recentSessions || []).slice(0, 10).join("、");
    const openLoops = (ctx.openLoops || []).slice(0, 8).join("；");
    const reminders = (ctx.reminders || []).slice(0, 6).join("；");

    const systemPrompt = `你是用户的私人 AI 助理（类似 Meta Muse 的「点子」板块）。请站在「我可以主动帮你做什么」的第一人称视角，提出 4 条具体、低摩擦、立刻能落地的小提案。
严格输出合法 JSON 数组（不要任何额外解释文字），每条包含：
- "icon": 从 ["zap","calendar","shopping","keyboard","sparkles","compass","heart","briefcase"] 选一个
- "badgeTone": 从 ["amber","sky","violet","emerald","rose"] 选一个
- "category": 2-4字分类（如「效率」「日常」「创作」「购物」）
- "title": 10-22字行动标题（如「我可以先备好某某方案」「每周替你盯某某进度」）
- "summary": 45-95字第一人称说明，写清边界（例如：先给你看方案/预览，不经同意不乱操作）
- "actionPrompt": 当用户点击这张卡片时，自动替用户发给助理的一句执行指令`;

    const userPrompt = `当前日期：${new Date().toISOString().slice(0, 10)}
用户兴趣方向：${state.feedPrompt}
近期会话：${recentTitles || "无"}
未闭环事项：${openLoops || "无"}
当前追踪目标/提醒：${reminders || "无"}

请输出 4 条贴心可执行点子（JSON 数组）：`;

    const raw = await callJsonModel(provider, systemPrompt, userPrompt);
    const arr = extractJsonArray(raw);
    if (!arr || arr.length === 0) {
      throw new Error("模型返回格式异常，请稍后重试");
    }

    const now = Date.now();
    const nextIdeas = arr.slice(0, 6).map((item, idx) => ({
      id: `idea-${crypto.randomBytes(5).toString("hex")}`,
      icon: String(item.icon || "sparkles"),
      badgeTone: String(item.badgeTone || "amber"),
      category: String(item.category || "推荐").slice(0, 16),
      title: String(item.title || "可执行点子").slice(0, 60),
      summary: String(item.summary || "").slice(0, 260),
      actionPrompt: String(item.actionPrompt || item.title || "").slice(0, 300),
      dismissed: false,
      createdAt: now - idx * 60 * 1000,
    }));

    state.ideaItems = nextIdeas;
    state.lastIdeasAt = now;
    saveState();
    return getPublicState();
  }

  return {
    getPublicState,
    setFeedPrompt,
    toggleLikeFeed,
    deleteFeedItem,
    dismissIdea,
    generateFeed,
    generateIdeas,
  };
}
