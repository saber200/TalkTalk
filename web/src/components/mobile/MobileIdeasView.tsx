import {
  Briefcase,
  Calendar,
  Check,
  Compass,
  Heart,
  Keyboard,
  Loader2,
  ShoppingBag,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { MobileIdeaItem, OpenLoopItem } from "@/types";

interface MobileIdeasViewProps {
  openLoops: OpenLoopItem[];
  ideas: MobileIdeaItem[];
  loading: boolean;
  onRefreshIdeas: () => Promise<void>;
  onRunProactiveSweep: () => void;
  onExecutePrompt: (prompt: string) => void;
  onCompleteOpenLoop: (loopId: string) => void;
  onDismissOpenLoop: (loopId: string) => void;
  onDismissIdea: (ideaId: string) => void;
}

function renderIdeaBadge(icon: string, tone?: string) {
  const toneCls =
    tone === "sky"
      ? "from-sky-400/30 to-blue-600/25 text-sky-300 border-sky-400/25"
      : tone === "violet"
        ? "from-violet-400/30 to-fuchsia-600/25 text-violet-300 border-violet-400/25"
        : tone === "emerald"
          ? "from-emerald-400/30 to-teal-600/25 text-emerald-300 border-emerald-400/25"
          : tone === "rose"
            ? "from-rose-400/30 to-pink-600/25 text-rose-300 border-rose-400/25"
            : "from-amber-400/30 to-orange-600/25 text-amber-300 border-amber-400/25";

  const Icon =
    icon === "calendar"
      ? Calendar
      : icon === "shopping"
        ? ShoppingBag
        : icon === "keyboard"
          ? Keyboard
          : icon === "compass"
            ? Compass
            : icon === "heart"
              ? Heart
              : icon === "briefcase"
                ? Briefcase
                : icon === "sparkles"
                  ? Sparkles
                  : Zap;

  return (
    <div
      className={cn(
        "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border bg-gradient-to-br shadow-[inset_0_1px_1px_rgba(255,255,255,0.28)]",
        toneCls
      )}
    >
      <Icon size={20} strokeWidth={1.9} />
    </div>
  );
}

export function MobileIdeasView({
  openLoops,
  ideas,
  loading,
  onRefreshIdeas,
  onRunProactiveSweep,
  onExecutePrompt,
  onCompleteOpenLoop,
  onDismissOpenLoop,
  onDismissIdea,
}: MobileIdeasViewProps) {
  const activeLoops = openLoops.filter((l) => l.status === "open");

  // Group AI ideas by category while preserving order
  const grouped = new Map<string, MobileIdeaItem[]>();
  for (const item of ideas) {
    const cat = item.category || "推荐";
    const list = grouped.get(cat) || [];
    list.push(item);
    grouped.set(cat, list);
  }
  const categoryEntries = Array.from(grouped.entries());

  return (
    <div className="flex-1 overflow-y-auto px-4 pt-[calc(env(safe-area-inset-top)+92px)] pb-[calc(env(safe-area-inset-bottom)+104px)]">
      <div className="mb-5 flex items-center justify-between">
        <h1 className="text-[28px] font-bold tracking-tight text-[var(--text-primary)]">
          点子
        </h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRunProactiveSweep}
            className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] active:scale-95"
          >
            主动巡检
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefreshIdeas()}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] active:scale-95 disabled:opacity-55"
          >
            {loading ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Sparkles size={13} />
            )}
            <span>{loading ? "构思中..." : "换一批"}</span>
          </button>
        </div>
      </div>

      {/* Section 1: Open Loops from Proactive Brain */}
      {activeLoops.length > 0 && (
        <section className="mb-7">
          <div className="mb-2 flex items-center gap-2 text-[12.5px] font-medium text-violet-400">
            <span className="h-1.5 w-1.5 rounded-full bg-violet-400" />
            <span>主动大脑 · 待推进事项 ({activeLoops.length})</span>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {activeLoops.map((loop) => (
              <div key={loop.id} className="py-4">
                <div className="flex items-start gap-3.5">
                  {renderIdeaBadge("sparkles", "violet")}
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() =>
                        onExecutePrompt(
                          loop.suggestedPingHint ||
                            `帮我推进一下这件事：${loop.title}（${loop.summary}）`
                        )
                      }
                      className="w-full text-left"
                    >
                      <h2 className="text-[16.5px] leading-[1.35] font-semibold tracking-tight text-[var(--text-primary)]">
                        {loop.title}
                      </h2>
                      <p className="mt-1.5 text-[14.5px] leading-[1.58] text-[var(--text-secondary)]">
                        {loop.summary}
                      </p>
                    </button>
                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-[12px] text-[var(--text-muted)]">
                        窗口：{loop.timeWindow || "近期"}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onCompleteOpenLoop(loop.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[12px] font-medium text-emerald-400 active:scale-95"
                        >
                          <Check size={12} />
                          <span>已完成</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDismissOpenLoop(loop.id)}
                          aria-label="忽略"
                          className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--text-muted)] active:scale-95"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Section 2: Categorized Muse-style Proactive Idea Cards */}
      {categoryEntries.length === 0 && activeLoops.length === 0 ? (
        <div className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-8 text-center">
          <p className="text-[15px] font-medium text-[var(--text-primary)]">
            暂时没有新点子
          </p>
          <p className="mt-1.5 text-[13px] text-[var(--text-muted)]">
            点右上角「换一批」，让助理结合你的记忆和项目出几个贴心提案
          </p>
        </div>
      ) : (
        <div className="space-y-7">
          {categoryEntries.map(([category, items], groupIdx) => (
            <section key={category}>
              {groupIdx > 0 && (
                <h3 className="mb-3 text-[21px] font-bold tracking-tight text-[var(--text-primary)]">
                  {category}
                </h3>
              )}
              <div className="divide-y divide-[var(--border-subtle)]">
                {items.map((idea) => (
                  <div key={idea.id} className="py-4 first:pt-1">
                    <div className="flex items-start gap-3.5">
                      {renderIdeaBadge(idea.icon, idea.badgeTone)}
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onExecutePrompt(idea.actionPrompt)}
                          className="w-full text-left transition-opacity active:opacity-75"
                        >
                          <h2 className="text-[16.5px] leading-[1.35] font-semibold tracking-tight text-[var(--text-primary)]">
                            {idea.title}
                          </h2>
                          <p className="mt-1.5 text-[14.5px] leading-[1.58] text-[var(--text-secondary)]">
                            {idea.summary}
                          </p>
                        </button>
                        <div className="mt-3 flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => onExecutePrompt(idea.actionPrompt)}
                            className="text-[12.5px] font-medium text-sky-400 active:opacity-70"
                          >
                            去对话里安排 →
                          </button>
                          <button
                            type="button"
                            onClick={() => onDismissIdea(idea.id)}
                            aria-label="收起该点子"
                            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] active:scale-90"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
