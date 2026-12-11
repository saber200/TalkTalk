import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  Compass,
  Filter,
  GitBranch,
  Layers,
  Loader2,
  Maximize2,
  Menu,
  Network,
  PanelLeftOpen,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  MemoryGraphCanvas,
  getEdgeStyle,
  getNodeColor,
  type MemoryGraphCanvasHandle,
} from "@/components/MemoryGraphCanvas";
import { RemindersTracePanel } from "@/components/RemindersTracePanel";
import { Dialog } from "@/components/ui/Dialog";
import { apiUrl, cn } from "@/lib/utils";
import type { MemoryEdge, MemoryGraphData, MemoryNode, ProactiveBrainState, ReminderItem, SessionInfo, ThemeMode } from "@/types";

interface MemoryNetworkViewProps {
  token: string;
  theme: ThemeMode;
  desktopSidebarCollapsed: boolean;
  onExpandDesktopSidebar: () => void;
  onOpenMobileSidebar: () => void;
  onBackToChat: () => void;
  onToast: (text: string, level?: "info" | "success" | "error") => void;
  reminders: ReminderItem[];
  proactive: ProactiveBrainState | null;
  sessions: SessionInfo[];
  activeSession: SessionInfo | null;
  onCreateReminder: (payload: {
    sessionId: string;
    botId: string;
    content: string;
    triggerAt: number;
    repeat: "none" | "daily" | "weekly";
    wakeAssistant: boolean;
  }) => void;
  onCompleteReminder: (reminderId: string) => void;
  onReopenReminder: (reminderId: string, triggerAt?: number) => void;
  onCancelReminder: (reminderId: string) => void;
  onDeleteReminder: (reminderId: string) => void;
  onToggleProactive: (enabled: boolean) => void;
  onRunProactiveSweep: () => void;
  onCompleteOpenLoop: (loopId: string) => void;
  onDismissOpenLoop: (loopId: string) => void;
  onDeleteOpenLoop: (loopId: string) => void;
  onJumpToSession: (sessionId: string) => void;
}

type DensityMode = "curated" | "all";
type FactTypeFilter = "all" | "observation" | "world" | "experience";
type StateFilter = "valid" | "all" | "invalidated";

const LINK_META: Record<
  string,
  { label: string; short: string; desc: string }
> = {
  derived: { label: "推导溯源", short: "溯源", desc: "由原始记忆提炼而来" },
  caused_by: { label: "因果关联", short: "因果", desc: "事件或决策因果链" },
  entity: { label: "共享实体", short: "实体", desc: "提及相同人物/项目/系统" },
  semantic: { label: "语义关联", short: "语义", desc: "内容主题高度相关" },
  temporal: { label: "时间线关联", short: "时间", desc: "同一时期发生的记忆" },
};

const FACT_TYPE_LABEL: Record<string, string> = {
  observation: "提炼结论",
  world: "客观事实",
  experience: "经历记录",
};

function formatIsoDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function MemoryNetworkView({
  token,
  theme,
  desktopSidebarCollapsed,
  onExpandDesktopSidebar,
  onOpenMobileSidebar,
  onBackToChat,
  onToast,
  reminders,
  proactive,
  sessions,
  activeSession,
  onCreateReminder,
  onCompleteReminder,
  onReopenReminder,
  onCancelReminder,
  onDeleteReminder,
  onToggleProactive,
  onRunProactiveSweep,
  onCompleteOpenLoop,
  onDismissOpenLoop,
  onDeleteOpenLoop,
  onJumpToSession,
}: MemoryNetworkViewProps) {
  const canvasRef = useRef<MemoryGraphCanvasHandle | null>(null);
  const [activeTab, setActiveTab] = useState<"graph" | "reminders">("graph");
  const activeReminderCount = useMemo(
    () => reminders.filter((r) => r.status === "pending" || r.status === "fired").length,
    [reminders]
  );

  const [data, setData] = useState<MemoryGraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // View & Filter states
  const [density, setDensity] = useState<DensityMode>("curated");
  const [searchQuery, setSearchQuery] = useState("");
  const [factTypeFilter, setFactTypeFilter] = useState<FactTypeFilter>("all");
  const [stateFilter, setStateFilter] = useState<StateFilter>("valid");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [enabledLinks, setEnabledLinks] = useState<Record<string, boolean>>({
    derived: true,
    caused_by: true,
    entity: true,
    semantic: true,
    temporal: false,
  });
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [paused, setPaused] = useState(false);

  // Selection & Dynamic Expansion (Mode A)
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expandedNodeIds, setExpandedNodeIds] = useState<Set<string>>(() => new Set());

  // Edit & Invalidate states
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [editContext, setEditContext] = useState("");
  const [editFactType, setEditFactType] = useState<"world" | "experience">("world");
  const [editEntities, setEditEntities] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [invalidateDialogOpen, setInvalidateDialogOpen] = useState(false);
  const [invalidateReason, setInvalidateReason] = useState("");
  const [submittingInvalidate, setSubmittingInvalidate] = useState(false);

  const fetchGraph = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError("");
      try {
        const res = await fetch(apiUrl("/api/memory/graph"), {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        setData(json as MemoryGraphData);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "加载记忆网络失败";
        setError(msg);
        if (silent) onToast(msg, "error");
      } finally {
        setLoading(false);
      }
    },
    [token, onToast]
  );

  useEffect(() => {
    fetchGraph(false);
  }, [fetchGraph]);

  // Fast lookup maps over full graph
  const nodeMap = useMemo(() => {
    const map = new Map<string, MemoryNode>();
    if (data) {
      for (const n of data.nodes) map.set(n.id, n);
    }
    return map;
  }, [data]);

  // Full adjacency map (all link types, independent of density pruning)
  const fullAdjacency = useMemo(() => {
    const map = new Map<string, Array<{ edge: MemoryEdge; neighbor: MemoryNode }>>();
    if (!data) return map;
    for (const e of data.edges) {
      const a = nodeMap.get(e.source);
      const b = nodeMap.get(e.target);
      if (!a || !b) continue;
      let listA = map.get(a.id);
      if (!listA) {
        listA = [];
        map.set(a.id, listA);
      }
      listA.push({ edge: e, neighbor: b });

      let listB = map.get(b.id);
      if (!listB) {
        listB = [];
        map.set(b.id, listB);
      }
      listB.push({ edge: e, neighbor: a });
    }
    return map;
  }, [data, nodeMap]);

  // Search matching over full dataset
  const trimmedSearch = searchQuery.trim().toLowerCase();
  const searchMatchedIds = useMemo(() => {
    if (!trimmedSearch || !data) return null;
    const matched = new Set<string>();
    for (const n of data.nodes) {
      const hay = `${n.text} ${n.context} ${n.entities.join(" ")} ${n.tags.join(" ")}`.toLowerCase();
      if (hay.includes(trimmedSearch)) matched.add(n.id);
    }
    return matched;
  }, [data, trimmedSearch]);

  // Curated core node set (Mode A: ~130 highest-value & recent nodes)
  const curatedBaseIds = useMemo(() => {
    const set = new Set<string>();
    if (!data) return set;
    const validNodes = data.nodes.filter((n) => n.state !== "invalidated");
    // 1. Top 75 observations by degree & recency
    const obs = validNodes
      .filter((n) => n.factType === "observation")
      .sort((a, b) => b.degree - a.degree || b.date.localeCompare(a.date))
      .slice(0, 75);
    for (const n of obs) set.add(n.id);

    // 2. Top 40 most connected raw facts
    const rawByDeg = validNodes
      .filter((n) => n.factType !== "observation")
      .sort((a, b) => b.degree - a.degree)
      .slice(0, 40);
    for (const n of rawByDeg) set.add(n.id);

    // 3. Most recent 30 memories so latest conversations always appear
    const recent = [...validNodes]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 30);
    for (const n of recent) set.add(n.id);

    return set;
  }, [data]);

  // Compute visible nodes & edges according to density, filters, search, and dynamic expansion
  const { visibleNodes, visibleEdges } = useMemo(() => {
    if (!data) return { visibleNodes: [] as MemoryNode[], visibleEdges: [] as MemoryEdge[] };

    const passesFilter = (n: MemoryNode) => {
      if (stateFilter === "valid" && n.state === "invalidated") return false;
      if (stateFilter === "invalidated" && n.state !== "invalidated") return false;
      if (factTypeFilter !== "all" && n.factType !== factTypeFilter) return false;
      if (activeTag && !n.tags.includes(activeTag)) return false;
      return true;
    };

    const includedIds = new Set<string>();

    if (density === "all" || activeTag || stateFilter === "invalidated" || trimmedSearch) {
      for (const n of data.nodes) {
        if (!passesFilter(n)) continue;
        if (trimmedSearch && searchMatchedIds && !searchMatchedIds.has(n.id)) continue;
        includedIds.add(n.id);
      }
      // If searching, also pull 1-hop neighbors of top 8 matches so context stays visible
      if (trimmedSearch && searchMatchedIds && includedIds.size > 0 && includedIds.size <= 80) {
        const seeds = Array.from(includedIds).slice(0, 12);
        for (const id of seeds) {
          const adj = fullAdjacency.get(id) || [];
          for (const item of adj.slice(0, 6)) {
            if (passesFilter(item.neighbor)) includedIds.add(item.neighbor.id);
          }
        }
      }
    } else {
      // Curated mode (Mode A)
      for (const id of curatedBaseIds) {
        const n = nodeMap.get(id);
        if (n && passesFilter(n)) includedIds.add(id);
      }
      for (const id of expandedNodeIds) {
        const n = nodeMap.get(id);
        if (n && passesFilter(n)) includedIds.add(id);
      }
    }

    // Always include selected node and its dynamically expanded neighbors
    if (selectedId && nodeMap.has(selectedId)) {
      includedIds.add(selectedId);
    }

    const vNodes: MemoryNode[] = [];
    for (const n of data.nodes) {
      if (includedIds.has(n.id)) vNodes.push(n);
    }

    const vEdges = data.edges.filter(
      (e) =>
        enabledLinks[e.linkType] !== false &&
        includedIds.has(e.source) &&
        includedIds.has(e.target)
    );

    return { visibleNodes: vNodes, visibleEdges: vEdges };
  }, [
    data,
    density,
    factTypeFilter,
    stateFilter,
    activeTag,
    trimmedSearch,
    searchMatchedIds,
    curatedBaseIds,
    expandedNodeIds,
    selectedId,
    enabledLinks,
    fullAdjacency,
    nodeMap,
  ]);

  const selectedNode = selectedId ? nodeMap.get(selectedId) || null : null;

  // Grouped neighbors for selected node (from full graph, so nothing is missed!)
  const selectedNeighborsGrouped = useMemo(() => {
    if (!selectedId) return [];
    const list = fullAdjacency.get(selectedId) || [];
    const groups = new Map<string, Array<{ edge: MemoryEdge; neighbor: MemoryNode }>>();
    const order = ["derived", "caused_by", "entity", "semantic", "temporal"];

    for (const item of list) {
      const k = item.edge.linkType || "semantic";
      let arr = groups.get(k);
      if (!arr) {
        arr = [];
        groups.set(k, arr);
      }
      // Avoid duplicate neighbor within same group
      if (!arr.some((x) => x.neighbor.id === item.neighbor.id)) {
        arr.push(item);
      }
    }

    const result: Array<{
      linkType: string;
      label: string;
      items: Array<{ edge: MemoryEdge; neighbor: MemoryNode }>;
    }> = [];

    for (const key of order) {
      const items = groups.get(key);
      if (items && items.length > 0) {
        items.sort((a, b) => b.edge.weight - a.edge.weight);
        result.push({
          linkType: key,
          label: LINK_META[key]?.label || key,
          items,
        });
      }
    }
    return result;
  }, [selectedId, fullAdjacency]);

  // How many neighbors of selectedNode are not currently in visibleNodes
  const hiddenNeighborCount = useMemo(() => {
    if (!selectedId) return 0;
    const visSet = new Set(visibleNodes.map((n) => n.id));
    const list = fullAdjacency.get(selectedId) || [];
    const hidden = new Set<string>();
    for (const item of list) {
      if (!visSet.has(item.neighbor.id)) hidden.add(item.neighbor.id);
    }
    return hidden.size;
  }, [selectedId, visibleNodes, fullAdjacency]);

  // Select node + auto-expand its core neighbors in Curated mode
  const handleSelectNode = useCallback(
    (nodeId: string | null, shouldFocus = false) => {
      setSelectedId(nodeId);
      setEditing(false);
      if (!nodeId) return;

      // Dynamically pull structural + top strong neighbors into Curated graph
      const adj = fullAdjacency.get(nodeId) || [];
      if (adj.length > 0) {
        setExpandedNodeIds((prev) => {
          const next = new Set(prev);
          next.add(nodeId);
          // Always expand all derived & caused_by, plus top 16 entity/semantic neighbors
          const sorted = [...adj].sort((a, b) => {
            const pA = a.edge.linkType === "derived" || a.edge.linkType === "caused_by" ? 2 : 1;
            const pB = b.edge.linkType === "derived" || b.edge.linkType === "caused_by" ? 2 : 1;
            if (pA !== pB) return pB - pA;
            return b.edge.weight - a.edge.weight;
          });
          for (const item of sorted.slice(0, 18)) {
            next.add(item.neighbor.id);
          }
          return next;
        });
      }

      if (shouldFocus) {
        window.setTimeout(() => {
          canvasRef.current?.focusNode(nodeId);
        }, 60);
      }
    },
    [fullAdjacency]
  );

  const expandAllNeighbors = (nodeId: string) => {
    const adj = fullAdjacency.get(nodeId) || [];
    setExpandedNodeIds((prev) => {
      const next = new Set(prev);
      next.add(nodeId);
      for (const item of adj) next.add(item.neighbor.id);
      return next;
    });
  };

  // Start editing selected raw fact
  const beginEdit = () => {
    if (!selectedNode) return;
    setEditText(selectedNode.text);
    setEditContext(selectedNode.context || "");
    setEditFactType(selectedNode.factType === "experience" ? "experience" : "world");
    setEditEntities(selectedNode.entities.join(", "));
    setEditing(true);
  };

  const submitEdit = async () => {
    if (!selectedNode || !editText.trim()) return;
    setSavingEdit(true);
    try {
      const entities = editEntities
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch(apiUrl("/api/memory/item"), {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          memoryId: selectedNode.id,
          text: editText.trim(),
          context: editContext.trim(),
          factType: editFactType,
          entities,
          resolveEntities: false,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "保存失败");
      onToast("记忆已更新，图谱正在重新同步", "success");
      setEditing(false);
      await fetchGraph(true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "保存失败", "error");
    } finally {
      setSavingEdit(false);
    }
  };

  const submitInvalidate = async (restore: boolean) => {
    if (!selectedNode) return;
    setSubmittingInvalidate(true);
    try {
      const res = await fetch(apiUrl("/api/memory/invalidate"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          memoryId: selectedNode.id,
          restore,
          reason: restore ? undefined : invalidateReason.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "操作失败");
      onToast(restore ? "记忆已恢复为有效状态" : "记忆已标记作废（可随时恢复）", "success");
      setInvalidateDialogOpen(false);
      setInvalidateReason("");
      await fetchGraph(true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "操作失败", "error");
    } finally {
      setSubmittingInvalidate(false);
    }
  };

  const toggleLinkType = (lt: string) => {
    setEnabledLinks((prev) => ({ ...prev, [lt]: !prev[lt] }));
  };

  const canCurateSelected =
    selectedNode &&
    (selectedNode.factType === "world" || selectedNode.factType === "experience");

  return (
    <div className="dark relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-[#050814] text-[var(--text-primary)]">
      {/* Top Glass Header Bar */}
      <header className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-[#080d1e]/75 px-3.5 py-2.5 backdrop-blur-xl md:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] md:hidden"
            title="打开侧边栏"
          >
            <Menu size={18} strokeWidth={1.75} />
          </button>

          {desktopSidebarCollapsed && (
            <button
              type="button"
              onClick={onExpandDesktopSidebar}
              className="hidden h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] md:flex"
              title="展开侧边栏"
            >
              <PanelLeftOpen size={17} strokeWidth={1.75} />
            </button>
          )}

          <button
            type="button"
            onClick={onBackToChat}
            title="返回对话"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft size={14} strokeWidth={1.8} />
            <span className="hidden sm:inline">返回对话</span>
          </button>

          <div className="inline-flex h-8 items-center rounded-full border border-white/12 bg-white/5 p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => setActiveTab("graph")}
              className={cn(
                "flex h-full items-center gap-1.5 rounded-full px-3 font-medium transition-all",
                activeTab === "graph"
                  ? "bg-white/14 text-white shadow-xs"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              <Network size={13} strokeWidth={1.85} />
              <span>记忆星图</span>
              {data && (
                <span className="hidden text-[10.5px] opacity-70 sm:inline">
                  {visibleNodes.length}/{data.stats.total}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("reminders")}
              className={cn(
                "flex h-full items-center gap-1.5 rounded-full px-3 font-medium transition-all",
                activeTab === "reminders"
                  ? "bg-white/14 text-white shadow-xs"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              <Bell size={13} strokeWidth={1.85} />
              <span>提醒回溯</span>
              {activeReminderCount > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white">
                  {activeReminderCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Center Search Input */}
        <div className="order-3 flex w-full items-center gap-2 sm:order-2 sm:w-auto sm:flex-1 sm:max-w-[340px]">
          <div className="relative flex-1">
            <Search
              size={14}
              strokeWidth={1.8}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeTab === "reminders"
                  ? "搜索提醒事项内容..."
                  : "搜索记忆正文、实体或标签..."
              }
              className="h-8 w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-7 pl-8 text-[12.5px] text-[var(--text-primary)] outline-none transition-all placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:ring-4 focus:ring-[var(--ring-focus)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Right Controls (Graph-only) */}
        {activeTab === "graph" ? (
        <div className="order-2 flex items-center gap-1.5 sm:order-3">
          {/* Density segmented toggle: Curated (Mode A) vs All */}
          <div className="inline-flex h-8 items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => {
                setDensity("curated");
                setExpandedNodeIds(new Set());
              }}
              className={cn(
                "flex h-full items-center gap-1 rounded-full px-2.5 font-medium transition-all",
                density === "curated"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              )}
              title="默认精选核心结论与近期记忆，点击节点自动展开关联"
            >
              <Sparkles size={12} strokeWidth={1.85} />
              <span>精选</span>
            </button>
            <button
              type="button"
              onClick={() => setDensity("all")}
              className={cn(
                "flex h-full items-center gap-1 rounded-full px-2.5 font-medium transition-all",
                density === "all"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              )}
              title="展示全部记忆节点星图"
            >
              <Layers size={12} strokeWidth={1.85} />
              <span>全量</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setFilterPanelOpen((v) => !v)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors",
              filterPanelOpen || activeTag || factTypeFilter !== "all" || stateFilter !== "valid"
                ? "border-[var(--border-strong)] bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            )}
            title="筛选类型、标签与连线"
          >
            <Filter size={13} strokeWidth={1.85} />
            <span className="hidden md:inline">筛选</span>
          </button>

          <button
            type="button"
            onClick={() => fetchGraph(true)}
            disabled={loading}
            title="刷新记忆库数据"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw size={13.5} strokeWidth={1.8} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
        ) : null}
      </header>

      {activeTab === "reminders" ? (
        <div className="relative min-h-0 flex-1">
          <RemindersTracePanel
            reminders={reminders}
            proactive={proactive}
            sessions={sessions}
            activeSession={activeSession}
            searchQuery={searchQuery}
            onCreate={onCreateReminder}
            onComplete={onCompleteReminder}
            onReopen={onReopenReminder}
            onCancel={onCancelReminder}
            onDelete={onDeleteReminder}
            onToggleProactive={onToggleProactive}
            onRunProactiveSweep={onRunProactiveSweep}
            onCompleteOpenLoop={onCompleteOpenLoop}
            onDismissOpenLoop={onDismissOpenLoop}
            onDeleteOpenLoop={onDeleteOpenLoop}
            onJumpToSession={onJumpToSession}
          />
        </div>
      ) : (
      <>
      {/* Collapsible Filter Ribbon */}
      {filterPanelOpen && (
        <div className="relative z-20 flex flex-col gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 px-4 py-3 backdrop-blur-xl md:px-5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px]">
            {/* Fact type filter */}
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)]">类型</span>
              {(
                [
                  ["all", "全部"],
                  ["observation", "提炼结论"],
                  ["world", "客观事实"],
                  ["experience", "经历"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFactTypeFilter(k)}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 transition-colors",
                    factTypeFilter === k
                      ? "bg-[var(--bg-bubble-user)] font-medium text-[var(--text-bubble-user)]"
                      : "bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* State filter */}
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)]">状态</span>
              {(
                [
                  ["valid", `有效 (${data?.stats.valid ?? 0})`],
                  ["all", "全部"],
                  ["invalidated", `已作废 (${data?.stats.invalidated ?? 0})`],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStateFilter(k)}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 transition-colors",
                    stateFilter === k
                      ? "bg-[var(--bg-bubble-user)] font-medium text-[var(--text-bubble-user)]"
                      : "bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Edge type toggles */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[var(--text-muted)]">连线</span>
              {Object.entries(LINK_META).map(([lt, meta]) => {
                const active = enabledLinks[lt] !== false;
                const edgeColor = getEdgeStyle(lt, theme).color;
                return (
                  <button
                    key={lt}
                    type="button"
                    onClick={() => toggleLinkType(lt)}
                    title={meta.desc}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition-all",
                      active
                        ? "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                        : "border-transparent bg-[var(--bg-surface-soft)] text-[var(--text-muted)] opacity-60 hover:opacity-90"
                    )}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: edgeColor }}
                    />
                    <span>{meta.short}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Hot Tags Row */}
          {data && data.stats.topTags.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              <span className="flex shrink-0 items-center gap-1 text-[12px] text-[var(--text-muted)]">
                <Tag size={12} />
                标签
              </span>
              {activeTag && (
                <button
                  type="button"
                  onClick={() => setActiveTag(null)}
                  className="shrink-0 rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  清除筛选
                </button>
              )}
              {data.stats.topTags.map((t) => {
                const isAct = activeTag === t.tag;
                return (
                  <button
                    key={t.tag}
                    type="button"
                    onClick={() => setActiveTag(isAct ? null : t.tag)}
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] transition-colors",
                      isAct
                        ? "bg-[var(--bg-bubble-user)] font-medium text-[var(--text-bubble-user)]"
                        : "bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    )}
                  >
                    {t.tag}
                    <span className="ml-1 opacity-60">{t.count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Main Canvas Stage */}
      <div className="relative min-h-0 flex-1">
        {loading && !data ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-[var(--text-muted)]">
            <Loader2 size={24} className="animate-spin" />
            <p className="text-[13.5px]">正在拉取云端 Hindsight 记忆星图...</p>
          </div>
        ) : error && !data ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[var(--text-muted)] shadow-sm ring-1 ring-[var(--border-subtle)]">
              <Network size={22} />
            </div>
            <p className="max-w-sm text-[14px] font-medium text-[var(--text-primary)]">
              暂时连不上记忆库
            </p>
            <p className="max-w-md text-[12.5px] text-[var(--text-muted)]">{error}</p>
            <button
              type="button"
              onClick={() => fetchGraph(false)}
              className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-bubble-user)] px-4 py-1.5 text-[12.5px] font-medium text-[var(--text-bubble-user)] hover:opacity-90"
            >
              <RefreshCw size={13} />
              <span>重试</span>
            </button>
          </div>
        ) : (
          <MemoryGraphCanvas
            ref={canvasRef}
            nodes={visibleNodes}
            edges={visibleEdges}
            selectedId={selectedId}
            searchMatchedIds={searchMatchedIds}
            theme={theme}
            paused={paused}
            onSelectNode={(id) => handleSelectNode(id, false)}
          />
        )}

        {/* Active Tag Pill Indicator (when filter bar is closed) */}
        {!filterPanelOpen && (activeTag || factTypeFilter !== "all" || stateFilter !== "valid") && (
          <div className="pointer-events-auto absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
            {activeTag && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--glass-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] backdrop-blur-md">
                <span>标签: {activeTag}</span>
                <button type="button" onClick={() => setActiveTag(null)}>
                  <X size={12} />
                </button>
              </span>
            )}
            {factTypeFilter !== "all" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--glass-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] backdrop-blur-md">
                <span>类型: {FACT_TYPE_LABEL[factTypeFilter]}</span>
                <button type="button" onClick={() => setFactTypeFilter("all")}>
                  <X size={12} />
                </button>
              </span>
            )}
            {stateFilter !== "valid" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--glass-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] backdrop-blur-md">
                <span>状态: {stateFilter === "all" ? "全部" : "仅已作废"}</span>
                <button type="button" onClick={() => setStateFilter("valid")}>
                  <X size={12} />
                </button>
              </span>
            )}
          </div>
        )}

        {/* Bottom Left Controls & Legend */}
        <div className="absolute bottom-4 left-4 z-10 flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--glass-bg)] p-1 shadow-[var(--shadow-soft)] backdrop-blur-xl">
            <button
              type="button"
              onClick={() => canvasRef.current?.zoomIn()}
              title="放大"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <ZoomIn size={14} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={() => canvasRef.current?.zoomOut()}
              title="缩小"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <ZoomOut size={14} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={() => canvasRef.current?.fitView()}
              title="适配全屏视野"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Maximize2 size={13.5} strokeWidth={1.8} />
            </button>
            <div className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              title={paused ? "恢复星图物理动画" : "暂停星图物理动画"}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              {paused ? <Play size={13.5} strokeWidth={1.85} /> : <Pause size={13.5} strokeWidth={1.85} />}
            </button>
          </div>

          <div className="hidden items-center gap-3.5 rounded-full border border-white/10 bg-[#0a0f22]/75 px-3.5 py-1.5 text-[11px] text-slate-300 shadow-lg backdrop-blur-xl lg:flex">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{
                  backgroundColor: "#ffd17a",
                  boxShadow: "0 0 8px rgba(255,209,122,0.85)",
                }}
              />
              提炼结论
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor: "#6bb8ff",
                  boxShadow: "0 0 6px rgba(107,184,255,0.8)",
                }}
              />
              客观事实
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor: "#d39bff",
                  boxShadow: "0 0 6px rgba(211,155,255,0.8)",
                }}
              />
              经历记录
            </span>
            <span className="h-3 w-px bg-white/15" />
            <span className="text-slate-400">拖拽旋转 · 滚轮缩放 · 悬停查看</span>
          </div>
        </div>

        {/* Right Node Detail Drawer */}
        {selectedNode && (
          <aside className="absolute inset-y-3 right-3 z-20 flex w-[calc(100%-24px)] max-w-[390px] flex-col overflow-hidden rounded-[22px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/96 shadow-[var(--shadow-float)] backdrop-blur-2xl">
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: getNodeColor(selectedNode, theme) }}
                />
                <span className="rounded-full bg-[var(--bg-surface-soft)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                  {FACT_TYPE_LABEL[selectedNode.factType] || selectedNode.factType}
                </span>
                {selectedNode.state === "invalidated" ? (
                  <span className="rounded-full bg-stone-500/15 px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                    已作废
                  </span>
                ) : (
                  <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    有效
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => canvasRef.current?.focusNode(selectedNode.id)}
                  title="在星图中居中定位"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <Compass size={14} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(null);
                    setEditing(false);
                  }}
                  title="关闭详情"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <X size={15} strokeWidth={1.8} />
                </button>
              </div>
            </div>

            {/* Drawer Scroll Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5">
              {/* Memory Content / Edit Form */}
              {editing ? (
                <div className="space-y-3 rounded-[16px] border border-[var(--border-strong)] bg-[var(--bg-surface-soft)] p-3">
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-muted)]">
                      记忆正文
                    </label>
                    <textarea
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      rows={4}
                      className="w-full resize-y rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[13px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-muted)]">
                        分类 Context
                      </label>
                      <input
                        type="text"
                        value={editContext}
                        onChange={(e) => setEditContext(e.target.value)}
                        placeholder="decisions / preferences..."
                        className="w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-muted)]">
                        事实类型
                      </label>
                      <select
                        value={editFactType}
                        onChange={(e) =>
                          setEditFactType(e.target.value === "experience" ? "experience" : "world")
                        }
                        className="w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      >
                        <option value="world">客观事实 (world)</option>
                        <option value="experience">经历记录 (experience)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-muted)]">
                      关联实体（逗号分隔）
                    </label>
                    <input
                      type="text"
                      value={editEntities}
                      onChange={(e) => setEditEntities(e.target.value)}
                      placeholder="TalkTalk, 老板, Hindsight"
                      className="w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      disabled={savingEdit}
                      className="rounded-[10px] px-3 py-1.5 text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={submitEdit}
                      disabled={savingEdit || !editText.trim()}
                      className="inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--bg-bubble-user)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--text-bubble-user)] hover:opacity-90 disabled:opacity-50"
                    >
                      {savingEdit ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                      <span>保存修改</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
                    {selectedNode.text}
                  </p>

                  {selectedNode.invalidationReason && (
                    <div className="rounded-[12px] border border-amber-500/25 bg-amber-500/8 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300">
                      作废原因：{selectedNode.invalidationReason}
                    </div>
                  )}

                  {/* Metadata Grid */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--text-muted)]">
                    {selectedNode.date && <span>记录时间：{formatIsoDate(selectedNode.date)}</span>}
                    {selectedNode.context && <span>上下文：{selectedNode.context}</span>}
                  </div>

                  {/* Tags */}
                  {selectedNode.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedNode.tags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setActiveTag(activeTag === t ? null : t)}
                          title="点击按此标签筛选星图"
                          className={cn(
                            "rounded-full px-2.5 py-0.5 text-[11.5px] transition-colors",
                            activeTag === t
                              ? "bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)]"
                              : "bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                          )}
                        >
                          #{t}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Entities */}
                  {selectedNode.entities.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[var(--text-muted)]">
                        关联实体（点击高亮同类节点）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedNode.entities.map((ent) => (
                          <button
                            key={ent}
                            type="button"
                            onClick={() => setSearchQuery(ent)}
                            className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 py-0.5 text-[11.5px] text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                          >
                            {ent}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Action Bar */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {canCurateSelected ? (
                      <>
                        <button
                          type="button"
                          onClick={beginEdit}
                          className="inline-flex items-center gap-1.5 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                        >
                          <Pencil size={12.5} strokeWidth={1.85} />
                          <span>编辑</span>
                        </button>
                        {selectedNode.state === "invalidated" ? (
                          <button
                            type="button"
                            onClick={() => submitInvalidate(true)}
                            disabled={submittingInvalidate}
                            className="inline-flex items-center gap-1.5 rounded-[11px] border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[12px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/18 dark:text-emerald-300"
                          >
                            <RotateCcw size={12.5} strokeWidth={1.85} />
                            <span>恢复有效</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setInvalidateReason("");
                              setInvalidateDialogOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-[11px] border border-red-500/25 bg-red-500/8 px-3 py-1.5 text-[12px] font-medium text-red-600 transition-colors hover:bg-red-500/15 dark:text-red-400"
                          >
                            <Archive size={12.5} strokeWidth={1.85} />
                            <span>标记作废</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <div className="w-full rounded-[12px] bg-[var(--bg-surface-soft)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                        该节点为 Hindsight 自动提炼的派生结论，不可直接修改；如需修正，请点击下方「推导溯源」中的原始记忆进行编辑或作废。
                      </div>
                    )}

                    {hiddenNeighborCount > 0 && (
                      <button
                        type="button"
                        onClick={() => expandAllNeighbors(selectedNode.id)}
                        className="inline-flex items-center gap-1 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      >
                        <GitBranch size={12.5} />
                        <span>展开其余 {hiddenNeighborCount} 个关联</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Connected Neighbors Section */}
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                    关联记忆节点
                  </span>
                  <span className="text-[11.5px] text-[var(--text-muted)]">
                    共 {selectedNeighborsGrouped.reduce((acc, g) => acc + g.items.length, 0)} 条关联
                  </span>
                </div>

                {selectedNeighborsGrouped.length === 0 ? (
                  <p className="rounded-[12px] bg-[var(--bg-surface-soft)] px-3 py-4 text-center text-[12px] text-[var(--text-muted)]">
                    当前节点暂无显式关联边
                  </p>
                ) : (
                  <div className="space-y-3">
                    {selectedNeighborsGrouped.map((group) => {
                      const edgeColor = getEdgeStyle(group.linkType, theme).color;
                      return (
                        <div key={group.linkType} className="space-y-1.5">
                          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: edgeColor }}
                            />
                            <span>{group.label}</span>
                            <span className="text-[var(--text-muted)]">({group.items.length})</span>
                          </div>
                          <div className="space-y-1">
                            {group.items.slice(0, 12).map(({ edge, neighbor }) => (
                              <button
                                key={`${group.linkType}-${neighbor.id}`}
                                type="button"
                                onClick={() => handleSelectNode(neighbor.id, true)}
                                className="group flex w-full items-start gap-2 rounded-[12px] border border-transparent bg-[var(--bg-surface-soft)] px-2.5 py-2 text-left transition-all hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)]"
                              >
                                <span
                                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: getNodeColor(neighbor, theme) }}
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="line-clamp-2 text-[12.5px] leading-snug text-[var(--text-primary)]">
                                    {neighbor.text}
                                  </p>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                                    <span>{FACT_TYPE_LABEL[neighbor.factType] || neighbor.factType}</span>
                                    {edge.entityName && (
                                      <>
                                        <span>·</span>
                                        <span className="truncate">实体: {edge.entityName}</span>
                                      </>
                                    )}
                                    {edge.weight > 0 && edge.weight < 1 && (
                                      <>
                                        <span>·</span>
                                        <span>强度 {Math.round(edge.weight * 100)}%</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                                <ChevronRight
                                  size={13.5}
                                  className="mt-1 shrink-0 text-[var(--text-muted)] opacity-50 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100"
                                />
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Invalidate Confirmation Dialog */}
      <Dialog
        open={invalidateDialogOpen}
        onClose={() => setInvalidateDialogOpen(false)}
        title="确认标记该记忆作废"
        description="作废后，这条记忆将从自动召回和知识图谱中移除（不会物理删除，后续可筛选「已作废」随时一键恢复）。"
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          {selectedNode && (
            <div className="rounded-[12px] bg-[var(--bg-surface-soft)] p-3 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              <p className="line-clamp-3">{selectedNode.text}</p>
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">
              作废原因（可选）
            </label>
            <input
              type="text"
              value={invalidateReason}
              onChange={(e) => setInvalidateReason(e.target.value)}
              placeholder="例如：旧方案已推翻、配置已过期"
              autoFocus
              className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setInvalidateDialogOpen(false)}
              disabled={submittingInvalidate}
              className="rounded-[12px] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => submitInvalidate(false)}
              disabled={submittingInvalidate}
              className="inline-flex items-center gap-1.5 rounded-[12px] bg-red-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
            >
              {submittingInvalidate ? (
                <Loader2 size={13.5} className="animate-spin" />
              ) : (
                <Archive size={13.5} strokeWidth={1.85} />
              )}
              <span>确认作废</span>
            </button>
          </div>
        </div>
      </Dialog>
      </>
      )}
    </div>
  );
}
