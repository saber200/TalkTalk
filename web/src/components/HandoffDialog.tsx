import { useEffect, useMemo, useState } from "react";
import { Check, Forward, Laptop, MessageSquare, MessageSquarePlus, Sparkles } from "lucide-react";
import { AvatarOrb } from "@/components/AvatarOrb";
import { Dialog } from "@/components/ui/Dialog";
import { cleanNodeName, cn, formatShortDate } from "@/lib/utils";
import type { BotInfo, DeviceInfo, RunnerNode, SessionInfo } from "@/types";

interface HandoffDialogProps {
  open: boolean;
  onClose: () => void;
  sourceSession: SessionInfo | null;
  sourceMessageCount: number;
  bots: BotInfo[];
  sessions: SessionInfo[];
  nodes?: RunnerNode[];
  devices?: DeviceInfo[];
  currentNodeId?: string | null;
  onConfirm: (payload: {
    sourceSessionId: string;
    targetBotId: string;
    targetNodeId?: string | null;
    targetSessionMode: "existing" | "new";
    targetSessionId?: string | null;
    note: string;
  }) => void;
}

const isMainAssistantSession = (s: SessionInfo) =>
  s.title === "主会话" || /^主会话/.test(s.title || "");

export function HandoffDialog({
  open,
  onClose,
  sourceSession,
  sourceMessageCount,
  bots,
  sessions,
  nodes = [],
  devices = [],
  currentNodeId = null,
  onConfirm,
}: HandoffDialogProps) {
  const [selectedBotId, setSelectedBotId] = useState<string>("");
  const [selectedTargetNodeId, setSelectedTargetNodeId] = useState<string>("");
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [selectedTargetSessionId, setSelectedTargetSessionId] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const availableTargets = useMemo(() => {
    const map = new Map<string, { nodeId: string; name: string; online: boolean }>();
    for (const d of devices) {
      if (!d.nodeId) continue;
      map.set(d.nodeId, {
        nodeId: d.nodeId,
        name: cleanNodeName(d.nodeName || d.nodeId),
        online: Boolean(d.online),
      });
    }
    for (const n of nodes) {
      if (!n.nodeId) continue;
      const existing = map.get(n.nodeId);
      map.set(n.nodeId, {
        nodeId: n.nodeId,
        name: cleanNodeName(n.nodeName || existing?.name || n.nodeId),
        online: true,
      });
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.nodeId === currentNodeId) return -1;
      if (b.nodeId === currentNodeId) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [devices, nodes, currentNodeId]);

  useEffect(() => {
    if (!open) return;
    setNote("");
    const initialNode =
      currentNodeId || sourceSession?.nodeId || availableTargets[0]?.nodeId || "";
    setSelectedTargetNodeId(initialNode);
    if (bots.length > 0) {
      const preferred =
        (sourceSession?.invokeBotId && bots.find((b) => b.id === sourceSession.invokeBotId)?.id) ||
        bots.find((b) => b.id !== sourceSession?.botId)?.id ||
        bots[0].id;
      setSelectedBotId(preferred);
    }
  }, [open, bots, sourceSession?.id, sourceSession?.invokeBotId, sourceSession?.botId, sourceSession?.nodeId, currentNodeId, availableTargets]);

  const selectedBot = useMemo(
    () => bots.find((b) => b.id === selectedBotId) || null,
    [bots, selectedBotId]
  );

  const selectedNodeInfo = useMemo(
    () => availableTargets.find((t) => t.nodeId === selectedTargetNodeId) || null,
    [availableTargets, selectedTargetNodeId]
  );

  const activeTargetSessions = useMemo(() => {
    if (!selectedBotId) return [];
    const targetNodeId = selectedTargetNodeId || currentNodeId || sourceSession?.nodeId || null;
    return sessions
      .filter((s) => {
        if (s.kind !== "assistant" || s.botId !== selectedBotId || s.archived) return false;
        if (s.id === sourceSession?.id) return false;
        if (targetNodeId && s.nodeId && s.nodeId !== targetNodeId) return false;
        return true;
      })
      .sort((a, b) => {
        const aMain = isMainAssistantSession(a) ? 1 : 0;
        const bMain = isMainAssistantSession(b) ? 1 : 0;
        if (aMain !== bMain) return bMain - aMain;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
  }, [sessions, selectedBotId, selectedTargetNodeId, currentNodeId, sourceSession?.id, sourceSession?.nodeId]);

  useEffect(() => {
    if (!open) return;
    if (activeTargetSessions.length > 0) {
      setMode("existing");
      setSelectedTargetSessionId((prev) =>
        prev && activeTargetSessions.some((s) => s.id === prev)
          ? prev
          : activeTargetSessions[0].id
      );
    } else {
      setMode("new");
      setSelectedTargetSessionId(null);
    }
  }, [open, selectedBotId, selectedTargetNodeId, activeTargetSessions]);

  const handleSubmit = () => {
    if (!sourceSession || !selectedBotId) return;
    const chosenId =
      mode === "existing"
        ? selectedTargetSessionId || activeTargetSessions[0]?.id || null
        : null;
    onConfirm({
      sourceSessionId: sourceSession.id,
      targetBotId: selectedBotId,
      targetNodeId: selectedTargetNodeId || null,
      targetSessionMode: chosenId ? "existing" : "new",
      targetSessionId: chosenId,
      note: note.trim(),
    });
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="发给助理继续聊"
      description={
        sourceSession
          ? `将「${sourceSession.title}」（${sourceMessageCount} 条有效消息）自动压缩后移交给指定助理`
          : undefined
      }
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        {/* Target Device Picker */}
        {availableTargets.length > 0 && (
          <div>
            <label className="mb-2 block text-[12.5px] font-medium text-[var(--text-secondary)]">
              选择目标设备
            </label>
            <div className="flex flex-wrap gap-2">
              {availableTargets.map((dev) => {
                const active = dev.nodeId === selectedTargetNodeId;
                return (
                  <button
                    key={dev.nodeId}
                    type="button"
                    onClick={() => setSelectedTargetNodeId(dev.nodeId)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] transition-all",
                      active
                        ? "border-[var(--border-strong)] bg-[var(--bg-surface-soft)] font-medium text-[var(--text-primary)] shadow-xs"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                    )}
                  >
                    <Laptop size={13} strokeWidth={1.85} className="shrink-0 opacity-80" />
                    <span
                      className={cn(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        dev.online ? "bg-emerald-500" : "bg-stone-400"
                      )}
                    />
                    <span className="max-w-[140px] truncate">{dev.name}</span>
                    {!dev.online && (
                      <span className="text-[10.5px] text-[var(--text-muted)]">离线</span>
                    )}
                    {active && <Check size={12.5} strokeWidth={2.2} className="text-emerald-500" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Target Assistant Picker */}
        <div>
          <label className="mb-2 block text-[12.5px] font-medium text-[var(--text-secondary)]">
            选择目标助理
          </label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {bots.map((b) => {
              const active = b.id === selectedBotId;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBotId(b.id)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-[16px] border px-3 py-2.5 text-left transition-all",
                    active
                      ? "border-[var(--border-strong)] bg-[var(--bg-surface-soft)] shadow-xs"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                  )}
                >
                  <AvatarOrb botId={b.id} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                        {b.name}
                      </span>
                      {active && (
                        <Check size={13} strokeWidth={2.2} className="shrink-0 text-emerald-500" />
                      )}
                    </div>
                    <p className="truncate text-[11.5px] text-[var(--text-muted)]">
                      {b.role || "专属助理"}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Target Session Picker */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <label className="text-[12.5px] font-medium text-[var(--text-secondary)]">
              投递到哪个会话
              {selectedNodeInfo ? (
                <span className="ml-1.5 text-[11px] font-normal text-[var(--text-muted)]">
                  · {selectedNodeInfo.name}
                </span>
              ) : null}
            </label>
            {activeTargetSessions.length > 0 && (
              <span className="text-[11px] text-[var(--text-muted)]">
                共 {activeTargetSessions.length} 个活跃会话
              </span>
            )}
          </div>
          <div className="max-h-[192px] space-y-1.5 overflow-y-auto pr-0.5">
            {activeTargetSessions.map((sess) => {
              const active = mode === "existing" && selectedTargetSessionId === sess.id;
              const isMain = isMainAssistantSession(sess);
              return (
                <button
                  key={sess.id}
                  type="button"
                  onClick={() => {
                    setMode("existing");
                    setSelectedTargetSessionId(sess.id);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-[14px] border px-3 py-2 text-left text-[12.5px] transition-all",
                    active
                      ? "border-[var(--border-strong)] bg-[var(--bg-surface-soft)] font-medium text-[var(--text-primary)] shadow-xs"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                  )}
                >
                  <MessageSquare
                    size={14}
                    strokeWidth={1.8}
                    className={cn(
                      "shrink-0",
                      active ? "text-violet-600 dark:text-violet-400" : "text-[var(--text-muted)]"
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{sess.title || "未命名对话"}</span>
                      {isMain && (
                        <span className="shrink-0 rounded-full bg-violet-500/12 px-1.5 py-0.5 text-[10px] font-medium text-violet-600 dark:text-violet-400">
                          主会话
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-normal text-[var(--text-muted)]">
                    {formatShortDate(sess.updatedAt)}
                  </span>
                  {active && (
                    <Check size={13} strokeWidth={2.2} className="shrink-0 text-emerald-500" />
                  )}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                setMode("new");
                setSelectedTargetSessionId(null);
              }}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-[14px] border px-3 py-2 text-left text-[12.5px] transition-all",
                mode === "new"
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface-soft)] font-medium text-[var(--text-primary)] shadow-xs"
                  : "border-dashed border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
              )}
            >
              <MessageSquarePlus
                size={14}
                strokeWidth={1.8}
                className={cn(
                  "shrink-0",
                  mode === "new" ? "text-violet-600 dark:text-violet-400" : "text-[var(--text-muted)]"
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate">新建专属对话</div>
                <div className="truncate text-[11px] font-normal text-[var(--text-muted)]">
                  独立开一条新线程
                </div>
              </div>
              {mode === "new" && (
                <Check size={13} strokeWidth={2.2} className="shrink-0 text-emerald-500" />
              )}
            </button>
          </div>
        </div>

        {/* Optional Note */}
        <div>
          <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--text-secondary)]">
            顺便交代一句（可选）
          </label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={400}
            placeholder="例如：下班了我在手机上跟进，你帮我接着梳理下一步计划..."
            className="w-full resize-none rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
          />
        </div>

        {/* Compression & Traceability Hint */}
        <div className="flex items-start gap-2 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/70 px-3 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
          <Sparkles size={13.5} strokeWidth={1.8} className="mt-0.5 shrink-0 text-violet-500" />
          <span>
            600 字以内将原文无损直传；较长对话由本机 AI 生成 Antigravity 风格结构化交接单（围绕你的附言重点保真），生成可追溯卡片后，
            {selectedBot?.name || "助理"}会自动确认接手。
          </span>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[var(--border-subtle)] px-4 py-1.5 text-[13px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!selectedBotId || sourceMessageCount === 0}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-bubble-user)] px-4 py-1.5 text-[13px] font-medium text-[var(--text-bubble-user)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Forward size={13.5} strokeWidth={1.9} />
            <span>压缩并发送给 {selectedBot?.name || "助理"}</span>
          </button>
        </div>
      </div>
    </Dialog>
  );
}
