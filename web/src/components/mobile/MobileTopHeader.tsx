import {
  Brain,
  Equal,
  Loader2,
  Moon,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Sun,
} from "lucide-react";
import { AvatarOrb } from "@/components/AvatarOrb";
import { cn } from "@/lib/utils";
import type { BotInfo, MobileNavTab, SessionInfo, ThemeMode } from "@/types";

interface MobileTopHeaderProps {
  activeTab: MobileNavTab;
  activeBot: BotInfo | null;
  activeSession: SessionInfo | null;
  isBusy: boolean;
  pendingPairingsCount: number;
  theme: ThemeMode;
  feedLoading?: boolean;
  ideasLoading?: boolean;
  onOpenSidebar: () => void;
  onTapHeroAvatar: () => void;
  onOpenMemoryNetwork: () => void;
  onNewChat: () => void;
  onRefreshFeed: () => void;
  onRefreshIdeas: () => void;
  onOpenNewGoal: () => void;
  onToggleTheme: () => void;
}

export function MobileTopHeader({
  activeTab,
  activeBot,
  activeSession,
  isBusy,
  pendingPairingsCount,
  theme,
  feedLoading,
  ideasLoading,
  onOpenSidebar,
  onTapHeroAvatar,
  onOpenMemoryNetwork,
  onNewChat,
  onRefreshFeed,
  onRefreshIdeas,
  onOpenNewGoal,
  onToggleTheme,
}: MobileTopHeaderProps) {
  const heroBotId = activeBot?.id || "edith";
  const heroLabel =
    activeBot?.name ||
    (activeSession?.title ? activeSession.title.slice(0, 8) : "伊迪丝");

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 md:hidden">
      {/* Soft top edge gradient mask so scrolled content blurs cleanly behind capsules */}
      <div className="tt-mobile-top-fade pointer-events-none absolute inset-x-0 top-0 h-[116px]" />

      <div className="relative flex items-start justify-between px-4 pt-[max(0.7rem,env(safe-area-inset-top))]">
        {/* Left: Circular Liquid Glass Menu Capsule (=) */}
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label="打开菜单"
          className="tt-liquid-glass pointer-events-auto relative mt-1 flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform duration-200 active:scale-92"
        >
          <Equal size={20} strokeWidth={1.9} />
          {pendingPairingsCount > 0 && (
            <span className="absolute top-2 right-2 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-[var(--bg-canvas)]" />
          )}
        </button>

        {/* Center: Floating Hero Avatar + Overlapping Name Pill (Muse Signature) */}
        <button
          type="button"
          onClick={onTapHeroAvatar}
          aria-label="当前助理"
          className="pointer-events-auto relative -mt-0.5 flex flex-col items-center transition-transform duration-300 ease-out active:scale-95"
        >
          <div
            className={cn(
              "relative flex h-[56px] w-[56px] items-center justify-center rounded-full p-[2px]",
              "bg-gradient-to-b from-white/25 to-white/5 shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
            )}
          >
            <AvatarOrb
              botId={heroBotId}
              size="lg"
              breathing={isBusy}
              className="h-[52px] w-[52px]"
            />
          </div>
          <span className="tt-liquid-glass -mt-2.5 max-w-[116px] truncate rounded-full px-3 py-0.5 text-[12px] font-medium tracking-tight text-[var(--text-primary)]">
            {heroLabel}
          </span>
        </button>

        {/* Right: Contextual Liquid Glass Action Pill */}
        <div className="pointer-events-auto mt-1 flex items-center">
          {activeTab === "chat" && (
            <div className="tt-liquid-glass flex h-11 items-center rounded-full px-1.5">
              <button
                type="button"
                onClick={onOpenMemoryNetwork}
                title="记忆星图"
                aria-label="记忆星图"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform active:scale-90"
              >
                <Brain size={18} strokeWidth={1.85} />
              </button>
              <button
                type="button"
                onClick={onNewChat}
                title="新建对话"
                aria-label="新建对话"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform active:scale-90"
              >
                <Plus size={19} strokeWidth={1.9} />
              </button>
            </div>
          )}

          {activeTab === "feed" && (
            <button
              type="button"
              onClick={onRefreshFeed}
              disabled={feedLoading}
              title="刷新动态"
              aria-label="刷新动态"
              className="tt-liquid-glass flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform active:scale-92 disabled:opacity-60"
            >
              {feedLoading ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <SlidersHorizontal size={18} strokeWidth={1.85} />
              )}
            </button>
          )}

          {activeTab === "ideas" && (
            <button
              type="button"
              onClick={onRefreshIdeas}
              disabled={ideasLoading}
              title="刷新点子"
              aria-label="刷新点子"
              className="tt-liquid-glass flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform active:scale-92 disabled:opacity-60"
            >
              {ideasLoading ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <Sparkles size={18} strokeWidth={1.85} />
              )}
            </button>
          )}

          {activeTab === "goals" && (
            <button
              type="button"
              onClick={onOpenNewGoal}
              title="新建追踪目标"
              aria-label="新建追踪目标"
              className="tt-liquid-glass flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform active:scale-92"
            >
              <Plus size={20} strokeWidth={1.9} />
            </button>
          )}

          {activeTab === "more" && (
            <button
              type="button"
              onClick={onToggleTheme}
              title="切换深浅色"
              aria-label="切换深浅色"
              className="tt-liquid-glass flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform active:scale-92"
            >
              {theme === "dark" ? (
                <Sun size={18} strokeWidth={1.85} />
              ) : (
                <Moon size={18} strokeWidth={1.85} />
              )}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
