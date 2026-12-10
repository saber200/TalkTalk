import { useMemo, useState } from "react";
import {
  Blocks,
  Check,
  Layers,
  Loader2,
  Palette,
  PanelRight,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { apiUrl, cn } from "@/lib/utils";
import type { BotInfo, PluginInfo } from "@/types";

interface PluginsDialogProps {
  open: boolean;
  onClose: () => void;
  plugins: PluginInfo[];
  bots: BotInfo[];
  token: string;
  onPluginsChange: (plugins: PluginInfo[]) => void;
  onToast: (text: string, level?: "info" | "success" | "error") => void;
}

const PERMISSION_META: Record<
  string,
  { label: string; tone: string; Icon: typeof ShieldCheck }
> = {
  L1: {
    label: "L1 只读与界面",
    tone: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    Icon: ShieldCheck,
  },
  L2: {
    label: "L2 本地读写",
    tone: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
    Icon: Shield,
  },
  L3: {
    label: "L3 高危受控",
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    Icon: ShieldAlert,
  },
};

export function PluginsDialog({
  open,
  onClose,
  plugins,
  bots,
  token,
  onPluginsChange,
  onToast,
}: PluginsDialogProps) {
  const [filterCat, setFilterCat] = useState<"all" | "能力包" | "界面扩展">("all");
  const [pendingId, setPendingId] = useState<string | null>(null);

  const scopeOptions = useMemo(() => {
    const base: Array<{ key: string; label: string }> = [
      { key: "all", label: "全部会话" },
      { key: "workspace", label: "工作台" },
    ];
    for (const bot of bots) {
      base.push({ key: `assistant:${bot.id}`, label: bot.name });
    }
    return base;
  }, [bots]);

  const visiblePlugins = useMemo(() => {
    if (filterCat === "all") return plugins;
    return plugins.filter((p) => p.category === filterCat);
  }, [plugins, filterCat]);

  const enabledCount = useMemo(
    () => plugins.filter((p) => p.enabled).length,
    [plugins]
  );

  const updatePluginState = async (
    pluginId: string,
    patch: { enabled?: boolean; scopes?: string[] }
  ) => {
    setPendingId(pluginId);
    try {
      const res = await fetch(apiUrl("/api/plugins/state"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: pluginId, ...patch }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (Array.isArray(json.plugins)) {
        onPluginsChange(json.plugins);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "更新插件状态失败", "error");
    } finally {
      setPendingId(null);
    }
  };

  const handleToggleScope = (plugin: PluginInfo, scopeKey: string) => {
    const cur = Array.isArray(plugin.scopes) && plugin.scopes.length > 0 ? plugin.scopes : ["all"];
    let next: string[];
    if (scopeKey === "all") {
      next = ["all"];
    } else if (cur.includes("all")) {
      next = [scopeKey];
    } else if (cur.includes(scopeKey)) {
      const filtered = cur.filter((s) => s !== scopeKey);
      next = filtered.length > 0 ? filtered : ["all"];
    } else {
      next = [...cur, scopeKey];
    }
    void updatePluginState(plugin.id, { scopes: next });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="插件与能力中心"
      description="按能力包与界面插槽自由组装 TalkTalk，所有高危动作受权限分级与作用域边界约束。"
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        {/* Top Filter & Summary Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] p-0.5 text-[12px]">
            {(
              [
                { key: "all", label: `全部 (${plugins.length})` },
                {
                  key: "能力包",
                  label: `能力包 (${plugins.filter((p) => p.category === "能力包").length})`,
                },
                {
                  key: "界面扩展",
                  label: `界面扩展 (${plugins.filter((p) => p.category === "界面扩展").length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilterCat(tab.key)}
                className={cn(
                  "rounded-full px-3 py-1 font-medium transition-colors",
                  filterCat === tab.key
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="text-[12px] text-[var(--text-muted)]">
            已启用 <span className="font-semibold text-[var(--text-primary)]">{enabledCount}</span> / {plugins.length} · 热拔插实时生效
          </div>
        </div>

        {/* Plugin Cards */}
        <div className="max-h-[62vh] space-y-3 overflow-y-auto pr-1">
          {visiblePlugins.length === 0 ? (
            <div className="rounded-[18px] border border-dashed border-[var(--border-subtle)] py-12 text-center text-[13px] text-[var(--text-muted)]">
              当前分类下暂无插件
            </div>
          ) : (
            visiblePlugins.map((plugin) => {
              const perm = PERMISSION_META[plugin.permissionLevel] || PERMISSION_META.L1;
              const PermIcon = perm.Icon;
              const isPending = pendingId === plugin.id;
              const hasTheme = Boolean(plugin.ui?.themeTokens?.light || plugin.ui?.themeTokens?.dark);
              const headerCount = plugin.ui?.headerActions?.length || 0;
              const composerCount = plugin.ui?.composerTools?.length || 0;
              const panelCount = plugin.ui?.rightPanelTabs?.length || 0;
              const skills = plugin.capabilities?.skills || [];

              return (
                <div
                  key={plugin.id}
                  className={cn(
                    "rounded-[18px] border p-4 transition-all",
                    plugin.enabled
                      ? "border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xs"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/70 opacity-85"
                  )}
                >
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                          {plugin.name}
                        </span>
                        <span className="rounded-full bg-[var(--bg-surface-hover)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                          v{plugin.version}
                        </span>
                        <span className="rounded-full bg-[var(--bg-surface-hover)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                          {plugin.category}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                            perm.tone
                          )}
                        >
                          <PermIcon size={10.5} strokeWidth={2} />
                          <span>{perm.label}</span>
                        </span>
                      </div>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                        {plugin.description}
                      </p>
                      {plugin.permissionSummary && (
                        <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">
                          权限边界：{plugin.permissionSummary}
                        </p>
                      )}
                    </div>

                    {/* Master Power Switch */}
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => updatePluginState(plugin.id, { enabled: !plugin.enabled })}
                      aria-label={plugin.enabled ? "停用插件" : "启用插件"}
                      className={cn(
                        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
                        plugin.enabled
                          ? "bg-[var(--bg-bubble-user)]"
                          : "bg-[var(--border-strong)]"
                      )}
                    >
                      <span
                        className={cn(
                          "inline-flex h-5 w-5 transform items-center justify-center rounded-full bg-[var(--bg-surface)] shadow-xs transition-transform",
                          plugin.enabled ? "translate-x-5.5" : "translate-x-0.5"
                        )}
                      >
                        {isPending && <Loader2 size={10} className="animate-spin text-[var(--text-muted)]" />}
                      </span>
                    </button>
                  </div>

                  {/* Included Capabilities & UI Slots Badges */}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {skills.length > 0 && (
                      <span
                        title={skills.join(", ")}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                      >
                        <Sparkles size={11} strokeWidth={1.85} />
                        <span>{skills.length} 个云端技能</span>
                      </span>
                    )}
                    {hasTheme && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        <Palette size={11} strokeWidth={1.85} />
                        <span>主题皮肤槽</span>
                      </span>
                    )}
                    {headerCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        <Layers size={11} strokeWidth={1.85} />
                        <span>顶栏动作 ×{headerCount}</span>
                      </span>
                    )}
                    {composerCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        <Wrench size={11} strokeWidth={1.85} />
                        <span>输入框快捷工具 ×{composerCount}</span>
                      </span>
                    )}
                    {panelCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        <PanelRight size={11} strokeWidth={1.85} />
                        <span>右侧沙盒面板 ×{panelCount}</span>
                      </span>
                    )}
                  </div>

                  {/* Scope Mounting Strip */}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                    <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                      <Blocks size={11.5} strokeWidth={1.8} />
                      <span>生效范围</span>
                    </span>
                    {scopeOptions.map((opt) => {
                      const active = (plugin.scopes || ["all"]).includes(opt.key);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          disabled={isPending}
                          onClick={() => handleToggleScope(plugin, opt.key)}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50",
                            active
                              ? "border-[var(--border-strong)] bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                          )}
                        >
                          {active && <Check size={10} strokeWidth={2.4} />}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Dialog>
  );
}
