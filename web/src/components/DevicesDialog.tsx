import { useState } from "react";
import { Check, Laptop, ShieldAlert, Trash2, X } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { cleanNodeName, cn } from "@/lib/utils";
import type { DeviceInfo, PendingPairing, RunnerNode } from "@/types";

interface DevicesDialogProps {
  open: boolean;
  onClose: () => void;
  nodes: RunnerNode[];
  devices: DeviceInfo[];
  pendingPairings: PendingPairing[];
  selectedNodeId: string;
  onSelectNode: (nodeId: string) => void;
  onApprovePairing: (pairId: string) => void;
  onRejectPairing: (pairId: string) => void;
  onRevokeDevice: (deviceId: string) => void;
}

export function DevicesDialog({
  open,
  onClose,
  nodes,
  devices,
  pendingPairings,
  selectedNodeId,
  onSelectNode,
  onApprovePairing,
  onRejectPairing,
  onRevokeDevice,
}: DevicesDialogProps) {
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const mergedDevices = (() => {
    const map = new Map<
      string,
      {
        nodeId: string;
        deviceId: string | null;
        nodeName: string;
        platform: string;
        online: boolean;
        busy: boolean;
        ephemeral?: boolean;
      }
    >();
    for (const d of devices) {
      map.set(d.nodeId, {
        nodeId: d.nodeId,
        deviceId: d.deviceId,
        nodeName: cleanNodeName(d.nodeName),
        platform: d.platform,
        online: Boolean(d.online),
        busy: Boolean(d.busy),
        ephemeral: d.ephemeral,
      });
    }
    for (const n of nodes) {
      const existing = map.get(n.nodeId);
      map.set(n.nodeId, {
        nodeId: n.nodeId,
        deviceId: existing?.deviceId || n.deviceId || null,
        nodeName: cleanNodeName(n.nodeName),
        platform: n.platform,
        online: true,
        busy: Boolean(n.busy),
        ephemeral: n.ephemeral,
      });
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.nodeName.localeCompare(b.nodeName);
    });
  })();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="设备配对与管理"
      description="管理已授权的在线设备、审批新机器配对或吊销旧设备权限（Antigravity 多账号统一在「设置 → 模型」中管理）。"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        {pendingPairings.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-amber-600 dark:text-amber-400">
              <ShieldAlert size={13.5} />
              <span>等待审批的新设备 ({pendingPairings.length})</span>
            </div>
            {pendingPairings.map((p) => (
              <div
                key={p.pairId}
                className="flex items-center justify-between gap-3 rounded-[14px] border border-amber-500/30 bg-amber-500/8 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                    {cleanNodeName(p.nodeName)}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                    配对码：<span className="font-mono font-semibold text-amber-600 dark:text-amber-400">{p.pairCode}</span> · {p.platform}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onApprovePairing(p.pairId)}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-emerald-600 px-3 text-[12px] font-medium text-white hover:bg-emerald-700"
                  >
                    <Check size={13} />
                    <span>批准</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRejectPairing(p.pairId)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
            <span>已授权设备 ({mergedDevices.length})</span>
            <span>点击设备可快速切换当前视角</span>
          </div>

          {mergedDevices.length === 0 ? (
            <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/50 px-4 py-6 text-center text-[13px] text-[var(--text-muted)]">
              暂无已绑定设备，请先在一台电脑上启动 TalkTalk 桌面端。
            </div>
          ) : (
            <div className="space-y-2">
              {mergedDevices.map((n) => {
                const isSelected = selectedNodeId === n.nodeId;
                const isConfirming = Boolean(n.deviceId && confirmRevokeId === n.deviceId);
                return (
                  <div
                    key={n.nodeId}
                    onClick={() => onSelectNode(n.nodeId)}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-[16px] border px-3.5 py-3 transition-all",
                      isSelected
                        ? "border-emerald-500/40 bg-emerald-500/[0.06]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/60 hover:border-[var(--border-strong)]"
                    )}
                  >
                    <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                      <Laptop size={16} strokeWidth={1.75} />
                      <span
                        className={cn(
                          "absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-surface)]",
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
                      <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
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
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
