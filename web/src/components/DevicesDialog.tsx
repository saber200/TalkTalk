import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { cleanNodeName, cn } from "@/lib/utils";
import type {
  DeviceInfo,
  NodeAccountsState,
  PendingPairing,
  RunnerNode,
} from "@/types";

interface DevicesDialogProps {
  open: boolean;
  onClose: () => void;
  nodes: RunnerNode[];
  devices: DeviceInfo[];
  pendingPairings: PendingPairing[];
  accountsByNode: Record<string, NodeAccountsState>;
  selectedNodeId: string;
  onSelectNode: (nodeId: string) => void;
  onApprovePairing: (pairId: string) => void;
  onRejectPairing: (pairId: string) => void;
  onRevokeDevice: (deviceId: string) => void;
  onRefreshAccounts: (nodeId: string) => void;
  onSwitchAccount: (nodeId: string, accountId: string) => void;
  onAddAccount: (nodeId: string) => void;
  onRemoveAccount: (nodeId: string, accountId: string) => void;
}

function quotaTone(pct: number | null): string {
  if (pct === null) return "bg-stone-400";
  if (pct >= 50) return "bg-emerald-500";
  if (pct >= 20) return "bg-amber-500";
  return "bg-red-500";
}

function parseResetDate(raw?: string | null): Date | null {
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

function formatResetCountdown(raw?: string | null, nowMs = Date.now()): { short: string; exact: string } | null {
  const d = parseResetDate(raw);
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

interface GroupedQuotaRow {
  group: string;
  fiveHour?: { percentage: number | null; resetTime?: string | null };
  weekly?: { percentage: number | null; resetTime?: string | null };
  allFull: boolean;
}

function groupAccountQuotas(
  quotas: Array<{ name: string; percentage: number | null; resetTime?: string | null }>
): GroupedQuotaRow[] {
  const map = new Map<string, GroupedQuotaRow>();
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

export function DevicesDialog({
  open,
  onClose,
  nodes,
  devices,
  pendingPairings,
  accountsByNode,
  selectedNodeId,
  onSelectNode,
  onApprovePairing,
  onRejectPairing,
  onRevokeDevice,
  onRefreshAccounts,
  onSwitchAccount,
  onAddAccount,
  onRemoveAccount,
}: DevicesDialogProps) {
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  // nodeId -> { accountId, prevUpdatedAt } held until real accounts_update confirms switch
  const [switchingMap, setSwitchingMap] = useState<
    Record<string, { accountId: string; prevUpdatedAt: number }>
  >({});
  const [expandedAccountsMap, setExpandedAccountsMap] = useState<Record<string, boolean>>({});
  // nodeId -> previous updatedAt timestamp when refresh was clicked
  const [refreshingMap, setRefreshingMap] = useState<Record<string, number>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [open]);

  // Auto-clear refreshing & switching spinners ONLY when real updated state arrives from server
  useEffect(() => {
    setRefreshingMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [nodeId, prevTs] of Object.entries(prev)) {
        const curTs = accountsByNode[nodeId]?.updatedAt || 0;
        if (curTs && curTs !== prevTs) {
          delete next[nodeId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    setSwitchingMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [nodeId, info] of Object.entries(prev)) {
        const st = accountsByNode[nodeId];
        if (!st) continue;
        const targetNowCurrent = st.accounts?.some(
          (a) => a.id === info.accountId && a.isCurrent
        );
        const tsChanged = Boolean(st.updatedAt && st.updatedAt !== info.prevUpdatedAt);
        if (targetNowCurrent || tsChanged || !st.available) {
          delete next[nodeId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [accountsByNode]);

  const handleRefreshClick = (nodeId: string) => {
    if (Object.prototype.hasOwnProperty.call(refreshingMap, nodeId)) return;
    const prevTs = accountsByNode[nodeId]?.updatedAt || 0;
    setRefreshingMap((prev) => ({ ...prev, [nodeId]: prevTs }));
    onRefreshAccounts(nodeId);
    // Fallback timeout in case device goes offline mid-refresh
    window.setTimeout(() => {
      setRefreshingMap((prev) => {
        if (!Object.prototype.hasOwnProperty.call(prev, nodeId)) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
    }, 15000);
  };

  // Merge active devices and live runner nodes
  const merged: Array<{
    nodeId: string;
    deviceId: string | null;
    nodeName: string;
    platform: string;
    ephemeral: boolean;
    online: boolean;
    busy: boolean;
  }> = [];
  const seenNodeIds = new Set<string>();

  for (const d of devices) {
    const live = nodes.find(
      (n) => n.nodeId === d.nodeId && (!d.deviceId || n.deviceId === d.deviceId)
    );
    seenNodeIds.add(d.nodeId);
    merged.push({
      nodeId: d.nodeId,
      deviceId: d.deviceId,
      nodeName: cleanNodeName(live?.nodeName || d.nodeName),
      platform: live?.platform || d.platform,
      ephemeral: Boolean(live?.ephemeral ?? d.ephemeral),
      online: Boolean(live),
      busy: Boolean(live?.busy),
    });
  }
  for (const n of nodes) {
    if (!seenNodeIds.has(n.nodeId)) {
      merged.push({
        nodeId: n.nodeId,
        deviceId: n.deviceId || null,
        nodeName: cleanNodeName(n.nodeName),
        platform: n.platform,
        ephemeral: Boolean(n.ephemeral),
        online: true,
        busy: Boolean(n.busy),
      });
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        setConfirmRevokeId(null);
        setSwitchingMap({});
        onClose();
      }}
      title="执行机器与账号管理"
      description="管理已授权设备，通过本机官方 agy CLI 直接查看实时额度与秒切多账号槽位（无需 Antigravity Tools）。"
      maxWidthClass="max-w-xl"
    >
      <div className="max-h-[70vh] space-y-5 overflow-y-auto pr-1">
        {pendingPairings.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-[12px] font-medium text-amber-600 dark:text-amber-400">
              <ShieldAlert size={14} strokeWidth={1.85} />
              <span>待审批接入请求 ({pendingPairings.length})</span>
            </div>
            {pendingPairings.map((p) => (
              <div
                key={p.pairId}
                className="rounded-[16px] border border-amber-500/25 bg-amber-500/6 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium text-[var(--text-primary)]">
                      {cleanNodeName(p.nodeName)}
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      {p.platform}
                      {p.ephemeral ? " · 临时内存模式" : ""}
                    </div>
                  </div>
                  <span className="rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[12.5px] font-semibold tracking-wider text-amber-700 dark:text-amber-300">
                    {p.pairCode}
                  </span>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onApprovePairing(p.pairId)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-emerald-600 px-3 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90"
                  >
                    <Check size={14} strokeWidth={2} />
                    <span>批准接入</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRejectPairing(p.pairId)}
                    className="inline-flex items-center justify-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[13px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
                  >
                    <X size={14} strokeWidth={1.8} />
                    <span>拒绝</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[12px] font-medium text-[var(--text-muted)]">
            <span>选择当前设备 ({merged.length})</span>
            <span className="text-[11px] font-normal">点击设备即可切换视角</span>
          </div>

          {merged.length === 0 ? (
            <div className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-4 py-7 text-center text-[13px] text-[var(--text-muted)]">
              暂无已授权机器，在 Mac 或掌机启动 Runner 即可发起配对。
            </div>
          ) : (
            <div className="space-y-3">
              {merged.map((n) => {
                const isSelected = selectedNodeId === n.nodeId;
                const isConfirming = confirmRevokeId === n.deviceId;
                const accState = accountsByNode[n.nodeId];

                return (
                  <div
                    key={n.deviceId || n.nodeId}
                    className={cn(
                      "rounded-[18px] border transition-all",
                      !n.online && !isSelected && "opacity-75",
                      isSelected
                        ? "border-emerald-500/45 bg-emerald-500/8"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] hover:border-[var(--border-strong)]"
                    )}
                  >
                    {/* Device Header Row */}
                    <div
                      onClick={() => {
                        if (!isSelected) {
                          onSelectNode(n.nodeId);
                        }
                        onClose();
                      }}
                      className="flex cursor-pointer items-center gap-3 p-3.5"
                    >
                      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-xs">
                        <Laptop size={16} strokeWidth={1.75} />
                        <span
                          className={cn(
                            "absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-surface)]",
                            !n.online
                              ? "bg-stone-400"
                              : n.busy
                                ? "bg-amber-500"
                                : "bg-emerald-500"
                          )}
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[14px] font-medium text-[var(--text-primary)]">
                            {n.nodeName}
                          </span>
                          {isSelected ? (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                              当前设备
                            </span>
                          ) : (
                            <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                              点击切换
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                          {n.platform} · {n.online ? (n.busy ? "执行中" : "在线待命") : "已离线"}
                          {n.ephemeral ? " · 临时" : ""}
                        </div>
                      </div>

                      {n.deviceId && (
                        <div
                          className="shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isConfirming ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  onRevokeDevice(n.deviceId!);
                                  setConfirmRevokeId(null);
                                }}
                                className="rounded-lg bg-red-600 px-2.5 py-1 text-[12px] font-medium text-white hover:bg-red-700"
                              >
                                确认吊销
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeId(null)}
                                className="rounded-lg px-2 py-1 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)]"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(n.deviceId)}
                              title="吊销设备工牌"
                              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 size={14} strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Antigravity Tools Accounts Sub-panel (collapsed by default for non-active devices) */}
                    {n.online && (() => {
                      const isAccExpanded =
                        expandedAccountsMap[n.nodeId] !== undefined
                          ? expandedAccountsMap[n.nodeId]
                          : isSelected;
                      return (
                      <div className="border-t border-[var(--border-subtle)] px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAccountsMap((prev) => ({
                                ...prev,
                                [n.nodeId]: !isAccExpanded,
                              }))
                            }
                            className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {isAccExpanded ? (
                              <ChevronDown size={13} strokeWidth={1.9} />
                            ) : (
                              <ChevronRight size={13} strokeWidth={1.9} />
                            )}
                            <KeyRound size={12.5} strokeWidth={1.8} />
                            <span>
                              Antigravity 账号
                              {accState?.available ? ` (${accState.accounts.length})` : ""}
                            </span>
                          </button>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onAddAccount(n.nodeId)}
                              title="拉起官方 agy login 添加独立多账号槽位"
                              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                            >
                              <Plus size={11} strokeWidth={2.1} />
                              <span>添加账号</span>
                            </button>
                            {(() => {
                              const isRefreshing = Object.prototype.hasOwnProperty.call(
                                refreshingMap,
                                n.nodeId
                              );
                              return (
                                <button
                                  type="button"
                                  disabled={isRefreshing}
                                  onClick={() => handleRefreshClick(n.nodeId)}
                                  className={cn(
                                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] transition-colors",
                                    isRefreshing
                                      ? "cursor-not-allowed text-[var(--text-muted)] opacity-65"
                                      : "text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                                  )}
                                >
                                  <RefreshCw
                                    size={11}
                                    strokeWidth={1.85}
                                    className={cn(isRefreshing && "animate-spin")}
                                  />
                                  <span>{isRefreshing ? "刷新中..." : "刷新额度"}</span>
                                </button>
                              );
                            })()}
                          </div>
                        </div>

                        {isAccExpanded && (
                        <div className="mt-2.5">
                        {!accState ? (
                          <div className="text-[12px] text-[var(--text-muted)]">
                            当前 Runner 尚未上报账号（请先升级并重启该设备 Runner）。
                          </div>
                        ) : !accState.available ? (
                          <div className="rounded-[12px] bg-[var(--bg-surface)] px-3 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
                            {accState.message || "未连接到本机 Antigravity Tools"}
                          </div>
                        ) : accState.accounts.length === 0 ? (
                          <div className="text-[12px] text-[var(--text-muted)]">
                            Antigravity Tools 中暂无已登录账号。
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {accState.accounts.map((acc) => {
                              const nodeSwitch = switchingMap[n.nodeId];
                              const isSwitchingThis = nodeSwitch?.accountId === acc.id;
                              const isNodeSwitching = Boolean(nodeSwitch);
                              return (
                                <div
                                  key={acc.id}
                                  className={cn(
                                    "rounded-[12px] border px-3 py-2 transition-colors",
                                    acc.isCurrent
                                      ? "border-emerald-500/35 bg-[var(--bg-surface)]"
                                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/70"
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5">
                                        <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                                          {acc.email || acc.name}
                                        </span>
                                        {acc.tier && /默认/.test(acc.tier) && (
                                          <span className="shrink-0 rounded-full bg-[var(--bg-surface-soft)] px-1.5 py-0 text-[10px] text-[var(--text-muted)]">
                                            默认
                                          </span>
                                        )}
                                      </div>
                                      {acc.quotas && acc.quotas.length > 0 && (
                                        <div className="mt-1.5 space-y-1">
                                          {groupAccountQuotas(acc.quotas).map((row) => {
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
                                                ? formatResetCountdown(row.fiveHour.resetTime, nowMs)
                                                : null;
                                            const wReset =
                                              row.weekly && row.weekly.percentage !== 100
                                                ? formatResetCountdown(row.weekly.resetTime, nowMs)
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
                                                    title={fReset ? `5h 额度重置时间：${fReset.exact}` : undefined}
                                                    className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                                                  >
                                                    <span
                                                      className={cn(
                                                        "h-1.5 w-1.5 rounded-full",
                                                        quotaTone(row.fiveHour.percentage)
                                                      )}
                                                    />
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
                                                    title={wReset ? `周额度重置时间：${wReset.exact}` : undefined}
                                                    className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                                                  >
                                                    <span
                                                      className={cn(
                                                        "h-1.5 w-1.5 rounded-full",
                                                        quotaTone(row.weekly.percentage)
                                                      )}
                                                    />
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
                                    </div>

                                    <div className="flex shrink-0 items-center gap-1">
                                      {acc.isCurrent ? (
                                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300">
                                          <Check size={12} strokeWidth={2.2} />
                                          <span>当前使用</span>
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={isNodeSwitching || acc.disabled}
                                          onClick={() => {
                                            if (switchingMap[n.nodeId]) return;
                                            const prevTs = accountsByNode[n.nodeId]?.updatedAt || 0;
                                            setSwitchingMap((prev) => ({
                                              ...prev,
                                              [n.nodeId]: { accountId: acc.id, prevUpdatedAt: prevTs },
                                            }));
                                            onSwitchAccount(n.nodeId, acc.id);
                                            // Safety net only if runner drops offline mid-switch
                                            window.setTimeout(() => {
                                              setSwitchingMap((cur) =>
                                                cur[n.nodeId]?.accountId === acc.id
                                                  ? (() => {
                                                      const copy = { ...cur };
                                                      delete copy[n.nodeId];
                                                      return copy;
                                                    })()
                                                  : cur
                                              );
                                            }, 25000);
                                          }}
                                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] transition-all hover:bg-[var(--bg-bubble-user)] hover:text-[var(--text-bubble-user)] disabled:cursor-not-allowed disabled:opacity-45"
                                        >
                                          {isSwitchingThis ? (
                                            <Loader2 size={11.5} className="animate-spin" />
                                          ) : (
                                            <ArrowLeftRight size={11.5} strokeWidth={1.9} />
                                          )}
                                          <span>{isSwitchingThis ? "切换中..." : "切换"}</span>
                                        </button>
                                      )}
                                      {acc.removable && (
                                        <button
                                          type="button"
                                          title="移除此独立账号槽位"
                                          onClick={() => onRemoveAccount(n.nodeId, acc.id)}
                                          className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-500"
                                        >
                                          <Trash2 size={12.5} strokeWidth={1.8} />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        </div>
                        )}
                      </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
