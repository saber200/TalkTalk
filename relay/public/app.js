(() => {
  const TOKEN_KEY = "talktalk_session_token_v2";
  const SESSION_KEY = "talktalk_active_session_v2";
  const TAB_KEY = "talktalk_sidebar_tab_v2";
  const BOT_KEY = "talktalk_active_bot_v2";
  const NODE_KEY = "talktalk_node_v1";
  const MODEL_KEY = "talktalk_model_v1";

  const state = {
    token: localStorage.getItem(TOKEN_KEY) || "",
    user: null,
    initialized: true,
    ws: null,
    connected: false,
    reconnectTimer: null,
    bots: [],
    sessions: [],
    models: [],
    nodes: [],
    devices: [],
    pendingPairings: [],
    history: {},
    sidebarTab: localStorage.getItem(TAB_KEY) || "sessions",
    activeSessionId: localStorage.getItem(SESSION_KEY) || "",
    activeAssistantId: localStorage.getItem(BOT_KEY) || "",
    lastSessionByBot: {},
    lastWorkspaceSessionId: "",
    selectedNodeId: localStorage.getItem(NODE_KEY) || "",
    selectedModel: localStorage.getItem(MODEL_KEY) || "gemini-4-neon-medium",
    activeTaskId: null,
  };

  const $ = (id) => document.getElementById(id);
  const authOverlay = $("auth-overlay");
  const authTitle = $("auth-title");
  const authSub = $("auth-sub");
  const authForm = $("auth-form");
  const usernameInput = $("username-input");
  const passwordInput = $("password-input");
  const password2Input = $("password2-input");
  const authBtn = $("auth-btn");
  const authError = $("auth-error");
  const appEl = $("app");
  const connDot = $("conn-dot");
  const sidebar = $("sidebar");
  const sidebarBackdrop = $("sidebar-backdrop");
  const tabSessionsBtn = $("tab-sessions");
  const tabAssistantsBtn = $("tab-assistants");
  const panelSessions = $("panel-sessions");
  const panelAssistants = $("panel-assistants");
  const newWorkspaceBtn = $("new-workspace-btn");
  const workspaceListEl = $("workspace-list");
  const assistantListEl = $("assistant-list");
  const pendingSectionEl = $("pending-section");
  const pendingCountEl = $("pending-count");
  const pendingListEl = $("pending-list");
  const menuBadgeEl = $("menu-badge");
  const nodeListEl = $("node-list");
  const userBadgeEl = $("user-badge");
  const roomAvatarEl = $("room-avatar");
  const roomTitleEl = $("room-title");
  const roomSubtitleEl = $("room-subtitle");
  const renameSessionBtn = $("rename-session-btn");
  const assistantTabsBar = $("assistant-tabs-bar");
  const assistantTabsScroll = $("assistant-tabs-scroll");
  const newAssistantSessionBtn = $("new-assistant-session-btn");
  const nodeSelect = $("node-select");
  const modelSelect = $("model-select");
  const messagesEl = $("messages");
  const invokeBar = $("invoke-bar");
  const invokeChipsEl = $("invoke-chips");
  const composerForm = $("composer");
  const inputEl = $("input");
  const stopBtn = $("stop-btn");

  function baseDir() {
    return location.pathname.replace(/\/[^/]*$/, "");
  }

  function apiUrl(subPath) {
    return `${baseDir()}${subPath}`;
  }

  function wsUrl(token) {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}${baseDir()}/ws?role=client&token=${encodeURIComponent(token)}`;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderMarkdown(raw) {
    const text = String(raw || "");
    if (!text) return "";
    const codeBlocks = [];
    let html = escapeHtml(text).replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${code.trimEnd()}</code></pre>`);
      return `@@CODEBLOCK_${idx}@@`;
    });

    html = html
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/^### (.+)$/gm, "<h3>$1</h3>")
      .replace(/^## (.+)$/gm, "<h2>$1</h2>")
      .replace(/^# (.+)$/gm, "<h1>$1</h1>")
      .replace(/^&gt; (.+)$/gm, "<blockquote>$1</blockquote>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

    const lines = html.split("\n");
    const out = [];
    let inUl = false;
    for (const line of lines) {
      const m = line.match(/^\s*[-*]\s+(.*)$/);
      if (m) {
        if (!inUl) { out.push("<ul>"); inUl = true; }
        out.push(`<li>${m[1]}</li>`);
      } else {
        if (inUl) { out.push("</ul>"); inUl = false; }
        if (/^<(h[1-3]|blockquote|pre)/.test(line) || /^@@CODEBLOCK_\d+@@$/.test(line)) {
          out.push(line);
        } else if (line.trim() === "") {
          out.push("");
        } else {
          out.push(`<p>${line}</p>`);
        }
      }
    }
    if (inUl) out.push("</ul>");
    html = out.join("\n").replace(/@@CODEBLOCK_(\d+)@@/g, (_, idx) => codeBlocks[Number(idx)] || "");
    return html;
  }

  function formatTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function formatShortDate(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return formatTime(ts);
    }
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  function closeSidebar() {
    sidebar.classList.remove("open");
    sidebarBackdrop.classList.add("hidden");
  }

  function openSidebar() {
    sidebar.classList.add("open");
    sidebarBackdrop.classList.remove("hidden");
  }

  function getBot(botId) {
    return state.bots.find((b) => b.id === botId) || null;
  }

  function getSession(sessionId) {
    return state.sessions.find((s) => s.id === sessionId) || null;
  }

  function getActiveSession() {
    return getSession(state.activeSessionId) || null;
  }

  function getWorkspaceSessions() {
    return state.sessions
      .filter((s) => s.kind === "workspace")
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function getAssistantSessions(botId) {
    return state.sessions
      .filter((s) => s.kind === "assistant" && s.botId === botId)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function selectSession(sessionId, { syncTab = true } = {}) {
    const sess = getSession(sessionId);
    if (!sess) return;
    state.activeSessionId = sess.id;
    localStorage.setItem(SESSION_KEY, sess.id);

    if (sess.kind === "workspace") {
      state.lastWorkspaceSessionId = sess.id;
      if (syncTab) {
        state.sidebarTab = "sessions";
        localStorage.setItem(TAB_KEY, "sessions");
      }
    } else if (sess.kind === "assistant") {
      state.activeAssistantId = sess.botId;
      state.lastSessionByBot[sess.botId] = sess.id;
      localStorage.setItem(BOT_KEY, sess.botId);
      if (syncTab) {
        state.sidebarTab = "assistants";
        localStorage.setItem(TAB_KEY, "assistants");
      }
    }

    renderAllView();
  }

  function switchSidebarTab(tab) {
    state.sidebarTab = tab === "assistants" ? "assistants" : "sessions";
    localStorage.setItem(TAB_KEY, state.sidebarTab);

    if (state.sidebarTab === "sessions") {
      const wsList = getWorkspaceSessions();
      const target =
        (state.lastWorkspaceSessionId && getSession(state.lastWorkspaceSessionId)) ||
        wsList[0];
      if (target) {
        selectSession(target.id, { syncTab: false });
        return;
      }
    } else {
      const bot = getBot(state.activeAssistantId) || state.bots[0];
      if (bot) {
        state.activeAssistantId = bot.id;
        localStorage.setItem(BOT_KEY, bot.id);
        const botSess = getAssistantSessions(bot.id);
        const remembered = state.lastSessionByBot[bot.id];
        const target = (remembered && getSession(remembered)) || botSess[0];
        if (target) {
          selectSession(target.id, { syncTab: false });
          return;
        }
      }
    }
    renderAllView();
  }

  function ensureValidSelection() {
    const cur = getActiveSession();
    if (cur) {
      if (cur.kind === "workspace") {
        state.lastWorkspaceSessionId = cur.id;
        state.sidebarTab = "sessions";
      } else {
        state.activeAssistantId = cur.botId;
        state.lastSessionByBot[cur.botId] = cur.id;
        state.sidebarTab = "assistants";
      }
      return;
    }

    if (state.sidebarTab === "assistants") {
      const bot = getBot(state.activeAssistantId) || state.bots[0];
      const botSess = bot ? getAssistantSessions(bot.id) : [];
      if (botSess[0]) {
        selectSession(botSess[0].id, { syncTab: false });
        return;
      }
    }

    const wsList = getWorkspaceSessions();
    if (wsList[0]) {
      selectSession(wsList[0].id, { syncTab: true });
    } else if (state.sessions[0]) {
      selectSession(state.sessions[0].id, { syncTab: true });
    }
  }

  function promptRenameSession(sess) {
    if (!sess || !state.connected) return;
    const next = prompt("请输入新的会话名称：", sess.title || "");
    if (next === null) return;
    const trimmed = next.trim();
    if (!trimmed || trimmed === sess.title) return;
    state.ws.send(JSON.stringify({
      type: "rename_session",
      sessionId: sess.id,
      title: trimmed,
    }));
  }

  function confirmDeleteSession(sess) {
    if (!sess || !state.connected) return;
    if (!confirm(`确定删除会话「${sess.title}」及其全部记录？`)) return;
    state.ws.send(JSON.stringify({
      type: "delete_session",
      sessionId: sess.id,
    }));
  }

  function setAuthMode(initialized) {
    state.initialized = initialized;
    if (!initialized) {
      authTitle.textContent = "创建老板专属账号";
      authSub.textContent = "首次启用：设一个好记的账号密码，创建后自动关闭注册";
      passwordInput.autocomplete = "new-password";
      password2Input.classList.remove("hidden");
      password2Input.required = true;
      authBtn.textContent = "创建并进入工作台";
    } else {
      authTitle.textContent = "TalkTalk";
      authSub.textContent = "私人工作台 · 大师助理团";
      passwordInput.autocomplete = "current-password";
      password2Input.classList.add("hidden");
      password2Input.required = false;
      authBtn.textContent = "登录工作台";
    }
  }

  function showAuthScreen(errText = "") {
    appEl.classList.add("hidden");
    authOverlay.classList.remove("hidden");
    authError.textContent = errText;
    usernameInput.focus();
  }

  function renderSidebar() {
    const isSessions = state.sidebarTab === "sessions";
    tabSessionsBtn.classList.toggle("active", isSessions);
    tabAssistantsBtn.classList.toggle("active", !isSessions);
    panelSessions.classList.toggle("hidden", !isSessions);
    panelAssistants.classList.toggle("hidden", isSessions);

    // Render workspace sessions
    workspaceListEl.innerHTML = "";
    const wsSessions = getWorkspaceSessions();
    for (const s of wsSessions) {
      const invokedBot = s.invokeBotId ? getBot(s.invokeBotId) : null;
      const el = document.createElement("div");
      el.className = `room-item session-item${s.id === state.activeSessionId ? " active" : ""}`;
      el.innerHTML = `
        <div class="room-item-avatar">${invokedBot ? escapeHtml(invokedBot.avatar) : "💬"}</div>
        <div class="room-item-info">
          <div class="room-item-name">${escapeHtml(s.title)}</div>
          <div class="room-item-sub">
            ${invokedBot ? `<span class="inline-bot-tag">调用 ${escapeHtml(invokedBot.name)}</span> · ` : ""}${formatShortDate(s.updatedAt)}
          </div>
        </div>
        <div class="item-actions">
          <button type="button" class="item-act-btn btn-rename" title="重命名">✎</button>
          <button type="button" class="item-act-btn btn-del" title="删除">×</button>
        </div>
      `;
      el.onclick = () => {
        selectSession(s.id, { syncTab: true });
        closeSidebar();
      };
      el.querySelector(".btn-rename").onclick = (e) => {
        e.stopPropagation();
        promptRenameSession(s);
      };
      el.querySelector(".btn-del").onclick = (e) => {
        e.stopPropagation();
        confirmDeleteSession(s);
      };
      workspaceListEl.appendChild(el);
    }

    // Render assistants list
    assistantListEl.innerHTML = "";
    const curSess = getActiveSession();
    for (const bot of state.bots) {
      const count = getAssistantSessions(bot.id).length;
      const isActive = curSess?.kind === "assistant" && curSess.botId === bot.id;
      const el = document.createElement("div");
      el.className = `room-item${isActive ? " active" : ""}`;
      el.innerHTML = `
        <div class="room-item-avatar">${escapeHtml(bot.avatar)}</div>
        <div class="room-item-info">
          <div class="room-item-name">${escapeHtml(bot.name)}</div>
          <div class="room-item-sub">${escapeHtml(bot.role || "私人助理")}</div>
        </div>
        <span class="count-pill" title="${count} 个专属会话">${count}</span>
      `;
      el.onclick = () => {
        state.activeAssistantId = bot.id;
        localStorage.setItem(BOT_KEY, bot.id);
        const list = getAssistantSessions(bot.id);
        const remembered = state.lastSessionByBot[bot.id];
        const target = (remembered && getSession(remembered)) || list[0];
        if (target) {
          selectSession(target.id, { syncTab: true });
        } else if (state.connected) {
          state.ws.send(JSON.stringify({ type: "create_session", kind: "assistant", botId: bot.id }));
        }
        closeSidebar();
      };
      assistantListEl.appendChild(el);
    }
  }

  function renderAssistantTabsBar() {
    const sess = getActiveSession();
    if (!sess || sess.kind !== "assistant") {
      assistantTabsBar.classList.add("hidden");
      assistantTabsScroll.innerHTML = "";
      return;
    }

    assistantTabsBar.classList.remove("hidden");
    assistantTabsScroll.innerHTML = "";
    const list = getAssistantSessions(sess.botId);

    for (const s of list) {
      const tab = document.createElement("div");
      tab.className = `as-tab${s.id === sess.id ? " active" : ""}`;
      tab.innerHTML = `
        <span class="as-tab-title" title="${escapeHtml(s.title)}">${escapeHtml(s.title)}</span>
        <button type="button" class="as-tab-btn btn-rename" title="重命名">✎</button>
        <button type="button" class="as-tab-btn btn-del" title="删除">×</button>
      `;
      tab.onclick = () => {
        if (s.id !== state.activeSessionId) {
          selectSession(s.id, { syncTab: false });
        }
      };
      tab.ondblclick = (e) => {
        e.stopPropagation();
        promptRenameSession(s);
      };
      tab.querySelector(".btn-rename").onclick = (e) => {
        e.stopPropagation();
        promptRenameSession(s);
      };
      tab.querySelector(".btn-del").onclick = (e) => {
        e.stopPropagation();
        confirmDeleteSession(s);
      };
      assistantTabsScroll.appendChild(tab);
    }
  }

  function renderInvokeBar() {
    const sess = getActiveSession();
    if (!sess || sess.kind !== "workspace") {
      invokeBar.classList.add("hidden");
      invokeChipsEl.innerHTML = "";
      return;
    }

    invokeBar.classList.remove("hidden");
    invokeChipsEl.innerHTML = "";

    const options = [
      { id: null, label: "💻 不调用助理" },
      ...state.bots.map((b) => ({ id: b.id, label: `${b.avatar} ${b.name}` })),
    ];

    for (const opt of options) {
      const chip = document.createElement("button");
      chip.type = "button";
      const isSelected = (sess.invokeBotId || null) === opt.id;
      chip.className = `chip${isSelected ? " active" : ""}`;
      chip.textContent = opt.label;
      chip.onclick = () => {
        if (!state.connected) return;
        sess.invokeBotId = opt.id;
        state.ws.send(JSON.stringify({
          type: "set_session_invoke_bot",
          sessionId: sess.id,
          botId: opt.id,
        }));
        renderInvokeBar();
        renderHeader();
        renderSidebar();
        inputEl.focus();
      };
      invokeChipsEl.appendChild(chip);
    }
  }

  function renderHeader() {
    const sess = getActiveSession();
    if (!sess) return;

    if (sess.kind === "assistant") {
      const bot = getBot(sess.botId);
      roomAvatarEl.textContent = bot?.avatar || "🤖";
      roomTitleEl.textContent = bot ? `${bot.name} · ${sess.title}` : sess.title;
      roomSubtitleEl.textContent = bot?.role || "助理专属会话";
      inputEl.placeholder = `发消息给 ${bot?.name || "助理"}…`;
    } else {
      const invokedBot = sess.invokeBotId ? getBot(sess.invokeBotId) : null;
      roomAvatarEl.textContent = invokedBot ? invokedBot.avatar : "💻";
      roomTitleEl.textContent = sess.title;
      roomSubtitleEl.textContent = invokedBot
        ? `工作台会话 · 当前调用 ${invokedBot.name} 能力（不归档至助理）`
        : "工作台独立会话 · 原生模式";
      inputEl.placeholder = invokedBot
        ? `在当前工作台会话中调用 ${invokedBot.name} 能力…`
        : "在工作台输入消息…";
    }
  }

  function renderPendingPairings() {
    const list = state.pendingPairings || [];
    pendingCountEl.textContent = String(list.length);
    if (!list.length) {
      pendingSectionEl.classList.add("hidden");
      menuBadgeEl.classList.add("hidden");
      pendingListEl.innerHTML = "";
      return;
    }
    pendingSectionEl.classList.remove("hidden");
    menuBadgeEl.classList.remove("hidden");
    pendingListEl.innerHTML = "";
    for (const p of list) {
      const card = document.createElement("div");
      card.className = "pending-card";
      card.innerHTML = `
        <div class="pending-top">
          <span class="pending-name">${escapeHtml(p.nodeName)}</span>
          <span class="pending-code">${escapeHtml(p.pairCode)}</span>
        </div>
        <div class="pending-sub">${escapeHtml(p.platform)}${p.ephemeral ? " · 内存临时模式" : ""}</div>
        <div class="pending-actions">
          <button type="button" class="btn-approve">✓ 批准接入</button>
          <button type="button" class="btn-reject">✕ 拒绝</button>
        </div>
      `;
      card.querySelector(".btn-approve").onclick = () => {
        if (state.connected) {
          state.ws.send(JSON.stringify({ type: "approve_pairing", pairId: p.pairId }));
        }
      };
      card.querySelector(".btn-reject").onclick = () => {
        if (state.connected) {
          state.ws.send(JSON.stringify({ type: "reject_pairing", pairId: p.pairId }));
        }
      };
      pendingListEl.appendChild(card);
    }
  }

  function renderNodes() {
    const prevVal = state.selectedNodeId;
    nodeSelect.innerHTML = `<option value="">自动选择 (${state.nodes.length}在线)</option>`;
    for (const n of state.nodes) {
      const opt = document.createElement("option");
      opt.value = n.nodeId;
      opt.textContent = `🟢 ${n.nodeName}${n.busy ? " · 忙碌" : ""}`;
      nodeSelect.appendChild(opt);
    }
    if (prevVal && state.nodes.some((n) => n.nodeId === prevVal)) {
      nodeSelect.value = prevVal;
    } else {
      nodeSelect.value = "";
    }

    const merged = [];
    const seenNodeIds = new Set();
    for (const d of state.devices || []) {
      const live = state.nodes.find((n) => n.nodeId === d.nodeId && (!d.deviceId || n.deviceId === d.deviceId));
      seenNodeIds.add(d.nodeId);
      merged.push({
        nodeId: d.nodeId,
        deviceId: d.deviceId,
        nodeName: live?.nodeName || d.nodeName,
        platform: live?.platform || d.platform,
        ephemeral: Boolean(live?.ephemeral ?? d.ephemeral),
        online: Boolean(live),
        busy: Boolean(live?.busy),
      });
    }
    for (const n of state.nodes) {
      if (!seenNodeIds.has(n.nodeId)) {
        merged.push({
          nodeId: n.nodeId,
          deviceId: n.deviceId || null,
          nodeName: n.nodeName,
          platform: n.platform,
          ephemeral: Boolean(n.ephemeral),
          online: true,
          busy: Boolean(n.busy),
        });
      }
    }

    if (!merged.length) {
      nodeListEl.innerHTML = `<div class="node-empty">暂无已授权机器（启动掌机或 Mac Runner 即可发起配对）</div>`;
      return;
    }
    nodeListEl.innerHTML = "";
    for (const n of merged) {
      const card = document.createElement("div");
      card.className = `node-card${n.online ? "" : " offline"}${state.selectedNodeId === n.nodeId && n.online ? " selected" : ""}`;
      const statusLabel = n.online ? (n.busy ? "执行中" : "在线待命") : "已离线";
      const ephTag = n.ephemeral ? " · 临时" : "";
      card.innerHTML = `
        <span class="node-dot${n.online ? (n.busy ? " busy" : "") : " offline"}"></span>
        <div class="node-meta">
          <div class="node-name">${escapeHtml(n.nodeName)}</div>
          <div class="node-sub">${escapeHtml(n.platform)} · ${statusLabel}${ephTag}</div>
        </div>
        ${n.deviceId ? `<button type="button" class="node-revoke" title="吊销此设备工牌并踢下线">吊销</button>` : ""}
      `;
      card.onclick = () => {
        if (!n.online) return;
        state.selectedNodeId = state.selectedNodeId === n.nodeId ? "" : n.nodeId;
        localStorage.setItem(NODE_KEY, state.selectedNodeId);
        renderNodes();
      };
      const revokeBtn = card.querySelector(".node-revoke");
      if (revokeBtn) {
        revokeBtn.onclick = (e) => {
          e.stopPropagation();
          if (!state.connected) return;
          if (!confirm(`确定吊销「${n.nodeName}」的云端工牌？吊销后该设备会立即断线且无法再接入。`)) return;
          state.ws.send(JSON.stringify({ type: "revoke_device", deviceId: n.deviceId }));
        };
      }
      nodeListEl.appendChild(card);
    }
  }

  function renderModels() {
    modelSelect.innerHTML = "";
    for (const m of state.models) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label;
      modelSelect.appendChild(opt);
    }
    if (state.models.some((m) => m.id === state.selectedModel)) {
      modelSelect.value = state.selectedModel;
    }
  }

  function createMessageEl(msg) {
    const row = document.createElement("div");
    row.className = `msg-row ${msg.role}`;
    row.dataset.msgId = msg.id;

    if (msg.role === "user") {
      row.innerHTML = `
        <div class="msg-body">
          <div class="bubble">${escapeHtml(msg.text)}</div>
        </div>
      `;
      return row;
    }

    if (msg.role === "system") {
      row.innerHTML = `<div class="bubble">${escapeHtml(msg.text)}</div>`;
      return row;
    }

    const statusHtml = msg.statusText
      ? `<div class="status-pill" data-role="status">⚡ ${escapeHtml(msg.statusText)}</div>`
      : `<div class="status-pill hidden" data-role="status"></div>`;

    const tagParts = [];
    if (msg.invokedAssistant && msg.botName) tagParts.push(`调用能力`);
    if (msg.nodeName) tagParts.push(msg.nodeName);
    if (msg.syncedCount > 0) tagParts.push(`🔄 接力${msg.syncedCount}条`);
    if (msg.durationSec) tagParts.push(`${msg.durationSec.toFixed(1)}s`);

    row.innerHTML = `
      <div class="msg-avatar">${escapeHtml(msg.botAvatar || "💻")}</div>
      <div class="msg-body">
        <div class="msg-head">
          <span class="msg-name">${escapeHtml(msg.botName || "工作台")}</span>
          ${tagParts.map((t) => `<span class="msg-tag${t === "调用能力" ? " invoke-tag" : ""}">${escapeHtml(t)}</span>`).join("")}
          <span>${formatTime(msg.createdAt)}</span>
        </div>
        <div class="bubble">
          ${statusHtml}
          <div class="md" data-role="content">${renderMarkdown(msg.text || "")}</div>
        </div>
      </div>
    `;
    return row;
  }

  function updateComposerBusy() {
    const msgs = state.history[state.activeSessionId] || [];
    const running = [...msgs].reverse().find((m) => m.streaming && m.taskId);
    state.activeTaskId = running ? running.taskId : null;
    if (state.activeTaskId) {
      stopBtn.classList.remove("hidden");
    } else {
      stopBtn.classList.add("hidden");
    }
  }

  function renderMessages() {
    const sess = getActiveSession();
    const msgs = (sess && state.history[sess.id]) || [];
    messagesEl.innerHTML = "";
    if (!msgs.length) {
      const div = document.createElement("div");
      div.className = "empty-welcome";
      if (sess?.kind === "assistant") {
        const bot = getBot(sess.botId);
        div.innerHTML = `
          <div class="big-emoji">${escapeHtml(bot?.avatar || "🤖")}</div>
          <div><strong>${escapeHtml(bot?.name || "助理")}</strong> · ${escapeHtml(sess.title)}</div>
          <div>${escapeHtml(bot?.bio || "随时以 TA 的记忆和决策能力为你处理事务。")}</div>
        `;
      } else {
        const invokedBot = sess?.invokeBotId ? getBot(sess.invokeBotId) : null;
        div.innerHTML = `
          <div class="big-emoji">${invokedBot ? escapeHtml(invokedBot.avatar) : "💻"}</div>
          <div><strong>${escapeHtml(sess?.title || "工作台会话")}</strong> 已就位</div>
          <div>可在下方随时选择「不调用助理」或临时调用任意助理能力，且不会归档到助理名下。</div>
        `;
      }
      messagesEl.appendChild(div);
    } else {
      for (const m of msgs) {
        messagesEl.appendChild(createMessageEl(m));
      }
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
    updateComposerBusy();
  }

  function renderAllView() {
    renderSidebar();
    renderHeader();
    renderAssistantTabsBar();
    renderInvokeBar();
    renderMessages();
  }

  function findMsgInHistory(sessionId, messageId) {
    const arr = state.history[sessionId];
    if (!arr) return null;
    return arr.find((m) => m.id === messageId) || null;
  }

  function connectWs(token) {
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.ws) {
      try { state.ws.close(); } catch {}
      state.ws = null;
    }

    const ws = new WebSocket(wsUrl(token));
    state.ws = ws;
    let opened = false;

    ws.onopen = () => {
      opened = true;
      state.connected = true;
      state.token = token;
      localStorage.setItem(TOKEN_KEY, token);
      connDot.classList.add("online");
      authOverlay.classList.add("hidden");
      appEl.classList.remove("hidden");
    };

    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }

      if (msg.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
        return;
      }

      if (msg.type === "bootstrap") {
        state.user = msg.user || null;
        if (state.user) {
          userBadgeEl.textContent = `👤 ${state.user.username}`;
        }
        state.bots = msg.bots || [];
        state.sessions = msg.sessions || [];
        state.models = msg.models || [];
        state.nodes = msg.nodes || [];
        state.devices = msg.devices || [];
        state.pendingPairings = msg.pendingPairings || [];
        state.history = msg.history || {};
        ensureValidSelection();
        renderPendingPairings();
        renderNodes();
        renderModels();
        renderAllView();
        return;
      }

      if (msg.type === "sessions_update") {
        state.sessions = msg.sessions || [];
        ensureValidSelection();
        renderSidebar();
        renderHeader();
        renderAssistantTabsBar();
        renderInvokeBar();
        return;
      }

      if (msg.type === "session_created" && msg.session) {
        if (!state.sessions.some((s) => s.id === msg.session.id)) {
          state.sessions.unshift(msg.session);
        }
        selectSession(msg.session.id, { syncTab: true });
        closeSidebar();
        inputEl.focus();
        return;
      }

      if (msg.type === "session_deleted" && msg.sessionId) {
        delete state.history[msg.sessionId];
        state.sessions = state.sessions.filter((s) => s.id !== msg.sessionId);
        if (state.activeSessionId === msg.sessionId) {
          state.activeSessionId = "";
          ensureValidSelection();
          renderAllView();
        }
        return;
      }

      if (msg.type === "nodes_update") {
        state.nodes = msg.nodes || [];
        renderNodes();
        return;
      }

      if (msg.type === "devices_update") {
        state.devices = msg.devices || [];
        state.pendingPairings = msg.pendingPairings || [];
        renderPendingPairings();
        renderNodes();
        return;
      }

      if (msg.type === "message_new") {
        const m = msg.message;
        const sid = m.sessionId || m.roomId;
        if (!state.history[sid]) state.history[sid] = [];
        state.history[sid].push(m);
        if (sid === state.activeSessionId) {
          if (messagesEl.querySelector(".empty-welcome")) messagesEl.innerHTML = "";
          messagesEl.appendChild(createMessageEl(m));
          messagesEl.scrollTop = messagesEl.scrollHeight;
          updateComposerBusy();
        }
        return;
      }

      if (msg.type === "message_status") {
        const sid = msg.sessionId || msg.roomId;
        const m = findMsgInHistory(sid, msg.messageId);
        if (m) m.statusText = msg.statusText;
        if (sid === state.activeSessionId) {
          const row = messagesEl.querySelector(`[data-msg-id="${msg.messageId}"]`);
          const st = row?.querySelector('[data-role="status"]');
          if (st) {
            if (msg.statusText) {
              st.textContent = `⚡ ${msg.statusText}`;
              st.classList.remove("hidden");
            } else {
              st.classList.add("hidden");
            }
          }
        }
        return;
      }

      if (msg.type === "message_delta") {
        const sid = msg.sessionId || msg.roomId;
        const m = findMsgInHistory(sid, msg.messageId);
        if (m) {
          m.text = (m.text || "") + (msg.delta || "");
          if (msg.statusText !== undefined) m.statusText = msg.statusText;
        }
        if (sid === state.activeSessionId) {
          const row = messagesEl.querySelector(`[data-msg-id="${msg.messageId}"]`);
          const content = row?.querySelector('[data-role="content"]');
          if (content && m) content.innerHTML = renderMarkdown(m.text);
          const st = row?.querySelector('[data-role="status"]');
          if (st && m && !m.statusText) st.classList.add("hidden");
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }
        return;
      }

      if (msg.type === "message_done") {
        const sid = msg.sessionId || msg.roomId;
        const m = findMsgInHistory(sid, msg.messageId);
        if (m) {
          m.text = msg.text;
          m.streaming = false;
          m.statusText = "";
          m.durationSec = msg.durationSec;
          m.error = msg.error;
        }
        if (sid === state.activeSessionId) {
          const oldRow = messagesEl.querySelector(`[data-msg-id="${msg.messageId}"]`);
          if (oldRow && m) oldRow.replaceWith(createMessageEl(m));
          messagesEl.scrollTop = messagesEl.scrollHeight;
          updateComposerBusy();
        }
        return;
      }

      if (msg.type === "session_reset" || msg.type === "room_reset") {
        const sid = msg.sessionId || msg.roomId;
        state.history[sid] = [];
        if (sid === state.activeSessionId) renderMessages();
      }
    };

    ws.onclose = () => {
      state.connected = false;
      connDot.classList.remove("online");
      if (!opened) {
        localStorage.removeItem(TOKEN_KEY);
        state.token = "";
        initAuth();
        return;
      }
      state.reconnectTimer = setTimeout(() => {
        if (state.token) connectWs(state.token);
      }, 2500);
    };
  }

  async function initAuth() {
    try {
      const res = await fetch(apiUrl("/api/auth/status"), { cache: "no-store" });
      const data = await res.json();
      setAuthMode(Boolean(data.initialized));
      if (data.initialized && state.token) {
        connectWs(state.token);
      } else {
        showAuthScreen();
      }
    } catch {
      showAuthScreen("无法连接到中继服务，请稍后刷新");
    }
  }

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    authError.textContent = "";
    const username = usernameInput.value.trim();
    const password = passwordInput.value;
    if (!username || !password) return;

    if (!state.initialized) {
      if (password !== password2Input.value) {
        authError.textContent = "两次输入的密码不一致";
        return;
      }
    }

    authBtn.disabled = true;
    try {
      const endpoint = state.initialized ? "/api/auth/login" : "/api/auth/setup";
      const res = await fetch(apiUrl(endpoint), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        authError.textContent = data.error || "操作失败";
        return;
      }
      setAuthMode(true);
      connectWs(data.token);
    } catch {
      authError.textContent = "网络请求失败，请重试";
    } finally {
      authBtn.disabled = false;
    }
  });

  tabSessionsBtn.addEventListener("click", () => switchSidebarTab("sessions"));
  tabAssistantsBtn.addEventListener("click", () => switchSidebarTab("assistants"));

  newWorkspaceBtn.addEventListener("click", () => {
    if (!state.connected) return;
    state.ws.send(JSON.stringify({ type: "create_session", kind: "workspace" }));
  });

  newAssistantSessionBtn.addEventListener("click", () => {
    const sess = getActiveSession();
    const botId = sess?.kind === "assistant" ? sess.botId : state.activeAssistantId;
    if (!botId || !state.connected) return;
    state.ws.send(JSON.stringify({ type: "create_session", kind: "assistant", botId }));
  });

  renameSessionBtn.addEventListener("click", () => {
    const sess = getActiveSession();
    if (sess) promptRenameSession(sess);
  });

  composerForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = inputEl.value.trim();
    const sess = getActiveSession();
    if (!text || !sess || !state.connected) return;
    const payload = {
      type: "send_message",
      sessionId: sess.id,
      nodeId: state.selectedNodeId || null,
      model: state.selectedModel,
      text,
    };
    if (sess.kind === "workspace") {
      payload.invokeBotId = sess.invokeBotId || null;
    }
    state.ws.send(JSON.stringify(payload));
    inputEl.value = "";
    inputEl.style.height = "auto";
  });

  inputEl.addEventListener("input", () => {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 150) + "px";
  });

  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      composerForm.requestSubmit();
    }
  });

  stopBtn.addEventListener("click", () => {
    if (state.activeTaskId && state.connected) {
      state.ws.send(JSON.stringify({ type: "cancel_task", taskId: state.activeTaskId }));
    }
  });

  nodeSelect.addEventListener("change", () => {
    state.selectedNodeId = nodeSelect.value;
    localStorage.setItem(NODE_KEY, state.selectedNodeId);
    renderNodes();
  });

  modelSelect.addEventListener("change", () => {
    state.selectedModel = modelSelect.value;
    localStorage.setItem(MODEL_KEY, state.selectedModel);
  });

  $("reset-btn").addEventListener("click", () => {
    const sess = getActiveSession();
    if (!sess || !state.connected) return;
    if (!confirm(`清空当前会话「${sess.title}」的聊天记录并重新开始？`)) return;
    state.ws.send(JSON.stringify({ type: "reset_session", sessionId: sess.id }));
  });

  $("menu-btn").addEventListener("click", openSidebar);
  $("sidebar-close").addEventListener("click", closeSidebar);
  sidebarBackdrop.addEventListener("click", closeSidebar);

  $("logout-btn").addEventListener("click", () => {
    localStorage.removeItem(TOKEN_KEY);
    state.token = "";
    if (state.ws) try { state.ws.close(); } catch {}
    passwordInput.value = "";
    initAuth();
  });

  initAuth();
})();
