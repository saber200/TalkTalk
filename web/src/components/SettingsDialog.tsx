import { useState } from "react";
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Moon,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Zap,
} from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";
import type {
  CliEngineStatus,
  ModelProviderInfo,
  RunnerNode,
  ThemeMode,
} from "@/types";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  providers: ModelProviderInfo[];
  engineStatusByNode: Record<string, Record<string, CliEngineStatus>>;
  nodes: RunnerNode[];
  testResults: Record<string, { ok: boolean; latencyMs?: number | null; error?: string; testing?: boolean }>;
  onUpdateProvider: (payload: {
    providerId: string;
    enabled?: boolean;
    apiKey?: string;
    baseUrl?: string;
  }) => void;
  onTestProvider: (providerId: string) => void;
  onCheckCliEngine: (nodeId?: string) => void;
  onUpdateCliEngine: (nodeId?: string) => void;
  onOpenDevices: () => void;
}

type SettingsTab = "models" | "appearance" | "cloud";

export function SettingsDialog({
  open,
  onClose,
  theme,
  onToggleTheme,
  providers,
  engineStatusByNode,
  nodes,
  testResults,
  onUpdateProvider,
  onTestProvider,
  onCheckCliEngine,
  onUpdateCliEngine,
  onOpenDevices,
}: SettingsDialogProps) {
  const [tab, setTab] = useState<SettingsTab>("models");
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});

  const antigravityProvider = providers.find((p) => p.id === "antigravity");
  const apiProviders = providers.filter((p) => p.kind === "api");

  const nodeEngineEntries = nodes.map((n) => ({
    node: n,
    status: engineStatusByNode[n.nodeId]?.antigravity || null,
  }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="设置中心"
      description="统一管理模型渠道、隐性 CLI 引擎与界面偏好，API Key 仅脱敏保存在云端。"
    >
      <div className="flex flex-col gap-4">
        {/* Top Segmented Tabs */}
        <div className="inline-flex w-fit items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] p-1 text-[12.5px]">
          {(
            [
              ["models", "模型与引擎", Sparkles],
              ["appearance", "外观与通用", Palette],
              ["cloud", "设备与云端", Cloud],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-all",
                tab === id
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              )}
            >
              <Icon size={13} strokeWidth={1.85} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Tab 1: Models & Engines */}
        {tab === "models" && (
          <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-0.5">
            {/* 1. Gemini Official Antigravity (Compliant CLI) */}
            <div className="rounded-[18px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/50 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {antigravityProvider?.name || "Gemini 官方 Antigravity"}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                      <ShieldCheck size={11} strokeWidth={2} />
                      官方合规原生 CLI
                    </span>
                  </div>
                  <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                    {antigravityProvider?.complianceNote ||
                      "通过本机官方 agy CLI 隐性托管执行，直接继承你的官方 Antigravity 账号额度与本地工具能力，绝不走反代。"}
                  </p>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={antigravityProvider?.enabled !== false}
                    onChange={(e) =>
                      onUpdateProvider({ providerId: "antigravity", enabled: e.target.checked })
                    }
                    className="h-4 w-4 rounded accent-violet-600"
                  />
                  <span>启用</span>
                </label>
              </div>

              {/* Online Device CLI Status */}
              <div className="mt-3 space-y-2 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                    本机隐性托管状态（无黑框自动检测与更新）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onCheckCliEngine()}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                    >
                      <RefreshCw size={11.5} />
                      <span>刷新</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenDevices();
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                    >
                      <Cpu size={11.5} />
                      <span>官方账号与额度</span>
                    </button>
                  </div>
                </div>

                {nodeEngineEntries.length === 0 ? (
                  <div className="py-2 text-[12px] text-[var(--text-muted)]">
                    当前没有在线的执行设备（掌机或 Mac 上线后将自动检测官方 agy 状态）。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {nodeEngineEntries.map(({ node, status }) => (
                      <div
                        key={node.nodeId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] bg-[var(--bg-surface-soft)]/70 px-3 py-2 text-[12px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                            <span className="h-2 w-2 rounded-full bg-emerald-500" />
                            <span>{node.nodeName}</span>
                            {status?.installed ? (
                              <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">
                                已就绪 {status.version ? `· ${status.version}` : ""}
                              </span>
                            ) : (
                              <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] text-amber-700 dark:text-amber-300">
                                待检测
                              </span>
                            )}
                          </div>
                          {status?.lastOutput && (
                            <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                              {status.lastOutput}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(status?.updating)}
                          onClick={() => onUpdateCliEngine(node.nodeId)}
                          className="inline-flex h-7 items-center gap-1 rounded-full bg-violet-600 px-3 text-[11.5px] font-medium text-white transition-colors hover:bg-violet-700 disabled:opacity-50"
                        >
                          {status?.updating ? (
                            <Loader2 size={11.5} className="animate-spin" />
                          ) : (
                            <Download size={11.5} />
                          )}
                          <span>{status?.updating ? "静默更新中..." : "静默检查更新"}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 2 & 3. Official API Providers (DeepSeek + GLM) */}
            {apiProviders.map((prov) => {
              const draftKey = keyDrafts[prov.id] ?? "";
              const tRes = testResults[prov.id];
              return (
                <div
                  key={prov.id}
                  className="rounded-[18px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/50 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                          {prov.name}
                        </span>
                        {prov.enabled ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 size={11} />
                            已启用
                          </span>
                        ) : (
                          <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                            {prov.hasKey ? "已停用" : "未配置 Key"}
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                        {prov.description}
                      </p>
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        disabled={!prov.hasKey}
                        checked={prov.enabled}
                        onChange={(e) =>
                          onUpdateProvider({ providerId: prov.id, enabled: e.target.checked })
                        }
                        className="h-4 w-4 rounded accent-violet-600 disabled:opacity-40"
                      />
                      <span>启用</span>
                    </label>
                  </div>

                  {/* API Key Input */}
                  <div className="mt-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[200px] flex-1">
                        <KeyRound
                          size={13}
                          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--text-muted)]"
                        />
                        <input
                          type="password"
                          value={draftKey}
                          onChange={(e) =>
                            setKeyDrafts((prev) => ({ ...prev, [prov.id]: e.target.value }))
                          }
                          placeholder={
                            prov.hasKey
                              ? `已保存 (${prov.keyPreview})，输入新 Key 可覆盖`
                              : `粘贴 ${prov.name} Key...`
                          }
                          className="h-8 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-3 pl-8 text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={!draftKey.trim()}
                        onClick={() => {
                          onUpdateProvider({
                            providerId: prov.id,
                            apiKey: draftKey.trim(),
                            enabled: true,
                          });
                          setKeyDrafts((prev) => ({ ...prev, [prov.id]: "" }));
                        }}
                        className="inline-flex h-8 items-center rounded-full bg-violet-600 px-3.5 text-[12px] font-medium text-white transition-colors hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        保存并启用
                      </button>
                      {prov.hasKey && (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(tRes?.testing)}
                            onClick={() => onTestProvider(prov.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                          >
                            {tRes?.testing ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Zap size={12} />
                            )}
                            <span>测试连接</span>
                          </button>
                          <button
                            type="button"
                            title="清除已保存的 API Key"
                            onClick={() =>
                              onUpdateProvider({
                                providerId: prov.id,
                                apiKey: "__CLEAR__",
                                enabled: false,
                              })
                            }
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition-colors hover:border-red-500/40 hover:text-red-500"
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>

                    {/* Models + Docs link */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>内置模型：</span>
                        {prov.models.map((m) => (
                          <span
                            key={m.id}
                            className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                          >
                            {m.label}
                          </span>
                        ))}
                      </div>
                      {prov.docsUrl && (
                        <a
                          href={prov.docsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-violet-600 hover:underline dark:text-violet-400"
                        >
                          <span>获取官方 Key</span>
                          <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Tab 2: Appearance */}
        {tab === "appearance" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/60 p-4">
              <div>
                <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                  界面主题外观
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  当前为{theme === "light" ? "温润暖象牙（浅色）" : "深炭夜色（深色）"}
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
              >
                {theme === "light" ? <Moon size={14} /> : <Sun size={14} />}
                <span>切换为{theme === "light" ? "深色" : "浅色"}</span>
              </button>
            </div>
          </div>
        )}

        {/* Tab 3: Devices & Cloud */}
        {tab === "cloud" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/60 p-4">
              <div>
                <div className="text-[13.5px] font-medium text-[var(--text-primary)]">
                  已绑定设备与官方账号管理
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  当前在线 {nodes.length} 台设备，可管理配对审批、吊销设备或切换账号额度
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenDevices();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-violet-600 px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-violet-700"
              >
                <Cpu size={14} />
                <span>打开设备管理</span>
              </button>
            </div>

            <div className="rounded-[16px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/30 p-4">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-secondary)]">
                <Cloud size={14} />
                <span>一键买云部署向导（公开发行版规划中）</span>
              </div>
              <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
                未来将在这里内置云服务器购买与 1 分钟全自动上云部署向导，让普通用户零命令行即可拥有独立的多端同步与云端记忆中继。
              </p>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
