import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  Archive,
  AtSign,
  Copy,
  ExternalLink,
  Eye,
  FolderOpen,
  Forward,
  Globe,
  Menu,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { AuthScreen } from "@/components/AuthScreen";
import { AvatarOrb, getAmbientHalo } from "@/components/AvatarOrb";
import { Composer } from "@/components/Composer";
import { DevicesDialog } from "@/components/DevicesDialog";
import type { DocViewerTarget } from "@/components/DocViewerDialog";
import { HandoffDialog } from "@/components/HandoffDialog";
import type { LinkContextInfo } from "@/components/MarkdownContent";
import { MemoryNetworkView } from "@/components/MemoryNetworkView";
import { MobileBottomNav } from "@/components/mobile/MobileBottomNav";
import { MobileFeedView } from "@/components/mobile/MobileFeedView";
import { MobileGoalsView } from "@/components/mobile/MobileGoalsView";
import { MobileIdeasView } from "@/components/mobile/MobileIdeasView";
import { MobileMoreView } from "@/components/mobile/MobileMoreView";
import { MobileTopHeader } from "@/components/mobile/MobileTopHeader";
import { MessageList } from "@/components/MessageList";
import { PluginsDialog } from "@/components/PluginsDialog";
import { SettingsDialog } from "@/components/SettingsDialog";
import {
  RightWorkspacePanel,
  type RightPanelMode,
  type RightWorkspacePanelHandle,
} from "@/components/RightWorkspacePanel";
import { Sidebar, type DeviceGroupOption } from "@/components/Sidebar";
import { Dialog } from "@/components/ui/Dialog";
import {
  FONT_STACKS,
  THEME_PRESETS,
  estimateSessionContext,
  loadPreferences,
  playNotificationChime,
  resolveEffectiveTheme,
  savePreferences,
  shiftHexBrightness,
  type TalkTalkPreferences,
} from "@/lib/preferences";
import { apiUrl, cleanNodeName, cn, copyTextToClipboard } from "@/lib/utils";
import type {
  BotInfo,
  ChatAttachment,
  ChatMessage,
  CliEngineStatus,
  CloudSkillInfo,
  DeviceInfo,
  MainViewMode,
  MobileFeedItem,
  MobileHubState,
  MobileNavTab,
  ModelInfo,
  ModelProviderInfo,
  NodeAccountsState,
  PendingPairing,
  PluginInfo,
  PluginRightPanelTab,
  ProactiveBrainState,
  ProjectInfo,
  QuotedMessage,
  QueuedMessageItem,
  ReminderItem,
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
const RIGHT_PANEL_WIDTH_KEY = "talktalk_right_panel_width_v1";
const COMPLETED_BADGES_KEY = "talktalk_completed_badges_v1";
const DRAFT_SESSION_PREFIX = "__draft__";

function isDraftSession(sess?: SessionInfo | null): boolean {
  return Boolean(sess && sess.id.startsWith(DRAFT_SESSION_PREFIX));
}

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
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [proactive, setProactive] = useState<ProactiveBrainState | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileNavTab>("chat");
  const [mobileHub, setMobileHub] = useState<MobileHubState | null>(null);
  const [mobileFeedLoading, setMobileFeedLoading] = useState(false);
  const [mobileIdeasLoading, setMobileIdeasLoading] = useState(false);
  const [mobileGoalCreateTrigger, setMobileGoalCreateTrigger] = useState(0);
  const mobileInitialEdithAppliedRef = useRef(false);
  const [providers, setProviders] = useState<ModelProviderInfo[]>([]);
  const [engineStatusByNode, setEngineStatusByNode] = useState<
    Record<string, Record<string, CliEngineStatus>>
  >({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [providerTestResults, setProviderTestResults] = useState<
    Record<string, { ok: boolean; latencyMs?: number | null; error?: string; testing?: boolean }>
  >({});
  const appliedPluginCssVarsRef = useRef<string[]>([]);
  const [accountsByNode, setAccountsByNode] = useState<Record<string, NodeAccountsState>>({});
  const [activeAgyEmail, setActiveAgyEmail] = useState<string | null>(null);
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
  const [draftSession, setDraftSession] = useState<SessionInfo | null>(null);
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

  const [prefs, setPrefs] = useState<TalkTalkPreferences>(() =>
    loadPreferences(localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light")
  );
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const updatePrefs = useCallback((patch: Partial<TalkTalkPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePreferences(next);
      return next;
    });
  }, []);

  const [theme, setTheme] = useState<ThemeMode>(() =>
    resolveEffectiveTheme(
      loadPreferences(localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light")
        .themePreference
    )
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

  // Right split workspace panel (Doc Preview + Embedded Browser + Plugin Tabs), isolated per session
  type SessionRightPanelState = {
    open: boolean;
    mode: RightPanelMode;
    docTarget: DocViewerTarget | null;
    browserUrl: string;
  };
  const DEFAULT_RIGHT_PANEL_STATE: SessionRightPanelState = {
    open: false,
    mode: "doc",
    docTarget: null,
    browserUrl: "",
  };
  const [rightPanelsBySession, setRightPanelsBySession] = useState<
    Record<string, SessionRightPanelState>
  >({});
  const [rightPanelWidth, setRightPanelWidth] = useState(() => {
    const saved = Number(localStorage.getItem(RIGHT_PANEL_WIDTH_KEY));
    return Number.isFinite(saved) && saved >= 340 && saved <= 920 ? saved : 520;
  });
  const rightPanelRefs = useRef<Map<string, RightWorkspacePanelHandle>>(new Map());
  const draftSessionRef = useRef(draftSession);
  draftSessionRef.current = draftSession;
  const activeWorkspaceKey = draftSession?.id || activeSessionId || "__global__";
  const activeWorkspaceKeyRef = useRef(activeWorkspaceKey);
  activeWorkspaceKeyRef.current = activeWorkspaceKey;

  const updateSessionRightPanel = useCallback(
    (
      sid: string,
      updater:
        | Partial<SessionRightPanelState>
        | ((prev: SessionRightPanelState) => SessionRightPanelState)
    ) => {
      const key = String(sid || "").trim() || "__global__";
      setRightPanelsBySession((prevMap) => {
        const current = prevMap[key] || DEFAULT_RIGHT_PANEL_STATE;
        const next =
          typeof updater === "function" ? updater(current) : { ...current, ...updater };
        return { ...prevMap, [key]: next };
      });
    },
    []
  );

  const updateActiveRightPanel = useCallback(
    (
      updater:
        | Partial<SessionRightPanelState>
        | ((prev: SessionRightPanelState) => SessionRightPanelState)
    ) => {
      updateSessionRightPanel(activeWorkspaceKeyRef.current, updater);
    },
    [updateSessionRightPanel]
  );

  const activeRightPanel = rightPanelsBySession[activeWorkspaceKey] || DEFAULT_RIGHT_PANEL_STATE;
  const rightPanelOpen = activeRightPanel.open;
  const [linkContextMenu, setLinkContextMenu] = useState<{
    x: number;
    y: number;
    info: LinkContextInfo;
    nodeId: string;
  } | null>(null);

  const [inputText, setInputText] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [quotedMessage, setQuotedMessage] = useState<QuotedMessage | null>(null);
  const [queuedBySession, setQueuedBySession] = useState<Record<string, QueuedMessageItem[]>>({});
  const [completedBadges, setCompletedBadges] = useState<Record<string, "done" | "error">>(() => {
    try {
      const raw = localStorage.getItem(COMPLETED_BADGES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const clean: Record<string, "done" | "error"> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (v === "done" || v === "error") clean[k] = v;
        }
        return clean;
      }
    } catch {
      // ignore corrupted storage
    }
    return {};
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Dialog states (replacing native prompt / confirm)
  const [renameTarget, setRenameTarget] = useState<SessionInfo | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SessionInfo | null>(null);
  const [handoffSourceSession, setHandoffSourceSession] = useState<SessionInfo | null>(null);
  const [handoffSelectMode, setHandoffSelectMode] = useState(false);
  const [selectedHandoffMsgIds, setSelectedHandoffMsgIds] = useState<string[]>([]);
  const [handoffTargetMessageIds, setHandoffTargetMessageIds] = useState<string[] | null>(null);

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
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const mainViewRef = useRef(mainView);
  mainViewRef.current = mainView;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const botsRef = useRef(bots);
  botsRef.current = bots;
  const knownPairingIdsRef = useRef<Set<string>>(new Set());

  const summarizeForNotify = useCallback((raw?: string | null) => {
    const clean = String(raw || "")
      .replace(/```[\s\S]*?```/g, "[代码块]")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_~#>]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return "任务已处理完毕，点击查看详情";
    return clean.length > 96 ? `${clean.slice(0, 96)}…` : clean;
  }, []);

  const notifyDesktop = useCallback(
    (payload: {
      title: string;
      body: string;
      sessionId?: string;
      force?: boolean;
      openDevices?: boolean;
      silent?: boolean;
      bypassToggle?: boolean;
    }) => {
      if (!payload.bypassToggle && !prefsRef.current.notificationsEnabled) {
        return;
      }
      if (prefsRef.current.soundEnabled && !payload.silent) {
        playNotificationChime(prefsRef.current.soundVolume);
      }
      const desktopApi = (window as unknown as {
        talktalkDesktop?: {
          showNotification?: (p: {
            title: string;
            body: string;
            sessionId?: string;
            force?: boolean;
            openDevices?: boolean;
            silent?: boolean;
          }) => Promise<unknown>;
        };
      }).talktalkDesktop;

      if (desktopApi?.showNotification) {
        desktopApi.showNotification(payload).catch(() => {});
        return;
      }

      // Fallback for HTTPS/localhost browser tabs
      try {
        if (
          typeof Notification !== "undefined" &&
          Notification.permission === "granted" &&
          (payload.force || document.hidden)
        ) {
          new Notification(payload.title, { body: payload.body });
        }
      } catch {
        // ignore browser notification errors
      }
    },
    []
  );

  // Theme sync (supports system / light / dark tri-state)
  useEffect(() => {
    const sync = () => setTheme(resolveEffectiveTheme(prefs.themePreference));
    sync();
    if (prefs.themePreference !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [prefs.themePreference]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    localStorage.setItem(THEME_KEY, theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#111113" : "#FAF8F5");
  }, [theme]);

  // Sync desktop-level app preferences (preventSleep, keepInTray, remoteControlEnabled) via Electron IPC
  useEffect(() => {
    const desktopApi = (window as unknown as {
      talktalkDesktop?: {
        updateAppPrefs?: (p: {
          preventSleep: boolean;
          keepInTray: boolean;
          remoteControlEnabled: boolean;
        }) => Promise<unknown>;
      };
    }).talktalkDesktop;
    if (!desktopApi?.updateAppPrefs) return;
    desktopApi
      .updateAppPrefs({
        preventSleep: prefs.preventSleep,
        keepInTray: prefs.keepInTray,
        remoteControlEnabled: prefs.remoteControlEnabled,
      })
      .catch(() => {});
  }, [prefs.preventSleep, prefs.keepInTray, prefs.remoteControlEnabled]);

  // Sync UI zoom (Electron native webContents zoom when available, CSS zoom fallback otherwise)
  useEffect(() => {
    const pct = Math.max(70, Math.min(160, Math.round(prefs.uiZoom || 100)));
    const desktopApi = (window as unknown as {
      talktalkDesktop?: {
        setZoom?: (percent: number) => Promise<unknown>;
      };
    }).talktalkDesktop;
    if (desktopApi?.setZoom) {
      document.documentElement.style.zoom = "";
      desktopApi.setZoom(pct).catch(() => {});
    } else {
      document.documentElement.style.zoom = pct === 100 ? "" : `${pct}%`;
    }
  }, [prefs.uiZoom]);

  // Support Ctrl/Cmd + wheel (and trackpad pinch) zoom across desktop & web
  useEffect(() => {
    let lastWheelAt = 0;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastWheelAt < 90) return;
      if (Math.abs(e.deltaY) < 2) return;
      lastWheelAt = now;
      const step = e.deltaY < 0 ? 10 : -10;
      setPrefs((prev) => {
        const current = Math.round(prev.uiZoom || 100);
        const nextVal = Math.max(70, Math.min(160, current + step));
        if (nextVal === current) return prev;
        const next = { ...prev, uiZoom: nextVal };
        savePreferences(next);
        return next;
      });
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);

  // Persist desktop sidebar collapsed state + Cmd/Ctrl+B shortcut
  useEffect(() => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, desktopSidebarCollapsed ? "1" : "0");
  }, [desktopSidebarCollapsed]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(desktopSidebarWidth));
  }, [desktopSidebarWidth]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      const lower = e.key.toLowerCase();
      if (lower === "b") {
        e.preventDefault();
        setDesktopSidebarCollapsed((v) => !v);
      } else if (e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else {
        const hasNativeZoom = Boolean(
          (window as unknown as { talktalkDesktop?: { setZoom?: unknown } }).talktalkDesktop
            ?.setZoom
        );
        if (hasNativeZoom) return;
        const adjustZoom = (deltaOrReset: number | "reset") => {
          setPrefs((prev) => {
            const current = Math.round(prev.uiZoom || 100);
            const nextVal =
              deltaOrReset === "reset"
                ? 100
                : Math.max(70, Math.min(160, current + deltaOrReset));
            if (nextVal === current) return prev;
            const next = { ...prev, uiZoom: nextVal };
            savePreferences(next);
            return next;
          });
        };
        if (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd") {
          e.preventDefault();
          adjustZoom(10);
        } else if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") {
          e.preventDefault();
          adjustZoom(-10);
        } else if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") {
          e.preventDefault();
          adjustZoom("reset");
        }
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

  useEffect(() => {
    const desktopApi = (window as unknown as {
      talktalkDesktop?: {
        onZoomChanged?: (handler: (percent: number) => void) => () => void;
      };
    }).talktalkDesktop;
    if (!desktopApi?.onZoomChanged) return;
    const unsubscribe = desktopApi.onZoomChanged((percent) => {
      const clamped = Math.max(70, Math.min(160, Math.round(Number(percent) || 100)));
      updatePrefs({ uiZoom: clamped });
      pushToast(`界面缩放：${clamped}%`, "info");
    });
    return unsubscribe;
  }, [updatePrefs, pushToast]);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.connected) {
      wsRef.current.emit("msg", payload);
    }
  }, []);

  useEffect(() => {
    setHandoffSelectMode(false);
    setSelectedHandoffMsgIds([]);
  }, [activeSessionId]);

  const handleEnterHandoffSelect = useCallback((initialMsgId: string) => {
    setHandoffSelectMode(true);
    setSelectedHandoffMsgIds([initialMsgId]);
  }, []);

  const handleToggleHandoffSelect = useCallback((msgId: string) => {
    setSelectedHandoffMsgIds((prev) =>
      prev.includes(msgId) ? prev.filter((id) => id !== msgId) : [...prev, msgId]
    );
  }, []);

  const handleUndoAutoMemory = useCallback(
    (sessionId: string, messageId: string, documentId: string) => {
      sendWs({ type: "undo_auto_memory", sessionId, messageId, documentId });
    },
    [sendWs]
  );

  const handleCancelAutoReminder = useCallback(
    (reminderId: string, sessionId: string, messageId: string) => {
      sendWs({ type: "cancel_reminder", reminderId, sessionId, messageId });
    },
    [sendWs]
  );

  const handleConfirmSuggestedReminder = useCallback(
    (suggestionId: string, sessionId: string, messageId: string) => {
      sendWs({ type: "confirm_suggested_reminder", suggestionId, sessionId, messageId });
    },
    [sendWs]
  );

  const handleDismissSuggestedReminder = useCallback(
    (suggestionId: string, sessionId: string, messageId: string) => {
      sendWs({ type: "dismiss_suggested_reminder", suggestionId, sessionId, messageId });
    },
    [sendWs]
  );

  const handleCompleteReminder = useCallback(
    (reminderId: string) => {
      sendWs({ type: "complete_reminder", reminderId });
    },
    [sendWs]
  );

  // ---- Mobile Hub (Feed & Ideas) API Sync ----
  useEffect(() => {
    if (!authed || !token) return;
    let cancelled = false;
    fetch(apiUrl("/api/mobile/hub"), {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.feedItems)) {
          setMobileHub(data as MobileHubState);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authed, token]);

  const handleGenerateMobileFeed = useCallback(
    async (customPrompt?: string) => {
      if (!token || mobileFeedLoading) return;
      setMobileFeedLoading(true);
      try {
        const resp = await fetch(apiUrl("/api/mobile/feed/generate"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ prompt: customPrompt || "" }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          pushToast(data?.error || "动态生成失败", "error");
          return;
        }
        setMobileHub(data as MobileHubState);
        pushToast("已为你更新专属动态", "success");
      } catch (err) {
        pushToast(`动态刷新失败：${err instanceof Error ? err.message : "网络异常"}`, "error");
      } finally {
        setMobileFeedLoading(false);
      }
    },
    [token, mobileFeedLoading, pushToast]
  );

  const handleToggleLikeMobileFeed = useCallback(
    async (feedId: string) => {
      if (!token) return;
      setMobileHub((prev) =>
        prev
          ? {
              ...prev,
              feedItems: prev.feedItems.map((it) =>
                it.id === feedId ? { ...it, liked: !it.liked } : it
              ),
            }
          : prev
      );
      try {
        const resp = await fetch(apiUrl("/api/mobile/feed/like"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ id: feedId }),
        });
        if (resp.ok) {
          const data = await resp.json();
          setMobileHub(data as MobileHubState);
        }
      } catch {
        // ignore
      }
    },
    [token]
  );

  const handleGenerateMobileIdeas = useCallback(async () => {
    if (!token || mobileIdeasLoading) return;
    setMobileIdeasLoading(true);
    try {
      const resp = await fetch(apiUrl("/api/mobile/ideas/generate"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        pushToast(data?.error || "点子生成失败", "error");
        return;
      }
      setMobileHub(data as MobileHubState);
      pushToast("已为你构思一批新点子", "success");
    } catch (err) {
      pushToast(`点子刷新失败：${err instanceof Error ? err.message : "网络异常"}`, "error");
    } finally {
      setMobileIdeasLoading(false);
    }
  }, [token, mobileIdeasLoading, pushToast]);

  const handleDismissMobileIdea = useCallback(
    async (ideaId: string) => {
      if (!token) return;
      setMobileHub((prev) =>
        prev
          ? { ...prev, ideaItems: prev.ideaItems.filter((it) => it.id !== ideaId) }
          : prev
      );
      try {
        await fetch(apiUrl("/api/mobile/ideas/dismiss"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ id: ideaId }),
        });
      } catch {
        // ignore
      }
    },
    [token]
  );

  const handleDiscussMobileFeedItem = useCallback((item: MobileFeedItem) => {
    setInputText(`我们来聊聊这条动态：「${item.title}」\n${item.summary}\n你怎么看？`);
    setMainView("chat");
    setMobileTab("chat");
  }, []);

  const handleExecuteMobilePrompt = useCallback((prompt: string) => {
    setInputText(prompt);
    setMainView("chat");
    setMobileTab("chat");
  }, []);

  const handleReopenReminder = useCallback(
    (reminderId: string, triggerAt?: number) => {
      sendWs({ type: "reopen_reminder", reminderId, triggerAt });
    },
    [sendWs]
  );

  const handleCompleteOpenLoop = useCallback(
    (loopId: string) => {
      sendWs({ type: "complete_open_loop", loopId });
    },
    [sendWs]
  );

  const handleDismissOpenLoop = useCallback(
    (loopId: string) => {
      sendWs({ type: "dismiss_open_loop", loopId });
    },
    [sendWs]
  );

  const workspaceSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.kind === "workspace" && !s.archived)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    [sessions]
  );

  const archivedSessions = useMemo(
    () =>
      sessions
        .filter((s) => Boolean(s.archived))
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
    () => draftSession || sessions.find((s) => s.id === activeSessionId) || null,
    [draftSession, sessions, activeSessionId]
  );
  const isActiveDraft = isDraftSession(activeSession);

  // Active plugins for the current session (enabled + matching scope)
  const activePlugins = useMemo(() => {
    return plugins.filter((p) => {
      if (!p.enabled) return false;
      const scopes = Array.isArray(p.scopes) && p.scopes.length > 0 ? p.scopes : ["all"];
      if (scopes.includes("all")) return true;
      if (!activeSession) return false;
      if (activeSession.kind === "workspace") return scopes.includes("workspace");
      if (activeSession.kind === "assistant" && activeSession.botId) {
        return scopes.includes(`assistant:${activeSession.botId}`);
      }
      return false;
    });
  }, [plugins, activeSession]);

  // Filter cloud skills by active plugin packages (unowned skills stay visible)
  const filteredCloudSkills = useMemo(() => {
    if (!plugins.length) return cloudSkills;
    const activeIds = new Set(activePlugins.map((p) => p.id));
    return cloudSkills.filter((skill) => {
      const owners = plugins.filter((p) =>
        (p.capabilities?.skills || []).some(
          (s) =>
            s.toLowerCase() === skill.id.toLowerCase() ||
            s.toLowerCase() === skill.name.toLowerCase()
        )
      );
      if (owners.length === 0) return true;
      return owners.some((p) => activeIds.has(p.id));
    });
  }, [cloudSkills, plugins, activePlugins]);

  const activePluginRightPanelTabs = useMemo<PluginRightPanelTab[]>(() => {
    const out: PluginRightPanelTab[] = [];
    for (const p of activePlugins) {
      for (const tab of p.ui?.rightPanelTabs || []) {
        out.push(tab);
      }
    }
    return out;
  }, [activePlugins]);

  const enabledPluginCount = useMemo(
    () => plugins.filter((p) => p.enabled).length,
    [plugins]
  );

  // Unified Theme Pipeline: Plugin Slot 1 (theme.tokens) + User Appearance Preferences (higher priority)
  useEffect(() => {
    const root = document.documentElement;
    for (const key of appliedPluginCssVarsRef.current) {
      root.style.removeProperty(key);
    }
    const nextKeys = new Set<string>();
    const setVar = (k: string, v: string) => {
      root.style.setProperty(k, v);
      nextKeys.add(k);
    };

    // 1) Active plugin theme tokens (base layer)
    for (const p of activePlugins) {
      const tokens = theme === "dark" ? p.ui?.themeTokens?.dark : p.ui?.themeTokens?.light;
      if (!tokens || typeof tokens !== "object") continue;
      for (const [k, v] of Object.entries(tokens)) {
        if (k.startsWith("--") && typeof v === "string" && v.trim()) {
          setVar(k, v.trim());
        }
      }
    }

    // 2) Font family & size
    const fontInfo = FONT_STACKS[prefs.fontFamily] || FONT_STACKS.system;
    root.style.setProperty("font-family", fontInfo.stack);
    root.style.setProperty("font-size", `${prefs.fontSize || 14}px`);

    // 3) Contrast override
    if (prefs.contrast === "high") {
      setVar(
        "--border-subtle",
        theme === "dark" ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.2)"
      );
      setVar(
        "--border-strong",
        theme === "dark" ? "rgba(255,255,255,0.4)" : "rgba(0,0,0,0.38)"
      );
    }

    // 4) User theme color preset & custom hex overrides (full palette: canvas + sidebar + surface + fg + accent)
    const hasCustomPalette =
      prefs.themePreset !== "default" ||
      Boolean(prefs.customBg) ||
      Boolean(prefs.customFg) ||
      Boolean(prefs.customAccent);

    if (hasCustomPalette) {
      const preset = THEME_PRESETS[prefs.themePreset]?.[theme] || THEME_PRESETS.default[theme];
      const bg = prefs.customBg || preset.bg;
      const sidebar = prefs.customBg
        ? shiftHexBrightness(prefs.customBg, theme === "dark" ? 8 : -10)
        : preset.sidebar;
      const surface = prefs.customBg
        ? shiftHexBrightness(prefs.customBg, theme === "dark" ? 14 : 6)
        : preset.surface;
      const surfaceSoft = prefs.customBg
        ? shiftHexBrightness(prefs.customBg, theme === "dark" ? 20 : -5)
        : preset.surfaceSoft;
      const fg = prefs.customFg || preset.fg;
      const accent = prefs.customAccent || preset.accent;

      setVar("--bg-canvas", bg);
      setVar("--bg-sidebar", sidebar);
      setVar("--bg-surface", surface);
      setVar("--bg-surface-soft", surfaceSoft);
      setVar("--text-primary", fg);
      setVar("--ring-focus", `${accent}38`);
      if (prefs.customAccent || prefs.themePreset !== "default") {
        setVar("--bg-bubble-user", accent);
        setVar("--text-bubble-user", "#FFFFFF");
      }
    }

    const appliedList = Array.from(nextKeys);
    appliedPluginCssVarsRef.current = appliedList;
    return () => {
      for (const key of appliedList) {
        root.style.removeProperty(key);
      }
    };
  }, [
    activePlugins,
    theme,
    prefs.fontFamily,
    prefs.fontSize,
    prefs.contrast,
    prefs.themePreset,
    prefs.customBg,
    prefs.customFg,
    prefs.customAccent,
  ]);

  // Plugin Slot 4 (rightPanel.tabs): safe postMessage bridge for sandboxed plugin iframes
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const data = e.data;
      if (!data || typeof data !== "object") return;
      if (data.type === "talktalk_plugin_insert_prompt" && typeof data.text === "string" && data.text.trim()) {
        setInputText((prev) => (prev.trim() ? `${prev}\n${data.text.trim()}` : data.text.trim()));
        pushToast("已从插件面板填入输入框", "info");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [pushToast]);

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

  const runningSessionIds = useMemo(() => {
    const running = new Set<string>();
    for (const [sid, list] of Object.entries(history)) {
      if (Array.isArray(list) && list.some((m) => Boolean(m.streaming))) {
        running.add(sid);
      }
    }
    return running;
  }, [history]);

  const clearCompletedBadge = useCallback((sid?: string | null) => {
    if (!sid) return;
    setCompletedBadges((prev) => {
      if (!prev[sid]) return prev;
      const next = { ...prev };
      delete next[sid];
      return next;
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(COMPLETED_BADGES_KEY, JSON.stringify(completedBadges));
    } catch {
      // ignore quota errors
    }
  }, [completedBadges]);

  useEffect(() => {
    if (mainView === "chat" && !draftSession && activeSessionId) {
      clearCompletedBadge(activeSessionId);
    }
  }, [mainView, draftSession, activeSessionId, clearCompletedBadge]);

  const selectSession = useCallback(
    (sess: SessionInfo, syncTab = true) => {
      setDraftSession(null);
      setActiveSessionId(sess.id);
    setQuotedMessage(null);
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

  const openDraftSession = useCallback(
    (opts: {
      kind: "workspace" | "assistant";
      botId?: string | null;
      nodeId?: string | null;
      project?: string | null;
      projectPath?: string | null;
      invokeBotId?: string | null;
    }) => {
      const now = Date.now();
      const draft: SessionInfo = {
        id: `${DRAFT_SESSION_PREFIX}${now}-${Math.random().toString(36).slice(2, 6)}`,
        kind: opts.kind,
        botId: opts.kind === "assistant" ? opts.botId || null : null,
        invokeBotId: opts.kind === "workspace" ? opts.invokeBotId || null : null,
        nodeId: opts.nodeId ?? null,
        project: opts.kind === "workspace" ? opts.project || null : null,
        projectPath: opts.kind === "workspace" ? opts.projectPath || null : null,
        title: "新对话",
        customTitle: false,
        createdAt: now,
        updatedAt: now,
      };
      setDraftSession(draft);
      setMainView("chat");
      setSidebarOpen(false);
      setHandoffSelectMode(false);
      setSelectedHandoffMsgIds([]);
      if (opts.kind === "workspace") {
        setSidebarTab("sessions");
        localStorage.setItem(TAB_KEY, "sessions");
      } else if (opts.kind === "assistant" && opts.botId) {
        setActiveAssistantId(opts.botId);
        localStorage.setItem(BOT_KEY, opts.botId);
        setSidebarTab("assistants");
        localStorage.setItem(TAB_KEY, "assistants");
      }
    },
    []
  );

  // Ensure valid active selection whenever sessions / bots change
  useEffect(() => {
    const isMobileViewport =
      typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)")?.matches;

    // Mobile cold-start / fresh open: always land directly on Edith (assistant) main conversation
    if (isMobileViewport && authed && !mobileInitialEdithAppliedRef.current) {
      if (!sessions.length && !connected) return;
      const edithBot = bots.find((b) => b.id === "edith") || bots[0] || null;
      const edithSessions = edithBot
        ? sessions
            .filter((s) => s.kind === "assistant" && !s.archived && s.botId === edithBot.id)
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        : [];
      if (edithSessions[0]) {
        mobileInitialEdithAppliedRef.current = true;
        setDraftSession(null);
        setMainView("chat");
        setMobileTab("chat");
        selectSession(edithSessions[0], false);
        return;
      }
      if (edithBot && connected) {
        mobileInitialEdithAppliedRef.current = true;
        const fallbackNode =
          selectedNodeId || deviceGroups.find((d) => d.online)?.nodeId || deviceGroups[0]?.nodeId || null;
        setMainView("chat");
        setMobileTab("chat");
        openDraftSession({ kind: "assistant", botId: edithBot.id, nodeId: fallbackNode });
        return;
      }
      return;
    }

    if (draftSession) return;
    if (!sessions.length) {
      if (authed && connected) {
        const fallbackNode =
          selectedNodeId || deviceGroups.find((d) => d.online)?.nodeId || deviceGroups[0]?.nodeId || null;
        if (sidebarTab === "assistants") {
          const bot = bots.find((b) => b.id === activeAssistantId) || bots[0];
          if (bot) {
            openDraftSession({ kind: "assistant", botId: bot.id, nodeId: fallbackNode });
            return;
          }
        }
        openDraftSession({ kind: "workspace", nodeId: fallbackNode });
      }
      return;
    }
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
            .filter((s) => s.kind === "assistant" && !s.archived && s.botId === bot.id)
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        : [];
      if (botSess[0]) {
        selectSession(botSess[0], false);
        return;
      }
      if (bot) {
        const fallbackNode =
          selectedNodeId || deviceGroups.find((d) => d.online)?.nodeId || deviceGroups[0]?.nodeId || null;
        openDraftSession({ kind: "assistant", botId: bot.id, nodeId: fallbackNode });
        return;
      }
    }

    const wsFirst = sessions
      .filter((s) => s.kind === "workspace" && !s.archived)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (wsFirst) {
      selectSession(wsFirst, true);
    } else {
      const fallbackNode =
        selectedNodeId || deviceGroups.find((d) => d.online)?.nodeId || deviceGroups[0]?.nodeId || null;
      openDraftSession({ kind: "workspace", nodeId: fallbackNode });
    }
  }, [
    draftSession,
    authed,
    connected,
    sessions,
    bots,
    activeSessionId,
    sidebarTab,
    activeAssistantId,
    selectedNodeId,
    deviceGroups,
    selectSession,
    openDraftSession,
  ]);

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
          setPlugins(Array.isArray(msg.plugins) ? msg.plugins : []);
          setReminders(Array.isArray(msg.reminders) ? msg.reminders : []);
          setProactive(msg.proactive || null);
          setAccountsByNode(msg.accountsByNode || {});
          if (msg.activeAgyEmail !== undefined) setActiveAgyEmail(msg.activeAgyEmail || null);
          setModels(msg.models || []);
          setProviders(Array.isArray(msg.providers) ? msg.providers : []);
          setEngineStatusByNode(msg.engineStatusByNode || {});
          setNodes(msg.nodes || []);
          setDevices(msg.devices || []);
          const initPairings: PendingPairing[] = Array.isArray(msg.pendingPairings)
            ? msg.pendingPairings
            : [];
          knownPairingIdsRef.current = new Set(initPairings.map((p) => p.pairId));
          setPendingPairings(initPairings);
          setHistory(msg.history || {});
          return;
        }

        if (msg.type === "projects_update") {
          setProjectsByNode(msg.projects || {});
          return;
        }

        if (msg.type === "plugins_update") {
          setPlugins(Array.isArray(msg.plugins) ? msg.plugins : []);
          return;
        }

        if (msg.type === "reminders_update") {
          setReminders(Array.isArray(msg.reminders) ? msg.reminders : []);
          return;
        }

        if (msg.type === "proactive_update") {
          setProactive(msg.proactive || null);
          return;
        }

        if (msg.type === "providers_update") {
          if (Array.isArray(msg.providers)) setProviders(msg.providers);
          if (Array.isArray(msg.models)) setModels(msg.models);
          return;
        }

        if (msg.type === "engine_status_update") {
          setEngineStatusByNode(msg.engineStatusByNode || {});
          return;
        }

        if (msg.type === "provider_test_result" && msg.providerId) {
          setProviderTestResults((prev) => ({
            ...prev,
            [String(msg.providerId)]: {
              ok: Boolean(msg.ok),
              latencyMs: msg.latencyMs ?? null,
              error: msg.error || "",
              testing: false,
            },
          }));
          return;
        }

        if (msg.type === "reminder_fired" && msg.reminder) {
          const content = msg.reminder.content || msg.reminder.title || "到点啦";
          pushToast(`定时提醒：${content}`, "info");
          notifyDesktop({
            title: "TalkTalk · 定时提醒",
            body: summarizeForNotify(content),
            sessionId: msg.reminder.sessionId || "",
            force: true,
          });
          return;
        }

        if (msg.type === "message_meta_update" && msg.sessionId && msg.messageId) {
          const sid = String(msg.sessionId);
          setHistory((prev) => {
            const list = prev[sid];
            if (!list) return prev;
            return {
              ...prev,
              [sid]: list.map((m) =>
                m.id === msg.messageId
                  ? {
                      ...m,
                      ...(msg.autoMemory !== undefined ? { autoMemory: msg.autoMemory } : {}),
                      ...(msg.autoReminder !== undefined ? { autoReminder: msg.autoReminder } : {}),
                      ...(msg.suggestedReminder !== undefined ? { suggestedReminder: msg.suggestedReminder } : {}),
                    }
                  : m
              ),
            };
          });
          return;
        }

        if (msg.type === "accounts_update") {
          setAccountsByNode(msg.accountsByNode || {});
          if (msg.activeAgyEmail !== undefined) setActiveAgyEmail(msg.activeAgyEmail || null);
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
          const prevDraftId = draftSessionRef.current?.id;
          if (prevDraftId && prevDraftId !== created.id) {
            setRightPanelsBySession((prevMap) => {
              if (!prevMap[prevDraftId]) return prevMap;
              const nextMap = { ...prevMap, [created.id]: prevMap[prevDraftId] };
              delete nextMap[prevDraftId];
              return nextMap;
            });
          }
          setSessions((prev) =>
            prev.some((s) => s.id === created.id) ? prev : [created, ...prev]
          );
          selectSession(created, true);
          setSidebarOpen(false);
          return;
        }

        if (msg.type === "handoff_created" && msg.targetSession) {
          const targetSess: SessionInfo = msg.targetSession;
          setSessions((prev) =>
            prev.some((s) => s.id === targetSess.id)
              ? prev.map((s) => (s.id === targetSess.id ? { ...s, ...targetSess } : s))
              : [targetSess, ...prev]
          );
          setMainView("chat");
          selectSession(targetSess, true);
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
          setRightPanelsBySession((prevMap) => {
            if (!prevMap[deletedId]) return prevMap;
            const nextMap = { ...prevMap };
            delete nextMap[deletedId];
            return nextMap;
          });
          rightPanelRefs.current.delete(deletedId);
          clearCompletedBadge(deletedId);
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
          const nextPairings: PendingPairing[] = Array.isArray(msg.pendingPairings)
            ? msg.pendingPairings
            : [];
          for (const p of nextPairings) {
            if (!knownPairingIdsRef.current.has(p.pairId)) {
              notifyDesktop({
                title: "新设备请求接入 TalkTalk",
                body: `设备「${cleanNodeName(p.nodeName)}」正在等待审批`,
                force: true,
                openDevices: true,
              });
            }
          }
          knownPairingIdsRef.current = new Set(nextPairings.map((p) => p.pairId));
          setPendingPairings(nextPairings);
          return;
        }

        if (msg.type === "message_new" && msg.message) {
          const m: ChatMessage = msg.message;
          const sid = m.sessionId || m.roomId || "";
          if (sid && m.streaming) {
            clearCompletedBadge(sid);
          }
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

        if (msg.type === "message_remove") {
          const sid = msg.sessionId || msg.roomId || "";
          setHistory((prev) => {
            const list = prev[sid];
            if (!list) return prev;
            return {
              ...prev,
              [sid]: list.filter((m) => m.id !== msg.messageId),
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

          // Trigger native Mac/Windows desktop notification when task finishes
          // (Skipped automatically if TalkTalk window is focused on this exact session)
          const sess = sessionsRef.current.find((s) => s.id === sid) || null;
          const botId = sess?.kind === "assistant" ? sess.botId : sess?.invokeBotId;
          const bot = botId ? botsRef.current.find((b) => b.id === botId) || null : null;
          const senderName = bot?.name || (sess?.kind === "workspace" ? sess.title || "工作台" : "TalkTalk");
          const isOtherSession = Boolean(sid && sid !== activeSessionIdRef.current);
          const isViewingThisSession = Boolean(
            sid &&
              sid === activeSessionIdRef.current &&
              mainViewRef.current === "chat" &&
              !draftSessionRef.current
          );
          if (sid && !isViewingThisSession) {
            setCompletedBadges((prev) => ({
              ...prev,
              [sid]: msg.error ? "error" : "done",
            }));
          }
          notifyDesktop({
            title: msg.error ? `${senderName} · 执行出错` : `${senderName} · 回复完成`,
            body: summarizeForNotify(msg.text),
            sessionId: sid,
            force: isOtherSession,
          });
          return;
        }

        if (msg.type === "session_reset" || msg.type === "room_reset") {
          const sid = msg.sessionId || msg.roomId || "";
          clearCompletedBadge(sid);
          setHistory((prev) => ({ ...prev, [sid]: [] }));
        }
      });

      socket.on("disconnect", () => {
        setConnected(false);
      });
    },
    [pushToast, selectSession, notifyDesktop, summarizeForNotify, clearCompletedBadge]
  );

  // Clicking a Mac/Windows native notification jumps straight to that session or devices modal
  useEffect(() => {
    const desktopApi = (window as unknown as {
      talktalkDesktop?: {
        onNotificationClick?: (
          cb: (payload: { sessionId?: string; openDevices?: boolean }) => void
        ) => () => void;
      };
    }).talktalkDesktop;
    if (!desktopApi?.onNotificationClick) return;
    return desktopApi.onNotificationClick((payload) => {
      if (payload?.openDevices) {
        setDevicesOpen(true);
        return;
      }
      if (payload?.sessionId) {
        const target = sessionsRef.current.find((s) => s.id === payload.sessionId);
        if (target) {
          setMainView("chat");
          selectSession(target, true);
        }
      }
    });
  }, [selectSession]);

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
        sessions.find((s) => s.id === lastWorkspaceIdRef.current && !s.archived) ||
        workspaceSessions.find((s) => !s.archived);
      if (target) {
        selectSession(target, false);
      } else {
        openDraftSession({
          kind: "workspace",
          nodeId: effectiveDeviceId || selectedNodeId || null,
        });
      }
    } else {
      const bot = bots.find((b) => b.id === activeAssistantId) || bots[0];
      if (bot) {
        setActiveAssistantId(bot.id);
        localStorage.setItem(BOT_KEY, bot.id);
        const targetNodeId = effectiveDeviceId || selectedNodeId || null;
        const bucketKey = `${targetNodeId || "__unassigned__"}::${bot.id}`;
        const rememberedId = lastSessionByBotRef.current[bucketKey] || lastSessionByBotRef.current[bot.id];
        const list = sessions
          .filter(
            (s) =>
              s.kind === "assistant" &&
              !s.archived &&
              s.botId === bot.id &&
              (!targetNodeId || (s.nodeId || null) === targetNodeId)
          )
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        const target =
          sessions.find((s) => s.id === rememberedId && !s.archived) || list[0];
        if (target) {
          selectSession(target, false);
        } else {
          openDraftSession({
            kind: "assistant",
            botId: bot.id,
            nodeId: targetNodeId,
          });
        }
      }
    }
  };

  const effectiveDeviceId = useMemo(() => {
    if (selectedNodeId && deviceGroups.some((d) => d.nodeId === selectedNodeId)) {
      return selectedNodeId;
    }
    if (activeSession?.nodeId && deviceGroups.some((d) => d.nodeId === activeSession.nodeId)) {
      return activeSession.nodeId;
    }
    return deviceGroups.find((d) => d.online)?.nodeId || deviceGroups[0]?.nodeId || "";
  }, [selectedNodeId, activeSession?.nodeId, deviceGroups]);

  const handleSelectAssistant = (botId: string, nodeId: string | null) => {
    setActiveAssistantId(botId);
    localStorage.setItem(BOT_KEY, botId);
    const list = sessions
      .filter(
        (s) =>
          s.kind === "assistant" &&
          !s.archived &&
          s.botId === botId &&
          (s.nodeId || null) === nodeId
      )
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const bucketKey = `${nodeId || "__unassigned__"}::${botId}`;
    const rememberedId = lastSessionByBotRef.current[bucketKey];
    const target = sessions.find((s) => s.id === rememberedId && !s.archived) || list[0];
    if (target) {
      selectSession(target, true);
    } else {
      openDraftSession({ kind: "assistant", botId, nodeId });
    }
  };

  const handleSwitchDevice = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    localStorage.setItem(NODE_KEY, nodeId);
    if (!nodeId) return;

    const devInfo = deviceGroups.find((d) => d.nodeId === nodeId);
    if (devInfo) {
      pushToast(`已切换至「${devInfo.name}」`, "info");
    }

    // Seamlessly switch the active chat view to match the newly selected device
    if (sidebarTab === "assistants" || activeSession?.kind === "assistant") {
      const targetBotId = activeSession?.botId || activeAssistantId || bots[0]?.id;
      if (targetBotId) {
        handleSelectAssistant(targetBotId, nodeId);
      }
      return;
    }

    const fallbackNodeId = deviceGroups[0]?.nodeId || null;
    const targetWs = workspaceSessions.find(
      (s) => !s.archived && (s.nodeId || fallbackNodeId) === nodeId
    );
    if (targetWs) {
      selectSession(targetWs, true);
    } else {
      openDraftSession({ kind: "workspace", nodeId });
    }
  };

  const dispatchChatMessage = useCallback(
    (
      session: SessionInfo,
      text: string,
      attachments: ChatAttachment[],
      interrupt = false
    ) => {
      if (!connected) return;
      const projOverride = session.project
        ? prefsRef.current.projectOverrides[session.project]
        : undefined;
      const effectivePermission =
        projOverride?.permissionPreset && projOverride.permissionPreset !== "inherit"
          ? projOverride.permissionPreset
          : prefsRef.current.permissionPreset;
      const effectiveModel =
        projOverride?.defaultModel && projOverride.defaultModel.trim()
          ? projOverride.defaultModel.trim()
          : selectedModel;

      const isDraft = isDraftSession(session);
      const targetNodeId = session.nodeId || effectiveDeviceId || selectedNodeId || null;

      const payload: Record<string, unknown> = {
        type: "send_message",
        sessionId: isDraft ? null : session.id,
        nodeId: targetNodeId,
        model: effectiveModel,
        permissionPreset: effectivePermission,
        autoCompactThreshold: prefs.autoCompactThreshold ?? 85,
        text,
        attachments,
        interrupt,
      };
      if (isDraft) {
        payload.draftSession = {
          kind: session.kind,
          botId: session.kind === "assistant" ? session.botId || null : null,
          invokeBotId: session.kind === "workspace" ? session.invokeBotId || null : null,
          nodeId: targetNodeId,
          project: session.kind === "workspace" ? session.project || null : null,
          projectPath: session.kind === "workspace" ? session.projectPath || null : null,
        };
      }
      if (session.kind === "workspace") {
        payload.invokeBotId = session.invokeBotId || null;
      }
      sendWs(payload);
    },
    [connected, effectiveDeviceId, selectedNodeId, selectedModel, sendWs]
  );

  const activeQueuedMessages = useMemo(
    () => (activeSession ? queuedBySession[activeSession.id] || [] : []),
    [queuedBySession, activeSession]
  );

  // Auto-drain workspace queued messages once the current task finishes
  useEffect(() => {
    if (!activeSession || activeSession.kind !== "workspace" || !connected) return;
    if (activeTaskId) return;
    const queue = queuedBySession[activeSession.id];
    if (!queue || queue.length === 0) return;

    const [nextItem, ...rest] = queue;
    setQueuedBySession((prev) => ({
      ...prev,
      [activeSession.id]: rest,
    }));
    dispatchChatMessage(activeSession, nextItem.text, nextItem.attachments, false);
  }, [activeSession, activeTaskId, connected, queuedBySession, dispatchChatMessage]);

  const formatQuotedPayload = (q: QuotedMessage, body: string) => {
    const trimmedBody = body.trim();
    const rawSnippet = q.text.trim();
    const clipped = rawSnippet.length > 1500 ? `${rawSnippet.slice(0, 1500)}…` : rawSnippet;
    const quoteLines = clipped
      .split(/\r?\n/)
      .map((line) => `> ${line}`)
      .join("\n");
    const header = `> 引用 ${q.sender}${q.isError ? "（报错）" : ""}：`;
    return trimmedBody ? `${header}\n${quoteLines}\n\n${trimmedBody}` : `${header}\n${quoteLines}`;
  };

  const handleSend = () => {
    const rawText = inputText.trim();
    if ((!rawText && pendingAttachments.length === 0 && !quotedMessage) || !activeSession || !connected) return;
    const text = quotedMessage ? formatQuotedPayload(quotedMessage, rawText) : rawText;

    // Workspace mode: respect user's queueMode preference ("queue" vs "interrupt")
    if (activeSession.kind === "workspace" && activeTaskId && prefsRef.current.queueMode === "queue") {
      const item: QueuedMessageItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        text,
        attachments: pendingAttachments,
        createdAt: Date.now(),
      };
      setQueuedBySession((prev) => ({
        ...prev,
        [activeSession.id]: [...(prev[activeSession.id] || []), item],
      }));
      setInputText("");
      setPendingAttachments([]);
      setQuotedMessage(null);
      return;
    }

    // Assistant mode (or workspace interrupt mode): seamless interrupt; idle workspace: send directly
    const shouldInterrupt = Boolean(activeTaskId);
    dispatchChatMessage(activeSession, text, pendingAttachments, shouldInterrupt);
    setInputText("");
    setPendingAttachments([]);
    setQuotedMessage(null);
  };

  const handleSendQueuedNow = (queuedId: string) => {
    if (!activeSession || !connected) return;
    const list = queuedBySession[activeSession.id] || [];
    const target = list.find((q) => q.id === queuedId);
    if (!target) return;
    setQueuedBySession((prev) => ({
      ...prev,
      [activeSession.id]: (prev[activeSession.id] || []).filter((q) => q.id !== queuedId),
    }));
    dispatchChatMessage(activeSession, target.text, target.attachments, true);
  };

  const handleRemoveQueued = (queuedId: string) => {
    if (!activeSession) return;
    setQueuedBySession((prev) => ({
      ...prev,
      [activeSession.id]: (prev[activeSession.id] || []).filter((q) => q.id !== queuedId),
    }));
  };

  // Listen for desktop browser control bridge commands (127.0.0.1:3108 -> IPC -> per-session RightWorkspacePanel)
  useEffect(() => {
    const desktopApi = (window as unknown as {
      talktalkDesktop?: {
        onBrowserCommand?: (
          handler: (payload: {
            reqId: string;
            sessionId?: string;
            action: string;
            params?: Record<string, unknown>;
          }) => void
        ) => () => void;
        sendBrowserResult?: (payload: Record<string, unknown>) => void;
      };
    }).talktalkDesktop;
    if (!desktopApi?.onBrowserCommand || !desktopApi?.sendBrowserResult) return;

    const unsubscribe = desktopApi.onBrowserCommand(async ({ reqId, sessionId, action, params }) => {
      try {
        if (!prefsRef.current.allowAgentBrowserControl) {
          desktopApi.sendBrowserResult?.({
            reqId,
            ok: false,
            error: "已在「设置 → 浏览器」中关闭「允许助理操控右侧浏览器」",
          });
          return;
        }
        const targetSid = String(sessionId || "").trim() || activeWorkspaceKeyRef.current || "__global__";
        if (targetSid === activeWorkspaceKeyRef.current) {
          setMainView("chat");
        }
        updateSessionRightPanel(targetSid, (prev) => ({
          ...prev,
          open: true,
          mode: "browser",
        }));
        // Wait briefly for target session's RightWorkspacePanel ref to mount
        const deadline = Date.now() + 3000;
        while (!rightPanelRefs.current.get(targetSid) && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 60));
        }
        const targetPanel = rightPanelRefs.current.get(targetSid);
        if (!targetPanel) {
          desktopApi.sendBrowserResult?.({ reqId, ok: false, error: "目标会话的右侧浏览器面板未挂载" });
          return;
        }
        const result = await targetPanel.executeBrowserCommand(action, params || {});
        desktopApi.sendBrowserResult?.({ reqId, ...result });
      } catch (err) {
        desktopApi.sendBrowserResult?.({
          reqId,
          ok: false,
          error: err instanceof Error ? err.message : "执行浏览器指令失败",
        });
      }
    });
    return unsubscribe;
  }, [updateSessionRightPanel]);

  // Close link context menu on outside click / Escape
  useEffect(() => {
    if (!linkContextMenu) return;
    const close = () => setLinkContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLinkContextMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [linkContextMenu]);

  const cleanFilePathForDisplay = (rawHref: string) => {
    let p = String(rawHref || "").replace(/#.*$/, "");
    if (/^file:\/\//i.test(p)) {
      try {
        p = decodeURIComponent(p.replace(/^file:\/\//i, ""));
      } catch {
        p = p.replace(/^file:\/\//i, "");
      }
      if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    }
    return p;
  };

  const handleOpenLocalDocPanel = (target: DocViewerTarget) => {
    updateActiveRightPanel({
      docTarget: {
        ...target,
        nodeId: target.nodeId || effectiveDeviceId || "",
      },
      mode: "doc",
      open: true,
    });
  };

  const handleOpenWebInSideBrowser = (url: string) => {
    if (!prefsRef.current.openLinksInBuiltin) {
      handleOpenExternalUrl(url);
      return;
    }
    updateActiveRightPanel({
      browserUrl: url,
      mode: "browser",
      open: true,
    });
  };

  const handleOpenExternalUrl = (url: string) => {
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleDeviceFileAction = async (
    action: "reveal" | "open",
    filePath: string,
    nodeId?: string
  ) => {
    const targetNodeId = nodeId || effectiveDeviceId || "";
    try {
      const res = await fetch(apiUrl("/api/file/action"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ nodeId: targetNodeId, action, path: filePath }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `操作失败 (HTTP ${res.status})`);
      }
      pushToast(data.message || (action === "reveal" ? "已在访达 / 资源管理器中显示" : "已打开"), "success");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "文件操作失败", "error");
    }
  };

  const handleQuoteToInput = (rawPath: string) => {
    const clean = cleanFilePathForDisplay(rawPath);
    setInputText((prev) => {
      const trimmed = prev.trim();
      return trimmed ? `${trimmed} \`${clean}\` ` : `\`${clean}\` `;
    });
    pushToast("已引用文件路径到输入框", "info");
  };

  const handleLinkContextMenu = (
    e: React.MouseEvent,
    info: LinkContextInfo,
    nodeId: string
  ) => {
    const menuW = 224;
    const menuH = info.kind === "file" ? 236 : 136;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
    setLinkContextMenu({
      x: Math.max(12, x),
      y: Math.max(12, y),
      info,
      nodeId: nodeId || effectiveDeviceId || "",
    });
  };

  const handleSetInvokeBot = (botId: string | null) => {
    if (!activeSession || activeSession.kind !== "workspace") return;
    if (isDraftSession(activeSession)) {
      setDraftSession((prev) => (prev ? { ...prev, invokeBotId: botId } : prev));
      return;
    }
    if (!connected) return;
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
        onOpen={() => setSidebarOpen(true)}
        onClose={() => setSidebarOpen(false)}
        desktopCollapsed={desktopSidebarCollapsed}
        onToggleDesktopCollapse={() => setDesktopSidebarCollapsed((v) => !v)}
        desktopWidth={desktopSidebarWidth}
        onChangeDesktopWidth={setDesktopSidebarWidth}
        connected={connected}
        user={user}
        theme={theme}
        onToggleTheme={() =>
          updatePrefs({ themePreference: theme === "light" ? "dark" : "light" })
        }
        sidebarTab={sidebarTab}
        onSwitchTab={handleSwitchSidebarTab}
        workspaceSessions={workspaceSessions}
        bots={bots}
        sessions={sessions}
        projectsByNode={projectsByNode}
        deviceGroups={deviceGroups}
        activeDeviceId={effectiveDeviceId}
        onSelectDevice={handleSwitchDevice}
        activeSessionId={draftSession ? "" : activeSessionId}
        activeSession={activeSession}
        runningSessionIds={runningSessionIds}
        completedBadges={completedBadges}
        nodes={nodes}
        devices={devices}
        pendingPairings={pendingPairings}
        onSelectSession={(id) => {
          setMainView("chat");
          setMobileTab("chat");
          const s = sessions.find((x) => x.id === id);
          if (s) selectSession(s, true);
        }}
        onSelectAssistant={(botId, nodeId) => {
          setMainView("chat");
          setMobileTab("chat");
          handleSelectAssistant(botId, nodeId);
        }}
        onCreateWorkspaceSession={(nodeId, project, projectPath) => {
          setMainView("chat");
          setMobileTab("chat");
          openDraftSession({
            kind: "workspace",
            nodeId: nodeId || effectiveDeviceId || selectedNodeId || null,
            project: project || null,
            projectPath: projectPath || null,
          });
        }}
        onOpenAddProject={(nodeId) => {
          setAddProjectNodeId(nodeId);
          setAddProjectName("");
          setAddProjectPath("");
        }}
        onDeleteProject={(nodeId, projectName) => {
          if (!connected) return;
          sendWs({ type: "delete_project", nodeId, name: projectName });
          setProjectsByNode((prev) => ({
            ...prev,
            [nodeId]: (prev[nodeId] || []).filter((p) => p.name !== projectName),
          }));
          if (draftSession && draftSession.nodeId === nodeId && draftSession.project === projectName) {
            setDraftSession((prev) => (prev ? { ...prev, project: null, projectPath: null } : prev));
          }
          pushToast(`已移除项目「${projectName}」`, "info");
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
        onHandoffSession={(s) => setHandoffSourceSession(s)}
        onArchiveSession={(s, archived) => {
          if (connected) {
            if (archived) clearCompletedBadge(s.id);
            sendWs({ type: "archive_session", sessionId: s.id, archived });
            if (archived && activeSessionId === s.id) {
              const fallback = sessions.find(
                (x) => x.id !== s.id && !x.archived && x.kind === s.kind
              );
              if (fallback) {
                selectSession(fallback, false);
              } else {
                openDraftSession({
                  kind: s.kind,
                  botId: s.botId || null,
                  nodeId: s.nodeId || effectiveDeviceId || null,
                });
              }
            }
          }
        }}
        onDeleteSession={(s) => setDeleteTarget(s)}
        mainView={mainView}
        onOpenMemoryNetwork={() => setMainView("memory")}
        onOpenPlugins={() => setPluginsOpen(true)}
        enabledPluginCount={enabledPluginCount}
        totalPluginCount={plugins.length}
        onOpenDevices={() => setDevicesOpen(true)}
        onOpenSettings={() => {
          setSettingsOpen(true);
          setSidebarOpen(false);
          if (connected) sendWs({ type: "check_cli_engine", engineId: "all" });
        }}
        onLogout={handleLogout}
      />

      {/* Main Workspace Canvas */}
      {mainView === "memory" ? (
        <div key="view-memory" className="flex min-w-0 flex-1 animate-view-in">
          <MemoryNetworkView
            token={token}
            theme={theme}
            desktopSidebarCollapsed={desktopSidebarCollapsed}
            onExpandDesktopSidebar={() => setDesktopSidebarCollapsed(false)}
            onOpenMobileSidebar={() => setSidebarOpen(true)}
            onBackToChat={() => setMainView("chat")}
            onToast={pushToast}
            reminders={reminders}
            proactive={proactive}
            sessions={sessions}
            activeSession={activeSession}
            onCreateReminder={(payload) => sendWs({ type: "create_reminder", ...payload })}
            onCompleteReminder={handleCompleteReminder}
            onReopenReminder={handleReopenReminder}
            onCancelReminder={(reminderId) => sendWs({ type: "cancel_reminder", reminderId })}
            onDeleteReminder={(reminderId) => sendWs({ type: "delete_reminder", reminderId })}
            onToggleProactive={(enabled) => sendWs({ type: "set_proactive_enabled", enabled })}
            onRunProactiveSweep={() => sendWs({ type: "run_proactive_sweep" })}
            onCompleteOpenLoop={handleCompleteOpenLoop}
            onDismissOpenLoop={handleDismissOpenLoop}
            onDeleteOpenLoop={(loopId) => sendWs({ type: "delete_open_loop", loopId })}
            onJumpToSession={(targetSessionId) => {
              const target = sessions.find((s) => s.id === targetSessionId);
              if (target) {
                setMainView("chat");
                selectSession(target, true);
              } else {
                pushToast("对应会话已被删除或不存在", "info");
              }
            }}
          />
        </div>
      ) : (
      <main key="view-chat" className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)] animate-view-in">
        {/* Meta Muse Atmospheric Ambient Halo */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[340px] transition-all duration-700 ease-out"
          style={{ background: getAmbientHalo(haloBotId) }}
        />

        {/* Top-Center Floating Muse Hero Avatar for Edith — Desktop Only (prevents covering title on mobile) */}
        {haloBotId === "edith" && (
          <div className="pointer-events-none absolute top-2 left-1/2 z-30 hidden -translate-x-1/2 md:top-2.5 md:block">
            <div
              style={{
                transformOrigin: "top center",
                transform: edithHeroCompact
                  ? "translateY(-1px) scale(0.42)"
                  : "translateY(0px) scale(1)",
                transition:
                  "transform 520ms cubic-bezier(0.34, 1.38, 0.64, 1), filter 420ms ease",
                willChange: "transform",
              }}
            >
              <button
                type="button"
                onClick={() => setEdithHeroCompact((v) => !v)}
                title={edithHeroCompact ? "点击放大伊迪丝动态形象" : "点击缩小伊迪丝动态形象"}
                aria-label="切换伊迪丝动态形象大小"
                className="group pointer-events-auto relative flex items-center justify-center rounded-full p-1 transition-all duration-300 ease-out hover:scale-[1.05] active:scale-[0.95]"
                style={{
                  background: edithHeroCompact
                    ? "radial-gradient(circle, rgba(168,139,255,0.18) 0%, transparent 70%)"
                    : "radial-gradient(circle, rgba(168,139,255,0.32) 0%, rgba(242,168,208,0.14) 56%, transparent 74%)",
                  transition: "transform 280ms cubic-bezier(0.22, 1, 0.36, 1), background 420ms ease",
                }}
              >
                <AvatarOrb
                  botId="edith"
                  size="hero"
                  breathing={Boolean(activeTaskId)}
                  className={cn(
                    "transition-all duration-500 ease-out",
                    edithHeroCompact
                      ? "drop-shadow-[0_6px_14px_rgba(139,124,255,0.28)]"
                      : "drop-shadow-[0_14px_32px_rgba(139,124,255,0.42)]"
                  )}
                />
              </button>
            </div>
          </div>
        )}

        {/* Mobile Liquid-Glass Floating Top Header (< 768px) */}
        <MobileTopHeader
          activeTab={mobileTab}
          activeBot={activeBot}
          activeSession={activeSession}
          isBusy={Boolean(activeTaskId)}
          pendingPairingsCount={pendingPairings.length}
          theme={theme}
          feedLoading={mobileFeedLoading}
          ideasLoading={mobileIdeasLoading}
          onOpenSidebar={() => setSidebarOpen(true)}
          onTapHeroAvatar={() => {
            if (mobileTab !== "chat") {
              setMobileTab("chat");
            } else {
              setSidebarOpen(true);
            }
          }}
          onOpenMemoryNetwork={() => setMainView("memory")}
          onNewChat={() => {
            if (activeSession?.kind === "assistant" && (activeSession.botId || activeAssistantId)) {
              openDraftSession({
                kind: "assistant",
                botId: activeSession.botId || activeAssistantId,
                nodeId: activeSession.nodeId || effectiveDeviceId || null,
              });
            } else {
              openDraftSession({
                kind: "workspace",
                nodeId: effectiveDeviceId || selectedNodeId || null,
                project: activeSession?.project || null,
                projectPath: activeSession?.projectPath || null,
              });
            }
          }}
          onRefreshFeed={() => void handleGenerateMobileFeed()}
          onRefreshIdeas={() => void handleGenerateMobileIdeas()}
          onOpenNewGoal={() => setMobileGoalCreateTrigger((n) => n + 1)}
          onToggleTheme={() =>
            updatePrefs({ themePreference: theme === "light" ? "dark" : "light" })
          }
        />

        {/* Glass Top Header (Desktop Only) */}
        <header
          className="relative z-20 hidden shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 backdrop-blur-md md:flex md:gap-3 md:px-6 md:py-3"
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

            {activeBot && (
              <div className={activeBot.id === "edith" ? "md:hidden" : ""}>
                <AvatarOrb
                  botId={activeBot.id}
                  size="md"
                  breathing={Boolean(activeTaskId)}
                />
              </div>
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
                {activeSession && !isActiveDraft && (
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
              onClick={() => {
                if (rightPanelOpen) {
                  updateActiveRightPanel({ open: false });
                } else {
                  updateActiveRightPanel((prev) => ({
                    ...prev,
                    browserUrl:
                      !prev.browserUrl && prefs.browserDefaultHome.trim()
                        ? prefs.browserDefaultHome.trim()
                        : prev.browserUrl,
                    mode: !prev.docTarget && prev.mode === "doc" ? "browser" : prev.mode,
                    open: true,
                  }));
                }
              }}
              title={rightPanelOpen ? "收起右侧栏" : "打开右侧栏"}
              aria-label={rightPanelOpen ? "收起右侧栏" : "打开右侧栏"}
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors",
                rightPanelOpen
                  ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              )}
            >
              {rightPanelOpen ? (
                <PanelRightClose size={17} strokeWidth={1.8} />
              ) : (
                <PanelRightOpen size={17} strokeWidth={1.8} />
              )}
            </button>
          </div>
        </header>

        {/* Assistant Dedicated Multi-Session Tabs Bar (Desktop Only) */}
        {activeSession?.kind === "assistant" && (
          <div className="relative z-10 hidden shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-4 py-2 backdrop-blur-sm md:flex md:px-6">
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
                if (botId) {
                  openDraftSession({
                    kind: "assistant",
                    botId,
                    nodeId: activeSession.nodeId || effectiveDeviceId || null,
                  });
                }
              }}
              title="为该助理新建对话"
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[12px] font-medium transition-colors",
                isActiveDraft
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              )}
            >
              <Plus size={13} strokeWidth={2} />
              <span>新对话</span>
            </button>
          </div>
        )}

        {/* Messages Stream (always visible on desktop; visible on mobile when mobileTab === 'chat') */}
        <div
          className={cn(
            "relative z-10 min-h-0 flex-1 flex-col",
            mobileTab === "chat" ? "flex" : "hidden md:flex"
          )}
        >
          <MessageList
            session={activeSession}
            messages={activeMessages}
            bots={bots}
            token={token}
            onQuickPrompt={setInputText}
            onOpenLocalDoc={handleOpenLocalDocPanel}
            onOpenWebUrl={handleOpenWebInSideBrowser}
            onLinkContextMenu={handleLinkContextMenu}
            selectionMode={handoffSelectMode}
            selectedMessageIds={selectedHandoffMsgIds}
            onEnterSelectMode={handleEnterHandoffSelect}
            onToggleSelectMessage={handleToggleHandoffSelect}
            onUndoAutoMemory={handleUndoAutoMemory}
            onCancelAutoReminder={handleCancelAutoReminder}
            onConfirmSuggestedReminder={handleConfirmSuggestedReminder}
            onDismissSuggestedReminder={handleDismissSuggestedReminder}
            onCompleteReminder={handleCompleteReminder}
            onReopenReminder={handleReopenReminder}
            onCompleteOpenLoop={handleCompleteOpenLoop}
            onDismissOpenLoop={handleDismissOpenLoop}
            onQuoteMessage={setQuotedMessage}
            onJumpToSession={(targetSessionId) => {
              const target = sessions.find((s) => s.id === targetSessionId);
              if (target) {
                setMainView("chat");
                selectSession(target, true);
              } else {
                pushToast("对应会话已被删除或不存在", "info");
              }
            }}
          />

          {/* Floating Muse Composer OR Multi-Select Partial Handoff Bar */}
          {handoffSelectMode ? (
            <div className="shrink-0 px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+14px)] md:px-6">
              <div className="mx-auto flex w-full max-w-[780px] items-center justify-between gap-3 rounded-[22px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-3 shadow-[var(--shadow-soft)]">
                <div className="flex items-center gap-2 text-[13.5px] text-[var(--text-primary)]">
                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-violet-600 px-2 text-[12px] font-semibold text-white">
                    {selectedHandoffMsgIds.length}
                  </span>
                  <span>已选对话气泡</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setHandoffSelectMode(false);
                      setSelectedHandoffMsgIds([]);
                    }}
                    className="inline-flex h-9 items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-4 text-[13px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={selectedHandoffMsgIds.length === 0 || !activeSession}
                    onClick={() => {
                      if (!activeSession || selectedHandoffMsgIds.length === 0) return;
                      const orderedIds = activeMessages
                        .filter((m) => selectedHandoffMsgIds.includes(m.id))
                        .map((m) => m.id);
                      setHandoffTargetMessageIds(orderedIds);
                      setHandoffSourceSession(activeSession);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-violet-600 px-4 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Forward size={14} strokeWidth={2} />
                    <span>移交给助理</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
          <Composer
            value={inputText}
            onChange={setInputText}
            onSend={handleSend}
            quotedMessage={quotedMessage}
            onClearQuote={() => setQuotedMessage(null)}
            onStop={() => {
              if (activeTaskId && connected) {
                sendWs({ type: "cancel_task", taskId: activeTaskId });
              }
            }}
            token={token}
            cloudSkills={filteredCloudSkills}
            attachments={pendingAttachments}
            onAddAttachment={(att) =>
              setPendingAttachments((prev) => (prev.length < 4 ? [...prev, att] : prev))
            }
            onRemoveAttachment={(id) =>
              setPendingAttachments((prev) => prev.filter((a) => a.id !== id))
            }
            queuedMessages={activeQueuedMessages}
            onSendQueuedNow={handleSendQueuedNow}
            onRemoveQueued={handleRemoveQueued}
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
            sendKey={prefs.sendKey}
            contextUsage={
              activeSession && !isDraftSession(activeSession)
                ? estimateSessionContext(
                    activeMessages,
                    activeSession.compactedContext,
                    selectedModel,
                    prefs.autoCompactThreshold ?? 85
                  )
                : null
            }
            onCompactSession={() => {
              if (!activeSession || isDraftSession(activeSession) || !connected) return;
              if (activeTaskId) {
                pushToast("当前正在回复中，请等本轮结束后再压缩", "info");
                return;
              }
              dispatchChatMessage(activeSession, "/compact", [], false);
            }}
          />
          )}
        </div>

        {/* Mobile Secondary Tabs (< 768px only) */}
        {mobileTab === "feed" && (
          <div className="relative z-10 flex min-h-0 flex-1 flex-col md:hidden">
            <MobileFeedView
              feedPrompt={mobileHub?.feedPrompt || ""}
              feedItems={mobileHub?.feedItems || []}
              loading={mobileFeedLoading}
              onGenerateFeed={handleGenerateMobileFeed}
              onToggleLike={(id) => void handleToggleLikeMobileFeed(id)}
              onDiscussItem={handleDiscussMobileFeedItem}
            />
          </div>
        )}

        {mobileTab === "ideas" && (
          <div className="relative z-10 flex min-h-0 flex-1 flex-col md:hidden">
            <MobileIdeasView
              openLoops={proactive?.loops || []}
              ideas={mobileHub?.ideaItems || []}
              loading={mobileIdeasLoading}
              onRefreshIdeas={handleGenerateMobileIdeas}
              onRunProactiveSweep={() => {
                if (connected) {
                  sendWs({ type: "run_proactive_sweep" });
                  pushToast("已触发主动大脑巡检", "info");
                }
              }}
              onExecutePrompt={handleExecuteMobilePrompt}
              onCompleteOpenLoop={handleCompleteOpenLoop}
              onDismissOpenLoop={handleDismissOpenLoop}
              onDismissIdea={(id) => void handleDismissMobileIdea(id)}
            />
          </div>
        )}

        {mobileTab === "goals" && (
          <div className="relative z-10 flex min-h-0 flex-1 flex-col md:hidden">
            <MobileGoalsView
              reminders={reminders}
              externalCreateTrigger={mobileGoalCreateTrigger}
              onCreateReminder={(payload) => {
                sendWs({
                  type: "create_reminder",
                  sessionId: activeSession?.id || "",
                  botId: activeBot?.id || "edith",
                  ...payload,
                });
                pushToast(`已加入追踪：${payload.title}`, "success");
              }}
              onCompleteReminder={handleCompleteReminder}
              onReopenReminder={handleReopenReminder}
              onDeleteReminder={(reminderId) =>
                sendWs({ type: "delete_reminder", reminderId })
              }
              onAskAssistantForGoal={(cat) => {
                handleExecuteMobilePrompt(
                  `我想设定一个「${cat}」方面的目标，请帮我制定一套可以动态调整的个性化追踪方案。`
                );
              }}
            />
          </div>
        )}

        {mobileTab === "more" && (
          <div className="relative z-10 flex min-h-0 flex-1 flex-col md:hidden">
            <MobileMoreView
              bots={bots}
              activeBotId={activeBot?.id || null}
              nodes={nodes}
              enabledPluginCount={enabledPluginCount}
              totalPluginCount={plugins.length}
              theme={theme}
              onSelectAssistant={(botId) => {
                setMainView("chat");
                setMobileTab("chat");
                handleSelectAssistant(botId, effectiveDeviceId || null);
              }}
              onOpenMemoryNetwork={() => setMainView("memory")}
              onOpenDevices={() => setDevicesOpen(true)}
              onOpenPlugins={() => setPluginsOpen(true)}
              onOpenSettings={() => {
                setSettingsOpen(true);
                if (connected) sendWs({ type: "check_cli_engine", engineId: "all" });
              }}
              onToggleTheme={() =>
                updatePrefs({ themePreference: theme === "light" ? "dark" : "light" })
              }
            />
          </div>
        )}

        {/* Mobile Liquid-Glass Bottom 5-Tab Floating Capsule (< 768px) */}
        <MobileBottomNav
          activeTab={mobileTab}
          onSelectTab={setMobileTab}
          ideasBadgeCount={(proactive?.loops || []).filter((l) => l.status === "open").length}
          goalsBadgeCount={reminders.filter((r) => r.status === "pending").length}
        />
      </main>
      )}

      {/* Right Split Workspace Panel Pool: per-session isolated & background keep-alive */}
      {Object.entries(rightPanelsBySession).map(([sid, panelState]) => {
        const isCurrentPanel = sid === activeWorkspaceKey;
        const isPanelVisible = mainView === "chat" && isCurrentPanel && panelState.open;
        return (
          <RightWorkspacePanel
            key={sid}
            ref={(handle) => {
              if (handle) rightPanelRefs.current.set(sid, handle);
              else rightPanelRefs.current.delete(sid);
            }}
            open={panelState.open}
            visible={isPanelVisible}
            mode={panelState.mode}
            onChangeMode={(nextMode) => updateSessionRightPanel(sid, { mode: nextMode })}
            width={rightPanelWidth}
            onChangeWidth={(w) => {
              setRightPanelWidth(w);
              localStorage.setItem(RIGHT_PANEL_WIDTH_KEY, String(w));
            }}
            docTarget={panelState.docTarget}
            browserUrl={panelState.browserUrl}
            onNavigateBrowser={(url) => updateSessionRightPanel(sid, { browserUrl: url })}
            token={token}
            pluginTabs={isCurrentPanel ? activePluginRightPanelTabs : []}
            onClose={() => updateSessionRightPanel(sid, { open: false })}
            onOpenLocalDoc={(href, label, nodeId) =>
              updateSessionRightPanel(sid, {
                docTarget: {
                  nodeId: nodeId || effectiveDeviceId || "",
                  filePath: href,
                  label,
                },
                mode: "doc",
                open: true,
              })
            }
            onOpenExternalUrl={handleOpenExternalUrl}
            onRevealFile={(filePath, nodeId) => handleDeviceFileAction("reveal", filePath, nodeId)}
            onOpenFileNative={(filePath, nodeId) => handleDeviceFileAction("open", filePath, nodeId)}
            onQuoteToInput={handleQuoteToInput}
            onSendPageToAssistant={(promptText) => {
              setInputText(promptText);
              pushToast("已把当前网页内容填入输入框，可直接发送或补充问题", "info");
            }}
            onReturnBrowserControl={({ url, title, tabCount }) => {
              pushToast("已将浏览器控制权交回给智能体", "success");
              const targetSess = sessionsRef.current.find((s) => s.id === sid) || activeSession;
              if (targetSess && connected) {
                const pageDesc = title && url ? `「${title}」(${url})` : url || "当前页面";
                dispatchChatMessage(
                  targetSess,
                  `[浏览器控制权已交回] 我已在右侧浏览器完成操作，现将浏览器控制权交回给你（当前标签页：${pageDesc}，共 ${tabCount} 个标签页），请继续刚才的任务。`,
                  [],
                  false
                );
              }
            }}
          />
        );
      })}

      {/* Right-Click Context Menu for Files & Web Links */}
      {linkContextMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-[224px] rounded-[16px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/96 p-1.5 text-[12.5px] text-[var(--text-primary)] backdrop-blur-2xl animate-popover-in"
          style={{
            left: `${linkContextMenu.x}px`,
            top: `${linkContextMenu.y}px`,
            boxShadow: "var(--shadow-popover)",
          }}
        >
          {linkContextMenu.info.kind === "file" ? (
            <div className="space-y-0.5">
              <div className="truncate px-2.5 py-1 text-[11px] text-[var(--text-muted)]">
                {linkContextMenu.info.label}
              </div>
              {linkContextMenu.info.previewable && (
                <button
                  type="button"
                  onClick={() => {
                    handleOpenLocalDocPanel({
                      nodeId: linkContextMenu.nodeId,
                      filePath: linkContextMenu.info.href,
                      label: linkContextMenu.info.label,
                    });
                    setLinkContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                >
                  <Eye size={13.5} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                  <span>在右侧栏预览</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  handleDeviceFileAction("reveal", linkContextMenu.info.href, linkContextMenu.nodeId);
                  setLinkContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                <FolderOpen size={13.5} strokeWidth={1.85} className="text-violet-500" />
                <span>在访达 / 资源管理器中显示</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleDeviceFileAction("open", linkContextMenu.info.href, linkContextMenu.nodeId);
                  setLinkContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                <ExternalLink size={13.5} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                <span>用系统默认应用打开</span>
              </button>
              <div className="my-1 h-px bg-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => {
                  handleQuoteToInput(linkContextMenu.info.href);
                  setLinkContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                <AtSign size={13.5} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                <span>引用到输入框</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const clean = cleanFilePathForDisplay(linkContextMenu.info.href);
                  void copyTextToClipboard(clean);
                  pushToast("已复制文件路径", "info");
                  setLinkContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                <Copy size={13.5} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                <span>复制文件路径</span>
              </button>
            </div>
          ) : (
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  handleOpenWebInSideBrowser(linkContextMenu.info.href);
                  setLinkContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                <Globe size={13.5} strokeWidth={1.8} className="text-violet-500" />
                <span>在右侧内置浏览器打开</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleOpenExternalUrl(linkContextMenu.info.href);
                  setLinkContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                <ExternalLink size={13.5} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                <span>在系统浏览器中打开</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void copyTextToClipboard(linkContextMenu.info.href);
                  pushToast("已复制链接地址", "info");
                  setLinkContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                <Copy size={13.5} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                <span>复制链接地址</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Unified Settings Center Dialog (Antigravity-aligned) */}
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        user={user}
        theme={theme}
        prefs={prefs}
        onUpdatePrefs={updatePrefs}
        models={models}
        selectedModel={selectedModel}
        onSelectModel={(id) => {
          setSelectedModel(id);
          localStorage.setItem(MODEL_KEY, id);
        }}
        providers={providers}
        engineStatusByNode={engineStatusByNode}
        accountsByNode={accountsByNode}
        activeAgyEmail={activeAgyEmail}
        nodes={nodes}
        projectsByNode={projectsByNode}
        activeDeviceId={effectiveDeviceId}
        testResults={providerTestResults}
        onSwitchGlobalAgyAccount={(email) =>
          sendWs({ type: "switch_global_agy_account", email })
        }
        onRefreshAllAccounts={() => sendWs({ type: "refresh_all_accounts" })}
        onAddAccount={(nodeId) => sendWs({ type: "add_agy_account", nodeId })}
        onUpdateProvider={(payload) => sendWs({ type: "update_model_provider", ...payload })}
        onTestProvider={(providerId) => {
          setProviderTestResults((prev) => ({
            ...prev,
            [providerId]: { ok: false, testing: true },
          }));
          sendWs({ type: "test_model_provider", providerId });
        }}
        onCheckCliEngine={(nodeId, engineId) =>
          sendWs({ type: "check_cli_engine", nodeId, engineId: engineId || "all" })
        }
        onUpdateCliEngine={(nodeId, engineId) =>
          sendWs({ type: "update_cli_engine", nodeId, engineId: engineId || "antigravity" })
        }
        onUninstallCliEngine={(nodeId, engineId) =>
          sendWs({ type: "uninstall_cli_engine", nodeId, engineId })
        }
        onLoginCliEngine={(nodeId, engineId) =>
          sendWs({ type: "login_cli_engine", nodeId, engineId })
        }
        onConfigureClaudeSafeguard={(payload) =>
          sendWs({ type: "configure_claude_safeguard", ...payload })
        }
        onOpenDevices={() => {
          setDevicesOpen(true);
          if (connected) sendWs({ type: "refresh_accounts", forceRefresh: false });
        }}
        onTestNotification={() => {
          notifyDesktop({
            title: "TalkTalk · 测试通知",
            body: "Mac / Windows 原生通知通道运行正常，任务完成时会第一时间提醒你。",
            force: true,
            bypassToggle: true,
          });
          pushToast("已发送系统测试通知", "success");
        }}
        onToast={pushToast}
        archivedSessions={archivedSessions}
        activeSessionId={draftSession ? null : activeSessionId}
        onSelectSession={(id) => {
          setMainView("chat");
          const s = sessions.find((x) => x.id === id);
          if (s) selectSession(s, true);
        }}
        onRestoreSession={(s) => {
          if (!connected) return;
          sendWs({ type: "archive_session", sessionId: s.id, archived: false });
          pushToast(`已恢复会话「${s.title || "未命名会话"}」`, "success");
        }}
        onDeleteSession={(s) => setDeleteTarget(s)}
      />

      {/* Session Handoff to Assistant Dialog */}
      <HandoffDialog
        open={Boolean(handoffSourceSession)}
        onClose={() => {
          setHandoffSourceSession(null);
          setHandoffTargetMessageIds(null);
        }}
        sourceSession={handoffSourceSession}
        sourceMessageCount={
          handoffTargetMessageIds && handoffTargetMessageIds.length > 0
            ? handoffTargetMessageIds.length
            : handoffSourceSession
              ? (history[handoffSourceSession.id] || []).filter(
                  (m) =>
                    (m.role === "user" || m.role === "assistant") &&
                    !m.streaming &&
                    (String(m.text || "").trim().length > 0 ||
                      (Array.isArray(m.attachments) && m.attachments.length > 0))
                ).length
              : 0
        }
        bots={bots}
        sessions={sessions}
        nodes={nodes}
        devices={devices}
        currentNodeId={effectiveDeviceId || selectedNodeId}
        onConfirm={(payload) => {
          if (!connected) {
            pushToast("当前未连接到中继服务，请稍后重试", "error");
            return;
          }
          sendWs({
            type: "handoff_session",
            sourceSessionId: payload.sourceSessionId,
            targetBotId: payload.targetBotId,
            targetSessionMode: payload.targetSessionMode,
            targetSessionId: payload.targetSessionId,
            messageIds:
              handoffTargetMessageIds && handoffTargetMessageIds.length > 0
                ? handoffTargetMessageIds
                : undefined,
            note: payload.note,
            nodeId: payload.targetNodeId || effectiveDeviceId || selectedNodeId || undefined,
            model: selectedModel || undefined,
          });
          setHandoffTargetMessageIds(null);
          setHandoffSelectMode(false);
          setSelectedHandoffMsgIds([]);
        }}
      />

      {/* Devices Pairing & Management Dialog */}
      <DevicesDialog
        open={devicesOpen}
        onClose={() => setDevicesOpen(false)}
        nodes={nodes}
        devices={devices}
        pendingPairings={pendingPairings}
        selectedNodeId={effectiveDeviceId}
        onSelectNode={handleSwitchDevice}
        onApprovePairing={(pairId) => sendWs({ type: "approve_pairing", pairId })}
        onRejectPairing={(pairId) => sendWs({ type: "reject_pairing", pairId })}
        onRevokeDevice={(deviceId) => sendWs({ type: "revoke_device", deviceId })}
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
            const projPath = addProjectPath.trim();
            sendWs({
              type: "add_project",
              nodeId: addProjectNodeId,
              name,
              path: projPath,
            });
            setProjectsByNode((prev) => {
              const list = Array.isArray(prev[addProjectNodeId]) ? prev[addProjectNodeId] : [];
              const rest = list.filter((p) => p.name !== name);
              return {
                ...prev,
                [addProjectNodeId]: [{ name, path: projPath || undefined, manual: true }, ...rest],
              };
            });
            openDraftSession({
              kind: "workspace",
              nodeId: addProjectNodeId,
              project: name,
              projectPath: projPath || null,
            });
            setAddProjectNodeId(null);
          }}
          className="space-y-3"
        >
          <div className="space-y-2">
            {Boolean(
              (window as unknown as { talktalkDesktop?: { pickDirectory?: unknown } })
                .talktalkDesktop?.pickDirectory
            ) && (
              <button
                type="button"
                onClick={async () => {
                  const desktopApi = (
                    window as unknown as {
                      talktalkDesktop?: {
                        pickDirectory?: () => Promise<{
                          canceled?: boolean;
                          path?: string;
                          name?: string;
                          error?: string;
                        }>;
                      };
                    }
                  ).talktalkDesktop;
                  const res = await desktopApi?.pickDirectory?.();
                  if (!res || res.canceled) return;
                  if (res.path) {
                    setAddProjectPath(res.path);
                    if (!addProjectName.trim() && res.name) {
                      setAddProjectName(res.name);
                    }
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-soft)] px-3.5 py-2.5 text-[13.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
              >
                <FolderOpen size={15} strokeWidth={1.85} />
                <span>{addProjectPath ? "重新选择本地文件夹" : "选择本地文件夹…"}</span>
              </button>
            )}
            <input
              type="text"
              value={addProjectName}
              onChange={(e) => setAddProjectName(e.target.value)}
              maxLength={64}
              autoFocus
              required
              placeholder="项目名称（选完文件夹自动填入，可自定义）"
              className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3.5 py-2.5 text-[14px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)] focus:ring-4 focus:ring-[var(--ring-focus)]"
            />
            <input
              type="text"
              value={addProjectPath}
              onChange={(e) => setAddProjectPath(e.target.value)}
              maxLength={512}
              placeholder="可选：项目目录路径（点击上方按钮选择）"
              className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3.5 py-2.5 text-[13px] text-[var(--text-secondary)] outline-none focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)] focus:ring-4 focus:ring-[var(--ring-focus)]"
            />
          </div>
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

      {/* Plugin Center Dialog */}
      <PluginsDialog
        open={pluginsOpen}
        onClose={() => setPluginsOpen(false)}
        plugins={plugins}
        bots={bots}
        token={token}
        onPluginsChange={setPlugins}
        onToast={pushToast}
      />

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed right-4 bottom-24 z-50 flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cn(
                "rounded-full border px-4 py-2 text-[13px] shadow-md animate-toast-in",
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
