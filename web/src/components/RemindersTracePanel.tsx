import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Clock,
  History,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ReminderItem, SessionInfo } from "@/types";

interface RemindersTracePanelProps {
  reminders: ReminderItem[];
  sessions: SessionInfo[];
  activeSession: SessionInfo | null;
  searchQuery: string;
  onCreate: (payload: {
    sessionId: string;
    botId: string;
    content: string;
    triggerAt: number;
    repeat: "none" | "daily" | "weekly";
    wakeAssistant: boolean;
  }) => void;
  onComplete: (reminderId: string) => void;
  onReopen: (reminderId: string, triggerAt?: number) => void;
  onCancel: (reminderId: string) => void;
  onDelete: (reminderId: string) => void;
  onJumpToSession: (sessionId: string) => void;
}

type ReminderStatusFilter = "all" | "pending" | "fired" | "completed" | "cancelled";

function defaultDateTimeLocal() {
  const d = new Date(Date.now() + 30 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateTime(ts?: number | null) {
  if (!ts) return "—";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const STATUS_META: Record<
  ReminderItem["status"],
  { label: string; badgeClass: string }
> = {
  pending: {
    label: "待触发",
    badgeClass: "border-amber-500/35 bg-amber-500/12 text-amber-300",
  },
  fired: {
    label: "已提醒 · 待确认",
    badgeClass: "border-violet-500/35 bg-violet-500/15 text-violet-300",
  },
  completed: {
    label: "已完成",
    badgeClass: "border-emerald-500/35 bg-emerald-500/12 text-emerald-300",
  },
  cancelled: {
    label: "已取消",
    badgeClass: "border-white/15 bg-white/6 text-zinc-400",
  },
};

export function RemindersTracePanel({
  reminders,
  sessions,
  activeSession,
  searchQuery,
  onCreate,
  onComplete,
  onReopen,
  onCancel,
  onDelete,
  onJumpToSession,
}: RemindersTracePanelProps) {
  const [statusFilter, setStatusFilter] = useState<ReminderStatusFilter>("all");
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [content, setContent] = useState("");
  const [dateTime, setDateTime] = useState(defaultDateTimeLocal);
  const [repeat, setRepeat] = useState<"none" | "daily" | "weekly">("none");
  const [wakeAssistant, setWakeAssistant] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const sessionMap = useMemo(() => {
    const m = new Map<string, SessionInfo>();
    for (const s of sessions) m.set(s.id, s);
    return m;
  }, [sessions]);

  const counts = useMemo(() => {
    const c = { all: reminders.length, pending: 0, fired: 0, completed: 0, cancelled: 0 };
    for (const r of reminders) {
      if (r.status in c) c[r.status as keyof typeof c] += 1;
    }
    return c;
  }, [reminders]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reminders.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (!q) return true;
      const hay = `${r.title} ${r.content} ${r.source || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [reminders, statusFilter, searchQuery]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    const ts = new Date(dateTime).getTime();
    if (!trimmed || !Number.isFinite(ts)) return;
    const defaultAssistantSess =
      activeSession?.kind === "assistant"
        ? activeSession
        : sessions.find((s) => s.kind === "assistant" && !s.archived) || null;
    onCreate({
      sessionId: defaultAssistantSess?.id || "",
      botId: defaultAssistantSess?.botId || "edith",
      content: trimmed,
      triggerAt: ts,
      repeat,
      wakeAssistant,
    });
    setContent("");
    setDateTime(defaultDateTimeLocal());
    setRepeat("none");
    setWakeAssistant(false);
    setCreatingOpen(false);
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-5 md:px-8">
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-5">
        {/* Top Filter Bar + New Button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", `全部 (${counts.all})`],
                ["pending", `待触发 (${counts.pending})`],
                ["fired", `已提醒 (${counts.fired})`],
                ["completed", `已完成 (${counts.completed})`],
                ["cancelled", `已取消 (${counts.cancelled})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setStatusFilter(k)}
                className={cn(
                  "rounded-full border px-3 py-1 text-[12px] transition-colors",
                  statusFilter === k
                    ? "border-violet-400/50 bg-violet-500/20 font-medium text-white"
                    : "border-white/10 bg-white/5 text-zinc-300 hover:border-white/20 hover:text-white"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setCreatingOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-violet-600 px-3.5 text-[12.5px] font-medium text-white shadow-sm transition-colors hover:bg-violet-500"
          >
            <Plus size={14} strokeWidth={2.2} />
            <span>{creatingOpen ? "收起新建" : "新建提醒"}</span>
          </button>
        </div>

        {/* Collapsible Quick Create Card */}
        {creatingOpen && (
          <form
            onSubmit={handleSubmit}
            className="space-y-3 rounded-[18px] border border-white/12 bg-white/5 p-4 backdrop-blur-md"
          >
            <div className="text-[12.5px] text-zinc-300">
              时钟只送信，队列空不叫模型；平时也可以直接在助理对话里说「明天下午3点提醒我…」自动落库。
            </div>
            <input
              type="text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="输入提醒事项内容..."
              maxLength={120}
              className="w-full rounded-[12px] border border-white/12 bg-[#0a1024] px-3.5 py-2 text-[13.5px] text-white outline-none placeholder:text-zinc-500 focus:border-violet-400/60"
            />
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="datetime-local"
                value={dateTime}
                onChange={(e) => setDateTime(e.target.value)}
                className="min-w-[195px] flex-1 rounded-[12px] border border-white/12 bg-[#0a1024] px-3 py-1.5 text-[12.5px] text-white outline-none focus:border-violet-400/60"
              />
              <select
                value={repeat}
                onChange={(e) => setRepeat(e.target.value as "none" | "daily" | "weekly")}
                className="rounded-[12px] border border-white/12 bg-[#0a1024] px-3 py-1.5 text-[12.5px] text-white outline-none"
              >
                <option value="none">仅一次</option>
                <option value="daily">每天重复</option>
                <option value="weekly">每周重复</option>
              </select>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={wakeAssistant}
                  onChange={(e) => setWakeAssistant(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-violet-500"
                />
                <span>到点唤醒助理</span>
              </label>
              <button
                type="submit"
                disabled={!content.trim()}
                className="ml-auto inline-flex h-8 items-center gap-1 rounded-full bg-violet-600 px-4 text-[12.5px] font-medium text-white hover:bg-violet-500 disabled:opacity-45"
              >
                <span>保存提醒</span>
              </button>
            </div>
          </form>
        )}

        {/* Reminder Trace List */}
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-[20px] border border-dashed border-white/12 bg-white/[0.02] py-16 text-center">
            <Bell size={26} className="text-zinc-500" />
            <div className="text-[14px] font-medium text-zinc-300">
              {reminders.length === 0 ? "还没有提醒记录" : "当前筛选条件下没有匹配的提醒"}
            </div>
            <div className="text-[12.5px] text-zinc-500">
              不管已完成、已提醒还是已取消的事项，都会永久留在这里供随时回溯
            </div>
          </div>
        ) : (
          <div className="space-y-3 pb-8">
            {filtered.map((r) => {
              const meta = STATUS_META[r.status] || STATUS_META.pending;
              const srcSess = r.sessionId ? sessionMap.get(r.sessionId) : null;
              const isExpanded = expandedId === r.id;
              const historyList = Array.isArray(r.history) ? r.history : [];

              return (
                <div
                  key={r.id}
                  className="rounded-[18px] border border-white/10 bg-[#0b1126]/85 p-4 transition-colors hover:border-white/20"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                            meta.badgeClass
                          )}
                        >
                          {meta.label}
                        </span>
                        {r.repeat !== "none" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-white/8 px-2 py-0.5 text-[11px] text-zinc-300">
                            <Repeat size={10.5} />
                            {r.repeat === "daily" ? "每天" : "每周"}
                          </span>
                        )}
                        {r.wakeAssistant && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                            自动唤醒助理
                          </span>
                        )}
                      </div>

                      <p
                        className={cn(
                          "text-[14.5px] leading-relaxed font-medium text-white",
                          r.status === "completed" && "text-zinc-400 line-through"
                        )}
                      >
                        {r.content}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-zinc-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock size={11.5} />
                          计划：{formatDateTime(r.triggerAt)}
                        </span>
                        <span>创建：{formatDateTime(r.createdAt)}</span>
                        {r.lastFiredAt && <span>触发：{formatDateTime(r.lastFiredAt)}</span>}
                        {r.completedAt && <span>完成：{formatDateTime(r.completedAt)}</span>}
                        {srcSess && (
                          <button
                            type="button"
                            onClick={() => onJumpToSession(srcSess.id)}
                            className="inline-flex items-center gap-0.5 text-violet-300 hover:underline"
                          >
                            <span>来源：{srcSess.title}</span>
                            <ArrowUpRight size={11.5} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Action buttons */}
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {r.status !== "completed" && (
                        <button
                          type="button"
                          onClick={() => onComplete(r.id)}
                          title="标记已完成"
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 text-[11.5px] text-emerald-300 transition-colors hover:bg-emerald-500/25"
                        >
                          <CheckCircle2 size={12.5} />
                          <span>完成</span>
                        </button>
                      )}
                      {r.status !== "pending" && (
                        <button
                          type="button"
                          onClick={() => onReopen(r.id, Date.now() + 10 * 60 * 1000)}
                          title="10分钟后重新提醒"
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 text-[11.5px] text-amber-300 transition-colors hover:bg-amber-500/25"
                        >
                          <RotateCcw size={12} />
                          <span>再提醒</span>
                        </button>
                      )}
                      {r.status === "pending" && (
                        <button
                          type="button"
                          onClick={() => onCancel(r.id)}
                          title="取消本次提醒（保留记录可回溯）"
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-white/12 bg-white/5 px-2.5 text-[11.5px] text-zinc-300 transition-colors hover:bg-white/12"
                        >
                          <XCircle size={12.5} />
                          <span>取消</span>
                        </button>
                      )}
                      {historyList.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : r.id)}
                          title="查看完整流转轨迹"
                          className={cn(
                            "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11.5px] transition-colors",
                            isExpanded
                              ? "border-violet-400/50 bg-violet-500/20 text-white"
                              : "border-white/12 bg-white/5 text-zinc-300 hover:bg-white/12"
                          )}
                        >
                          <History size={12} />
                          <span>轨迹 ({historyList.length})</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDelete(r.id)}
                        title="彻底删除记录"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-400 transition-colors hover:border-red-500/40 hover:text-red-400"
                      >
                        <Trash2 size={12.5} />
                      </button>
                    </div>
                  </div>

                  {/* Expandable Trace Timeline */}
                  {isExpanded && historyList.length > 0 && (
                    <div className="mt-3 space-y-1.5 border-t border-white/8 pt-3 text-[12px] text-zinc-400">
                      {historyList.map((h, idx) => (
                        <div key={idx} className="flex items-center gap-2.5">
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-400/80" />
                          <span className="font-mono text-[11px] text-zinc-500">
                            {formatDateTime(h.at)}
                          </span>
                          <span className="text-zinc-300">{h.note || h.action}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
