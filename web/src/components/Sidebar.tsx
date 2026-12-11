import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Archive,
  ArchiveRestore,
  Blocks,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Cpu,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Forward,
  Laptop,
  LogOut,
  MessageSquare,
  Moon,
  Network,
  PanelLeftClose,
  Pencil,
  Plus,
  History,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  User,
  X,
} from "lucide-react";
import { AvatarOrb, getAccentSoftBg } from "@/components/AvatarOrb";
import { Popover } from "@/components/ui/Popover";
import { cn, formatShortDate } from "@/lib/utils";
import type {
  BotInfo,
  DeviceInfo,
  MainViewMode,
  PendingPairing,
  ProjectInfo,
  RunnerNode,
  SessionInfo,
  SidebarTab,
  ThemeMode,
  UserInfo,
} from "@/types";

export interface DeviceGroupOption {
  nodeId: string;
  name: string;
  online: boolean;
  busy: boolean;
}

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  desktopCollapsed: boolean;
  onToggleDesktopCollapse: () => void;
  desktopWidth: number;
  onChangeDesktopWidth: (width: number) => void;
  connected: boolean;
  user: UserInfo | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  sidebarTab: SidebarTab;
  onSwitchTab: (tab: SidebarTab) => void;
  workspaceSessions: SessionInfo[];
  bots: BotInfo[];
  sessions: SessionInfo[];
  projectsByNode: Record<string, ProjectInfo[]>;
  deviceGroups: DeviceGroupOption[];
  activeDeviceId: string;
  onSelectDevice: (nodeId: string) => void;
  activeSessionId: string;
  activeSession: SessionInfo | null;
  nodes: RunnerNode[];
  devices: DeviceInfo[];
  pendingPairings: PendingPairing[];
  onSelectSession: (id: string) => void;
  onSelectAssistant: (botId: string, nodeId: string | null) => void;
  onCreateWorkspaceSession: (nodeId?: string | null, project?: string | null, projectPath?: string | null) => void;
  onOpenAddProject: (nodeId: string) => void;
  onDeleteProject?: (nodeId: string, projectName: string) => void;
  onRefreshProjects: (nodeId: string) => void;
  onSyncIdeConversations: (nodeId?: string | null) => void;
  onOpenMoveSession: (sess: SessionInfo) => void;
  onRenameSession: (sess: SessionInfo) => void;
  onHandoffSession?: (sess: SessionInfo) => void;
  onArchiveSession: (sess: SessionInfo, archived: boolean) => void;
  onDeleteSession: (sess: SessionInfo) => void;
  mainView: MainViewMode;
  onOpenMemoryNetwork: () => void;
  onOpenPlugins: () => void;
  enabledPluginCount: number;
  totalPluginCount: number;
  onOpenDevices: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}

const DEFAULT_PROJECT_KEY = "__default__";

