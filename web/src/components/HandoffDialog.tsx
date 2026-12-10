import { useEffect, useMemo, useState } from "react";
import { Check, Forward, Layers, MessageSquarePlus, Sparkles } from "lucide-react";
import { AvatarOrb } from "@/components/AvatarOrb";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";
import type { BotInfo, SessionInfo } from "@/types";

interface HandoffDialogProps {
  open: boolean;
  onClose: () => void;
  sourceSession: SessionInfo | null;
  sourceMessageCount: number;
  bots: BotInfo[];
  sessions: SessionInfo[];
  onConfirm: (payload: {
    sourceSessionId: string;
    targetBotId: string;
    targetSessionMode: "existing" | "new";
    targetSessionId?: string | null;
    note: string;
  }) => void;
}

export function HandoffDialog({
  open,
  onClose,
  sourceSession,
  sourceMessageCount,
  bots,
  sessions,
  onConfirm,
}: HandoffDialogProps) {
  const [selectedBotId, setSelectedBotId] = useState<string>("");
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setNote("");
    setMode("existing");
    if (bots.length > 0) {
      const preferred =
        (sourceSession?.invokeBotId && bots.find((b) => b.id === sourceSession.invokeBotId)?.id) ||
        bots.find((b) => b.id !== sourceSession?.botId)?.id ||
        bots[0].id;
      setSelectedBotId(preferred);
    }
  }, [open, bots, sourceSession?.id, sourceSession?.invokeBotId, sourceSession?.botId]);

  const selectedBot = useMemo(
    () => bots.find((b) => b.id === selectedBotId) || null,
    [bots, selectedBotId]
  );

  const latestTargetSession = useMemo(() => {
    if (!selectedBotId) return null;
    const list = sessions
      .filter((s) => s.kind === "assistant" && s.botId === selectedBotId && !s.archived)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return list[0] || null;
  }, [sessions, selectedBotId]);

  const handleSubmit = () => {
    if (!sourceSession || !selectedBotId) return;
    onConfirm({
      sourceSessionId: sourceSession.id,
      targetBotId: selectedBotId,
      targetSessionMode: mode,
      targetSessionId: mode === "existing" ? latestTargetSession?.id || null : null,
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

        {/* Target Session Mode */}
        <div>
          <label className="mb-2 block text-[12.5px] font-medium text-[var(--text-secondary)]">
            投递到哪里
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode("existing")}
              className={cn(
                "flex items-center gap-2 rounded-[14px] border px-3 py-2 text-left text-[12.5px] transition-all",
                mode === "existing"
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface-soft)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              )}
            >
              <Layers size={14} strokeWidth={1.8} className="shrink-0" />
              <div className="min-w-0">
                <div className="truncate">TA 的最近对话</div>
                {latestTargetSession && (
                  <div className="truncate text-[11px] font-normal text-[var(--text-muted)]">
                    {latestTargetSession.title}
                  </div>
                )}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setMode("new")}
              className={cn(
                "flex items-center gap-2 rounded-[14px] border px-3 py-2 text-left text-[12.5px] transition-all",
                mode === "new"
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface-soft)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              )}
            >
              <MessageSquarePlus size={14} strokeWidth={1.8} className="shrink-0" />
              <div className="min-w-0">
                <div className="truncate">新建专属对话</div>
                <div className="truncate text-[11px] font-normal text-[var(--text-muted)]">
                  独立开一条新线程
                </div>
              </div>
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
            发送前会自动压缩长对话并折叠冗长代码块，防爆上下文省 token；生成可追溯移交卡片后，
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
