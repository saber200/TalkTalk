(() => {
  const TOKEN_KEY = "talktalk_session_token_v2";
  const ROOM_KEY = "talktalk_room_v1";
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
    rooms: [],
    models: [],
    nodes: [],
    devices: [],
    pendingPairings: [],
    history: {},
    activeRoomId: localStorage.getItem(ROOM_KEY) || "hq",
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
  const roomListEl = $("room-list");
  const pendingSectionEl = $("pending-section");
  const pendingCountEl = $("pending-count");
  const pendingListEl = $("pending-list");
  const menuBadgeEl = $("menu-badge");
  const nodeListEl = $("node-list");
  const userBadgeEl = $("user-badge");
  const roomAvatarEl = $("room-avatar");
  const roomTitleEl = $("room-title");
  const roomSubtitleEl = $("room-subtitle");
  const nodeSelect = $("node-select");
  const modelSelect = $("model-select");
  const messagesEl = $("messages");
  const quickMentionsEl = $("quick-mentions");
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

  function closeSidebar() {
    sidebar.classList.remove("open");
    sidebarBackdrop.classList.add("hidden");
  }

  function openSidebar() {
    sidebar.classList.add("open");
    sidebarBackdrop.classList.remove("hidden");
  }

  function setAuthMode(initialized) {
    state.initialized = initialized;
    if (!initialized) {
      authTitle.textContent = "创建老板专属账号";
      authSub.textContent = "首次启用：设一个好记的账号密码，创建后自动关闭注册";
      passwordInput.autocomplete = "new-password";
      password2Input.classList.remove("hidden");
      password2Input.required = true;
      authBtn.textContent = "创建并进入指挥部";
    } else {
      authTitle.textContent = "TalkTalk";
      authSub.textContent = "伊迪丝总指挥 · 大师私人助理团";
      passwordInput.autocomplete = "current-password";
      password2Input.classList.add("hidden");
      password2Input.required = false;
      authBtn.textContent = "登录指挥部";
    }
  }

  function showAuthScreen(errText = "") {
    appEl.classList.add("hidden");
    authOverlay.classList.remove("hidden");
    authError.textContent = errText;
    usernameInput.focus();
  }

  function renderRooms() {
    roomListEl.innerHTML = "";
    for (const room of state.rooms) {
      const el = document.createElement("div");
      el.className = `room-item${room.id === state.activeRoomId ? " active" : ""}`;
      el.innerHTML = `
        <div class="room-item-avatar">${escapeHtml(room.avatar)}</div>
        <div class="room-item-info">
          <div class="room-item-name">${escapeHtml(room.name)}</div>
          <div class="room-item-sub">${escapeHtml(room.subtitle || "")}</div>
        </div>
      `;
      el.onclick = () => {
        state.activeRoomId = room.id;
        localStorage.setItem(ROOM_KEY, room.id);
        renderRooms();
        renderHeader();
        renderQuickMentions();
        renderMessages();
        closeSidebar();
      };
      roomListEl.appendChild(el);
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

    // Merge live nodes and cloud-authorized devices (so offline authorized devices can still be revoked!)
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

  function renderHeader() {
    const room = state.rooms.find((r) => r.id === state.activeRoomId) || state.rooms[0];
    if (!room) return;
    roomAvatarEl.textContent = room.avatar;
    roomTitleEl.textContent = room.name;
    roomSubtitleEl.textContent = room.subtitle || "";
    inputEl.placeholder =
      room.type === "group"
        ? "发消息到指挥部（默认伊迪丝接手，或点下方 @马斯克）"
        : `发消息给 ${room.name}…`;
  }

  function renderQuickMentions() {
    const room = state.rooms.find((r) => r.id === state.activeRoomId);
    quickMentionsEl.innerHTML = "";
    if (!room || room.type !== "group") return;
    for (const bot of state.bots) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = `${bot.avatar} @${bot.name}`;
      chip.onclick = () => {
        const prefix = `@${bot.name} `;
        if (!inputEl.value.startsWith(prefix)) {
          inputEl.value = prefix + inputEl.value;
        }
        inputEl.focus();
      };
      quickMentionsEl.appendChild(chip);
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
    if (msg.nodeName) tagParts.push(msg.nodeName);
    if (msg.syncedCount > 0) tagParts.push(`🔄 接力${msg.syncedCount}条`);
    if (msg.durationSec) tagParts.push(`${msg.durationSec.toFixed(1)}s`);

    row.innerHTML = `
      <div class="msg-avatar">${escapeHtml(msg.botAvatar || "✨")}</div>
      <div class="msg-body">
        <div class="msg-head">
          <span class="msg-name">${escapeHtml(msg.botName || "伊迪丝")}</span>
          ${tagParts.map((t) => `<span class="msg-tag">${escapeHtml(t)}</span>`).join("")}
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
    const msgs = state.history[state.activeRoomId] || [];
    const running = [...msgs].reverse().find((m) => m.streaming && m.taskId);
    state.activeTaskId = running ? running.taskId : null;
    if (state.activeTaskId) {
      stopBtn.classList.remove("hidden");
    } else {
      stopBtn.classList.add("hidden");
    }
  }

  function renderMessages() {
    const msgs = state.history[state.activeRoomId] || [];
    messagesEl.innerHTML = "";
    if (!msgs.length) {
      const room = state.rooms.find((r) => r.id === state.activeRoomId);
      const div = document.createElement("div");
      div.className = "empty-welcome";
      div.innerHTML = `
        <div class="big-emoji">${escapeHtml(room?.avatar || "✨")}</div>
        <div><strong>${escapeHtml(room?.name || "TalkTalk")}</strong> 已就位</div>
        <div>发句话试试，只要有网就能直连你的掌机或 Mac 执行 Antigravity 全部能力。</div>
      `;
      messagesEl.appendChild(div);
    } else {
      for (const m of msgs) {
        messagesEl.appendChild(createMessageEl(m));
      }
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
    updateComposerBusy();
  }

  function findMsgInHistory(roomId, messageId) {
    const arr = state.history[roomId];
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
        state.rooms = msg.rooms || [];
        state.models = msg.models || [];
        state.nodes = msg.nodes || [];
        state.devices = msg.devices || [];
        state.pendingPairings = msg.pendingPairings || [];
        state.history = msg.history || {};
        if (!state.rooms.some((r) => r.id === state.activeRoomId) && state.rooms[0]) {
          state.activeRoomId = state.rooms[0].id;
        }
        renderRooms();
        renderPendingPairings();
        renderNodes();
        renderModels();
        renderHeader();
        renderQuickMentions();
        renderMessages();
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
        if (!state.history[m.roomId]) state.history[m.roomId] = [];
        state.history[m.roomId].push(m);
        if (m.roomId === state.activeRoomId) {
          if (messagesEl.querySelector(".empty-welcome")) messagesEl.innerHTML = "";
          messagesEl.appendChild(createMessageEl(m));
          messagesEl.scrollTop = messagesEl.scrollHeight;
          updateComposerBusy();
        }
        return;
      }

      if (msg.type === "message_status") {
        const m = findMsgInHistory(msg.roomId, msg.messageId);
        if (m) m.statusText = msg.statusText;
        if (msg.roomId === state.activeRoomId) {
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
        const m = findMsgInHistory(msg.roomId, msg.messageId);
        if (m) {
          m.text = (m.text || "") + (msg.delta || "");
          if (msg.statusText !== undefined) m.statusText = msg.statusText;
        }
        if (msg.roomId === state.activeRoomId) {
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
        const m = findMsgInHistory(msg.roomId, msg.messageId);
        if (m) {
          m.text = msg.text;
          m.streaming = false;
          m.statusText = "";
          m.durationSec = msg.durationSec;
          m.error = msg.error;
        }
        if (msg.roomId === state.activeRoomId) {
          const oldRow = messagesEl.querySelector(`[data-msg-id="${msg.messageId}"]`);
          if (oldRow && m) oldRow.replaceWith(createMessageEl(m));
          messagesEl.scrollTop = messagesEl.scrollHeight;
          updateComposerBusy();
        }
        return;
      }

      if (msg.type === "room_reset") {
        state.history[msg.roomId] = [];
        if (msg.roomId === state.activeRoomId) renderMessages();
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

  composerForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = inputEl.value.trim();
    if (!text || !state.connected) return;
    state.ws.send(JSON.stringify({
      type: "send_message",
      roomId: state.activeRoomId,
      nodeId: state.selectedNodeId || null,
      model: state.selectedModel,
      text,
    }));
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
    if (!state.connected) return;
    if (!confirm("清空当前频道记录并开启全新对话？")) return;
    state.ws.send(JSON.stringify({ type: "reset_room", roomId: state.activeRoomId }));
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
