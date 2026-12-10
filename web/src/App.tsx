import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  Archive,
  Menu,
  Network,
  PanelLeftOpen,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { AuthScreen } from "@/components/AuthScreen";
import { AvatarOrb, getAmbientHalo } from "@/components/AvatarOrb";
import { Composer } from "@/components/Composer";
import { DevicesDialog } from "@/components/DevicesDialog";
import { MemoryNetworkView } from "@/components/MemoryNetworkView";
import { MessageList } from "@/components/MessageList";
import { Sidebar, type DeviceGroupOption } from "@/components/Sidebar";
import { Dialog } from "@/components/ui/Dialog";
import { apiUrl, cleanNodeName, cn } from "@/lib/utils";
import type {
  BotInfo,
  ChatAttachment,
  ChatMessage,
  CloudSkillInfo,
  DeviceInfo,
  MainViewMode,
  ModelInfo,
  NodeAccountsState,
  PendingPairing,
  ProjectInfo,
  RunnerNode,
  SessionInfo,
  SidebarTab,
  ThemeMode,
  ToastItem,
  UserInfo,
} from "@/types";

const TOKEN_KEY = "talktalk_session_token_v2";
const SESSION_KEY = "talktalk_active_session_v2";
const TAB_KEY = "talktalk_sidebar_tab_v2";
const BOT_KEY = "talktalk_active_bot_v2";
const NODE_KEY = "talktalk_node_v1";
const MODEL_KEY = "talktalk_model_v1";
const THEME_KEY = "talktalk_theme_v1";
const SIDEBAR_COLLAPSED_KEY = "talktalk_sidebar_collapsed_v1";
const SIDEBAR_WIDTH_KEY = "talktalk_sidebar_width_v1";

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [initialized, setInitialized] = useState(true);
  const [authError, setAuthError] = useState("");
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [authed, setAuthed] = useState(false);

  const [connected, setConnected] = useState(false);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [bots, setBots] = useState<BotInfo[]>([]);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [projectsByNode, setProjectsByNode] = useState<Record<string, ProjectInfo[]>>({});
  const [cloudSkills, setCloudSkills] = useState<CloudSkillInfo[]>([]);
  const [accountsByNode, setAccountsByNode] = useState<Record<string, NodeAccountsState>>({});
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [nodes, setNodes] = useState<RunnerNode[]>([]);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [pendingPairings, setPendingPairings] = useState<PendingPairing[]>([]);
  const [history, setHistory] = useState<Record<string, ChatMessage[]>>({});

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(
    () => (localStorage.getItem(TAB_KEY) === "assistants" ? "assistants" : "sessions")
  );
  const [activeSessionId, setActiveSessionId] = useState(
    () => localStorage.getItem(SESSION_KEY) || ""
  );
  const [activeAssistantId, setActiveAssistantId] = useState(
    () => localStorage.getItem(BOT_KEY) || ""
  );
  const lastWorkspaceIdRef = useRef("");
  const lastSessionByBotRef = useRef<Record<string, string>>({});

  const [selectedNodeId, setSelectedNodeId] = useState(
    () => localStorage.getItem(NODE_KEY) || ""
  );
  const [selectedModel, setSelectedModel] = useState(
    () => localStorage.getItem(MODEL_KEY) || "gemini-4-neon-medium"
  );

  const [theme, setTheme] = useState<ThemeMode>(() =>
    localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light"
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(
    () => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1"
  );
  const [desktopSidebarWidth, setDesktopSidebarWidth] = useState(() => {
    const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    return Number.isFinite(saved) && saved >= 216 && saved <= 440 ? saved : 280;
  });
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [mainView, setMainView] = useState<MainViewMode>("chat");
  const [edithHeroCompact, setEdithHeroCompact] = useState(false);
  const [inputText, setInputText] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Dialog states (replacing native prompt / confirm)
  const [renameTarget, setRenameTarget] = useState<SessionInfo | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SessionInfo | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  // Add project & Move session dialogs
  const [addProjectNodeId, setAddProjectNodeId] = useState<string | null>(null);
  const [addProjectName, setAddProjectName] = useState("");
  const [addProjectPath, setAddProjectPath] = useState("");

  const [moveTarget, setMoveTarget] = useState<SessionInfo | null>(null);
  const [moveNodeId, setMoveNodeId] = useState("");
  const [moveProject, setMoveProject] = useState("");

  const wsRef = useRef<Socket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  // Theme sync
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    localStorage.setItem(THEME_KEY, theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#111113" : "#FAF8F5");
  }, [theme]);

  // Persist desktop sidebar collapsed state + Cmd/Ctrl+B shortcut
  useEffect(() => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, desktopSidebarCollapsed ? "1" : "0");
  }, [desktopSidebarCollapsed]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(desktopSidebarWidth));
  }, [desktopSidebarWidth]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setDesktopSidebarCollapsed((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pushToast = useCallback((text: string, level: ToastItem["level"] = "info") => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, level, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.connected) {
      wsRef.current.emit("msg", payload);
    }
  }, []);

  const workspaceSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.kind === "workspace" && !s.archived)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    [sessions]
  );

  const deviceGroups = useMemo<DeviceGroupOption[]>(() => {
    const map = new Map<string, DeviceGroupOption>();
    for (const n of nodes) {
      map.set(n.nodeId, {
        nodeId: n.nodeId,
        name: cleanNodeName(n.nodeName),
        online: true,
        busy: Boolean(n.busy),
      });
    }
    for (const d of devices) {
      if (!map.has(d.nodeId)) {
        map.set(d.nodeId, {
          nodeId: d.nodeId,
          name: cleanNodeName(d.nodeName),
          online: Boolean(d.online),
          busy: Boolean(d.busy),
        });
      }
    }
    for (const s of sessions) {
      if (s.nodeId && !map.has(s.nodeId)) {
        map.set(s.nodeId, {
          nodeId: s.nodeId,
          name: cleanNodeName(s.nodeId),
          online: false,
          busy: false,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name, "zh-CN")
    );
  }, [nodes, devices, sessions]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const assistantSessions = useMemo(() => {
    if (!activeSession || activeSession.kind !== "assistant" || !activeSession.botId) return [];
    const targetNodeId = activeSession.nodeId || null;
    return sessions
      .filter(
        (s) =>
          s.kind === "assistant" &&
          !s.archived &&
          s.botId === activeSession.botId &&
          (s.nodeId || null) === targetNodeId
      )
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [sessions, activeSession]);

  const activeMessages = useMemo(
    () => (activeSession ? history[activeSession.id] || [] : []),
    [history, activeSession]
  );

  const activeTaskId = useMemo(() => {
    for (let i = activeMessages.length - 1; i >= 0; i--) {
      if (activeMessages[i].streaming && activeMessages[i].taskId) {
        return activeMessages[i].taskId || null;
      }
    }
    return null;
  }, [activeMessages]);

  const selectSession = useCallback(
    (sess: SessionInfo, syncTab = true) => {
      setActiveSessionId(sess.id);
      localStorage.setItem(SESSION_KEY, sess.id);
      if (sess.kind === "workspace") {
        lastWorkspaceIdRef.current = sess.id;
        if (syncTab) {
          setSidebarTab("sessions");
          localStorage.setItem(TAB_KEY, "sessions");
        }
      } else if (sess.kind === "assistant" && sess.botId) {
        setActiveAssistantId(sess.botId);
        lastSessionByBotRef.current[`${sess.nodeId || "__unassigned__"}::${sess.botId}`] = sess.id;
        localStorage.setItem(BOT_KEY, sess.botId);
        if (syncTab) {
          setSidebarTab("assistants");
          localStorage.setItem(TAB_KEY, "assistants");
        }
      }
    },
    []
  );

  // Ensure valid active selection whenever sessions / bots change
  useEffect(() => {
    if (!sessions.length) return;
    const cur = sessions.find((s) => s.id === activeSessionId);
    if (cur) {
      if (cur.kind === "workspace") {
        lastWorkspaceIdRef.current = cur.id;
      } else if (cur.botId) {
        lastSessionByBotRef.current[cur.botId] = cur.id;
      }
      return;
    }

    if (sidebarTab === "assistants") {
      const bot = bots.find((b) => b.id === activeAssistantId) || bots[0];
      const botSess = bot
        ? sessions
            .filter((s) => s.kind === "assistant" && s.botId === bot.id)
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        : [];
      if (botSess[0]) {
        selectSession(botSess[0], false);
        return;
      }
    }

    const wsFirst = sessions
      .filter((s) => s.kind === "workspace")
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (wsFirst) {
      selectSession(wsFirst, true);
    } else if (sessions[0]) {
      selectSession(sessions[0], true);
    }
  }, [sessions, bots, activeSessionId, sidebarTab, activeAssistantId, selectSession]);

  // WebSocket Connection
  const connectWs = useCallback(
    (authToken: string) => {
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.disconnect();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      const basePath = apiUrl("").replace(/\/+$/, "");
      const socket = io(window.location.origin, {
        path: `${basePath}/socket.io`,
        transports: ["websocket", "polling"],
        auth: {
          role: "client",
          token: authToken,
        },
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 8000,
      });
      wsRef.current = socket;

      socket.on("connect", () => {
        setConnected(true);
        setAuthed(true);
        setAuthReady(true);
        localStorage.setItem(TOKEN_KEY, authToken);
        setToken(authToken);
      });

      socket.on("connect_error", (err) => {
        setConnected(false);
        const errMsg = String(err?.message || "");
        if (errMsg.includes("UNAUTHORIZED")) {
          localStorage.removeItem(TOKEN_KEY);
          setToken("");
          setAuthed(false);
          setAuthReady(true);
          setAuthError("登录状态已过期，请重新登录");
          try { socket.disconnect(); } catch {}
        }
      });

      socket.on("msg", (rawMsg: any) => {
        const msg =
          typeof rawMsg === "string"
            ? (() => {
                try {
                  return JSON.parse(rawMsg);
                } catch {
                  return null;
                }
              })()
            : rawMsg;
        if (!msg || typeof msg !== "object") return;

        if (msg.type === "ping") {
          socket.emit("msg", { type: "pong" });
          return;
        }

        if (msg.type === "toast" && msg.text) {
          pushToast(msg.text, msg.level || "info");
          return;
        }

        if (msg.type === "bootstrap") {
          setUser(msg.user || null);
          setBots(msg.bots || []);
          setSessions(msg.sessions || []);
          setProjectsByNode(msg.projects || {});
          setCloudSkills(Array.isArray(msg.cloudSkills) ? msg.cloudSkills : []);
          setAccountsByNode(msg.accountsByNode || {});
          setModels(msg.models || []);
          setNodes(msg.nodes || []);
          setDevices(msg.devices || []);
          setPendingPairings(msg.pendingPairings || []);
          setHistory(msg.history || {});
          return;
        }

        if (msg.type === "projects_update") {
          setProjectsByNode(msg.projects || {});
          return;
        }

        if (msg.type === "accounts_update") {
          setAccountsByNode(msg.accountsByNode || {});
          return;
        }

        if (msg.type === "sessions_update") {
          setSessions(msg.sessions || []);
          return;
        }

        if (msg.type === "session_history" && (msg.sessionId || msg.roomId)) {
          const sid = String(msg.sessionId || msg.roomId);
          setHistory((prev) => ({
            ...prev,
            [sid]: Array.isArray(msg.messages) ? msg.messages : [],
          }));
          return;
        }

        if (msg.type === "session_created" && msg.session) {
          const created: SessionInfo = msg.session;
          setSessions((prev) =>
            prev.some((s) => s.id === created.id) ? prev : [created, ...prev]
          );
          selectSession(created, true);
          setSidebarOpen(false);
          return;
        }

        if (msg.type === "session_deleted" && msg.sessionId) {
          const deletedId = String(msg.sessionId);
          setHistory((prev) => {
            const next = { ...prev };
            delete next[deletedId];
            return next;
          });
          setSessions((prev) => prev.filter((s) => s.id !== deletedId));
          setActiveSessionId((prev) => (prev === deletedId ? "" : prev));
          return;
        }

        if (msg.type === "nodes_update") {
          setNodes(msg.nodes || []);
          return;
        }

        if (msg.type === "devices_update") {
          setDevices(msg.devices || []);
          setPendingPairings(msg.pendingPairings || []);
          return;
        }

        if (msg.type === "message_new" && msg.message) {
          const m: ChatMessage = msg.message;
          const sid = m.sessionId || m.roomId || "";
          setHistory((prev) => ({
            ...prev,
            [sid]: [...(prev[sid] || []), m],
          }));
          return;
        }

        if (msg.type === "message_status") {
          const sid = msg.sessionId || msg.roomId || "";
          setHistory((prev) => {
            const list = prev[sid];
            if (!list) return prev;
            return {
              ...prev,
              [sid]: list.map((m) =>
                m.id === msg.messageId ? { ...m, statusText: msg.statusText || "" } : m
              ),
            };
          });
          return;
        }

        if (msg.type === "message_thinking") {
          const sid = msg.sessionId || msg.roomId || "";
          setHistory((prev) => {
            const list = prev[sid];
            if (!list) return prev;
            return {
              ...prev,
              [sid]: list.map((m) =>
                m.id === msg.messageId
                  ? {
                      ...m,
                      thinking:
                        typeof msg.thinking === "string"
                          ? msg.thinking
                          : (m.thinking || "") + (msg.delta || ""),
                    }
                  : m
              ),
            };
          });
          return;
        }

        if (msg.type === "message_delta") {
          const sid = msg.sessionId || msg.roomId || "";
          setHistory((prev) => {
            const list = prev[sid];
            if (!list) return prev;
            return {
              ...prev,
              [sid]: list.map((m) =>
                m.id === msg.messageId
                  ? {
                      ...m,
                      text: (m.text || "") + (msg.delta || ""),
                      statusText:
                        msg.statusText !== undefined ? msg.statusText : m.statusText,
                    }
                  : m
              ),
            };
          });
          return;
        }

        if (msg.type === "message_done") {
          const sid = msg.sessionId || msg.roomId || "";
          setHistory((prev) => {
            const list = prev[sid];
            if (!list) return prev;
            return {
              ...prev,
              [sid]: list.map((m) =>
                m.id === msg.messageId
                  ? {
                      ...m,
                      text: msg.text ?? m.text,
                      thinking: msg.thinking ?? m.thinking,
                      streaming: false,
                      statusText: "",
                      durationSec: msg.durationSec ?? m.durationSec,
                      error: Boolean(msg.error),
                    }
                  : m
              ),
            };
          });
          return;
        }

        if (msg.type === "session_reset" || msg.type === "room_reset") {
          const sid = msg.sessionId || msg.roomId || "";
          setHistory((prev) => ({ ...prev, [sid]: [] }));
        }
      });

      socket.on("disconnect", () => {
        setConnected(false);
      });
    },
    [pushToast, selectSession]
  );

  // Initial auth bootstrap
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiUrl("/api/auth/status"), { cache: "no-store" });
        const data = await res.json();
        if (cancelled) return;
        const isInit = Boolean(data.initialized);
        setInitialized(isInit);
        const saved = localStorage.getItem(TOKEN_KEY) || "";
        if (isInit && saved) {
          connectWs(saved);
        } else {
          setAuthed(false);
          setAuthReady(true);
        }
      } catch {
        if (!cancelled) {
          setAuthError("无法连接到中继服务，请稍后刷新");
          setAuthed(false);
          setAuthReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.disconnect();
        } catch {
          // ignore
        }
      }
    };
  }, [connectWs]);

  const handleSwitchSidebarTab = (tab: SidebarTab) => {
    setSidebarTab(tab);
    localStorage.setItem(TAB_KEY, tab);
    if (tab === "sessions") {
      const target =
        sessions.find((s) => s.id === lastWorkspaceIdRef.current) || workspaceSessions[0];
      if (target) selectSession(target, false);
    } else {
      const bot = bots.find((b) => b.id === activeAssistantId) || bots[0];
      if (bot) {
        setActiveAssistantId(bot.id);
        localStorage.setItem(BOT_KEY, bot.id);
        const rememberedId = lastSessionByBotRef.current[bot.id];
        const list = sessions
          .filter((s) => s.kind === "assistant" && s.botId === bot.id)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        const target = sessions.find((s) => s.id === rememberedId) || list[0];
        if (target) selectSession(target, false);
      }
    }
  };

  const handleSelectAssistant = (botId: string, nodeId: string | null) => {
    setActiveAssistantId(botId);
    localStorage.setItem(BOT_KEY, botId);
    const list = sessions
      .filter(
        (s) =>
          s.kind === "assistant" &&
          s.botId === botId &&
          (s.nodeId || null) === nodeId
      )
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const bucketKey = `${nodeId || "__unassigned__"}::${botId}`;
    const rememberedId = lastSessionByBotRef.current[bucketKey];
    const target = sessions.find((s) => s.id === rememberedId) || list[0];
    if (target) {
      selectSession(target, true);
    } else if (connected) {
      sendWs({ type: "create_session", kind: "assistant", botId, nodeId });
    }
  };

  const handleSend = () => {
    const text = inputText.trim();
    if ((!text && pendingAttachments.length === 0) || !activeSession || !connected) return;
    const payload: Record<string, unknown> = {
      type: "send_message",
      sessionId: activeSession.id,
      nodeId: selectedNodeId || null,
      model: selectedModel,
      text,
      attachments: pendingAttachments,
    };
    if (activeSession.kind === "workspace") {
      payload.invokeBotId = activeSession.invokeBotId || null;
    }
    sendWs(payload);
    setInputText("");
    setPendingAttachments([]);
  };

  const handleSetInvokeBot = (botId: string | null) => {
    if (!activeSession || activeSession.kind !== "workspace" || !connected) return;
    setSessions((prev) =>
      prev.map((s) => (s.id === activeSession.id ? { ...s, invokeBotId: botId } : s))
    );
    sendWs({
      type: "set_session_invoke_bot",
      sessionId: activeSession.id,
      botId,
    });
  };

  const openRename = (sess: SessionInfo) => {
    setRenameTarget(sess);
    setRenameValue(sess.title || "");
  };

  const submitRename = () => {
    if (!renameTarget || !connected) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === renameTarget.title) {
      setRenameTarget(null);
      return;
    }
    sendWs({
      type: "rename_session",
      sessionId: renameTarget.id,
      title: trimmed,
    });
    setRenameTarget(null);
  };

  const submitDelete = () => {
    if (!deleteTarget || !connected) return;
    sendWs({ type: "delete_session", sessionId: deleteTarget.id });
    setDeleteTarget(null);
  };

  const handleLogout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setToken("");
    setAuthed(false);
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
    }
  };

  if (!authReady) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[var(--bg-canvas)]">
        <AvatarOrb botId="edith" size="lg" breathing />
      </div>
    );
  }

  if (!authed) {
    return (
      <AuthScreen
        initialized={initialized}
        initialError={authError}
        onSuccess={(newToken) => {
          setInitialized(true);
          setAuthError("");
          connectWs(newToken);
        }}
      />
    );
  }

  const activeBot =
    activeSession?.kind === "assistant"
      ? bots.find((b) => b.id === activeSession.botId) || null
      : activeSession?.invokeBotId
        ? bots.find((b) => b.id === activeSession.invokeBotId) || null
        : null;

  const haloBotId = activeBot?.id || "workspace";
  const activeDeviceName = activeSession?.nodeId
    ? deviceGroups.find((d) => d.nodeId === activeSession.nodeId)?.name ||
      cleanNodeName(activeSession.nodeId)
    : null;

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        desktopCollapsed={desktopSidebarCollapsed}
        onToggleDesktopCollapse={() => setDesktopSidebarCollapsed((v) => !v)}
        desktopWidth={desktopSidebarWidth}
        onChangeDesktopWidth={setDesktopSidebarWidth}
        connected={connected}
        user={user}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
        sidebarTab={sidebarTab}
        onSwitchTab={handleSwitchSidebarTab}
        workspaceSessions={workspaceSessions}
        bots={bots}
        sessions={sessions}
        projectsByNode={projectsByNode}
        deviceGroups={deviceGroups}
        activeSessionId={activeSessionId}
        activeSession={activeSession}
        nodes={nodes}
        devices={devices}
        pendingPairings={pendingPairings}
        onSelectSession={(id) => {
          setMainView("chat");
          const s = sessions.find((x) => x.id === id);
          if (s) selectSession(s, true);
        }}
        onSelectAssistant={(botId, nodeId) => {
          setMainView("chat");
          handleSelectAssistant(botId, nodeId);
        }}
        onCreateWorkspaceSession={(nodeId, project, projectPath) => {
          if (connected) {
            sendWs({
              type: "create_session",
              kind: "workspace",
              nodeId: nodeId || null,
              project: project || null,
              projectPath: projectPath || null,
            });
          }
        }}
        onOpenAddProject={(nodeId) => {
          setAddProjectNodeId(nodeId);
          setAddProjectName("");
          setAddProjectPath("");
        }}
        onRefreshProjects={(nodeId) => {
          if (connected) {
            sendWs({ type: "refresh_projects", nodeId });
            pushToast("已通知设备重新扫描项目目录", "info");
          }
        }}
        onSyncIdeConversations={(nodeId) => {
          if (connected) {
            sendWs({ type: "sync_ide_conversations", nodeId: nodeId || null });
            pushToast("正在同步 Antigravity 未归档对话...", "info");
          }
        }}
        onOpenMoveSession={(sess) => {
          setMoveTarget(sess);
          setMoveNodeId(sess.nodeId || deviceGroups[0]?.nodeId || "");
          setMoveProject(sess.project || "");
        }}
        onRenameSession={openRename}
        onArchiveSession={(s, archived) => {
          if (connected) {
            sendWs({ type: "archive_session", sessionId: s.id, archived });
            if (archived && activeSessionId === s.id) {
              const fallback = sessions.find(
                (x) => x.id !== s.id && !x.archived && x.kind === s.kind
              );
              if (fallback) selectSession(fallback, false);
            }
          }
        }}
        onDeleteSession={(s) => setDeleteTarget(s)}
        mainView={mainView}
        onOpenMemoryNetwork={() => setMainView("memory")}
        onOpenDevices={() => setDevicesOpen(true)}
        onLogout={handleLogout}
      />

      {/* Main Workspace Canvas */}
      {mainView === "memory" ? (
        <MemoryNetworkView
          token={token}
          theme={theme}
          desktopSidebarCollapsed={desktopSidebarCollapsed}
          onExpandDesktopSidebar={() => setDesktopSidebarCollapsed(false)}
          onOpenMobileSidebar={() => setSidebarOpen(true)}
          onBackToChat={() => setMainView("chat")}
          onToast={pushToast}
        />
      ) : (
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
        {/* Meta Muse Atmospheric Ambient Halo */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[340px] transition-all duration-700"
          style={{ background: getAmbientHalo(haloBotId) }}
        />

        {/* Top-Center Floating Muse Hero Avatar for Edith */}
        {haloBotId === "edith" && (
          <div className="pointer-events-none absolute top-2 left-1/2 z-30 -translate-x-1/2 md:top-2.5">
            <button
              type="button"
              onClick={() => setEdithHeroCompact((v) => !v)}
              title={edithHeroCompact ? "点击放大伊迪丝动态形象" : "点击缩小伊迪丝动态形象"}
              aria-label="切换伊迪丝动态形象大小"
              className="group pointer-events-auto relative flex items-center justify-center rounded-full p-1 transition-transform duration-300 hover:scale-[1.04] active:scale-[0.97]"
              style={{
                background:
                  "radial-gradient(circle, rgba(168,139,255,0.28) 0%, rgba(242,168,208,0.12) 56%, transparent 74%)",
              }}
            >
              <AvatarOrb
                botId="edith"
                size={edithHeroCompact ? "lg" : "hero"}
                breathing={Boolean(activeTaskId)}
                className="drop-shadow-[0_12px_28px_rgba(139,124,255,0.38)]"
              />
            </button>
          </div>
        )}

        {/* Glass Top Header */}
        <header
          className="relative z-20 flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3 backdrop-blur-md md:px-6"
          style={{ backgroundColor: "var(--glass-bg)" }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="打开菜单"
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] md:hidden"
            >
              <Menu size={18} strokeWidth={1.85} />
              {pendingPairings.length > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-amber-500" />
              )}
            </button>

            {desktopSidebarCollapsed && (
              <button
                type="button"
                onClick={() => setDesktopSidebarCollapsed(false)}
                title="展开侧边栏 (⌘B)"
                aria-label="展开侧边栏"
                className="relative hidden h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:flex"
              >
                <PanelLeftOpen size={17} strokeWidth={1.8} />
                {pendingPairings.length > 0 && (
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-amber-500" />
                )}
              </button>
            )}

            {haloBotId !== "edith" && (
              <AvatarOrb
                botId={haloBotId}
                size="md"
                breathing={Boolean(activeTaskId)}
              />
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-[15.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                  {activeSession?.kind === "assistant"
                    ? activeBot
                      ? `${activeBot.name} · ${activeSession.title}`
                      : activeSession.title
                    : activeSession?.title || "TalkTalk"}
                </h1>
                {activeSession && (
                  <button
                    type="button"
                    onClick={() => openRename(activeSession)}
                    title="重命名当前会话"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Pencil size={12.5} strokeWidth={1.75} />
                  </button>
                )}
              </div>
              <p className="truncate text-[12px] text-[var(--text-muted)]">
                {activeSession?.kind === "assistant"
                  ? [activeDeviceName, activeBot?.role || "助理专属对话"]
                      .filter(Boolean)
                      .join(" · ")
                  : [
                      activeDeviceName,
                      activeSession?.project,
                      activeBot
                        ? `借用 ${activeBot.name} 能力（不归档至助理）`
                        : "工作台原生模式",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMainView("memory")}
              title="打开记忆网络星图"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Network size={13.5} strokeWidth={1.75} />
              <span className="hidden sm:inline">记忆网络</span>
            </button>
            {activeSession && (
              <button
                type="button"
                onClick={() => setResetConfirmOpen(true)}
                title="清空当前对话记录"
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw size={13} strokeWidth={1.75} />
                <span className="hidden sm:inline">清空</span>
              </button>
            )}
          </div>
        </header>

        {/* Assistant Dedicated Multi-Session Tabs Bar */}
        {activeSession?.kind === "assistant" && (
          <div className="relative z-10 flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-4 py-2 backdrop-blur-sm md:px-6">
            <div className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto">
              {assistantSessions.map((s) => {
                const isActive = s.id === activeSession.id;
                return (
                  <div
                    key={s.id}
                    onClick={() => {
                      if (s.id !== activeSession.id) selectSession(s, false);
                    }}
                    onDoubleClick={() => openRename(s)}
                    className={cn(
                      "group flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] transition-all",
                      isActive
                        ? "border-[var(--border-strong)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs"
                        : "border-transparent bg-transparent text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-secondary)]"
                    )}
                  >
                    <span className="max-w-[140px] truncate">{s.title}</span>
                    <span className="hidden items-center gap-1 group-hover:inline-flex">
                      <button
                        type="button"
                        title="重命名"
                        onClick={(e) => {
                          e.stopPropagation();
                          openRename(s);
                        }}
                        className="hover:text-[var(--text-primary)]"
                      >
                        <Pencil size={11} strokeWidth={1.8} />
                      </button>
                      {assistantSessions.length > 1 && (
                        <button
                          type="button"
                          title="归档会话"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (connected) {
                              sendWs({ type: "archive_session", sessionId: s.id, archived: true });
                              if (activeSessionId === s.id) {
                                const next = assistantSessions.find((x) => x.id !== s.id);
                                if (next) selectSession(next, false);
                              }
                            }
                          }}
                          className="hover:text-[var(--text-primary)]"
                        >
                          <Archive size={11} strokeWidth={1.8} />
                        </button>
                      )}
                      <button
                        type="button"
                        title="删除"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(s);
                        }}
                        className="hover:text-red-500"
                      >
                        <X size={12} strokeWidth={2} />
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                const botId = activeSession.botId || activeAssistantId;
                if (botId && connected) {
                  sendWs({
                    type: "create_session",
                    kind: "assistant",
                    botId,
                    nodeId: activeSession.nodeId || null,
                  });
                }
              }}
              title="为该助理新建对话"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Plus size={13} strokeWidth={2} />
              <span>新对话</span>
            </button>
          </div>
        )}

        {/* Messages Stream */}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col">
          <MessageList
            session={activeSession}
            messages={activeMessages}
            bots={bots}
            token={token}
            onQuickPrompt={(text) => setInputText(text)}
          />

          {/* Floating Muse Composer */}
          <Composer
            value={inputText}
            onChange={setInputText}
            onSend={handleSend}
            onStop={() => {
              if (activeTaskId && connected) {
                sendWs({ type: "cancel_task", taskId: activeTaskId });
              }
            }}
            token={token}
            cloudSkills={cloudSkills}
            attachments={pendingAttachments}
            onAddAttachment={(att) =>
              setPendingAttachments((prev) => (prev.length < 4 ? [...prev, att] : prev))
            }
            onRemoveAttachment={(id) =>
              setPendingAttachments((prev) => prev.filter((a) => a.id !== id))
            }
            onToast={pushToast}
            connected={connected}
            isBusy={Boolean(activeTaskId)}
            session={activeSession}
            bots={bots}
            models={models}
            selectedModel={selectedModel}
            onSelectModel={(id) => {
              setSelectedModel(id);
              localStorage.setItem(MODEL_KEY, id);
            }}
            nodes={nodes}
            devices={devices}
            selectedNodeId={selectedNodeId}
            onSelectNode={(id) => {
              setSelectedNodeId(id);
              localStorage.setItem(NODE_KEY, id);
            }}
            onSetInvokeBot={handleSetInvokeBot}
          />
        </div>
      </main>
      )}

      {/* Devices & Accounts Management Dialog (Layer 3) */}
      <DevicesDialog
        open={devicesOpen}
        onClose={() => setDevicesOpen(false)}
        nodes={nodes}
        devices={devices}
        pendingPairings={pendingPairings}
        accountsByNode={accountsByNode}
        selectedNodeId={selectedNodeId}
        onSelectNode={(id) => {
          setSelectedNodeId(id);
          localStorage.setItem(NODE_KEY, id);
        }}
        onApprovePairing={(pairId) => sendWs({ type: "approve_pairing", pairId })}
        onRejectPairing={(pairId) => sendWs({ type: "reject_pairing", pairId })}
        onRevokeDevice={(deviceId) => sendWs({ type: "revoke_device", deviceId })}
        onRefreshAccounts={(nodeId) =>
          sendWs({ type: "refresh_accounts", nodeId, forceRefresh: true })
        }
        onSwitchAccount={(nodeId, accountId) =>
          sendWs({ type: "switch_account", nodeId, accountId })
        }
      />

      {/* Rename Session Dialog */}
      <Dialog
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="重命名会话"
        maxWidthClass="max-w-sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitRename();
          }}
          className="space-y-4"
        >
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            maxLength={48}
            autoFocus
            placeholder="输入新的会话名称"
            className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3.5 py-2.5 text-[14px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)] focus:ring-4 focus:ring-[var(--ring-focus)]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="rounded-[12px] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-[12px] bg-[var(--bg-bubble-user)] px-4 py-2 text-[13px] font-medium text-[var(--text-bubble-user)] hover:opacity-90"
            >
              保存
            </button>
          </div>
        </form>
      </Dialog>

      {/* Delete Session Confirm Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除会话"
        description={`确定删除会话「${deleteTarget?.title || ""}」及其全部聊天记录吗？此操作不可撤销。`}
        maxWidthClass="max-w-sm"
      >
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setDeleteTarget(null)}
            className="rounded-[12px] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={submitDelete}
            className="inline-flex items-center gap-1.5 rounded-[12px] bg-red-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-red-700"
          >
            <Trash2 size={13.5} strokeWidth={1.85} />
            <span>确认删除</span>
          </button>
        </div>
      </Dialog>

      {/* Reset Current Session Dialog */}
      <Dialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        title="清空当前对话记录"
        description={`将清空「${activeSession?.title || ""}」的历史消息并重置上下文，保留当前会话本身。`}
        maxWidthClass="max-w-sm"
      >
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setResetConfirmOpen(false)}
            className="rounded-[12px] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeSession && connected) {
                sendWs({ type: "reset_session", sessionId: activeSession.id });
              }
              setResetConfirmOpen(false);
            }}
            className="rounded-[12px] bg-[var(--bg-bubble-user)] px-4 py-2 text-[13px] font-medium text-[var(--text-bubble-user)] hover:opacity-90"
          >
            确认清空
          </button>
        </div>
      </Dialog>

      {/* Add Project Dialog */}
      <Dialog
        open={Boolean(addProjectNodeId)}
        onClose={() => setAddProjectNodeId(null)}
        title="新建项目分组"
        description={
          addProjectNodeId
            ? `在「${deviceGroups.find((d) => d.nodeId === addProjectNodeId)?.name || addProjectNodeId}」下添加项目，可选填目录路径以自动切换执行目录。`
            : undefined
        }
        maxWidthClass="max-w-sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const name = addProjectName.trim();
            if (!addProjectNodeId || !name || !connected) return;
            sendWs({
              type: "add_project",
              nodeId: addProjectNodeId,
              name,
              path: addProjectPath.trim(),
            });
            setAddProjectNodeId(null);
          }}
          className="space-y-3"
        >
          <input
            type="text"
            value={addProjectName}
            onChange={(e) => setAddProjectName(e.target.value)}
            maxLength={64}
            autoFocus
            required
            placeholder="项目名称（例如 TalkTalk、幕间）"
            className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3.5 py-2.5 text-[14px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)] focus:ring-4 focus:ring-[var(--ring-focus)]"
          />
          <input
            type="text"
            value={addProjectPath}
            onChange={(e) => setAddProjectPath(e.target.value)}
            maxLength={512}
            placeholder="可选：项目目录路径（如 ~/Desktop/TalkTalk）"
            className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3.5 py-2.5 text-[13.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)] focus:ring-4 focus:ring-[var(--ring-focus)]"
          />
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setAddProjectNodeId(null)}
              className="rounded-[12px] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-[12px] bg-[var(--bg-bubble-user)] px-4 py-2 text-[13px] font-medium text-[var(--text-bubble-user)] hover:opacity-90"
            >
              创建项目
            </button>
          </div>
        </form>
      </Dialog>

      {/* Move Session to Device / Project Dialog */}
      <Dialog
        open={Boolean(moveTarget)}
        onClose={() => setMoveTarget(null)}
        title="移动会话分组"
        description={`调整「${moveTarget?.title || ""}」所属的设备与项目分组。`}
        maxWidthClass="max-w-sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!moveTarget || !connected) return;
            const nodeId = moveNodeId || null;
            const proj = moveProject.trim() || null;
            const matchedPath =
              nodeId && proj
                ? (projectsByNode[nodeId] || []).find((p) => p.name === proj)?.path || null
                : null;
            sendWs({
              type: "move_session",
              sessionId: moveTarget.id,
              nodeId,
              project: proj,
              projectPath: matchedPath,
            });
            setMoveTarget(null);
          }}
          className="space-y-3.5"
        >
          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-[var(--text-muted)]">所属设备</label>
            <div className="flex flex-wrap gap-1.5">
              {deviceGroups.map((d) => (
                <button
                  key={d.nodeId}
                  type="button"
                  onClick={() => setMoveNodeId(d.nodeId)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-[12.5px] transition-all",
                    moveNodeId === d.nodeId
                      ? "border-[var(--bg-bubble-user)] bg-[var(--bg-bubble-user)] font-medium text-[var(--text-bubble-user)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  )}
                >
                  {d.name}
                </button>
              ))}
            </div>
          </div>

          {moveTarget?.kind === "workspace" && (
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text-muted)]">
                所属项目（留空为默认工作区）
              </label>
              <input
                type="text"
                value={moveProject}
                onChange={(e) => setMoveProject(e.target.value)}
                maxLength={64}
                placeholder="输入或点选下方已有项目"
                className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3.5 py-2 text-[13.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)]"
              />
              {moveNodeId && (projectsByNode[moveNodeId] || []).length > 0 && (
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pt-1">
                  {(projectsByNode[moveNodeId] || []).map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => setMoveProject(p.name)}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[11.5px] transition-colors",
                        moveProject === p.name
                          ? "border-[var(--border-strong)] bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      )}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setMoveTarget(null)}
              className="rounded-[12px] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-[12px] bg-[var(--bg-bubble-user)] px-4 py-2 text-[13px] font-medium text-[var(--text-bubble-user)] hover:opacity-90"
            >
              确认移动
            </button>
          </div>
        </form>
      </Dialog>

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed right-4 bottom-24 z-50 flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cn(
                "rounded-full border px-4 py-2 text-[13px] shadow-md animate-fade-up",
                t.level === "error"
                  ? "border-red-500/30 bg-red-600 text-white"
                  : t.level === "success"
                    ? "border-emerald-500/30 bg-emerald-600 text-white"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
              )}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
