import { useMemo, useState } from "react";
import { Bell, Clock, Plus, Repeat, Trash2, XCircle } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";
import type { ReminderItem, SessionInfo } from "@/types";

interface RemindersDialogProps {
  open: boolean;
  onClose: () => void;
  reminders: ReminderItem[];
  activeSession: SessionInfo | null;
  onCreate: (payload: {
    sessionId: string;
    botId: string;
    content: string;
    triggerAt: number;
    repeat: "none" | "daily" | "weekly";
    wakeAssistant: boolean;
  }) => void;
  onCancel: (reminderId: string) => void;
  onDelete: (reminderId: string) => void;
}

function defaultDateTimeLocal() {
  const d = new Date(Date.now() + 30 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatTriggerLabel(ts: number) {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function RemindersDialog({
  open,
  onClose,
  reminders,
  activeSession,
  onCreate,
  onCancel,
  onDelete,
}: RemindersDialogProps) {
  const [content, setContent] = useState("");
  const [dateTime, setDateTime] = useState(defaultDateTimeLocal);
  const [repeat, setRepeat] = useState<"none" | "daily" | "weekly">("none");
  const [wakeAssistant, setWakeAssistant] = useState(false);

  const pendingList = useMemo(
    () => reminders.filter((r) => r.status === "pending"),
    [reminders]
  );
  const historyList = useMemo(
    () => reminders.filter((r) => r.status !== "pending").slice(0, 15),
    [reminders]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    const ts = new Date(dateTime).getTime();
    if (!trimmed || !Number.isFinite(ts)) return;
    onCreate({
      sessionId: activeSession?.id || "",
      botId: activeSession?.botId || "edith",
      content: trimmed,
      triggerAt: ts,
      repeat,
      wakeAssistant,
    });
    setContent("");
    setDateTime(defaultDateTimeLocal());
    setRepeat("none");
    setWakeAssistant(false);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="云端定时提醒"
      description="时钟只送信，队列空不叫模型。也可以直接在助理聊天里说「明天下午3点提醒我…」自动创建。"
    >
      <div className="space-y-5">
        {/* Quick Create Form */}
        <form
          onSubmit={handleSubmit}
          className="space-y-3 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/70 p-3.5"
        >
          <input
            type="text"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="提醒内容，例如：发一条大咪福宝抖音视频"
            maxLength={120}
            className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[13.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
          />

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="datetime-local"
              value={dateTime}
              onChange={(e) => setDateTime(e.target.value)}
              className="min-w-[185px] flex-1 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
            <select
              value={repeat}
              onChange={(e) => setRepeat(e.target.value as "none" | "daily" | "weekly")}
              className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none"
            >
              <option value="none">仅一次</option>
              <option value="daily">每天重复</option>
              <option value="weekly">每周重复</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={wakeAssistant}
                onChange={(e) => setWakeAssistant(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-violet-600"
              />
              <span>到点同时唤醒助理跟进（默认仅推送提醒）</span>
            </label>
            <button
              type="submit"
              disabled={!content.trim()}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-violet-600 px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Plus size={13.5} strokeWidth={2.2} />
              <span>添加提醒</span>
            </button>
          </div>
        </form>

        {/* Pending Reminders */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[12px] font-medium text-[var(--text-muted)]">
            <span>待触发（{pendingList.length}）</span>
          </div>
          {pendingList.length === 0 ? (
            <div className="rounded-[14px] border border-dashed border-[var(--border-subtle)] py-6 text-center text-[12.5px] text-[var(--text-muted)]">
              暂无待触发提醒，云端心跳当前零消耗待命中
            </div>
          ) : (
            <div className="max-h-56 space-y-2 overflow-y-auto pr-0.5">
              {pendingList.map((r) => (
                <div
                  key={r.id}
                  className="flex items-start justify-between gap-3 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--text-primary)]">
                      <Bell size={13} className="shrink-0 text-amber-500" />
                      <span className="truncate">{r.content}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={11} />
                        {formatTriggerLabel(r.triggerAt)}
                      </span>
                      {r.repeat !== "none" && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-violet-500/10 px-2 py-0.5 text-violet-600 dark:text-violet-400">
                          <Repeat size={10} />
                          {r.repeat === "daily" ? "每天" : "每周"}
                        </span>
                      )}
                      {r.wakeAssistant && (
                        <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-emerald-600 dark:text-emerald-400">
                          自动唤醒助理
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onCancel(r.id)}
                    title="取消此提醒"
                    className="mt-0.5 shrink-0 rounded-full p-1 text-[var(--text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-500"
                  >
                    <XCircle size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Fired / Cancelled */}
        {historyList.length > 0 && (
          <div className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--text-muted)]">
              最近记录（{historyList.length}）
            </div>
            <div className="max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
              {historyList.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-[12px] bg-[var(--bg-surface-soft)]/70 px-3 py-2 text-[12px]"
                >
                  <div className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "mr-1.5 rounded-full px-1.5 py-0.5 text-[10.5px]",
                        r.status === "fired"
                          ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                          : "bg-zinc-500/12 text-[var(--text-muted)]"
                      )}
                    >
                      {r.status === "fired" ? "已提醒" : "已取消"}
                    </span>
                    <span className="truncate text-[var(--text-secondary)]">{r.content}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDelete(r.id)}
                    title="删除记录"
                    className="shrink-0 rounded-full p-1 text-[var(--text-muted)] hover:text-red-500"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
