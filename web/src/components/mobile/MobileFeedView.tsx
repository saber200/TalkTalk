import { useState, type FormEvent } from "react";
import {
  BookOpen,
  Coffee,
  Compass,
  Cpu,
  Film,
  Flame,
  Globe,
  Heart,
  Info,
  Loader2,
  MessageCircle,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { MobileFeedItem } from "@/types";

interface MobileFeedViewProps {
  feedPrompt: string;
  feedItems: MobileFeedItem[];
  loading: boolean;
  onGenerateFeed: (prompt?: string) => Promise<void>;
  onToggleLike: (id: string) => void;
  onDiscussItem: (item: MobileFeedItem) => void;
}

function renderFeedIcon(icon: string, tone?: string) {
  const toneCls =
    tone === "sky"
      ? "from-sky-400/30 to-blue-600/25 text-sky-300 border-sky-400/25"
      : tone === "amber"
        ? "from-amber-400/30 to-orange-600/25 text-amber-300 border-amber-400/25"
        : tone === "emerald"
          ? "from-emerald-400/30 to-teal-600/25 text-emerald-300 border-emerald-400/25"
          : tone === "rose"
            ? "from-rose-400/30 to-pink-600/25 text-rose-300 border-rose-400/25"
            : "from-violet-400/30 to-indigo-600/25 text-violet-300 border-violet-400/25";

  const Icon =
    icon === "globe"
      ? Globe
      : icon === "film"
        ? Film
        : icon === "cpu"
          ? Cpu
          : icon === "flame"
            ? Flame
            : icon === "compass"
              ? Compass
              : icon === "coffee"
                ? Coffee
                : icon === "book"
                  ? BookOpen
                  : Sparkles;

  return (
    <div
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border bg-gradient-to-br shadow-[inset_0_1px_1px_rgba(255,255,255,0.28)]",
        toneCls
      )}
    >
      <Icon size={18} strokeWidth={1.9} />
    </div>
  );
}

function formatRelativeMinutes(ts: number): string {
  const diffMin = Math.max(1, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 60) return `${diffMin}分钟`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时`;
  return `${Math.floor(diffHr / 24)}天前`;
}

function renderHighlightedSummary(summary: string, highlight?: string) {
  if (!highlight || !summary.includes(highlight)) return summary;
  const idx = summary.indexOf(highlight);
  const before = summary.slice(0, idx);
  const after = summary.slice(idx + highlight.length);
  return (
    <>
      {before}
      <span className="font-medium text-sky-400">{highlight}</span>
      {after}
    </>
  );
}

export function MobileFeedView({
  feedPrompt,
  feedItems,
  loading,
  onGenerateFeed,
  onToggleLike,
  onDiscussItem,
}: MobileFeedViewProps) {
  const [promptDraft, setPromptDraft] = useState(feedPrompt);
  const [showSourceTipId, setShowSourceTipId] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void onGenerateFeed(promptDraft.trim() || feedPrompt);
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 pt-[calc(env(safe-area-inset-top)+92px)] pb-[calc(env(safe-area-inset-bottom)+104px)]">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-[28px] font-bold tracking-tight text-[var(--text-primary)]">
          动态
        </h1>
        <button
          type="button"
          disabled={loading}
          onClick={() => void onGenerateFeed(promptDraft.trim() || undefined)}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors active:scale-95 disabled:opacity-55"
        >
          {loading ? (
            <>
              <Loader2 size={13} className="animate-spin" />
              <span>生成中...</span>
            </>
          ) : (
            <>
              <Sparkles size={13} />
              <span>刷新简报</span>
            </>
          )}
        </button>
      </div>

      {/* Muse-style Interest Customizer Pill */}
      <form onSubmit={handleSubmit} className="mb-6">
        <div className="flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/80 px-4 py-2.5 shadow-xs">
          <input
            type="text"
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            placeholder="为我打造一个关于我兴趣的动态版块。保持内容..."
            className="min-w-0 flex-1 bg-transparent text-[14.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          {promptDraft.trim() !== feedPrompt.trim() && (
            <button
              type="submit"
              disabled={loading}
              className="shrink-0 rounded-full bg-[var(--text-primary)] px-3 py-1 text-[12px] font-medium text-[var(--bg-canvas)] transition-transform active:scale-95"
            >
              定制
            </button>
          )}
        </div>
      </form>

      {/* Feed Stream */}
      {feedItems.length === 0 ? (
        <div className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-8 text-center">
          <p className="text-[15px] font-medium text-[var(--text-primary)]">
            还没有动态简报
          </p>
          <p className="mt-1.5 text-[13px] text-[var(--text-muted)]">
            点右上角「刷新简报」，让云端助理按你的兴趣生成第一批卡片
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)]">
          {feedItems.map((item) => (
            <article key={item.id} className="py-5 first:pt-1">
              <div className="flex items-start gap-3.5">
                {renderFeedIcon(item.icon, item.badgeTone)}
                <div className="min-w-0 flex-1">
                  <h2 className="text-[16.5px] leading-[1.35] font-semibold tracking-tight text-[var(--text-primary)]">
                    {item.title}
                  </h2>
                  <p className="mt-1.5 text-[15px] leading-[1.58] text-[var(--text-secondary)]">
                    {renderHighlightedSummary(item.summary, item.highlight)}
                  </p>

                  {/* Action Row */}
                  <div className="mt-4 flex items-center justify-between text-[var(--text-muted)]">
                    <div className="flex items-center gap-5">
                      <button
                        type="button"
                        onClick={() => onToggleLike(item.id)}
                        className={cn(
                          "inline-flex items-center gap-1.5 text-[13.5px] transition-transform active:scale-90",
                          item.liked
                            ? "text-rose-400"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        )}
                      >
                        <Heart
                          size={18}
                          strokeWidth={1.85}
                          className={item.liked ? "fill-rose-400" : ""}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDiscussItem(item)}
                        className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--text-secondary)] transition-colors active:scale-95 hover:text-[var(--text-primary)]"
                      >
                        <MessageCircle size={17} strokeWidth={1.85} />
                        <span>讨论</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2 text-[12.5px]">
                      <span>{formatRelativeMinutes(item.createdAt)}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setShowSourceTipId((prev) =>
                            prev === item.id ? null : item.id
                          )
                        }
                        aria-label="来源信息"
                        className="rounded-full p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <Info size={16} strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>

                  {showSourceTipId === item.id && (
                    <div className="mt-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
                      栏目：{item.source || "AI 精选"} · 基于你的兴趣偏好生成
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
