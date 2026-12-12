import { useState, type FormEvent } from "react";
import {
  Briefcase,
  Check,
  CircleDot,
  DollarSign,
  Heart,
  Laptop,
  MoreVertical,
  Palette,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ReminderItem } from "@/types";

interface MobileGoalsViewProps {
  reminders: ReminderItem[];
  onCreateReminder: (payload: {
    title: string;
    content: string;
    triggerAt: number;
    repeat: "none" | "daily" | "weekly";
    wakeAssistant: boolean;
  }) => void;
  onCompleteReminder: (reminderId: string) => void;
  onReopenReminder: (reminderId: string) => void;
  onDeleteReminder: (reminderId: string) => void;
  onAskAssistantForGoal: (categoryLabel: string) => void;
  externalCreateTrigger?: number;
}

const GOAL_CATEGORIES = [
  { id: "health", label: "健康", Icon: Heart },
  { id: "relationships", label: "人际关系", Icon: Users },
  { id: "finance", label: "财务", Icon: DollarSign },
  { id: "career", label: "事业", Icon: Briefcase },
  { id: "hobbies", label: "兴趣", Icon: Palette },
  { id: "productivity", label: "效率提升", Icon: Laptop },
  { id: "other", label: "其他", Icon: CircleDot },
];

function formatReminderSubtitle(r: ReminderItem): string {
  const dt = new Date(r.triggerAt);
  const m = dt.getMonth() + 1;
  const d = dt.getDate();
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  const repeatText =
    r.repeat === "daily" ? "每天 " : r.repeat === "weekly" ? "每周 " : "";
  const timePart = `${repeatText}${m}月${d}日 ${hh}:${mm}`;
  if (r.content && r.content !== r.title) {
    return `${r.content} · ${timePart}`;
  }
  return `将于 ${timePart} 送达`;
}