export function Sidebar({
  open,
  onClose,
  desktopCollapsed,
  onToggleDesktopCollapse,
  desktopWidth,
  onChangeDesktopWidth,
  connected,
  user,
  theme,
  onToggleTheme,
  sidebarTab,
  onSwitchTab,
  workspaceSessions,
  bots,
  sessions,
  projectsByNode,
  deviceGroups,
  activeDeviceId,
  onSelectDevice,
  activeSessionId,
  activeSession,
  nodes,
  pendingPairings,
  onSelectSession,
  onSelectAssistant,
  onCreateWorkspaceSession,
  onOpenAddProject,
  onDeleteProject,
  onRefreshProjects,
  onSyncIdeConversations,
  onOpenMoveSession,
  onRenameSession,
  onHandoffSession,
  onArchiveSession,
  onDeleteSession,
  mainView,
  onOpenMemoryNetwork,
  onOpenPlugins,
  enabledPluginCount,
  totalPluginCount,
  onOpenDevices,
  onOpenSettings,
  onLogout,
}: SidebarProps) {
  const [resizing, setResizing] = useState(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(desktopWidth);

  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [archivedExpanded, setArchivedExpanded] = useState(false);

  const archivedSessions = useMemo(
    () =>
      sessions
        .filter((s) => Boolean(s.archived))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    [sessions]
  );

  useEffect(() => {
    if (!resizing) return;

    const handleMove = (e: MouseEvent) => {
      const delta = e.clientX - startXRef.current;
      const raw = startWidthRef.current + delta;
      if (raw < 140) {
        setResizing(false);
        onToggleDesktopCollapse();
        return;
      }
      const clamped = Math.min(440, Math.max(216, Math.round(raw)));
      onChangeDesktopWidth(clamped);
    };

    const handleUp = () => setResizing(false);

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);

    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [resizing, onChangeDesktopWidth, onToggleDesktopCollapse]);

  const getBot = (id?: string | null) => bots.find((b) => b.id === id) || null;

  const toggleProject = (key: string) =>
    setCollapsedProjects((prev) => ({ ...prev, [key]: !prev[key] }));

  const currentDevice = useMemo(
    () =>
      deviceGroups.find((d) => d.nodeId === activeDeviceId) ||
      deviceGroups.find((d) => d.online) ||
      deviceGroups[0] ||
      null,
    [deviceGroups, activeDeviceId]
  );

  // Build Project -> Sessions tree strictly for the currently selected device
  const currentDeviceWorkspace = useMemo(() => {
    if (!currentDevice) {
      return {
        nodeId: null as string | null,
        activeProjects: [] as Array<{
          key: string;
          name: string;
          projectValue: string | null;
          path?: string;
          manual?: boolean;
          sessions: SessionInfo[];
        }>,
        archived: [] as SessionInfo[],
      };
    }

    const fallbackNodeId = deviceGroups[0]?.nodeId || null;
    const devSessions = workspaceSessions.filter(
      (s) => (s.nodeId || fallbackNodeId) === currentDevice.nodeId
    );
    const registeredProjects = projectsByNode[currentDevice.nodeId] || [];
    const projPathMap = new Map<string, string>();
    const manualProjectSet = new Set<string>();
    for (const p of registeredProjects) {
      if (p.path) projPathMap.set(p.name, p.path);
      if (p.manual) manualProjectSet.add(p.name);
    }

    const byProject = new Map<string, SessionInfo[]>();
    for (const s of devSessions) {
      const pKey = s.project || DEFAULT_PROJECT_KEY;
      if (!byProject.has(pKey)) byProject.set(pKey, []);
      byProject.get(pKey)!.push(s);
    }

    const activeProjects: Array<{
      key: string;
      name: string;
      projectValue: string | null;
      path?: string;
      manual?: boolean;
      sessions: SessionInfo[];
    }> = [];

    const namedEntries = Array.from(byProject.entries())
      .filter(([k]) => k !== DEFAULT_PROJECT_KEY)
      .sort((a, b) => (b[1][0]?.updatedAt || 0) - (a[1][0]?.updatedAt || 0));

    const includedNames = new Set<string>();
    for (const [pName, list] of namedEntries) {
      includedNames.add(pName);
      activeProjects.push({
        key: `${currentDevice.nodeId}::${pName}`,
        name: pName,
        projectValue: pName,
        path: list[0]?.projectPath || projPathMap.get(pName),
        manual: manualProjectSet.has(pName),
        sessions: list,
      });
    }

    // Always retain manually added projects even when they currently have 0 active sessions
    for (const p of registeredProjects) {
      if (!p.manual || !p.name || includedNames.has(p.name)) continue;
      includedNames.add(p.name);
      activeProjects.push({
        key: `${currentDevice.nodeId}::${p.name}`,
        name: p.name,
        projectValue: p.name,
        path: p.path || undefined,
        manual: true,
        sessions: [],
      });
    }

    const defaultList = byProject.get(DEFAULT_PROJECT_KEY);
    if (defaultList && defaultList.length > 0) {
      activeProjects.push({
        key: `${currentDevice.nodeId}::${DEFAULT_PROJECT_KEY}`,
        name: "默认工作区",
        projectValue: null,
        manual: false,
        sessions: defaultList,
      });
    }

    const archived = archivedSessions.filter(
      (s) => (s.nodeId || fallbackNodeId) === currentDevice.nodeId
    );

    return {
      nodeId: currentDevice.nodeId,
      activeProjects,
      archived,
    };
  }, [currentDevice, deviceGroups, workspaceSessions, archivedSessions, projectsByNode]);

  const countAssistantSessions = (botId: string, nodeId: string | null) =>
    sessions.filter(
      (s) => s.kind === "assistant" && s.botId === botId && (s.nodeId || null) === nodeId
    ).length;

  const onlineCount = nodes.length;
  const busyCount = nodes.filter((n) => n.busy).length;

  const defaultNewNodeId = currentDevice?.nodeId || null;

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[2px] md:hidden"
          onClick={onClose}
        />
      )}

      <aside
        style={{
          ["--sidebar-w" as string]: `${desktopCollapsed ? 0 : desktopWidth}px`,
        }}
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[280px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] md:relative md:w-[var(--sidebar-w)] md:translate-x-0",
          !resizing && "transition-all duration-250 ease-out",
          open ? "translate-x-0" : "-translate-x-full",
          desktopCollapsed && "md:overflow-hidden md:border-r-0 md:opacity-0"
        )}
      >
        {/* Top Brand + Workspace Device Switcher (Notion/Linear style) */}
        <div className="flex items-center justify-between gap-1.5 px-3 pt-4 pb-3">
          <Popover
            side="bottom"
            align="left"
            className="w-[236px]"
            trigger={(isOpen) => (
              <button
                type="button"
                title="点击切换当前执行设备"
                className={cn(
                  "flex min-w-0 max-w-[205px] items-center gap-2.5 rounded-[14px] px-2 py-1.5 text-left transition-colors",
                  isOpen
                    ? "bg-[var(--bg-surface-hover)]"
                    : "hover:bg-[var(--bg-surface-hover)]/80"
                )}
              >
                <AvatarOrb botId="edith" size="sm" online={connected} />
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
                      {currentDevice ? currentDevice.name : "TalkTalk"}
                    </span>
                    {currentDevice && (
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          currentDevice.online
                            ? currentDevice.busy
                              ? "bg-amber-500"
                              : "bg-emerald-500"
                            : "bg-stone-400"
                        )}
                      />
                    )}
                  </div>
                  <div className="truncate text-[11px] text-[var(--text-muted)]">
                    TalkTalk · {connected ? "云端已同步" : "正在重连..."}
                  </div>
                </div>
                <ChevronsUpDown
                  size={13.5}
                  strokeWidth={1.85}
                  className="shrink-0 text-[var(--text-muted)]"
                />
              </button>
            )}
          >
            {(close) => (
              <div className="space-y-0.5">
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                  切换当前设备 ({deviceGroups.length})
                </div>
                {deviceGroups.length === 0 ? (
                  <div className="px-2.5 py-3 text-center text-[12px] text-[var(--text-muted)]">
                    暂无已接入设备
                  </div>
                ) : (
                  deviceGroups.map((dev) => {
                    const isSelected = currentDevice?.nodeId === dev.nodeId;
                    return (
                      <button
                        key={dev.nodeId}
                        type="button"
                        onClick={() => {
                          if (!isSelected) onSelectDevice(dev.nodeId);
                          close();
                        }}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left text-[13px] transition-colors",
                          isSelected
                            ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)] hover:text-[var(--text-primary)]"
                        )}
                      >
                        <div className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)]">
                          <Laptop size={13} strokeWidth={1.8} />
                          <span
                            className={cn(
                              "absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)]",
                              dev.online
                                ? dev.busy
                                  ? "bg-amber-500"
                                  : "bg-emerald-500"
                                : "bg-stone-400"
                            )}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate leading-tight">{dev.name}</div>
                          <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                            {dev.online ? (dev.busy ? "执行中" : "在线待命") : "已离线"}
                          </div>
                        </div>
                        {isSelected && (
                          <Check size={14} strokeWidth={2.2} className="shrink-0 text-emerald-500" />
                        )}
                      </button>
                    );
                  })
                )}
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onOpenDevices();
                  }}
                  className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[12px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-soft)] hover:text-[var(--text-primary)]"
                >
                  <Cpu size={12.5} strokeWidth={1.8} />
                  <span>设备配对与账号额度管理…</span>
                </button>
              </div>
            )}
          </Popover>

          <button
            type="button"
            onClick={onToggleDesktopCollapse}
            title="收起侧边栏 (⌘B)"
            aria-label="收起侧边栏"
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:flex"
          >
            <PanelLeftClose size={16} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭侧栏"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] md:hidden"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* Segmented Control: 会话 / 助理 (with spring sliding pill) */}
        <div className="px-3.5 pb-3">
          <div className="relative grid grid-cols-2 rounded-[14px] bg-[var(--bg-surface-hover)] p-1">
            <span
              aria-hidden
              className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-[10px] bg-[var(--bg-surface)] shadow-xs"
              style={{
                transform: sidebarTab === "assistants" ? "translateX(100%)" : "translateX(0%)",
                transition: "transform 340ms cubic-bezier(0.34, 1.32, 0.64, 1)",
              }}
            />
            <button
              type="button"
              onClick={() => onSwitchTab("sessions")}
              className={cn(
                "relative z-10 flex items-center justify-center gap-1.5 rounded-[10px] py-1.5 text-[13px] font-medium transition-colors duration-200",
                sidebarTab === "sessions"
                  ? "text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              )}
            >
              <MessageSquare size={13.5} strokeWidth={1.8} />
              <span>会话</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchTab("assistants")}
              className={cn(
                "relative z-10 flex items-center justify-center gap-1.5 rounded-[10px] py-1.5 text-[13px] font-medium transition-colors duration-200",
                sidebarTab === "assistants"
                  ? "text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              )}
            >
              <Sparkles size={13.5} strokeWidth={1.8} />
              <span>助理</span>
            </button>
          </div>
        </div>

        {/* Main Tree Area */}
        <div className="flex-1 overflow-y-auto px-3 pb-3">
          {sidebarTab === "sessions" ? (
            <div key="tab-sessions" className="space-y-3 animate-fade-up">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onCreateWorkspaceSession(defaultNewNodeId, null, null)}
                  title="新建无项目会话（默认工作区）"
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[13.5px] font-medium text-[var(--text-primary)] transition-all hover:border-[var(--border-strong)] hover:shadow-xs active:scale-[0.99]"
                >
                  <Plus size={15} strokeWidth={2} />
                  <span>新建会话</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSyncIdeConversations(currentDevice?.nodeId || null)}
                  title={
                    currentDevice
                      ? `同步「${currentDevice.name}」未归档的 Antigravity 桌面对话`
                      : "同步在线设备未归档的 Antigravity 桌面对话"
                  }
                  className="flex shrink-0 items-center justify-center gap-1.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12.5px] font-medium text-[var(--text-secondary)] transition-all hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] hover:shadow-xs active:scale-[0.99]"
                >
                  <History size={14} strokeWidth={1.9} />
                  <span>同步桌面</span>
                </button>
              </div>

              {/* Project quick actions for current device */}
              {currentDevice && (
                <div className="flex items-center justify-between px-1 pt-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                  <span className="truncate">项目与会话</span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      title={`在「${currentDevice.name}」下添加项目`}
                      onClick={() => onOpenAddProject(currentDevice.nodeId)}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <FolderPlus size={12.5} strokeWidth={1.8} />
                    </button>
                    {currentDevice.online && (
                      <button
                        type="button"
                        title={`重新扫描「${currentDevice.name}」项目目录`}
                        onClick={() => onRefreshProjects(currentDevice.nodeId)}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        <RefreshCw size={12} strokeWidth={1.8} />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Direct Project -> Sessions list (no redundant Device nesting layer!) */}
              {!currentDevice ? (
                <div className="px-2.5 py-6 text-center text-[12px] text-[var(--text-muted)]">
                  暂无在线设备，请点击下方设备栏接入
                </div>
              ) : (
                <div className="space-y-1">
                  {currentDeviceWorkspace.activeProjects.length === 0 && (
                      <div className="px-2.5 py-4 text-center text-[12px] text-[var(--text-muted)]">
                        当前设备暂无会话，点上方「新建会话」开始
                      </div>
                    )}

                  {currentDeviceWorkspace.activeProjects.map((proj) => {
                    const isProjCollapsed = Boolean(collapsedProjects[proj.key]);
                    const isDraftInProject = Boolean(
                      !activeSessionId &&
                        activeSession &&
                        activeSession.kind === "workspace" &&
                        (activeSession.project || null) === proj.projectValue &&
                        (activeSession.nodeId || currentDevice.nodeId) === currentDevice.nodeId
                    );
                    return (
                      <div key={proj.key} className="space-y-0.5">
                        <div
                          className={cn(
                            "group/proj flex items-center gap-1.5 rounded-[10px] px-2 py-1 text-[12px] transition-colors",
                            isDraftInProject
                              ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60"
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => toggleProject(proj.key)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                          >
                            {isProjCollapsed ? (
                              <Folder size={13} strokeWidth={1.75} className="shrink-0 text-[var(--text-muted)]" />
                            ) : (
                              <FolderOpen size={13} strokeWidth={1.75} className="shrink-0 text-[var(--text-muted)]" />
                            )}
                            <span className="truncate font-medium">{proj.name}</span>
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {proj.sessions.length}
                            </span>
                          </button>
                          <button
                            type="button"
                            title={`在「${proj.name}」下新建会话`}
                            onClick={() => {
                              onCreateWorkspaceSession(
                                currentDevice.nodeId,
                                proj.projectValue,
                                proj.path || null
                              );
                              onClose();
                            }}
                            className={cn(
                              "flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]",
                              proj.sessions.length === 0
                                ? "opacity-70 group-hover/proj:opacity-100"
                                : "opacity-0 group-hover/proj:opacity-100"
                            )}
                          >
                            <Plus size={12} strokeWidth={2} />
                          </button>
                          {proj.manual && proj.projectValue && onDeleteProject && (
                            <button
                              type="button"
                              title={`移除项目「${proj.name}」（不会删除已有会话）`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteProject(currentDevice.nodeId, proj.projectValue!);
                              }}
                              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-red-500/10 hover:text-red-500 group-hover/proj:opacity-100"
                            >
                              <X size={11.5} strokeWidth={2} />
                            </button>
                          )}
                        </div>

                        {/* Sessions under Project */}
                        {!isProjCollapsed && (
                                <div className="space-y-0.5 pl-2">
                                  {proj.sessions.length === 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onCreateWorkspaceSession(
                                          currentDevice.nodeId,
                                          proj.projectValue,
                                          proj.path || null
                                        );
                                        onClose();
                                      }}
                                      className="flex w-full items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)]/75 hover:text-[var(--text-secondary)]"
                                    >
                                      <Plus size={11.5} strokeWidth={2} className="shrink-0" />
                                      <span className="truncate">
                                        {isDraftInProject ? "新对话草稿（发消息后保存）" : "暂无会话，点击新建"}
                                      </span>
                                    </button>
                                  )}
                                  {proj.sessions.map((s) => {
                                    const invokedBot = s.invokeBotId ? getBot(s.invokeBotId) : null;
                                    const isActive = s.id === activeSessionId;
                                    return (
                                      <div
                                        key={s.id}
                                        onClick={() => {
                                          onSelectSession(s.id);
                                          onClose();
                                        }}
                                        className={cn(
                                          "group relative flex cursor-pointer items-center gap-2 rounded-[12px] px-2.5 py-2 transition-all",
                                          isActive
                                            ? "bg-[var(--bg-surface)] shadow-xs ring-1 ring-[var(--border-subtle)]"
                                            : "hover:bg-[var(--bg-surface-hover)]/75"
                                        )}
                                      >
                                        <AvatarOrb
                                          botId={invokedBot?.id || "workspace"}
                                          size="xs"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <div
                                            className={cn(
                                              "truncate text-[13px]",
                                              isActive
                                                ? "font-medium text-[var(--text-primary)]"
                                                : "text-[var(--text-secondary)]"
                                            )}
                                          >
                                            {s.title}
                                          </div>
                                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                                            {invokedBot && (
                                              <span
                                                className={cn(
                                                  "inline-flex items-center rounded-full border px-1.5 py-0 text-[10px] leading-4",
                                                  getAccentSoftBg(invokedBot.id)
                                                )}
                                              >
                                                {invokedBot.name}
                                              </span>
                                            )}
                                            <span>{formatShortDate(s.updatedAt)}</span>
                                          </div>
                                        </div>

                                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                                          {onHandoffSession && (
                                            <button
                                              type="button"
                                              title="压缩并发送给指定助理"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                onHandoffSession(s);
                                              }}
                                              className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-violet-600 dark:hover:text-violet-400"
                                            >
                                              <Forward size={12} strokeWidth={1.85} />
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            title="移动到其他设备/项目"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onOpenMoveSession(s);
                                            }}
                                            className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                                          >
                                            <FolderInput size={12} strokeWidth={1.75} />
                                          </button>
                                          <button
                                            type="button"
                                            title="重命名"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onRenameSession(s);
                                            }}
                                            className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                                          >
                                            <Pencil size={12} strokeWidth={1.75} />
                                          </button>
                                          <button
                                            type="button"
                                            title="归档（隐藏并保留历史）"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onArchiveSession(s, true);
                                            }}
                                            className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                                          >
                                            <Archive size={12} strokeWidth={1.75} />
                                          </button>
                                          <button
                                            type="button"
                                            title="删除"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onDeleteSession(s);
                                            }}
                                            className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                                          >
                                            <Trash2 size={12} strokeWidth={1.75} />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                </div>
              )}

              {/* Archived Sessions Collapsible Section (for current device) */}
              {currentDeviceWorkspace.archived.length > 0 && (
                <div className="border-t border-[var(--border-subtle)]/70 pt-2.5">
                  <button
                    type="button"
                    onClick={() => setArchivedExpanded((v) => !v)}
                    className="flex w-full items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-[12px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                  >
                    {archivedExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <Archive size={12.5} strokeWidth={1.75} className="shrink-0" />
                    <span className="truncate">已归档会话</span>
                    <span className="ml-auto rounded-full bg-[var(--bg-surface-soft)] px-1.5 py-0 text-[10.5px]">
                      {currentDeviceWorkspace.archived.length}
                    </span>
                  </button>

                  {archivedExpanded && (
                    <div className="mt-1 space-y-0.5 pl-1.5">
                      {currentDeviceWorkspace.archived.map((s) => {
                        const isActive = s.id === activeSessionId;
                        return (
                          <div
                            key={s.id}
                            onClick={() => {
                              onSelectSession(s.id);
                              onClose();
                            }}
                            className={cn(
                              "group relative flex cursor-pointer items-center gap-2 rounded-[12px] px-2.5 py-2 opacity-80 transition-all hover:opacity-100",
                              isActive
                                ? "bg-[var(--bg-surface)] opacity-100 shadow-xs ring-1 ring-[var(--border-subtle)]"
                                : "hover:bg-[var(--bg-surface-hover)]/75"
                            )}
                          >
                            <Archive size={13} strokeWidth={1.75} className="shrink-0 text-[var(--text-muted)]" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12.5px] text-[var(--text-secondary)]">
                                {s.title}
                              </div>
                              <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                                {formatShortDate(s.updatedAt)}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                              <button
                                type="button"
                                title="恢复取消归档"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onArchiveSession(s, false);
                                }}
                                className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-emerald-600 dark:hover:text-emerald-400"
                              >
                                <ArchiveRestore size={12.5} strokeWidth={1.8} />
                              </button>
                              <button
                                type="button"
                                title="彻底删除"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteSession(s);
                                }}
                                className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                              >
                                <Trash2 size={12} strokeWidth={1.75} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* Assistants Tab: Flat list for the currently selected device */
            <div key="tab-assistants" className="space-y-1.5 animate-fade-up">
              {!currentDevice ? (
                <div className="px-2.5 py-6 text-center text-[12px] text-[var(--text-muted)]">
                  暂无在线设备，请点击下方设备栏接入
                </div>
              ) : (
                bots.map((bot) => {
                  const count = countAssistantSessions(bot.id, currentDevice.nodeId);
                  const isActive =
                    activeSession?.kind === "assistant" &&
                    activeSession.botId === bot.id &&
                    (activeSession.nodeId || null) === currentDevice.nodeId;
                  return (
                    <div
                      key={bot.id}
                      onClick={() => {
                        onSelectAssistant(bot.id, currentDevice.nodeId);
                        onClose();
                      }}
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 rounded-[14px] p-2.5 transition-all",
                        isActive
                          ? "bg-[var(--bg-surface)] shadow-xs ring-1 ring-[var(--border-subtle)]"
                          : "hover:bg-[var(--bg-surface-hover)]/75"
                      )}
                    >
                      <AvatarOrb botId={bot.id} size="sm" breathing={isActive} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                            {bot.name}
                          </span>
                          {count > 0 && (
                            <span className="rounded-full bg-[var(--bg-surface-hover)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
                              {count}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-muted)]">
                          {bot.role || "私人助理"}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Bottom Dock: Memory Network + Layer 1 Status Pill + Account */}
        <div className="space-y-2 border-t border-[var(--border-subtle)] p-3">
          <button
            type="button"
            onClick={() => {
              onOpenMemoryNetwork();
              onClose();
            }}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-[14px] border px-3 py-2 text-left transition-all",
              mainView === "memory"
                ? "border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xs"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)]"
            )}
          >
            <div
              className={cn(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors",
                mainView === "memory"
                  ? "bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)]"
                  : "bg-[var(--bg-surface-soft)] text-[var(--text-secondary)]"
              )}
            >
              <Network size={14} strokeWidth={1.8} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                记忆网络
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                全景星图与节点关联管理
              </div>
            </div>
            <ChevronRight size={14} className="shrink-0 text-[var(--text-muted)]" />
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenPlugins();
              onClose();
            }}
            className="flex w-full items-center gap-2.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-3 py-2 text-left transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)]"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface-soft)] text-[var(--text-secondary)]">
              <Blocks size={14} strokeWidth={1.8} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                插件中心
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                {totalPluginCount > 0
                  ? `已启用 ${enabledPluginCount}/${totalPluginCount} 个能力与界面插槽`
                  : "能力包与界面可编辑插槽"}
              </div>
            </div>
            <ChevronRight size={14} className="shrink-0 text-[var(--text-muted)]" />
          </button>

          <button
            type="button"
            onClick={onOpenDevices}
            className="flex w-full items-center gap-2.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-left transition-all hover:border-[var(--border-strong)]"
          >
            <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface-soft)] text-[var(--text-secondary)]">
              <Cpu size={14} strokeWidth={1.75} />
              <span
                className={cn(
                  "absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)]",
                  currentDevice?.online
                    ? currentDevice.busy
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                    : onlineCount > 0
                      ? busyCount > 0
                        ? "bg-amber-500"
                        : "bg-emerald-500"
                      : "bg-stone-400"
                )}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                {onlineCount > 0 ? `${onlineCount} 台机器在线` : "暂无在线设备"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                {pendingPairings.length > 0
                  ? `${pendingPairings.length} 个设备等待审批`
                  : "管理账号额度与设备配对"}
              </div>
            </div>
            {pendingPairings.length > 0 ? (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold text-white">
                {pendingPairings.length}
              </span>
            ) : (
              <ChevronRight size={14} className="shrink-0 text-[var(--text-muted)]" />
            )}
          </button>

          <div className="flex items-center justify-between px-1 pt-0.5">
            <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface-hover)] text-[var(--text-muted)]">
                <User size={12.5} strokeWidth={1.8} />
              </div>
              <span className="truncate font-medium">{user?.username || "老板"}</span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onOpenSettings}
                title="打开设置中心（模型与引擎）"
                className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <Settings size={14} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={onToggleTheme}
                title={theme === "light" ? "切换深色模式" : "切换浅色模式"}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                {theme === "light" ? (
                  <Moon size={14} strokeWidth={1.75} />
                ) : (
                  <Sun size={14} strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                onClick={onLogout}
                title="退出登录"
                className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <LogOut size={14} strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </div>

        {/* Desktop drag-to-resize handle (placed last so it never matches aside > div:first-child drag CSS) */}
        {!desktopCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整侧边栏宽度"
            title="拖动调整宽度（双击恢复默认）"
            style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
            onMouseDown={(e) => {
              e.preventDefault();
              startXRef.current = e.clientX;
              startWidthRef.current = desktopWidth;
              setResizing(true);
            }}
            onDoubleClick={() => onChangeDesktopWidth(280)}
            className="group/resize absolute top-0 bottom-0 -right-[7px] z-40 hidden w-[14px] cursor-col-resize items-center justify-center md:flex"
          >
            <span
              className={cn(
                "h-full w-[2.5px] transition-colors",
                resizing
                  ? "bg-violet-500/85"
                  : "bg-transparent group-hover/resize:bg-[var(--border-strong)]"
              )}
            />
          </div>
        )}
      </aside>
    </>
  );
}
