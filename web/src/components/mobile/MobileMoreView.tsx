import {
  Brain,
  ChevronRight,
  Cpu,
  Moon,
  Puzzle,
  Settings,
  Sun,
} from "lucide-react";
import { AvatarOrb } from "@/components/AvatarOrb";
import type { BotInfo, RunnerNode, ThemeMode } from "@/types";

interface MobileMoreViewProps {
  bots: BotInfo[];
  activeBotId: string | null;
  nodes: RunnerNode[];
  enabledPluginCount: number;
  totalPluginCount: number;
  theme: ThemeMode;
  onSelectAssistant: (botId: string) => void;
  onOpenMemoryNetwork: () => void;
  onOpenDevices: () => void;
  onOpenPlugins: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
}

export function MobileMoreView({
  bots,
  activeBotId,
  nodes,
  enabledPluginCount,
  totalPluginCount,
  theme,
  onSelectAssistant,
  onOpenMemoryNetwork,
  onOpenDevices,
  onOpenPlugins,
  onOpenSettings,
  onToggleTheme,
}: MobileMoreViewProps) {
  const onlineCount = nodes.length;

  return (
    <div className="flex-1 overflow-y-auto px-4 pt-[calc(env(safe-area-inset-top)+92px)] pb-[calc(env(safe-area-inset-bottom)+104px)]">
      <h1 className="mb-5 text-[28px] font-bold tracking-tight text-[var(--text-primary)]">
        更多
      </h1>

      {/* Assistant Switcher Row */}
      {bots.length > 0 && (
        <section className="mb-6">
          <div className="mb-2.5 text-[12.5px] font-medium text-[var(--text-muted)]">
            切换助理
          </div>
          <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
            {bots.map((bot) => {
              const isSelected = bot.id === activeBotId;
              return (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => onSelectAssistant(bot.id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 transition-all active:scale-95 ${
                    isSelected
                      ? "border-violet-400/50 bg-violet-500/15"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                  }`}
                >
                  <AvatarOrb botId={bot.id} size="sm" />
                  <div className="text-left">
                    <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {bot.name}
                    </div>
                    <div className="max-w-[96px] truncate text-[11.5px] text-[var(--text-muted)]">
                      {bot.role || "私人助理"}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Capabilities Group */}
      <section className="overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
        <button
          type="button"
          onClick={onOpenMemoryNetwork}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left active:bg-[var(--bg-surface-hover)]"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-400">
              <Brain size={19} />
            </div>
            <div>
              <div className="text-[15.5px] font-medium text-[var(--text-primary)]">
                记忆星图与主动大脑
              </div>
              <div className="text-[12.5px] text-[var(--text-muted)]">
                3D 长期记忆网络、未闭环追踪
              </div>
            </div>
          </div>
          <ChevronRight size={18} className="text-[var(--text-muted)]" />
        </button>

        <button
          type="button"
          onClick={onOpenDevices}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left active:bg-[var(--bg-surface-hover)]"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Cpu size={19} />
            </div>
            <div>
              <div className="text-[15.5px] font-medium text-[var(--text-primary)]">
                设备与本机引擎
              </div>
              <div className="text-[12.5px] text-[var(--text-muted)]">
                当前在线 {onlineCount} 台设备
              </div>
            </div>
          </div>
          <ChevronRight size={18} className="text-[var(--text-muted)]" />
        </button>

        <button
          type="button"
          onClick={onOpenPlugins}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left active:bg-[var(--bg-surface-hover)]"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
              <Puzzle size={19} />
            </div>
            <div>
              <div className="text-[15.5px] font-medium text-[var(--text-primary)]">
                插件与工具能力
              </div>
              <div className="text-[12.5px] text-[var(--text-muted)]">
                已启用 {enabledPluginCount} / {totalPluginCount}
              </div>
            </div>
          </div>
          <ChevronRight size={18} className="text-[var(--text-muted)]" />
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left active:bg-[var(--bg-surface-hover)]"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              {theme === "dark" ? <Moon size={19} /> : <Sun size={19} />}
            </div>
            <div>
              <div className="text-[15.5px] font-medium text-[var(--text-primary)]">
                外观主题
              </div>
              <div className="text-[12.5px] text-[var(--text-muted)]">
                {theme === "dark" ? "纯黑 OLED 液态玻璃" : "暖象牙浅色玻璃"}
              </div>
            </div>
          </div>
          <span className="rounded-full bg-[var(--bg-surface-soft)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)]">
            切换
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left active:bg-[var(--bg-surface-hover)]"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-500/15 text-[var(--text-secondary)]">
              <Settings size={19} />
            </div>
            <div>
              <div className="text-[15.5px] font-medium text-[var(--text-primary)]">
                系统与模型设置
              </div>
              <div className="text-[12.5px] text-[var(--text-muted)]">
                云端 API Key、账号与偏好
              </div>
            </div>
          </div>
          <ChevronRight size={18} className="text-[var(--text-muted)]" />
        </button>
      </section>
    </div>
  );
}