function defaultDateTimeLocal(): string {
  const dt = new Date(Date.now() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function MobileGoalsView({
  reminders,
  onCreateReminder,
  onCompleteReminder,
  onReopenReminder,
  onDeleteReminder,
  onAskAssistantForGoal,
  externalCreateTrigger,
}: MobileGoalsViewProps) {
  const [menuId, setMenuId] = useState<string | null>(null);
  const [sheetCategory, setSheetCategory] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [whenStr, setWhenStr] = useState(defaultDateTimeLocal);
  const [repeat, setRepeat] = useState<"none" | "daily" | "weekly">("none");
  const [lastTrigger, setLastTrigger] = useState(externalCreateTrigger || 0);

  if (externalCreateTrigger && externalCreateTrigger !== lastTrigger) {
    setLastTrigger(externalCreateTrigger);
    setSheetCategory("效率提升");
    setWhenStr(defaultDateTimeLocal());
  }

  const activeReminders = reminders
    .filter((r) => r.status === "pending" || r.status === "fired")
    .sort((a, b) => a.triggerAt - b.triggerAt);

  const completedReminders = reminders
    .filter((r) => r.status === "completed")
    .slice(0, 6);

  const handleSubmitGoal = (e: FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    const ts = new Date(whenStr).getTime();
    const triggerAt = Number.isFinite(ts) ? ts : Date.now() + 60 * 60 * 1000;
    onCreateReminder({
      title: cleanTitle,
      content: content.trim() || cleanTitle,
      triggerAt,
      repeat,
      wakeAssistant: true,
    });
    setTitle("");
    setContent("");
    setRepeat("none");
    setSheetCategory(null);
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 pt-[calc(env(safe-area-inset-top)+92px)] pb-[calc(env(safe-area-inset-bottom)+104px)]">
      {/* Tracking Header with Green Dot (Muse Figure 4) */}
      <div className="mb-4 flex items-center gap-2">
        <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.7)]" />
        <span className="text-[15.5px] font-semibold text-emerald-400">
          追踪
        </span>
        {activeReminders.length > 0 && (
          <span className="text-[13px] text-[var(--text-muted)]">
            · {activeReminders.length}
          </span>
        )}
      </div>

      {/* Active Tracked Goals / Reminders */}
      {activeReminders.length === 0 ? (
        <div className="mb-7 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-4 py-5 text-[14px] text-[var(--text-muted)]">
          暂无进行中的追踪目标，从下方选择一个类别即可新建 ✨
        </div>
      ) : (
        <div className="mb-7 space-y-5">
          {activeReminders.map((item) => (
            <div key={item.id} className="relative flex items-start gap-3.5">
              <button
                type="button"
                onClick={() => onCompleteReminder(item.id)}
                aria-label="标记完成"
                className="mt-0.5 flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] border-2 border-[var(--text-muted)]/65 transition-colors active:scale-90 hover:border-emerald-400"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[16.5px] leading-[1.35] font-semibold text-[var(--text-primary)]">
                  {item.title || item.content}
                </div>
                <p className="mt-1 text-[14px] leading-[1.45] text-[var(--text-muted)]">
                  {formatReminderSubtitle(item)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMenuId((prev) => (prev === item.id ? null : item.id))}
                aria-label="更多操作"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <MoreVertical size={17} />
              </button>

              {menuId === item.id && (
                <div className="tt-liquid-glass absolute top-9 right-0 z-20 flex flex-col overflow-hidden rounded-2xl p-1 text-[13.5px]">
                  <button
                    type="button"
                    onClick={() => {
                      onCompleteReminder(item.id);
                      setMenuId(null);
                    }}
                    className="flex items-center gap-2 rounded-xl px-3.5 py-2 text-left text-[var(--text-primary)] hover:bg-white/10"
                  >
                    <Check size={14} />
                    <span>标记完成</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteReminder(item.id);
                      setMenuId(null);
                    }}
                    className="flex items-center gap-2 rounded-xl px-3.5 py-2 text-left text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 size={14} />
                    <span>删除</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Completed Preview (Compact) */}
      {completedReminders.length > 0 && (
        <div className="mb-7 space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
          <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
            最近已完成 ({completedReminders.length})
          </div>
          {completedReminders.map((item) => (
            <div key={item.id} className="flex items-center gap-3 opacity-60">
              <button
                type="button"
                onClick={() => onReopenReminder(item.id)}
                aria-label="重新打开"
                className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[5px] bg-emerald-500/80 text-white"
              >
                <Check size={13} strokeWidth={2.5} />
              </button>
              <span className="truncate text-[14.5px] text-[var(--text-secondary)] line-through">
                {item.title || item.content}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Create Goal Category List (Muse Figure 4 Bottom Section) */}
      <section className="border-t border-[var(--border-subtle)] pt-6">
        <h2 className="text-[20px] font-bold tracking-tight text-[var(--text-primary)]">
          创建目标
        </h2>
        <p className="mt-1.5 text-[14.5px] leading-[1.55] text-[var(--text-muted)]">
          请选择一个类别，告诉我你想要的目标，我将为你制定一套可以动态调整的个性化方案。
        </p>

        <div className="mt-4 divide-y divide-[var(--border-subtle)]/70">
          {GOAL_CATEGORIES.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSheetCategory(label);
                setWhenStr(defaultDateTimeLocal());
              }}
              className="flex w-full items-center justify-between py-4 text-left transition-opacity active:opacity-70"
            >
              <div className="flex items-center gap-3.5">
                <Icon
                  size={20}
                  strokeWidth={1.75}
                  className="text-[var(--text-muted)]"
                />
                <span className="text-[16px] font-medium text-[var(--text-primary)]">
                  {label}
                </span>
              </div>
              <Plus
                size={20}
                strokeWidth={1.8}
                className="text-[var(--text-muted)]"
              />
            </button>
          ))}
        </div>
      </section>

      {/* Bottom Sheet for Quick Goal Creation */}
      {sheetCategory && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-xs"
          onClick={() => setSheetCategory(null)}
        >
          <div
            className="tt-liquid-glass w-full rounded-t-[28px] px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+24px)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-[18px] font-semibold text-[var(--text-primary)]">
                新建「{sheetCategory}」目标
              </h3>
              <button
                type="button"
                onClick={() => setSheetCategory(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-[var(--text-secondary)]"
              >
                <X size={16} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                const cat = sheetCategory;
                setSheetCategory(null);
                onAskAssistantForGoal(cat);
              }}
              className="mb-4 flex w-full items-center justify-center gap-2 rounded-2xl border border-violet-400/35 bg-violet-500/15 px-4 py-3 text-[14.5px] font-medium text-violet-300 active:scale-[0.98]"
            >
              <Sparkles size={16} />
              <span>让助理直接帮我制定「{sheetCategory}」动态方案</span>
            </button>

            <form onSubmit={handleSubmitGoal} className="space-y-3">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="目标或提醒标题（如：每日 AI 早报）"
                className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-3 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              <input
                type="text"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="补充说明（可选）"
                className="w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-[14.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="datetime-local"
                  value={whenStr}
                  onChange={(e) => setWhenStr(e.target.value)}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[13.5px] text-[var(--text-primary)] focus:outline-none"
                />
                <select
                  value={repeat}
                  onChange={(e) =>
                    setRepeat(e.target.value as "none" | "daily" | "weekly")
                  }
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[14px] text-[var(--text-primary)] focus:outline-none"
                >
                  <option value="none">仅一次</option>
                  <option value="daily">每天重复</option>
                  <option value="weekly">每周重复</option>
                </select>
              </div>
              <button
                type="submit"
                className={cn(
                  "mt-1 w-full rounded-2xl bg-[var(--text-primary)] py-3 text-[15px] font-semibold text-[var(--bg-canvas)] transition-transform active:scale-[0.98]"
                )}
              >
                加入追踪
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
