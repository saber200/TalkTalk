import { useState } from "react";
import { Check, Laptop, ShieldAlert, Trash2, X } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";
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
      nodeName: live?.nodeName || d.nodeName,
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
        nodeName: n.nodeName,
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
        onClose();
      }}
      title="执行机器与配对管理"
      description="点击在线设备可固定为优先执行节点；吊销工牌会立即踢下线并失效。"
      maxWidthClass="max-w-lg"
    >
      <div className="max-h-[65vh] space-y-5 overflow-y-auto pr-1">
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
                      {p.nodeName}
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

        <div className="space-y-2">
          <div className="flex items-center justify-between text-[12px] font-medium text-[var(--text-muted)]">
            <span>已授权机器 ({merged.length})</span>
            {selectedNodeId && (
              <button
                type="button"
                onClick={() => onSelectNode("")}
                className="text-[12px] text-[var(--text-secondary)] underline underline-offset-2 hover:text-[var(--text-primary)]"
              >
                恢复自动选择
              </button>
            )}
          </div>

          {merged.length === 0 ? (
            <div className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-4 py-7 text-center text-[13px] text-[var(--text-muted)]">
              暂无已授权机器，在 Mac 或掌机启动 Runner 即可发起配对。
            </div>
          ) : (
            <div className="space-y-2">
              {merged.map((n) => {
                const isSelected = n.online && selectedNodeId === n.nodeId;
                const isConfirming = confirmRevokeId === n.deviceId;
                return (
                  <div
                    key={n.deviceId || n.nodeId}
                    onClick={() => {
                      if (!n.online) return;
                      onSelectNode(isSelected ? "" : n.nodeId);
                    }}
                    className={cn(
                      "flex items-center gap-3 rounded-[16px] border p-3 transition-all",
                      n.online ? "cursor-pointer" : "opacity-60",
                      isSelected
                        ? "border-emerald-500/40 bg-emerald-500/8"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] hover:bg-[var(--bg-surface-hover)]"
                    )}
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
                        {isSelected && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                            当前指定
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
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
