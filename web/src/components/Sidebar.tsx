import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Cpu,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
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
  Sparkles,
  Sun,
  Trash2,
  User,
  X,
} from "lucide-react";
import { AvatarOrb, getAccentSoftBg } from "@/components/AvatarOrb";
import { cleanNodeName, cn, formatShortDate } from "@/lib/utils";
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
  activeSessionId: string;
  activeSession: SessionInfo | null;
  nodes: RunnerNode[];
  devices: DeviceInfo[];
  pendingPairings: PendingPairing[];
  onSelectSession: (id: string) => void;
  onSelectAssistant: (botId: string, nodeId: string | null) => void;
  onCreateWorkspaceSession: (nodeId?: string | null, project?: string | null, projectPath?: string | null) => void;
  onOpenAddProject: (nodeId: string) => void;
  onRefreshProjects: (nodeId: string) => void;
  onSyncIdeConversations: (nodeId?: string | null) => void;
  onOpenMoveSession: (sess: SessionInfo) => void;
  onRenameSession: (sess: SessionInfo) => void;
  onArchiveSession: (sess: SessionInfo, archived: boolean) => void;
  onDeleteSession: (sess: SessionInfo) => void;
  mainView: MainViewMode;
  onOpenMemoryNetwork: () => void;
  onOpenDevices: () => void;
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
  activeSessionId,
  activeSession,
  nodes,
  pendingPairings,
  onSelectSession,
  onSelectAssistant,
  onCreateWorkspaceSession,
  onOpenAddProject,
  onRefreshProjects,
  onSyncIdeConversations,
  onOpenMoveSession,
  onRenameSession,
  onArchiveSession,
  onDeleteSession,
  mainView,
  onOpenMemoryNetwork,
  onOpenDevices,
  onLogout,
}: SidebarProps) {
  const [resizing, setResizing] = useState(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(desktopWidth);

  const [collapsedDevices, setCollapsedDevices] = useState<Record<string, boolean>>({});
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [expandedIdleProjects, setExpandedIdleProjects] = useState<Record<string, boolean>>({});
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

  const toggleDevice = (key: string) =>
    setCollapsedDevices((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleProject = (key: string) =>
    setCollapsedProjects((prev) => ({ ...prev, [key]: !prev[key] }));

  // Build Device -> Project -> Sessions tree for workspace tab (strictly grouped by real devices)
  const workspaceTree = useMemo(() => {
    const groups: Array<{
      key: string;
      nodeId: string;
      name: string;
      online: boolean;
      busy: boolean;
      activeProjects: Array<{
        key: string;
        name: string;
        projectValue: string | null;
        path?: string;
        sessions: SessionInfo[];
      }>;
      idleProjects: Array<{
        key: string;
        name: string;
        path?: string;
      }>;
    }> = [];

    const fallbackNodeId = deviceGroups[0]?.nodeId || null;

    for (const dev of deviceGroups) {
      const devSessions = workspaceSessions.filter(
        (s) => (s.nodeId || fallbackNodeId) === dev.nodeId
      );
      const registeredProjects = projectsByNode[dev.nodeId] || [];
      const projPathMap = new Map<string, string>();
      for (const p of registeredProjects) {
        if (p.path) projPathMap.set(p.name, p.path);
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
        sessions: SessionInfo[];
      }> = [];

      const namedEntries = Array.from(byProject.entries())
        .filter(([k]) => k !== DEFAULT_PROJECT_KEY)
        .sort((a, b) => (b[1][0]?.updatedAt || 0) - (a[1][0]?.updatedAt || 0));

      for (const [pName, list] of namedEntries) {
        activeProjects.push({
          key: `${dev.nodeId}::${pName}`,
          name: pName,
          projectValue: pName,
          path: list[0]?.projectPath || projPathMap.get(pName),
          sessions: list,
        });
      }

      const defaultList = byProject.get(DEFAULT_PROJECT_KEY);
      if (defaultList && defaultList.length > 0) {
        activeProjects.push({
          key: `${dev.nodeId}::${DEFAULT_PROJECT_KEY}`,
          name: "默认工作区",
          projectValue: null,
          sessions: defaultList,
        });
      }

      const idleProjects = registeredProjects
        .filter((p) => !byProject.has(p.name))
        .map((p) => ({
          key: `${dev.nodeId}::idle::${p.name}`,
          name: p.name,
          path: p.path,
        }));

      groups.push({
        key: dev.nodeId,
        nodeId: dev.nodeId,
        name: dev.name,
        online: dev.online,
        busy: dev.busy,
        activeProjects,
        idleProjects,
      });
    }

    return groups;
  }, [deviceGroups, workspaceSessions, projectsByNode]);

  // Build Device -> Assistants groups strictly by real devices
  const assistantDeviceGroups = useMemo(
    () =>
      deviceGroups.map((d) => ({
        key: d.nodeId,
        nodeId: d.nodeId,
        name: d.name,
        online: d.online,
        busy: d.busy,
      })),
    [deviceGroups]
  );

  const countAssistantSessions = (botId: string, nodeId: string) =>
    sessions.filter(
      (s) => s.kind === "assistant" && s.botId === botId && s.nodeId === nodeId
    ).length;

  const onlineCount = nodes.length;
  const busyCount = nodes.filter((n) => n.busy).length;

  const defaultNewNodeId =
    activeSession?.nodeId || deviceGroups[0]?.nodeId || null;
  const defaultNewProject =
    activeSession?.kind === "workspace" ? activeSession.project || null : null;
  const defaultNewProjectPath =
    activeSession?.kind === "workspace" ? activeSession.projectPath || null : null;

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
        {/* Desktop drag-to-resize handle */}
        {!desktopCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整侧边栏宽度"
            title="拖动调整宽度（双击恢复默认）"
            onMouseDown={(e) => {
              e.preventDefault();
              startXRef.current = e.clientX;
              startWidthRef.current = desktopWidth;
              setResizing(true);
            }}
            onDoubleClick={() => onChangeDesktopWidth(280)}
            className="group/resize absolute inset-y-0 -right-1 z-30 hidden w-2.5 cursor-col-resize items-center justify-center md:flex"
          >
            <span
              className={cn(
                "h-full w-[2px] rounded-full transition-colors",
                resizing
                  ? "bg-violet-500/60"
                  : "bg-transparent group-hover/resize:bg-[var(--border-strong)]"
              )}
            />
          </div>
        )}

        {/* Top Brand */}
        <div className="flex items-center justify-between px-4 pt-4 pb-3">
          <div className="flex items-center gap-2.5">
            <AvatarOrb botId="edith" size="sm" online={connected} />
            <div className="leading-tight">
              <div className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                TalkTalk
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {connected ? "云端已同步" : "正在重连..."}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleDesktopCollapse}
            title="收起侧边栏 (⌘B)"
            aria-label="收起侧边栏"
            className="hidden h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:flex"
          >
            <PanelLeftClose size={16} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭侧栏"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] md:hidden"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* Segmented Control: 会话 / 助理 */}
        <div className="px-3.5 pb-3">
          <div className="grid grid-cols-2 rounded-[14px] bg-[var(--bg-surface-hover)] p-1">
            <button
              type="button"
              onClick={() => onSwitchTab("sessions")}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-[10px] py-1.5 text-[13px] font-medium transition-all",
                sidebarTab === "sessions"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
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
                "flex items-center justify-center gap-1.5 rounded-[10px] py-1.5 text-[13px] font-medium transition-all",
                sidebarTab === "assistants"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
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
            <div className="space-y-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onCreateWorkspaceSession(
                      defaultNewNodeId,
                      defaultNewProject,
                      defaultNewProjectPath
                    )
                  }
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[13.5px] font-medium text-[var(--text-primary)] transition-all hover:border-[var(--border-strong)] hover:shadow-xs active:scale-[0.99]"
                >
                  <Plus size={15} strokeWidth={2} />
                  <span>新建会话</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSyncIdeConversations(null)}
                  title="同步所有在线设备中未归档的 Antigravity 桌面对话"
                  className="flex shrink-0 items-center justify-center gap-1.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12.5px] font-medium text-[var(--text-secondary)] transition-all hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] hover:shadow-xs active:scale-[0.99]"
                >
                  <History size={14} strokeWidth={1.9} />
                  <span>同步桌面</span>
                </button>
              </div>

              {workspaceTree.map((dev) => {
                const isDevCollapsed = Boolean(collapsedDevices[dev.key]);
                const showIdle = Boolean(expandedIdleProjects[dev.key]);
                return (
                  <div key={dev.key} className="space-y-1">
                    {/* Level 1: Device Header */}
                    <div className="group/dev flex items-center gap-1.5 rounded-[10px] px-1.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60">
                      <button
                        type="button"
                        onClick={() => toggleDevice(dev.key)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {isDevCollapsed ? (
                          <ChevronRight size={13} className="shrink-0 text-[var(--text-muted)]" />
                        ) : (
                          <ChevronDown size={13} className="shrink-0 text-[var(--text-muted)]" />
                        )}
                        <Laptop size={13} strokeWidth={1.8} className="shrink-0 text-[var(--text-muted)]" />
                        <span className="truncate">{dev.name}</span>
                        {dev.nodeId && (
                          <span
                            className={cn(
                              "h-1.5 w-1.5 shrink-0 rounded-full",
                              dev.online
                                ? dev.busy
                                  ? "bg-amber-500"
                                  : "bg-emerald-500"
                                : "bg-stone-400"
                            )}
                          />
                        )}
                      </button>

                      {dev.nodeId && (
                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/dev:opacity-100">
                          <button
                            type="button"
                            title="在该设备下新建项目"
                            onClick={() => onOpenAddProject(dev.nodeId!)}
                            className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          >
                            <FolderPlus size={12} strokeWidth={1.8} />
                          </button>
                          {dev.online && (
                            <>
                              <button
                                type="button"
                                title="同步该设备 Antigravity 未归档对话"
                                onClick={() => onSyncIdeConversations(dev.nodeId!)}
                                className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                              >
                                <History size={11.5} strokeWidth={1.85} />
                              </button>
                              <button
                                type="button"
                                title="重新扫描该设备项目目录"
                                onClick={() => onRefreshProjects(dev.nodeId!)}
                                className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                              >
                                <RefreshCw size={11.5} strokeWidth={1.8} />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            title="在该设备下新建会话"
                            onClick={() => onCreateWorkspaceSession(dev.nodeId, null, null)}
                            className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          >
                            <Plus size={12.5} strokeWidth={2} />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Level 2: Projects under Device */}
                    {!isDevCollapsed && (
                      <div className="space-y-1 pl-2.5">
                        {dev.activeProjects.length === 0 && dev.idleProjects.length === 0 && (
                          <div className="px-2.5 py-1.5 text-[11.5px] text-[var(--text-muted)]">
                            暂无会话，点右侧 + 新建
                          </div>
                        )}

                        {dev.activeProjects.map((proj) => {
                          const isProjCollapsed = Boolean(collapsedProjects[proj.key]);
                          return (
                            <div key={proj.key} className="space-y-0.5">
                              <div className="group/proj flex items-center gap-1.5 rounded-[10px] px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60">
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
                                  onClick={() =>
                                    onCreateWorkspaceSession(
                                      dev.nodeId,
                                      proj.projectValue,
                                      proj.path || null
                                    )
                                  }
                                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] group-hover/proj:opacity-100"
                                >
                                  <Plus size={12} strokeWidth={2} />
                                </button>
                              </div>

                              {/* Level 3: Sessions under Project */}
                              {!isProjCollapsed && (
                                <div className="space-y-0.5 pl-2">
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

                        {/* Scanned / registered projects without sessions yet */}
                        {dev.idleProjects.length > 0 && (
                          <div className="pt-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedIdleProjects((prev) => ({
                                  ...prev,
                                  [dev.key]: !prev[dev.key],
                                }))
                              }
                              className="flex w-full items-center gap-1.5 rounded-[10px] px-2 py-1 text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]/50 hover:text-[var(--text-secondary)]"
                            >
                              {showIdle ? (
                                <ChevronDown size={12} />
                              ) : (
                                <ChevronRight size={12} />
                              )}
                              <span>本机项目 ({dev.idleProjects.length})</span>
                            </button>

                            {showIdle && (
                              <div className="mt-0.5 space-y-0.5 pl-2">
                                {dev.idleProjects.map((p) => (
                                  <button
                                    key={p.key}
                                    type="button"
                                    onClick={() => {
                                      onCreateWorkspaceSession(dev.nodeId, p.name, p.path || null);
                                      onClose();
                                    }}
                                    title={p.path ? `${p.path} · 点击新建会话` : "点击新建会话"}
                                    className="group/idle flex w-full items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-left text-[12px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)]/70 hover:text-[var(--text-primary)]"
                                  >
                                    <Folder size={12.5} strokeWidth={1.7} className="shrink-0" />
                                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                                    <Plus
                                      size={12}
                                      strokeWidth={2}
                                      className="shrink-0 opacity-0 transition-opacity group-hover/idle:opacity-100"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Archived Sessions Collapsible Section */}
              {archivedSessions.length > 0 && (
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
                      {archivedSessions.length}
                    </span>
                  </button>

                  {archivedExpanded && (
                    <div className="mt-1 space-y-0.5 pl-1.5">
                      {archivedSessions.map((s) => {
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
            /* Assistants Tab: Grouped by Device */
            <div className="space-y-3">
              {assistantDeviceGroups.map((dev) => {
                const devKey = `as::${dev.key}`;
                const isCollapsed = Boolean(collapsedDevices[devKey]);
                return (
                  <div key={devKey} className="space-y-1">
                    <button
                      type="button"
                      onClick={() => toggleDevice(devKey)}
                      className="flex w-full items-center gap-1.5 rounded-[10px] px-1.5 py-1 text-left text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60"
                    >
                      {isCollapsed ? (
                        <ChevronRight size={13} className="shrink-0 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronDown size={13} className="shrink-0 text-[var(--text-muted)]" />
                      )}
                      <Laptop size={13} strokeWidth={1.8} className="shrink-0 text-[var(--text-muted)]" />
                      <span className="truncate">{dev.name}</span>
                      {dev.nodeId && (
                        <span
                          className={cn(
                            "h-1.5 w-1.5 shrink-0 rounded-full",
                            dev.online
                              ? dev.busy
                                ? "bg-amber-500"
                                : "bg-emerald-500"
                              : "bg-stone-400"
                          )}
                        />
                      )}
                    </button>

                    {!isCollapsed && (
                      <div className="space-y-1 pl-2">
                        {bots.map((bot) => {
                          const count = countAssistantSessions(bot.id, dev.nodeId);
                          const isActive =
                            activeSession?.kind === "assistant" &&
                            activeSession.botId === bot.id &&
                            (activeSession.nodeId || null) === dev.nodeId;
                          return (
                            <div
                              key={`${dev.key}-${bot.id}`}
                              onClick={() => {
                                onSelectAssistant(bot.id, dev.nodeId);
                                onClose();
                              }}
                              className={cn(
                                "flex cursor-pointer items-center gap-2.5 rounded-[14px] p-2 transition-all",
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
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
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
            onClick={onOpenDevices}
            className="flex w-full items-center gap-2.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-left transition-all hover:border-[var(--border-strong)]"
          >
            <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface-soft)] text-[var(--text-secondary)]">
              <Cpu size={14} strokeWidth={1.75} />
              <span
                className={cn(
                  "absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)]",
                  onlineCount > 0
                    ? busyCount > 0
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                    : "bg-stone-400"
                )}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                {onlineCount > 0 ? `${onlineCount} 台执行机器在线` : "暂无在线执行机器"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                {pendingPairings.length > 0
                  ? `${pendingPairings.length} 个设备等待审批`
                  : onlineCount > 0
                    ? nodes.map((n) => cleanNodeName(n.nodeName)).join(" · ")
                    : "点击管理或审批配对"}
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
      </aside>
    </>
  );
}
