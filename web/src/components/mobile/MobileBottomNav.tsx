import {
  CheckSquare,
  LayoutGrid,
  Lightbulb,
  MessageCircle,
  Newspaper,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { MobileNavTab } from "@/types";

interface MobileBottomNavProps {
  activeTab: MobileNavTab;
  onSelectTab: (tab: MobileNavTab) => void;
  ideasBadgeCount?: number;
  goalsBadgeCount?: number;
}

const NAV_ITEMS: Array<{
  id: MobileNavTab;
  label: string;
  Icon: typeof MessageCircle;
}> = [
  { id: "chat", label: "对话", Icon: MessageCircle },
  { id: "feed", label: "动态", Icon: Newspaper },
  { id: "ideas", label: "点子", Icon: Lightbulb },
  { id: "goals", label: "目标", Icon: CheckSquare },
  { id: "more", label: "更多", Icon: LayoutGrid },
];

export function MobileBottomNav({
  activeTab,
  onSelectTab,
}: MobileBottomNavProps) {
  return (
    <nav
      aria-label="移动端主导航"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 md:hidden"
    >
      <div className="tt-liquid-glass pointer-events-auto flex h-[56px] w-full max-w-[440px] items-center justify-between rounded-full p-1.5">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative flex h-[44px] flex-1 items-center justify-center rounded-full transition-all duration-300 ease-[var(--ease-spring)] active:scale-92",
                isActive
                  ? "tt-liquid-tab-active text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              )}
            >
              <Icon size={22} strokeWidth={isActive ? 2.15 : 1.75} />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
