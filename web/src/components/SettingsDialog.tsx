import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  Bell,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Folder,
  KeyRound,
  Loader2,
  Mic,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  Volume2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { Popover } from "@/components/ui/Popover";
import {
  FONT_STACKS,
  THEME_PRESETS,
  playNotificationChime,
  type ContrastMode,
  type FontChoice,
  type LayoutMode,
  type PermissionPreset,
  type TalkTalkPreferences,
  type ThemeColorPreset,
  type ThemePreference,
} from "@/lib/preferences";
import { apiUrl, cleanNodeName, cn, copyTextToClipboard, formatShortDate } from "@/lib/utils";
import type {
  CliEngineStatus,
  ModelInfo,
  ModelProviderInfo,
  NodeAccountsState,
  ProjectInfo,
  RunnerNode,
  SessionInfo,
  ThemeMode,
  UserInfo,
} from "@/types";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  user: UserInfo | null;
  theme: ThemeMode;
  prefs: TalkTalkPreferences;
  onUpdatePrefs: (patch: Partial<TalkTalkPreferences>) => void;
  models: ModelInfo[];
  selectedModel: string;
  onSelectModel: (id: string) => void;
  providers: ModelProviderInfo[];
  engineStatusByNode: Record<string, Record<string, CliEngineStatus>>;
  accountsByNode?: Record<string, NodeAccountsState>;
  activeAgyEmail?: string | null;
  nodes: RunnerNode[];
  projectsByNode: Record<string, ProjectInfo[]>;
  activeDeviceId: string;
  testResults: Record<
    string,
    { ok: boolean; latencyMs?: number | null; error?: string; testing?: boolean }
  >;
  onSwitchGlobalAgyAccount?: (email: string) => void;
  onRefreshAllAccounts?: () => void;
  onAddAccount?: (nodeId: string) => void;
  onUpdateProvider: (payload: {
    providerId: string;
    enabled?: boolean;
    apiKey?: string;
    baseUrl?: string;
  }) => void;
  onTestProvider: (providerId: string) => void;
  onCheckCliEngine: (nodeId?: string, engineId?: string) => void;
  onUpdateCliEngine: (nodeId?: string, engineId?: string) => void;
  onUninstallCliEngine?: (nodeId: string, engineId: string) => void;
  onLoginCliEngine?: (nodeId: string, engineId: string) => void;
  onConfigureClaudeSafeguard?: (payload: {
    nodeId: string;
    dedicatedProxy?: string;
    resetRegionLock?: boolean;
  }) => void;
  onOpenDevices: () => void;
  onTestNotification: () => void;
  onToast: (text: string, level?: "info" | "success" | "error") => void;
  archivedSessions: SessionInfo[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onRestoreSession: (sess: SessionInfo) => void;
  onDeleteSession: (sess: SessionInfo) => void;
}

type BuiltinSection =
  | "general"
  | "app"
  | "appearance"
  | "shortcuts"
  | "notifications"
  | "models"
  | "browser"
  | "voice"
  | "archived";

type ActiveSection = BuiltinSection | `project:${string}`;

const NAV_ITEMS: Array<{ id: BuiltinSection; label: string }> = [
  { id: "general", label: "常规" },
  { id: "app", label: "应用" },
  { id: "appearance", label: "外观" },
  { id: "shortcuts", label: "快捷键" },
  { id: "notifications", label: "通知" },
  { id: "models", label: "模型" },
  { id: "browser", label: "浏览器" },
  { id: "voice", label: "一键语音" },
  { id: "archived", label: "已归档会话" },
];

function ToggleSwitch({
  checked,
  disabled,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (val: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-[24px] w-[42px] shrink-0 items-center rounded-full transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-45",
        checked ? "bg-[#5E92F3]" : "bg-[var(--border-strong)]"
      )}
    >
      <span
        className={cn(
          "inline-block h-[18px] w-[18px] rounded-full bg-white shadow-xs transition-transform duration-200",
          checked ? "translate-x-[21px]" : "translate-x-[3px]"
        )}
      />
    </button>
  );
}

function SettingSelect<T extends string>({
  value,
  options,
  onChange,
  minWidthClass = "min-w-[144px]",
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (val: T) => void;
  minWidthClass?: string;
}) {
  const current = options.find((o) => o.value === value) || options[0];
  return (
    <Popover
      side="bottom"
      align="right"
      className="min-w-[180px] max-w-[260px] max-h-[260px] overflow-y-auto p-1"
      trigger={(open) => (
        <button
          type="button"
          className={cn(
            "inline-flex h-9 items-center justify-between gap-2.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]/60",
            open && "border-[var(--border-strong)] bg-[var(--bg-surface-hover)]/60",
            minWidthClass
          )}
        >
          <span className="truncate">{current?.label ?? value}</span>
          <ChevronDown
            size={14}
            strokeWidth={1.85}
            className={cn(
              "shrink-0 text-[var(--text-muted)] transition-transform duration-200",
              open && "rotate-180"
            )}
          />
        </button>
      )}
    >
      {(close) => (
        <div className="space-y-0.5">
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  close();
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors",
                  selected
                    ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)] hover:text-[var(--text-primary)]"
                )}
              >
                <span className="truncate">{opt.label}</span>
                {selected && <Check size={13} strokeWidth={2.2} className="shrink-0 text-[#5E92F3]" />}
              </button>
            );
          })}
        </div>
      )}
    </Popover>
  );
}

function agyQuotaTone(pct: number | null): string {
  if (pct === null) return "bg-stone-400";
  if (pct >= 50) return "bg-emerald-500";
  if (pct >= 20) return "bg-amber-500";
  return "bg-red-500";
}

function parseAgyResetDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  let d = new Date(s);
  if (Number.isNaN(d.getTime()) && /^\d{2}-\d{2}T/.test(s)) {
    const year = new Date().getUTCFullYear();
    d = new Date(`${year}-${s}`);
    if (!Number.isNaN(d.getTime()) && d.getTime() < Date.now() - 180 * 86400 * 1000) {
      d = new Date(`${year + 1}-${s}`);
    }
  }
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatAgyResetCountdown(raw?: string | null, nowMs = Date.now()): { short: string; exact: string } | null {
  const d = parseAgyResetDate(raw);
  if (!d) return null;
  const diffMs = d.getTime() - nowMs;
  const exact = `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (diffMs <= 60_000) return { short: "即将重置", exact };
  const totalMin = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return { short: `${days}d${hours > 0 ? `${hours}h` : ""}`, exact };
  if (hours > 0) return { short: `${hours}h${mins > 0 ? `${mins}m` : ""}`, exact };
  return { short: `${mins}m`, exact };
}

function groupAgyQuotas(
  quotas: Array<{ name: string; percentage: number | null; resetTime?: string | null }>
) {
  const map = new Map<
    string,
    {
      group: string;
      fiveHour?: { percentage: number | null; resetTime?: string | null };
      weekly?: { percentage: number | null; resetTime?: string | null };
      allFull: boolean;
    }
  >();
  for (const q of quotas) {
    const isWeekly = /周额|weekly/i.test(q.name);
    const is5h = /5h|five/i.test(q.name);
    const group = /gemini/i.test(q.name)
      ? "Gemini"
      : /claude|gpt/i.test(q.name)
        ? "Claude"
        : q.name.replace(/\s*(周额|5h)$/i, "").trim() || "其他";
    let row = map.get(group);
    if (!row) {
      row = { group, allFull: true };
      map.set(group, row);
    }
    if (is5h) row.fiveHour = { percentage: q.percentage, resetTime: q.resetTime };
    else if (isWeekly) row.weekly = { percentage: q.percentage, resetTime: q.resetTime };
    else if (!row.fiveHour) row.fiveHour = { percentage: q.percentage, resetTime: q.resetTime };
  }
  const rows = Array.from(map.values());
  for (const r of rows) {
    const fFull = !r.fiveHour || r.fiveHour.percentage === 100;
    const wFull = !r.weekly || r.weekly.percentage === 100;
    r.allFull = fFull && wFull;
  }
  return rows;
}

export function SettingsDialog({
  open,
  onClose,
  user,
  theme,
  prefs,
  onUpdatePrefs,
  models,
  selectedModel,
  onSelectModel,
  providers,
  engineStatusByNode,
  accountsByNode = {},
  activeAgyEmail = null,
  nodes,
  projectsByNode,
  activeDeviceId,
  testResults,
  onSwitchGlobalAgyAccount,
  onRefreshAllAccounts,
  onAddAccount,
  onUpdateProvider,
  onTestProvider,
  onCheckCliEngine,
  onUpdateCliEngine,
  onUninstallCliEngine,
  onLoginCliEngine,
  onConfigureClaudeSafeguard,
  onOpenDevices,
  onTestNotification,
  onToast,
  archivedSessions,
  activeSessionId,
  onSelectSession,
  onRestoreSession,
  onDeleteSession,
}: SettingsDialogProps) {
  const [section, setSection] = useState<ActiveSection>("general");
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [claudeProxyDrafts, setClaudeProxyDrafts] = useState<Record<string, string>>({});
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [archivedQuery, setArchivedQuery] = useState("");
  const [voiceCfg, setVoiceCfg] = useState<{
    token: string;
    botId: string;
    nodeId: string;
    bots: Array<{ id: string; name: string; role?: string }>;
    devices: Array<{ nodeId: string; nodeName: string; online: boolean }>;
  } | null>(null);
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [voiceCopied, setVoiceCopied] = useState(false);
  const [voiceTesting, setVoiceTesting] = useState(false);
  const [voiceTestReply, setVoiceTestReply] = useState<string | null>(null);
  const [agyNowMs, setAgyNowMs] = useState(() => Date.now());
  const [agyRefreshing, setAgyRefreshing] = useState(false);

  useEffect(() => {
    if (!open || section !== "models") return;
    setAgyNowMs(Date.now());
    const id = window.setInterval(() => setAgyNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [open, section]);

  const globalAgyAccounts = useMemo(() => {
    const map = new Map<
      string,
      {
        email: string;
        quotas: Array<{ name: string; percentage: number | null; resetTime?: string | null }>;
        updatedAt: number;
        coveredNodes: Array<{ nodeId: string; nodeName: string; isCurrent: boolean }>;
      }
    >();
    const onlineNodes = nodes.map((n) => ({
      nodeId: n.nodeId,
      nodeName: cleanNodeName(n.nodeName),
    }));
    for (const [nodeId, state] of Object.entries(accountsByNode || {})) {
      const nodeObj = nodes.find((n) => n.nodeId === nodeId);
      const nodeName = cleanNodeName(nodeObj?.nodeName || nodeId);
      const list = Array.isArray(state?.accounts) ? state.accounts : [];
      for (const acc of list) {
        const email = String(acc?.email || "").trim().toLowerCase();
        if (!email || !email.includes("@")) continue;
        let entry = map.get(email);
        if (!entry) {
          entry = {
            email,
            quotas: Array.isArray(acc.quotas) ? acc.quotas : [],
            updatedAt: Number(state?.updatedAt || 0),
            coveredNodes: [],
          };
          map.set(email, entry);
        } else if ((state?.updatedAt || 0) >= entry.updatedAt && Array.isArray(acc.quotas) && acc.quotas.length > 0) {
          entry.quotas = acc.quotas;
          entry.updatedAt = Number(state?.updatedAt || 0);
        }
        if (!entry.coveredNodes.some((x) => x.nodeId === nodeId)) {
          entry.coveredNodes.push({ nodeId, nodeName, isCurrent: Boolean(acc.isCurrent) });
        }
      }
    }
    const targetEmail = String(activeAgyEmail || "").trim().toLowerCase();
    return Array.from(map.values())
      .map((entry) => {
        const missingNodes = onlineNodes.filter(
          (n) => !entry.coveredNodes.some((c) => c.nodeId === n.nodeId)
        );
        const isGlobalCurrent = targetEmail
          ? entry.email === targetEmail
          : entry.coveredNodes.some((c) => c.isCurrent);
        return { ...entry, missingNodes, isGlobalCurrent };
      })
      .sort((a, b) => {
        if (a.isGlobalCurrent !== b.isGlobalCurrent) return a.isGlobalCurrent ? -1 : 1;
        return a.email.localeCompare(b.email);
      });
  }, [accountsByNode, nodes, activeAgyEmail]);

  const authToken =
    typeof window !== "undefined"
      ? localStorage.getItem("talktalk_session_token_v2") || localStorage.getItem("talktalk_token") || ""
      : "";

  const shortcutVoiceUrl = useMemo(() => {
    if (!voiceCfg?.token) return "";
    const rel = apiUrl(`/api/shortcut/voice?key=${encodeURIComponent(voiceCfg.token)}`);
    if (typeof window !== "undefined") {
      try {
        return new URL(rel, window.location.origin).toString();
      } catch {}
    }
    return rel;
  }, [voiceCfg?.token]);

  useEffect(() => {
    if (!open || section !== "voice" || !authToken) return;
    let cancelled = false;
    setVoiceLoading(true);
    fetch(apiUrl("/api/shortcut/voice/config"), {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => r.json())
      .then((j) => {
        if (!cancelled && j?.token) {
          setVoiceCfg({
            token: j.token,
            botId: j.botId || "edith",
            nodeId: j.nodeId || "",
            bots: Array.isArray(j.bots) ? j.bots : [],
            devices: Array.isArray(j.devices) ? j.devices : [],
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setVoiceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, section, authToken]);

  const updateVoiceConfig = async (patch: { botId?: string; nodeId?: string; resetToken?: boolean }) => {
    if (!authToken) return;
    setVoiceLoading(true);
    try {
      const resp = await fetch(apiUrl("/api/shortcut/voice/config"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(patch),
      });
      const j = await resp.json();
      if (!resp.ok) throw new Error(j?.error || "更新失败");
      setVoiceCfg({
        token: j.token,
        botId: j.botId || "edith",
        nodeId: j.nodeId || "",
        bots: Array.isArray(j.bots) ? j.bots : voiceCfg?.bots || [],
        devices: Array.isArray(j.devices) ? j.devices : voiceCfg?.devices || [],
      });
      if (patch.resetToken) onToast("已重置专属语音链接，旧链接已失效", "success");
      else if (patch.nodeId !== undefined) onToast("目标执行设备已保存", "success");
      else onToast("默认接听助理已保存", "success");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "更新失败", "error");
    } finally {
      setVoiceLoading(false);
    }
  };

  const handleTestShortcutVoice = async () => {
    if (!shortcutVoiceUrl || voiceTesting) return;
    setVoiceTesting(true);
    setVoiceTestReply(null);
    try {
      const resp = await fetch(shortcutVoiceUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "测试一下，我现在刚按下手机操作按钮，用一句话简短回应我就行" }),
      });
      const txt = await resp.text();
      setVoiceTestReply(txt || "（无返回内容）");
    } catch (err) {
      setVoiceTestReply(`测试失败：${err instanceof Error ? err.message : "网络异常"}`);
    } finally {
      setVoiceTesting(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const projectList = useMemo(() => {
    const seen = new Map<string, ProjectInfo>();
    const preferred = activeDeviceId ? projectsByNode[activeDeviceId] || [] : [];
    for (const p of preferred) {
      if (p?.name && !seen.has(p.name)) seen.set(p.name, p);
    }
    for (const list of Object.values(projectsByNode || {})) {
      for (const p of list || []) {
        if (p?.name && !seen.has(p.name)) seen.set(p.name, p);
      }
    }
    return Array.from(seen.values());
  }, [projectsByNode, activeDeviceId]);

  const visibleProjects = showAllProjects ? projectList : projectList.slice(0, 4);

  const activeNode = useMemo(
    () => nodes.find((n) => n.nodeId === activeDeviceId) || nodes[0] || null,
    [nodes, activeDeviceId]
  );

  const nodeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of nodes) {
      map.set(n.nodeId, cleanNodeName(n.nodeName || n.nodeId));
    }
    return map;
  }, [nodes]);

  const filteredArchivedSessions = useMemo(() => {
    const q = archivedQuery.trim().toLowerCase();
    if (!q) return archivedSessions;
    return archivedSessions.filter((s) => {
      const title = (s.title || "").toLowerCase();
      const project = (s.project || "").toLowerCase();
      const nodeName = (s.nodeId ? nodeNameById.get(s.nodeId) || s.nodeId : "").toLowerCase();
      return title.includes(q) || project.includes(q) || nodeName.includes(q);
    });
  }, [archivedSessions, archivedQuery, nodeNameById]);

  const antigravityProvider = providers.find((p) => p.id === "antigravity");
  const apiProviders = providers.filter((p) => p.kind === "api");
  const nodeEngineEntries = nodes.map((n) => ({
    node: n,
    status: engineStatusByNode[n.nodeId]?.antigravity || null,
  }));

  const currentPresetColors =
    THEME_PRESETS[prefs.themePreset]?.[theme] || THEME_PRESETS.default[theme];
  const displayBg = prefs.customBg || currentPresetColors.bg;
  const displayFg = prefs.customFg || currentPresetColors.fg;
  const displayAccent = prefs.customAccent || currentPresetColors.accent;

  const remoteShareUrl =
    typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}` : "";

  if (!open) return null;

  const selectedProjectName = section.startsWith("project:")
    ? section.slice("project:".length)
    : null;
  const selectedProjectOverride = selectedProjectName
    ? prefs.projectOverrides[selectedProjectName] || {}
    : {};

  const updateProjectOverride = (
    projName: string,
    patch: { permissionPreset?: "inherit" | PermissionPreset; defaultModel?: string }
  ) => {
    onUpdatePrefs({
      projectOverrides: {
        ...prefs.projectOverrides,
        [projName]: {
          ...(prefs.projectOverrides[projName] || {}),
          ...patch,
        },
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 backdrop-blur-xs animate-fade-in md:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        className="relative flex h-[min(90dvh,720px)] w-full max-w-[940px] flex-col overflow-hidden rounded-[20px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl animate-modal-in md:h-[min(84vh,690px)] md:flex-row"
      >
        {/* Mobile Top Navigation Strip (replaces left sidebar on narrow screens) */}
        <div className="flex shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/90 px-3 pt-3 pb-2.5 md:hidden">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="px-1 text-[15px] font-semibold text-[var(--text-primary)]">
              设置
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭设置"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={16} strokeWidth={1.85} />
            </button>
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {NAV_ITEMS.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                    active
                      ? "bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  )}
                >
                  {item.label}
                </button>
              );
            })}
            {projectList.map((proj) => {
              const key: ActiveSection = `project:${proj.name}`;
              const active = section === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSection(key)}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                    active
                      ? "bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  )}
                >
                  {proj.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Desktop Left Navigation Column (Antigravity-style; use div to avoid Electron aside titlebar drag CSS) */}
        <div className="hidden w-[214px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/90 md:flex">
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-3">
            <div className="px-2.5 pb-1.5 text-[11px] font-medium text-[var(--text-muted)]">
              设置
            </div>
            <nav className="space-y-0.5">
              {NAV_ITEMS.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left text-[13.5px] transition-colors",
                      active
                        ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                    )}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.id === "archived" && archivedSessions.length > 0 && (
                      <span className="rounded-full bg-[var(--bg-surface-soft)] px-1.5 py-0 text-[11px] font-normal text-[var(--text-muted)]">
                        {archivedSessions.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Projects Section */}
            <div className="mt-5 px-2.5 pb-1.5 text-[11px] font-medium text-[var(--text-muted)]">
              项目
            </div>
            {projectList.length === 0 ? (
              <div className="px-3 py-1.5 text-[12px] text-[var(--text-muted)]">
                暂无已同步项目
              </div>
            ) : (
              <div className="space-y-0.5">
                {visibleProjects.map((proj) => {
                  const key: ActiveSection = `project:${proj.name}`;
                  const active = section === key;
                  return (
                    <button
                      key={proj.name}
                      type="button"
                      onClick={() => setSection(key)}
                      title={proj.path || proj.name}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-[10px] px-3 py-1.5 text-left text-[13px] transition-colors",
                        active
                          ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                      )}
                    >
                      <span className="truncate">{proj.name}</span>
                    </button>
                  );
                })}
                {projectList.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setShowAllProjects((v) => !v)}
                    className="w-full rounded-[10px] px-3 py-1.5 text-left text-[12px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    {showAllProjects ? "收起项目" : `显示全部 (${projectList.length})`}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Bottom User & Devices Footer */}
          <div className="border-t border-[var(--border-subtle)] p-3">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenDevices();
              }}
              className="flex w-full items-center gap-2.5 rounded-[12px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
              title="管理在线设备与官方账号额度"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-[13px] font-semibold text-white">
                {(user?.username || "老").slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                  {user?.username || "老板"}
                </div>
                <div className="truncate text-[11px] text-[var(--text-muted)]">
                  {nodes.length > 0 ? `${nodes.length} 台设备在线 · 账号管理` : "设备与账号管理"}
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Right Detail Panel */}
        <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-surface)]">
          {/* Desktop Top-right Close Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="absolute top-4 right-4 z-10 hidden h-8 w-8 items-center justify-center rounded-full border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:flex"
          >
            <X size={16} strokeWidth={1.85} />
          </button>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-7 sm:py-7 md:px-10 md:py-8">
            <div className="mx-auto max-w-[600px] space-y-6">
              {/* 1. 常规 */}
              {section === "general" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      常规
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      配置智能体执行、排队消息发送以及权限。
                    </p>
                  </div>

                  {/* 界面布局 */}
                  <div className="space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                      界面布局
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {(
                        [
                          {
                            id: "knowledge" as LayoutMode,
                            title: "知识工作",
                            desc: "精简界面，适合研究、写作和日常任务。",
                            Icon: Briefcase,
                          },
                          {
                            id: "engineering" as LayoutMode,
                            title: "软件工程",
                            desc: "完整界面，适合编程、使用开发者工具和管理智能体。",
                            Icon: Wrench,
                          },
                        ] as const
                      ).map(({ id, title, desc, Icon }) => {
                        const active = prefs.layoutMode === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => onUpdatePrefs({ layoutMode: id })}
                            className={cn(
                              "flex flex-col items-start rounded-[14px] border p-4 text-left transition-all",
                              active
                                ? "border-[#5E92F3]/70 bg-[#5E92F3]/[0.07] ring-1 ring-[#5E92F3]/30"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/50 hover:border-[var(--border-strong)]"
                            )}
                          >
                            <Icon
                              size={16}
                              strokeWidth={1.8}
                              className={
                                active ? "text-[#5E92F3]" : "text-[var(--text-secondary)]"
                              }
                            />
                            <div className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">
                              {title}
                            </div>
                            <div className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
                              {desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 全局权限 */}
                  <div className="space-y-2.5">
                    <div>
                      <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                        全局权限
                      </div>
                      <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                        配置全局允许和拒绝的资源权限（涉及花钱、外发与删除始终需老板确认）。
                      </p>
                    </div>
                    <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            权限预设
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            控制智能体可以执行的操作。
                          </div>
                        </div>
                        <SettingSelect<PermissionPreset>
                          value={prefs.permissionPreset}
                          onChange={(val) => onUpdatePrefs({ permissionPreset: val })}
                          options={[
                            { value: "fast", label: "极速" },
                            { value: "balanced", label: "平衡" },
                            { value: "strict", label: "严格" },
                          ]}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 输入框 */}
                  <div className="space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                      输入框
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            排队消息
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            配置工作台任务执行中发送后续消息的方式（助理默认支持无感插队）。
                          </div>
                        </div>
                        <div className="inline-flex shrink-0 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[12.5px]">
                          {(
                            [
                              ["queue", "排队"],
                              ["interrupt", "立即发送"],
                            ] as const
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => onUpdatePrefs({ queueMode: val })}
                              className={cn(
                                "rounded-[8px] px-3 py-1 font-medium transition-colors",
                                prefs.queueMode === val
                                  ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            发送消息
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            选择在聊天输入框中用于发送消息的按键。
                          </div>
                        </div>
                        <div className="inline-flex shrink-0 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[12.5px]">
                          {(
                            [
                              ["enter", "Enter"],
                              ["mod_enter", "Cmd+Enter"],
                            ] as const
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => onUpdatePrefs({ sendKey: val })}
                              className={cn(
                                "rounded-[8px] px-3 py-1 font-medium transition-colors",
                                prefs.sendKey === val
                                  ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* 2. 应用 */}
              {section === "app" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      应用
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      管理 TalkTalk 桌面端与远程连接设置。
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                      常规
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            阻止计算机睡眠
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            在内置 Runner 运行期间阻止计算机进入睡眠状态（macOS 自动挂载 caffeinate）。
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={prefs.preventSleep}
                          onChange={(val) => onUpdatePrefs({ preventSleep: val })}
                          ariaLabel="阻止计算机睡眠"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            保留在菜单栏
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            所有窗口关闭后，仍保持应用在系统托盘中可用并在后台继续运行。
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={prefs.keepInTray}
                          onChange={(val) => onUpdatePrefs({ keepInTray: val })}
                          ariaLabel="保留在菜单栏"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                      远程控制
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            启用远程控制
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            允许从手机或其他设备连接并使用本地智能体。
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={prefs.remoteControlEnabled}
                          onChange={(val) => onUpdatePrefs({ remoteControlEnabled: val })}
                          ariaLabel="启用远程控制"
                        />
                      </div>

                      <div className="space-y-2.5 px-4 py-3.5">
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          当前在线设备
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px]">
                          <span className="font-mono text-[var(--text-primary)]">
                            {activeNode
                              ? `${cleanNodeName(activeNode.nodeName)} (${activeNode.nodeId})`
                              : "当前暂无在线设备"}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await copyTextToClipboard(remoteShareUrl);
                              if (ok) {
                                setCopiedUrl(true);
                                onToast("已复制远程访问链接", "success");
                                setTimeout(() => setCopiedUrl(false), 1800);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-[#5E92F3] hover:bg-[var(--bg-surface-hover)]"
                          >
                            {copiedUrl ? <Check size={12.5} /> : <Copy size={12.5} />}
                            <span>{copiedUrl ? "已复制" : "复制链接"}</span>
                          </button>
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)]">
                          在手机或其他电脑打开该链接即可远程操控本机；也可以进入{" "}
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenDevices();
                            }}
                            className="font-medium text-[#5E92F3] hover:underline"
                          >
                            设备与配对管理
                          </button>{" "}
                          查看全部节点。
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                      通知
                    </div>
                    <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            系统通知通道
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            测试当前设备的原生系统弹窗是否正常送达。
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={onTestNotification}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                        >
                          <Bell size={13} />
                          <span>发送测试通知</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* 3. 外观 */}
              {section === "appearance" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      外观
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      配置智能体的视觉主题与界面显示偏好。
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                      外观
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      {/* Theme Tri-State */}
                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          主题
                        </div>
                        <div className="inline-flex rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                          {(
                            [
                              ["system", "跟随系统", Monitor],
                              ["light", "浅色模式", Sun],
                              ["dark", "深色模式", Moon],
                            ] as Array<[ThemePreference, string, typeof Monitor]>
                          ).map(([modeVal, title, Icon]) => (
                            <button
                              key={modeVal}
                              type="button"
                              title={title}
                              onClick={() => onUpdatePrefs({ themePreference: modeVal })}
                              className={cn(
                                "flex h-7 w-9 items-center justify-center rounded-[8px] transition-colors",
                                prefs.themePreference === modeVal
                                  ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                              )}
                            >
                              <Icon size={14} strokeWidth={1.85} />
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Contrast */}
                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          对比度
                        </div>
                        <div className="inline-flex rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[12.5px]">
                          {(
                            [
                              ["default", "默认"],
                              ["high", "严格"],
                            ] as Array<[ContrastMode, string]>
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => onUpdatePrefs({ contrast: val })}
                              className={cn(
                                "rounded-[8px] px-3 py-1 font-medium transition-colors",
                                prefs.contrast === val
                                  ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Font Family */}
                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          字体
                        </div>
                        <SettingSelect<FontChoice>
                          value={prefs.fontFamily}
                          minWidthClass="min-w-[190px]"
                          onChange={(val) => onUpdatePrefs({ fontFamily: val })}
                          options={(Object.keys(FONT_STACKS) as FontChoice[]).map((k) => ({
                            value: k,
                            label: FONT_STACKS[k].label,
                          }))}
                        />
                      </div>

                      {/* Font Size */}
                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          字体大小
                        </div>
                        <SettingSelect<string>
                          value={String(prefs.fontSize)}
                          minWidthClass="min-w-[120px]"
                          onChange={(val) => onUpdatePrefs({ fontSize: Number(val) || 14 })}
                          options={[13, 14, 15, 16].map((sz) => ({
                            value: String(sz),
                            label: `${sz}px`,
                          }))}
                        />
                      </div>

                      {/* UI Zoom */}
                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            界面缩放
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            支持 ⌘/Ctrl + +/-/0 或按住 ⌘/Ctrl 滚轮缩放整个界面
                          </div>
                        </div>
                        <div className="inline-flex items-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[12.5px]">
                          <button
                            type="button"
                            title="缩小界面"
                            disabled={(prefs.uiZoom || 100) <= 70}
                            onClick={() =>
                              onUpdatePrefs({
                                uiZoom: Math.max(70, Math.round((prefs.uiZoom || 100) - 10)),
                              })
                            }
                            className="flex h-7 w-8 items-center justify-center rounded-[8px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            −
                          </button>
                          <button
                            type="button"
                            title="点击重置为 100%"
                            onClick={() => onUpdatePrefs({ uiZoom: 100 })}
                            className="min-w-[52px] rounded-[8px] px-2 py-1 text-center font-mono text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
                          >
                            {Math.round(prefs.uiZoom || 100)}%
                          </button>
                          <button
                            type="button"
                            title="放大界面"
                            disabled={(prefs.uiZoom || 100) >= 160}
                            onClick={() =>
                              onUpdatePrefs({
                                uiZoom: Math.min(160, Math.round((prefs.uiZoom || 100) + 10)),
                              })
                            }
                            className="flex h-7 w-8 items-center justify-center rounded-[8px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Theme Colors Preset & Custom Hex */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                        {theme === "dark" ? "深色主题" : "浅色主题"}
                      </span>
                      {(prefs.themePreset !== "default" ||
                        prefs.customBg ||
                        prefs.customFg ||
                        prefs.customAccent) && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePrefs({
                              themePreset: "default",
                              customBg: "",
                              customFg: "",
                              customAccent: "",
                            })
                          }
                          className="inline-flex items-center gap-1 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <RotateCcw size={11} />
                          <span>恢复默认</span>
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          预设
                        </div>
                        <SettingSelect<ThemeColorPreset>
                          value={prefs.themePreset}
                          minWidthClass="min-w-[172px]"
                          onChange={(val) =>
                            onUpdatePrefs({
                              themePreset: val,
                              customBg: "",
                              customFg: "",
                              customAccent: "",
                            })
                          }
                          options={(Object.keys(THEME_PRESETS) as ThemeColorPreset[]).map((k) => ({
                            value: k,
                            label: THEME_PRESETS[k].label,
                          }))}
                        />
                      </div>

                      {(
                        [
                          ["背景色", displayBg, "customBg"],
                          ["前景色", displayFg, "customFg"],
                          ["强调色", displayAccent, "customAccent"],
                        ] as const
                      ).map(([label, hexVal, field]) => (
                        <div
                          key={field}
                          className="flex items-center justify-between gap-4 px-4 py-3"
                        >
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            {label}
                          </div>
                          <label className="relative inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 transition-colors hover:border-[var(--border-strong)]">
                            <span
                              className="h-4 w-4 shrink-0 rounded-[4px] border border-[var(--border-strong)]"
                              style={{ backgroundColor: hexVal }}
                            />
                            <input
                              type="color"
                              value={hexVal}
                              onChange={(e) => onUpdatePrefs({ [field]: e.target.value })}
                              className="sr-only"
                            />
                            <span className="font-mono text-[12px] uppercase text-[var(--text-primary)]">
                              {hexVal}
                            </span>
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* 4. 快捷键 */}
              {section === "shortcuts" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      快捷键
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      TalkTalk 桌面端与网页端常用键盘快捷键一览。
                    </p>
                  </div>

                  <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                    {[
                      {
                        label: "发送消息",
                        desc: "可在「常规 → 输入框」中自由切换",
                        keys: prefs.sendKey === "mod_enter" ? ["⌘ / Ctrl", "Enter"] : ["Enter"],
                      },
                      {
                        label: "输入框换行",
                        desc: "在当前消息中插入换行符",
                        keys: prefs.sendKey === "mod_enter" ? ["Enter"] : ["Shift", "Enter"],
                      },
                      {
                        label: "唤出命令与云端技能",
                        desc: "输入斜杠检索 agy 内置命令与云端托管 Skills",
                        keys: ["/"],
                      },
                      {
                        label: "折叠 / 展开左侧边栏",
                        desc: "随时腾出宽敞的对话与右侧分屏空间",
                        keys: ["⌘ / Ctrl", "B"],
                      },
                      {
                        label: "打开设置中心",
                        desc: "在任意页面快速打开本设置弹窗",
                        keys: ["⌘ / Ctrl", ","],
                      },
                      {
                        label: "刷新云端最新界面",
                        desc: "无需重启桌面端即可热更新前端版本",
                        keys: ["⌘ / Ctrl", "R"],
                      },
                      {
                        label: "放大 / 缩小界面",
                        desc: "也支持按住 ⌘ / Ctrl 滚动鼠标滚轮或触控板双指捏合",
                        keys: ["⌘ / Ctrl", "+ / -"],
                      },
                      {
                        label: "重置界面缩放",
                        desc: "将界面恢复为默认 100% 比例",
                        keys: ["⌘ / Ctrl", "0"],
                      },
                      {
                        label: "关闭当前弹窗或菜单",
                        desc: "退出设置、插件中心或右键菜单",
                        keys: ["Esc"],
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between gap-4 px-4 py-3"
                      >
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            {row.label}
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            {row.desc}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {row.keys.map((k) => (
                            <kbd
                              key={k}
                              className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11.5px] font-medium text-[var(--text-secondary)] shadow-2xs"
                            >
                              {k}
                            </kbd>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* 5. 通知 */}
              {section === "notifications" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      通知
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      管理您的通知偏好设置。
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                      常规
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            为智能体启用通知
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            当需要你采取操作或智能体完成任务时弹出系统通知。
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={prefs.notificationsEnabled}
                          onChange={(val) => onUpdatePrefs({ notificationsEnabled: val })}
                          ariaLabel="为智能体启用通知"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="text-[12.5px] text-[var(--text-muted)]">
                          立即验证 Mac / Windows 系统弹窗是否生效
                        </div>
                        <button
                          type="button"
                          onClick={onTestNotification}
                          className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
                        >
                          <Bell size={12.5} />
                          <span>发送测试通知</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                      声音
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            启用智能体提示音
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            当需要你采取操作或智能体完成任务时播放提示音。
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={prefs.soundEnabled}
                          onChange={(val) => {
                            onUpdatePrefs({ soundEnabled: val });
                            if (val) playNotificationChime(prefs.soundVolume);
                          }}
                          ariaLabel="启用智能体提示音"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            音量
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            设置智能体提示音的音量。
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            value={prefs.soundVolume}
                            onChange={(e) =>
                              onUpdatePrefs({ soundVolume: Number(e.target.value) })
                            }
                            onMouseUp={() => {
                              if (prefs.soundEnabled) playNotificationChime(prefs.soundVolume);
                            }}
                            className="h-1.5 w-32 cursor-pointer appearance-none rounded-full bg-[var(--border-strong)] accent-[#5E92F3]"
                          />
                          <span className="w-10 text-right font-mono text-[12.5px] text-[var(--text-secondary)]">
                            {prefs.soundVolume}%
                          </span>
                          <button
                            type="button"
                            title="试听提示音"
                            onClick={() => playNotificationChime(prefs.soundVolume)}
                            className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <Volume2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* 6. 模型 */}
              {section === "models" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      模型
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      配置默认对话模型、官方 Antigravity CLI 托管状态及外部官方 API 渠道。
                    </p>
                  </div>

                  {/* Default Model Selector */}
                  <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          当前默认模型
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          新对话与快捷发送时使用的主力模型与思考深度。
                        </div>
                      </div>
                      <SettingSelect<string>
                        value={selectedModel}
                        minWidthClass="min-w-[200px] max-w-[240px]"
                        onChange={(val) => onSelectModel(val)}
                        options={models.map((m) => ({ value: m.id, label: m.label }))}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-4 border-t border-[var(--border-subtle)]/70 px-4 py-3.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          上下文自动压缩上限
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          按所选模型官方窗口计算（Gemini 1M / Claude 200k / DeepSeek & GLM 128k），到达阈值后自动生成结构化交接单并轻装重置。
                        </div>
                      </div>
                      <div className="shrink-0">
                        <SettingSelect<string>
                          value={String(prefs.autoCompactThreshold ?? 85)}
                          minWidthClass="min-w-[190px]"
                          onChange={(val) => onUpdatePrefs({ autoCompactThreshold: Number(val) })}
                          options={[
                            { value: "85", label: "85%（推荐，对齐官方）" },
                            { value: "75", label: "75%（均衡）" },
                            { value: "60", label: "60%（省额度快响应）" },
                            { value: "0", label: "关闭自动压缩" },
                          ]}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 1. Gemini Official Antigravity (Compliant CLI) */}
                  <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55 p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                            {antigravityProvider?.name || "Gemini 官方 Antigravity"}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                            <ShieldCheck size={11} strokeWidth={2} />
                            官方合规原生 CLI
                          </span>
                        </div>
                        <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                          {antigravityProvider?.complianceNote ||
                            "通过本机官方 agy CLI 隐性托管执行，直接继承你的官方 Antigravity 账号额度与本地工具能力，绝不走反代。"}
                        </p>
                      </div>

                      <ToggleSwitch
                        checked={antigravityProvider?.enabled !== false}
                        onChange={(val) =>
                          onUpdateProvider({ providerId: "antigravity", enabled: val })
                        }
                        ariaLabel="启用官方 Antigravity"
                      />
                    </div>

                    <div className="mt-3 space-y-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                          本机隐性托管状态（无黑框自动检测与更新）
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onCheckCliEngine()}
                            className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                          >
                            <RefreshCw size={11.5} />
                            <span>刷新</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenDevices();
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                          >
                            <Cpu size={11.5} />
                            <span>官方账号与额度</span>
                          </button>
                        </div>
                      </div>

                      {nodeEngineEntries.length === 0 ? (
                        <div className="py-1.5 text-[12px] text-[var(--text-muted)]">
                          当前没有在线的执行设备（掌机或 Mac 上线后将自动检测官方 agy 状态）。
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {nodeEngineEntries.map(({ node, status }) => (
                            <div
                              key={node.nodeId}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--bg-surface-soft)]/70 px-3 py-2 text-[12px]"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                                  <span>{cleanNodeName(node.nodeName)}</span>
                                  {status?.installed ? (
                                    <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">
                                      已就绪 {status.version ? `· ${status.version}` : ""}
                                    </span>
                                  ) : (
                                    <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] text-amber-700 dark:text-amber-300">
                                      待检测
                                    </span>
                                  )}
                                </div>
                                {status?.lastOutput && (
                                  <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                                    {status.lastOutput}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={Boolean(status?.updating)}
                                onClick={() => onUpdateCliEngine(node.nodeId, "antigravity")}
                                className="inline-flex h-7 items-center gap-1 rounded-full bg-[#5E92F3] px-3 text-[11.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                              >
                                {status?.updating ? (
                                  <Loader2 size={11.5} className="animate-spin" />
                                ) : (
                                  <Download size={11.5} />
                                )}
                                <span>{status?.updating ? "静默更新中..." : "静默检查更新"}</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Global Unified Antigravity Accounts Pool (Cloud-synced across all devices) */}
                    <div className="mt-3 space-y-2.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                            全局统一账号池（云端同步全设备）
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            在此切换主号后，所有在线设备自动切到同一账号；离线设备上线后自动对齐。
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {nodes.length > 0 && onAddAccount && (
                            <button
                              type="button"
                              onClick={() => {
                                const targetNode =
                                  nodes.find((n) => n.nodeId === activeDeviceId)?.nodeId ||
                                  nodes[0]?.nodeId;
                                if (targetNode) onAddAccount(targetNode);
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
                            >
                              <Plus size={12} />
                              <span>添加账号</span>
                            </button>
                          )}
                          {onRefreshAllAccounts && (
                            <button
                              type="button"
                              disabled={agyRefreshing}
                              onClick={() => {
                                setAgyRefreshing(true);
                                onRefreshAllAccounts();
                                window.setTimeout(() => setAgyRefreshing(false), 3000);
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] px-2.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                            >
                              <RefreshCw size={11.5} className={agyRefreshing ? "animate-spin" : ""} />
                              <span>刷新额度</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {globalAgyAccounts.length === 0 ? (
                        <div className="rounded-[10px] border border-dashed border-[var(--border-subtle)] px-3 py-3 text-[12px] text-[var(--text-muted)]">
                          暂未检测到已登录的官方 agy 账号，请确认至少一台电脑在线后点击右上角「添加账号」。
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {globalAgyAccounts.map((acc) => (
                            <div
                              key={acc.email}
                              className={cn(
                                "rounded-[12px] border px-3 py-2 transition-colors",
                                acc.isGlobalCurrent
                                  ? "border-emerald-500/40 bg-emerald-500/[0.04]"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/50"
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                                      {acc.email}
                                    </span>
                                    <span className="text-[10.5px] text-[var(--text-muted)]">
                                      · {acc.coveredNodes.map((n) => n.nodeName).join(" / ")}
                                    </span>
                                  </div>

                                  {acc.quotas.length > 0 && (
                                    <div className="mt-1.5 space-y-1">
                                      {groupAgyQuotas(acc.quotas).map((row) => {
                                        if (row.allFull) {
                                          return (
                                            <div
                                              key={row.group}
                                              className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]"
                                            >
                                              <span className="w-11 shrink-0 text-[10.5px] opacity-80">
                                                {row.group}
                                              </span>
                                              <span className="inline-flex items-center gap-1">
                                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500/80" />
                                                <span>满额 100%</span>
                                              </span>
                                            </div>
                                          );
                                        }
                                        const fReset =
                                          row.fiveHour && row.fiveHour.percentage !== 100
                                            ? formatAgyResetCountdown(row.fiveHour.resetTime, agyNowMs)
                                            : null;
                                        const wReset =
                                          row.weekly && row.weekly.percentage !== 100
                                            ? formatAgyResetCountdown(row.weekly.resetTime, agyNowMs)
                                            : null;
                                        return (
                                          <div
                                            key={row.group}
                                            className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums"
                                          >
                                            <span className="w-11 shrink-0 text-[10.5px] font-medium text-[var(--text-muted)]">
                                              {row.group}
                                            </span>
                                            {row.fiveHour && (
                                              <span
                                                title={fReset ? `5h 重置时间：${fReset.exact}` : undefined}
                                                className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                                              >
                                                <span className={cn("h-1.5 w-1.5 rounded-full", agyQuotaTone(row.fiveHour.percentage))} />
                                                <span className="text-[var(--text-muted)]">5h</span>
                                                <span className="font-mono font-medium text-[var(--text-primary)]">
                                                  {row.fiveHour.percentage ?? "--"}%
                                                </span>
                                                {fReset && (
                                                  <span className="text-[10.5px] text-[var(--text-muted)]">
                                                    · {fReset.short}
                                                  </span>
                                                )}
                                              </span>
                                            )}
                                            {row.weekly && (
                                              <span
                                                title={wReset ? `周额重置时间：${wReset.exact}` : undefined}
                                                className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                                              >
                                                <span className={cn("h-1.5 w-1.5 rounded-full", agyQuotaTone(row.weekly.percentage))} />
                                                <span className="text-[var(--text-muted)]">周</span>
                                                <span className="font-mono font-medium text-[var(--text-primary)]">
                                                  {row.weekly.percentage ?? "--"}%
                                                </span>
                                                {wReset && (
                                                  <span className="text-[10.5px] text-[var(--text-muted)]">
                                                    · {wReset.short}
                                                  </span>
                                                )}
                                              </span>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {acc.missingNodes.length > 0 && onAddAccount && (
                                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                                      <span>未登录：</span>
                                      {acc.missingNodes.map((mn) => (
                                        <button
                                          key={mn.nodeId}
                                          type="button"
                                          onClick={() => onAddAccount(mn.nodeId)}
                                          className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10.5px] hover:bg-amber-500/20"
                                        >
                                          去 {mn.nodeName} 补登
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                <div className="shrink-0">
                                  {acc.isGlobalCurrent ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300">
                                      <Check size={12} strokeWidth={2.2} />
                                      <span>全局使用中</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => onSwitchGlobalAgyAccount?.(acc.email)}
                                      className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] transition-all hover:bg-[var(--bg-bubble-user)] hover:text-[var(--text-bubble-user)]"
                                    >
                                      <ArrowLeftRight size={11.5} strokeWidth={1.9} />
                                      <span>全局切换</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 2 & 3. Official API Providers */}
                  {apiProviders.map((prov) => {
                    const draftKey = keyDrafts[prov.id] ?? "";
                    const tRes = testResults[prov.id];
                    return (
                      <div
                        key={prov.id}
                        className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55 p-4"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                                {prov.name}
                              </span>
                              {prov.enabled ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                                  <CheckCircle2 size={11} />
                                  已启用
                                </span>
                              ) : (
                                <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                                  {prov.hasKey ? "已停用" : "未配置 Key"}
                                </span>
                              )}
                            </div>
                            <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                              {prov.description}
                            </p>
                          </div>

                          <ToggleSwitch
                            checked={prov.enabled}
                            disabled={!prov.hasKey}
                            onChange={(val) =>
                              onUpdateProvider({ providerId: prov.id, enabled: val })
                            }
                            ariaLabel={`启用 ${prov.name}`}
                          />
                        </div>

                        <div className="mt-3 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="relative min-w-[200px] flex-1">
                              <KeyRound
                                size={13}
                                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--text-muted)]"
                              />
                              <input
                                type="password"
                                value={draftKey}
                                onChange={(e) =>
                                  setKeyDrafts((prev) => ({
                                    ...prev,
                                    [prov.id]: e.target.value,
                                  }))
                                }
                                placeholder={
                                  prov.hasKey
                                    ? `已保存 (${prov.keyPreview})，输入新 Key 可覆盖`
                                    : `粘贴 ${prov.name} Key...`
                                }
                                className="h-8 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-3 pl-8 text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
                              />
                            </div>
                            <button
                              type="button"
                              disabled={!draftKey.trim()}
                              onClick={() => {
                                onUpdateProvider({
                                  providerId: prov.id,
                                  apiKey: draftKey.trim(),
                                  enabled: true,
                                });
                                setKeyDrafts((prev) => ({ ...prev, [prov.id]: "" }));
                              }}
                              className="inline-flex h-8 items-center rounded-[10px] bg-[#5E92F3] px-3.5 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              保存并启用
                            </button>
                            {prov.hasKey && (
                              <>
                                <button
                                  type="button"
                                  disabled={Boolean(tRes?.testing)}
                                  onClick={() => onTestProvider(prov.id)}
                                  className="inline-flex h-8 items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                                >
                                  {tRes?.testing ? (
                                    <Loader2 size={12} className="animate-spin" />
                                  ) : (
                                    <Zap size={12} />
                                  )}
                                  <span>测试连接</span>
                                </button>
                                <button
                                  type="button"
                                  title="清除已保存的 API Key"
                                  onClick={() =>
                                    onUpdateProvider({
                                      providerId: prov.id,
                                      apiKey: "__CLEAR__",
                                      enabled: false,
                                    })
                                  }
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition-colors hover:border-red-500/40 hover:text-red-500"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11.5px] text-[var(--text-muted)]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>内置模型：</span>
                              {prov.models.map((m) => (
                                <span
                                  key={m.id}
                                  className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                                >
                                  {m.label}
                                </span>
                              ))}
                            </div>
                            {prov.docsUrl && (
                              <a
                                href={prov.docsUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-0.5 text-[#5E92F3] hover:underline"
                              >
                                <span>获取官方 Key</span>
                                <ExternalLink size={11} />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* 4. Pluggable Optional CLI Engines (OpenCode / Claude Code / Codex) */}
                  <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55 p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                            可选本机 CLI 引擎插槽（解耦 · 非必装）
                          </span>
                          <span className="rounded-full bg-violet-500/12 px-2 py-0.5 text-[10.5px] font-medium text-violet-700 dark:text-violet-300">
                            按需安装
                          </span>
                        </div>
                        <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                          TalkTalk 仅作为统一外壳，不强制绑定任何 CLI。安装 <strong>OpenCode CLI</strong> 后，DeepSeek / 智谱 GLM 将自动隐性托管到本机执行（完整文件/终端/部署能力）；未安装或设备离线时自动无感降级为云端纯聊。
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onCheckCliEngine(undefined, "all")}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                      >
                        <RefreshCw size={11.5} />
                        <span>重新探测</span>
                      </button>
                    </div>

                    {nodes.length === 0 ? (
                      <div className="mt-3 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12px] text-[var(--text-muted)]">
                        当前无在线设备；设备上线后会自动探测本机可选 CLI 引擎（OpenCode / Claude Code / Codex）。
                      </div>
                    ) : (
                      <div className="mt-3 space-y-2.5">
                        {nodes.map((node) => {
                          const nodeMap = engineStatusByNode[node.nodeId] || {};
                          const optionalIds = ["opencode", "claude", "codex"];
                          return (
                            <div
                              key={node.nodeId}
                              className="space-y-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
                            >
                              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)]">
                                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                                <span>{cleanNodeName(node.nodeName)}</span>
                              </div>
                              <div className="space-y-1.5">
                                {optionalIds.map((eid) => {
                                  const st = nodeMap[eid];
                                  const label =
                                    st?.name ||
                                    (eid === "opencode"
                                      ? "OpenCode CLI"
                                      : eid === "claude"
                                        ? "Claude Code CLI"
                                        : "OpenAI Codex CLI");
                                  const cmd =
                                    st?.installCmd ||
                                    (eid === "opencode"
                                      ? "npm install -g @opencode/cli"
                                      : eid === "claude"
                                        ? "npm install -g @anthropic-ai/claude-code"
                                        : "npm install -g @openai/codex");
                                  const sg = eid === "claude" ? st?.safeguard : null;
                                  const audit = sg?.lastAudit || null;
                                  const proxyDraft = claudeProxyDrafts[node.nodeId] ?? "";
                                  return (
                                    <div
                                      key={eid}
                                      className="rounded-[10px] bg-[var(--bg-surface-soft)]/70 px-3 py-2 text-[12px]"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-[var(--text-primary)]">
                                          <span>{label}</span>
                                          {st?.installed ? (
                                            <>
                                              <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">
                                                已就绪 {st.version ? `· ${st.version}` : ""}
                                              </span>
                                              {(st.supportsLogin || eid === "codex" || eid === "claude") && (
                                                st.loggedIn ? (
                                                  <span className="rounded-full bg-sky-500/12 px-2 py-0.5 text-[10.5px] text-sky-700 dark:text-sky-300">
                                                    已登录
                                                  </span>
                                                ) : (
                                                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] text-amber-700 dark:text-amber-300">
                                                    未登录
                                                  </span>
                                                )
                                              )}
                                            </>
                                          ) : (
                                            <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                                              未安装（可选）
                                            </span>
                                          )}
                                        </div>
                                        <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                                          {st?.installed ? st.lastOutput || st.binPath : `可选安装：${cmd}`}
                                        </div>
                                      </div>
                                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                        {st?.installed &&
                                          (st.supportsLogin || eid === "codex" || eid === "claude") &&
                                          onLoginCliEngine && (
                                            <button
                                              type="button"
                                              disabled={Boolean(st?.updating)}
                                              onClick={() => onLoginCliEngine(node.nodeId, eid)}
                                              className={cn(
                                                "inline-flex h-7 items-center gap-1 rounded-full px-3 text-[11.5px] font-medium transition-colors disabled:opacity-50",
                                                st.loggedIn
                                                  ? "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                                  : "bg-emerald-600 text-white hover:opacity-90"
                                              )}
                                            >
                                              <KeyRound size={11.5} />
                                              <span>{st.loggedIn ? "切换登录" : "登录账号"}</span>
                                            </button>
                                          )}
                                        <button
                                          type="button"
                                          disabled={Boolean(st?.updating)}
                                          onClick={() => onUpdateCliEngine(node.nodeId, eid)}
                                          className={cn(
                                            "inline-flex h-7 items-center gap-1 rounded-full px-3 text-[11.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50",
                                            st?.installed ? "bg-[#5E92F3]" : "bg-violet-600"
                                          )}
                                        >
                                          {st?.updating ? (
                                            <Loader2 size={11.5} className="animate-spin" />
                                          ) : (
                                            <Download size={11.5} />
                                          )}
                                          <span>
                                            {st?.updating
                                              ? "处理中..."
                                              : st?.installed
                                                ? "静默更新"
                                                : "下载安装"}
                                          </span>
                                        </button>
                                        {st?.installed && onUninstallCliEngine && (
                                          <button
                                            type="button"
                                            disabled={Boolean(st?.updating)}
                                            onClick={() => {
                                              if (window.confirm(`确定要在「${cleanNodeName(node.nodeName)}」上卸载可选引擎 ${label} 吗？卸载后可随时重新安装。`)) {
                                                onUninstallCliEngine(node.nodeId, eid);
                                              }
                                            }}
                                            title={`卸载 ${label}`}
                                            className="inline-flex h-7 items-center gap-1 rounded-full border border-red-500/30 bg-red-500/8 px-2.5 text-[11.5px] font-medium text-red-600 transition-colors hover:bg-red-500/15 disabled:opacity-50 dark:text-red-400"
                                          >
                                            <Trash2 size={11.5} />
                                            <span>卸载</span>
                                          </button>
                                        )}
                                      </div>
                                      </div>

                                      {/* Claude 4-Gate Anti-Ban Shield Subpanel */}
                                      {eid === "claude" && onConfigureClaudeSafeguard && (
                                        <div className="mt-2.5 space-y-2 border-t border-[var(--border-subtle)]/75 pt-2.5">
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                                                <ShieldCheck size={13} className="text-emerald-500" />
                                                <span>Claude 订阅 4 道防封护盾</span>
                                              </span>
                                              {audit ? (
                                                <span
                                                  className={cn(
                                                    "rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                                                    audit.level === "green"
                                                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                                      : audit.level === "yellow"
                                                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                                        : audit.level === "orange"
                                                          ? "bg-orange-500/15 text-orange-700 dark:text-orange-300"
                                                          : "bg-red-500/15 text-red-700 dark:text-red-300"
                                                  )}
                                                >
                                                  {audit.level === "green"
                                                    ? `纯净 ISP · ${audit.country}`
                                                    : audit.level === "yellow"
                                                      ? `合规地区（机房 IP）· ${audit.country}`
                                                      : audit.level === "orange"
                                                        ? `跨国跳 IP 已拦截 (${sg?.lockedCountry} → ${audit.country})`
                                                        : `危险出口已熔断${audit.country ? ` · ${audit.country}` : ""}`}
                                                </span>
                                              ) : (
                                                <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                                                  待体检
                                                </span>
                                              )}
                                              {sg?.lockedCountry && (
                                                <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
                                                  已锁地区: {sg.lockedCountry}
                                                </span>
                                              )}
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                              {sg?.lockedCountry && (
                                                <button
                                                  type="button"
                                                  disabled={Boolean(st?.updating)}
                                                  onClick={() =>
                                                    onConfigureClaudeSafeguard({
                                                      nodeId: node.nodeId,
                                                      resetRegionLock: true,
                                                    })
                                                  }
                                                  className="inline-flex h-6 items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50"
                                                >
                                                  重置地区锁
                                                </button>
                                              )}
                                              <button
                                                type="button"
                                                disabled={Boolean(st?.updating)}
                                                onClick={() =>
                                                  onConfigureClaudeSafeguard({
                                                    nodeId: node.nodeId,
                                                  })
                                                }
                                                className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50"
                                              >
                                                <Zap size={10.5} />
                                                <span>防封体检</span>
                                              </button>
                                            </div>
                                          </div>

                                          {audit?.summary && (
                                            <div
                                              className={cn(
                                                "rounded-[8px] px-2.5 py-1.5 text-[11px] leading-relaxed",
                                                audit.allowed
                                                  ? "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                                                  : "border border-red-500/30 bg-red-500/8 text-red-600 dark:text-red-300"
                                              )}
                                            >
                                              {audit.summary}
                                            </div>
                                          )}

                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <input
                                              type="text"
                                              value={proxyDraft}
                                              onChange={(e) =>
                                                setClaudeProxyDrafts((prev) => ({
                                                  ...prev,
                                                  [node.nodeId]: e.target.value,
                                                }))
                                              }
                                              placeholder={
                                                sg?.hasDedicatedProxy
                                                  ? `已锁定专属代理 (${sg.dedicatedProxyPreview})，输入新地址可覆盖`
                                                  : "可选：绑定 Claude 专属固定静态住宅代理 (如 http://user:pass@ip:port 或 http://127.0.0.1:7897)"
                                              }
                                              className="h-7 min-w-[210px] flex-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
                                            />
                                            <button
                                              type="button"
                                              disabled={!proxyDraft.trim() || Boolean(st?.updating)}
                                              onClick={() => {
                                                onConfigureClaudeSafeguard({
                                                  nodeId: node.nodeId,
                                                  dedicatedProxy: proxyDraft.trim(),
                                                });
                                                setClaudeProxyDrafts((prev) => ({
                                                  ...prev,
                                                  [node.nodeId]: "",
                                                }));
                                              }}
                                              className="inline-flex h-7 items-center rounded-[8px] bg-[#5E92F3] px-2.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-45"
                                            >
                                              锁定代理并体检
                                            </button>
                                            {!sg?.hasDedicatedProxy && audit?.detectedLocalProxy && (
                                              <button
                                                type="button"
                                                disabled={Boolean(st?.updating)}
                                                onClick={() =>
                                                  onConfigureClaudeSafeguard({
                                                    nodeId: node.nodeId,
                                                    dedicatedProxy: audit.detectedLocalProxy,
                                                  })
                                                }
                                                className="inline-flex h-7 items-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                              >
                                                一键绑本机 {audit.detectedLocalProxy.replace(/^https?:\/\//, "")}
                                              </button>
                                            )}
                                            {sg?.hasDedicatedProxy && (
                                              <button
                                                type="button"
                                                disabled={Boolean(st?.updating)}
                                                onClick={() =>
                                                  onConfigureClaudeSafeguard({
                                                    nodeId: node.nodeId,
                                                    dedicatedProxy: "__CLEAR__",
                                                  })
                                                }
                                                className="inline-flex h-7 items-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-muted)] hover:border-red-500/40 hover:text-red-500"
                                              >
                                                解除绑定
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* 7. 浏览器 */}
              {section === "browser" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      浏览器
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      配置 TalkTalk 右侧内置浏览器与智能体网页操控偏好。
                    </p>
                  </div>

                  <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          默认在右侧内置浏览器打开链接
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          点击对话中的网页链接时优先在右侧分屏打开（关闭则直接调用系统浏览器）。
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={prefs.openLinksInBuiltin}
                        onChange={(val) => onUpdatePrefs({ openLinksInBuiltin: val })}
                        ariaLabel="默认在右侧内置浏览器打开链接"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          允许助理操控右侧浏览器
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          允许智能体通过本机 3108 桥接阅读当前网页、点击元素与截图分析。
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={prefs.allowAgentBrowserControl}
                        onChange={(val) => onUpdatePrefs({ allowAgentBrowserControl: val })}
                        ariaLabel="允许助理操控右侧浏览器"
                      />
                    </div>

                    <div className="space-y-2 px-4 py-3.5">
                      <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                        内置浏览器默认主页
                      </div>
                      <input
                        type="text"
                        value={prefs.browserDefaultHome}
                        onChange={(e) => onUpdatePrefs({ browserDefaultHome: e.target.value })}
                        placeholder="https://github.com/saber200/TalkTalk"
                        className="h-9 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
                      />
                    </div>
                  </div>
                </>
              )}

              {/* 8. 一键语音（iPhone 操作按钮傻瓜配置） */}
              {section === "voice" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      iPhone 操作按钮 · 一键语音
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      按下手机侧面操作按钮直接说话，松口即答并自动同步回聊天记录，彻底告别误触发和繁琐打开步骤。
                    </p>
                  </div>

                  {/* Step 1 & 2: Pick Assistant + Copy Link */}
                  <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          第 1 步 · 默认接听助理
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          按操作按钮说话时，默认由哪位助理的当前主会话接听并同步记录。
                        </div>
                      </div>
                      <SettingSelect
                        value={voiceCfg?.botId || "edith"}
                        options={
                          (voiceCfg?.bots?.length ? voiceCfg.bots : [{ id: "edith", name: "伊迪丝" }]).map(
                            (b) => ({ value: b.id, label: b.name })
                          )
                        }
                        onChange={(val) => updateVoiceConfig({ botId: val })}
                        minWidthClass="min-w-[126px]"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          目标执行设备
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          指定由家里掌机还是公司 Mac 接听语音指令，选「自动」则优先分配给在线设备。
                        </div>
                      </div>
                      <SettingSelect
                        value={voiceCfg?.nodeId || ""}
                        options={[
                          { value: "", label: "自动（优先在线）" },
                          ...(voiceCfg?.devices?.length
                            ? voiceCfg.devices
                            : nodes.map((n) => ({
                                nodeId: n.nodeId,
                                nodeName: n.nodeName,
                                online: true,
                              }))
                          ).map((d) => ({
                            value: d.nodeId,
                            label: `${cleanNodeName(d.nodeName)}${d.online ? "" : "（离线）"}`,
                          })),
                        ]}
                        onChange={(val) => updateVoiceConfig({ nodeId: val })}
                        minWidthClass="min-w-[152px]"
                      />
                    </div>

                    <div className="space-y-2.5 px-4 py-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                            第 2 步 · 复制你的专属语音链接
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            链接已内置安全口令，无需填密码或 Token，直接粘贴到 iPhone 快捷指令即可。
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={voiceLoading}
                          onClick={() => updateVoiceConfig({ resetToken: true })}
                          className="shrink-0 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-45"
                        >
                          重置链接
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={voiceLoading && !shortcutVoiceUrl ? "正在生成专属链接..." : shortcutVoiceUrl}
                          className="h-9 min-w-0 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 font-mono text-[12px] text-[var(--text-secondary)] outline-none"
                        />
                        <button
                          type="button"
                          disabled={!shortcutVoiceUrl}
                          onClick={async () => {
                            const ok = await copyTextToClipboard(shortcutVoiceUrl);
                            if (ok) {
                              setVoiceCopied(true);
                              onToast("已复制专属语音链接", "success");
                              setTimeout(() => setVoiceCopied(false), 1800);
                            }
                          }}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--bg-bubble-user)] px-3.5 text-[12.5px] font-medium text-[var(--text-bubble-user)] transition-opacity hover:opacity-90 disabled:opacity-45"
                        >
                          {voiceCopied ? <Check size={14} /> : <Copy size={14} />}
                          <span>{voiceCopied ? "已复制" : "复制链接"}</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          disabled={!shortcutVoiceUrl || voiceTesting}
                          onClick={handleTestShortcutVoice}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                        >
                          {voiceTesting ? (
                            <Loader2 size={13} className="animate-spin text-violet-500" />
                          ) : (
                            <Mic size={13} className="text-violet-500" />
                          )}
                          <span>{voiceTesting ? "正在测试联通..." : "点此先测试通不通"}</span>
                        </button>
                        {voiceTestReply && (
                          <span className="text-[12px] text-emerald-600 dark:text-emerald-400">
                            回复：{voiceTestReply}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Step 3: One-Click Signed iCloud Shortcut Installer */}
                  <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55 px-4 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          第 3 步 · 一键安装官方快捷指令（无需手建）
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          已通过苹果官方签名，点击直接导入，弹窗时把第 2 步复制的专属链接贴进去即可。
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <a
                        href="https://www.icloud.com/shortcuts/730a185d61a34dfab5c4ef463e110cd0"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-violet-600 px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-violet-700"
                      >
                        <Download size={14} strokeWidth={2} />
                        <span>一键安装 TalkTalk 语音快捷指令</span>
                        <ExternalLink size={12.5} strokeWidth={2} className="opacity-80" />
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await copyTextToClipboard(
                            "https://www.icloud.com/shortcuts/730a185d61a34dfab5c4ef463e110cd0"
                          );
                          if (ok) onToast("已复制 iCloud 快捷指令安装链接，可发到 iPhone 打开", "success");
                        }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Copy size={13} />
                        <span>复制安装链接</span>
                      </button>
                    </div>

                    <ol className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)]/70 pt-3 text-[12px] leading-relaxed text-[var(--text-muted)]">
                      <li>
                        <span className="font-medium text-[var(--text-primary)]">1. </span>
                        先在上方第 2 步点「复制链接」备好你的专属语音链接。
                      </li>
                      <li>
                        <span className="font-medium text-[var(--text-primary)]">2. </span>
                        用 iPhone 点上方蓝色按钮（或把安装链接发到手机点开）→ 点「获取快捷指令」→ 弹窗时直接粘贴专属链接点「添加」。
                      </li>
                      <li>
                        <span className="font-medium text-[var(--text-primary)]">3. </span>
                        去 iPhone <code className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-primary)]">设置 → 操作按钮 → 快捷指令</code> 选中它，以后熄屏长按就能直接说话！
                      </li>
                    </ol>
                  </div>
                </>
              )}

              {/* 9. 已归档会话 */}
              {section === "archived" && (
                <>
                  <div>
                    <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      已归档会话
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      集中管理已归档的历史会话，可随时点击查看、恢复到工作区或彻底删除。
                    </p>
                  </div>

                  {archivedSessions.length > 0 && (
                    <div className="relative">
                      <Search
                        size={14}
                        strokeWidth={1.85}
                        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--text-muted)]"
                      />
                      <input
                        type="text"
                        value={archivedQuery}
                        onChange={(e) => setArchivedQuery(e.target.value)}
                        placeholder={`搜索 ${archivedSessions.length} 条已归档会话（标题、项目或设备）…`}
                        className="h-9 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55 pr-8 pl-8.5 text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)]"
                      />
                      {archivedQuery && (
                        <button
                          type="button"
                          onClick={() => setArchivedQuery("")}
                          aria-label="清空搜索"
                          className="absolute top-1/2 right-2.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  )}

                  {archivedSessions.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/45 px-6 py-12 text-center">
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--bg-surface-hover)] text-[var(--text-muted)]">
                        <Archive size={18} strokeWidth={1.75} />
                      </div>
                      <div className="mt-3 text-[13.5px] font-medium text-[var(--text-primary)]">
                        暂无已归档会话
                      </div>
                      <div className="mt-1 text-[12px] text-[var(--text-muted)]">
                        在左侧会话列表中归档的会话会收纳到这里。
                      </div>
                    </div>
                  ) : filteredArchivedSessions.length === 0 ? (
                    <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/45 px-6 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                      未找到匹配「{archivedQuery}」的已归档会话
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                      {filteredArchivedSessions.map((s) => {
                        const isActive = s.id === activeSessionId;
                        const deviceLabel = s.nodeId
                          ? nodeNameById.get(s.nodeId) || s.nodeId
                          : null;
                        return (
                          <div
                            key={s.id}
                            onClick={() => {
                              onSelectSession(s.id);
                              onClose();
                            }}
                            className={cn(
                              "group flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors first:rounded-t-[14px] last:rounded-b-[14px]",
                              isActive
                                ? "bg-[var(--bg-surface-hover)]/85"
                                : "hover:bg-[var(--bg-surface-hover)]/60"
                            )}
                          >
                            <Archive
                              size={15}
                              strokeWidth={1.75}
                              className="shrink-0 text-[var(--text-muted)]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                                {s.title || "未命名会话"}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--text-muted)]">
                                <span>{formatShortDate(s.updatedAt)}</span>
                                {s.project && (
                                  <span className="inline-flex items-center gap-1 truncate">
                                    <span>·</span>
                                    <Folder size={11} className="shrink-0" />
                                    <span className="truncate">{s.project}</span>
                                  </span>
                                )}
                                {deviceLabel && (
                                  <span className="inline-flex items-center gap-1 truncate">
                                    <span>·</span>
                                    <Monitor size={11} className="shrink-0" />
                                    <span className="truncate">{deviceLabel}</span>
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                title="恢复取消归档"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRestoreSession(s);
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-600 dark:hover:text-emerald-400"
                              >
                                <ArchiveRestore size={12.5} strokeWidth={1.8} />
                                <span>恢复</span>
                              </button>
                              <button
                                type="button"
                                title="彻底删除"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteSession(s);
                                }}
                                className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                              >
                                <Trash2 size={13} strokeWidth={1.75} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* 9. 项目级覆盖 */}
              {selectedProjectName && (
                <>
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-muted)]">
                      <Folder size={12.5} />
                      <span>项目级设置覆盖</span>
                    </div>
                    <h2 className="mt-1 text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                      {selectedProjectName}
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                      针对此项目独立覆盖全局权限与默认模型，优先级高于全局设置。
                    </p>
                  </div>

                  <div className="divide-y divide-[var(--border-subtle)] rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/55">
                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          项目权限预设
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          覆盖全局权限预设，仅对当前项目生效。
                        </div>
                      </div>
                      <SettingSelect<"inherit" | PermissionPreset>
                        value={selectedProjectOverride.permissionPreset || "inherit"}
                        onChange={(val) =>
                          updateProjectOverride(selectedProjectName, {
                            permissionPreset: val,
                          })
                        }
                        options={[
                          { value: "inherit", label: "跟随全局" },
                          { value: "fast", label: "极速" },
                          { value: "balanced", label: "平衡" },
                          { value: "strict", label: "严格" },
                        ]}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                          项目默认模型
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          在此项目新建会话时优先选用的模型。
                        </div>
                      </div>
                      <SettingSelect<string>
                        value={selectedProjectOverride.defaultModel || ""}
                        minWidthClass="min-w-[190px] max-w-[230px]"
                        onChange={(val) =>
                          updateProjectOverride(selectedProjectName, {
                            defaultModel: val,
                          })
                        }
                        options={[
                          { value: "", label: "跟随全局模型" },
                          ...models.map((m) => ({ value: m.id, label: m.label })),
                        ]}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
