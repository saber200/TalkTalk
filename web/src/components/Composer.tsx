import { useEffect, useMemo, useRef, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  Cpu,
  Layers,
  Sparkles,
  Square,
  Wand2,
  X,
} from "lucide-react";
import { AvatarOrb, getAccentSoftBg } from "@/components/AvatarOrb";
import { Popover } from "@/components/ui/Popover";
import { cn, cleanNodeName } from "@/lib/utils";
import type { BotInfo, DeviceInfo, ModelInfo, RunnerNode, SessionInfo } from "@/types";

interface ComposerProps {
  value: string;
  onChange: (val: string) => void;
  onSend: () => void;
  onStop: () => void;
  connected: boolean;
  isBusy: boolean;
  session: SessionInfo | null;
  bots: BotInfo[];
  models: ModelInfo[];
  selectedModel: string;
  onSelectModel: (id: string) => void;
  nodes: RunnerNode[];
  devices: DeviceInfo[];
  selectedNodeId: string;
  onSelectNode: (id: string) => void;
  onSetInvokeBot: (botId: string | null) => void;
}

type EffortLevel = "low" | "medium" | "high";

const EFFORT_STEPS: Array<{ key: EffortLevel; label: string; short: string }> = [
  { key: "low", label: "低 · 快速", short: "低" },
  { key: "medium", label: "中 · 均衡", short: "中" },
  { key: "high", label: "高 · 深度", short: "高" },
];

const FAMILY_HINTS: Record<string, string> = {
  "gemini-4-neon": "主力旗舰 · 均衡全能",
  "gemini-4-carbon": "深度推理 · 复杂决策",
  "gemini-4-hydrogen": "极速轻量 · 高频快答",
};

function parseModelId(modelId: string): { family: string; effort: EffortLevel } {
  const m = String(modelId || "gemini-4-neon-medium").match(/^(.*)-(low|medium|high)$/i);
  if (m) {
    return { family: m[1], effort: m[2].toLowerCase() as EffortLevel };
  }
  return { family: modelId || "gemini-4-neon", effort: "medium" };
}

function formatFamilyLabel(family: string, fallback?: string): string {
  if (fallback) {
    return fallback.replace(/\s*\((Low|Medium|High)\)\s*$/i, "").trim();
  }
  return family
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  connected,
  isBusy,
  session,
  bots,
  models,
  selectedModel,
  onSelectModel,
  nodes,
  devices,
  selectedNodeId,
  onSelectNode,
  onSetInvokeBot,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);

  const invokedBot =
    session?.kind === "workspace" && session.invokeBotId
      ? bots.find((b) => b.id === session.invokeBotId) || null
      : null;

  const activeAssistant =
    session?.kind === "assistant"
      ? bots.find((b) => b.id === session.botId) || null
      : null;

  const placeholder =
    session?.kind === "assistant"
      ? `发消息给 ${activeAssistant?.name || "助理"}…`
      : invokedBot
        ? `在当前工作台借用 ${invokedBot.name} 能力…`
        : "输入想法或任务，Enter 发送…";

  const parsedModel = useMemo(() => parseModelId(selectedModel), [selectedModel]);

  const modelFamilies = useMemo(() => {
    const map = new Map<string, { id: string; label: string; hint: string }>();
    for (const m of models) {
      const { family } = parseModelId(m.id);
      if (!map.has(family)) {
        map.set(family, {
          id: family,
          label: formatFamilyLabel(family, m.label),
          hint: FAMILY_HINTS[family] || "通用模型",
        });
      }
    }
    if (!map.size) {
      map.set("gemini-4-neon", {
        id: "gemini-4-neon",
        label: "Gemini 4 Neon",
        hint: FAMILY_HINTS["gemini-4-neon"],
      });
    }
    return Array.from(map.values());
  }, [models]);

  const currentFamily =
    modelFamilies.find((f) => f.id === parsedModel.family) || modelFamilies[0];
  const currentEffortIdx = Math.max(
    0,
    EFFORT_STEPS.findIndex((s) => s.key === parsedModel.effort)
  );
  const currentEffort = EFFORT_STEPS[currentEffortIdx] || EFFORT_STEPS[1];

  const shortModelLabel = `${currentFamily.label.replace(/^Gemini\s+/i, "G")} · ${currentEffort.short}`;

  const lockedNodeId = session?.nodeId || null;
  const lockedOnlineNode = lockedNodeId
    ? nodes.find((n) => n.nodeId === lockedNodeId) || null
    : null;
  const lockedDevice = lockedNodeId
    ? devices.find((d) => d.nodeId === lockedNodeId) || null
    : null;
  const lockedNodeName = lockedNodeId
    ? cleanNodeName(lockedOnlineNode?.nodeName || lockedDevice?.nodeName || lockedNodeId)
    : "";

  const currentNode = nodes.find((n) => n.nodeId === selectedNodeId) || null;
  const nodeLabel = currentNode
    ? cleanNodeName(currentNode.nodeName)
    : nodes.length > 0
      ? `自动 (${nodes.length})`
      : "无在线节点";

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim() || !connected || !session) return;
    onSend();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (value.trim() && connected && session) {
        onSend();
      }
    }
  };

  return (
    <div className="shrink-0 px-3 pt-1 pb-3 md:px-6 md:pb-5">
      <form
        onSubmit={handleSubmit}
        className="mx-auto max-w-[780px] rounded-[26px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 pt-3 pb-2.5 transition-all focus-within:border-[var(--border-strong)] focus-within:ring-4 focus-within:ring-[var(--ring-focus)]"
        style={{ boxShadow: "var(--shadow-float)" }}
      >
        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          disabled={!connected || !session}
          className="max-h-[160px] min-h-[26px] w-full resize-none bg-transparent px-1.5 text-[15px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none disabled:opacity-50"
        />

        {/* Bottom inline toolbar */}
        <div className="mt-2 flex items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Workspace Mode: Invoke Assistant Ability Selector */}
            {session?.kind === "workspace" && (
              <div className="inline-flex items-center">
                <Popover
                  side="top"
                  align="left"
                  className="min-w-[252px]"
                  trigger={() => (
                    <button
                      type="button"
                      className={cn(
                        "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-medium transition-all",
                        invokedBot
                          ? getAccentSoftBg(invokedBot.id)
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      )}
                    >
                      {invokedBot ? (
                        <>
                          <AvatarOrb botId={invokedBot.id} size="xs" />
                          <span>{invokedBot.name}</span>
                        </>
                      ) : (
                        <>
                          <Sparkles size={13} strokeWidth={1.8} />
                          <span>调用助理</span>
                        </>
                      )}
                      <ChevronDown size={12} strokeWidth={1.8} className="opacity-65" />
                    </button>
                  )}
                >
                  {(close) => (
                    <div className="space-y-0.5">
                      <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                        当前工作台借用能力（不归档至助理）
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onSetInvokeBot(null);
                          close();
                        }}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left text-[13px] transition-colors",
                          !invokedBot
                            ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)]"
                        )}
                      >
                        <AvatarOrb botId="workspace" size="xs" />
                        <span className="flex-1">原生工作台（不调用）</span>
                        {!invokedBot && <Check size={14} strokeWidth={2} />}
                      </button>

                      {bots.map((bot) => {
                        const selected = invokedBot?.id === bot.id;
                        return (
                          <button
                            key={bot.id}
                            type="button"
                            onClick={() => {
                              onSetInvokeBot(bot.id);
                              close();
                            }}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left text-[13px] transition-colors",
                              selected
                                ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)]"
                            )}
                          >
                            <AvatarOrb botId={bot.id} size="xs" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate">{bot.name}</div>
                              <div className="truncate text-[11px] text-[var(--text-muted)]">
                                {bot.role}
                              </div>
                            </div>
                            {selected && <Check size={14} strokeWidth={2} />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </Popover>

                {invokedBot && (
                  <button
                    type="button"
                    title="取消借用，切回原生工作台"
                    onClick={() => onSetInvokeBot(null)}
                    className="ml-1 flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X size={12} strokeWidth={2} />
                  </button>
                )}
              </div>
            )}

            {/* Model + Thinking Effort Slider Popover */}
            <Popover
              side="top"
              align="left"
              className="min-w-[264px] p-2"
              trigger={() => (
                <button
                  type="button"
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <Wand2 size={12.5} strokeWidth={1.75} />
                  <span className="max-w-[140px] truncate">{shortModelLabel}</span>
                  <ChevronDown size={11.5} strokeWidth={1.8} className="opacity-60" />
                </button>
              )}
            >
              {() => (
                <div className="space-y-2.5">
                  <div className="space-y-0.5">
                    <div className="px-2 py-1 text-[11px] font-medium text-[var(--text-muted)]">
                      选择模型
                    </div>
                    {modelFamilies.map((fam) => {
                      const selected = fam.id === currentFamily.id;
                      return (
                        <button
                          key={fam.id}
                          type="button"
                          onClick={() => onSelectModel(`${fam.id}-${currentEffort.key}`)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-[12px] px-2.5 py-2 text-left transition-colors",
                            selected
                              ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)]"
                          )}
                        >
                          <div className="min-w-0">
                            <div className={cn("truncate text-[13px]", selected && "font-medium")}>
                              {fam.label}
                            </div>
                            <div className="truncate text-[11px] text-[var(--text-muted)]">
                              {fam.hint}
                            </div>
                          </div>
                          {selected && <Check size={14} strokeWidth={2} className="shrink-0" />}
                        </button>
                      );
                    })}
                  </div>

                  {/* Thinking Effort Slider */}
                  <div className="border-t border-[var(--border-subtle)] px-2 pt-2.5 pb-1">
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                        <Brain size={12.5} strokeWidth={1.8} />
                        <span>思考强度</span>
                      </span>
                      <span className="rounded-full bg-[var(--bg-surface-hover)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                        {currentEffort.label}
                      </span>
                    </div>

                    <div className="relative flex items-center px-1">
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={1}
                        value={currentEffortIdx}
                        aria-label="思考强度"
                        onChange={(e) => {
                          const step = EFFORT_STEPS[Number(e.target.value)] || EFFORT_STEPS[1];
                          onSelectModel(`${currentFamily.id}-${step.key}`);
                        }}
                        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--bg-surface-hover)] accent-[var(--bg-bubble-user)]"
                      />
                    </div>

                    <div className="mt-1.5 grid grid-cols-3 text-[11px]">
                      {EFFORT_STEPS.map((step, idx) => (
                        <button
                          key={step.key}
                          type="button"
                          onClick={() => onSelectModel(`${currentFamily.id}-${step.key}`)}
                          className={cn(
                            "py-0.5 transition-colors",
                            idx === 0 && "text-left",
                            idx === 1 && "text-center",
                            idx === 2 && "text-right",
                            step.key === currentEffort.key
                              ? "font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                          )}
                        >
                          {step.short}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </Popover>

            {/* Runner Node Indicator / Popover */}
            {lockedNodeId ? (
              <div
                title={
                  lockedOnlineNode
                    ? `当前会话已绑定到「${lockedNodeName}」执行`
                    : `绑定设备「${lockedNodeName}」当前离线`
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[12px] text-[var(--text-secondary)]"
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    lockedOnlineNode ? "bg-emerald-500" : "bg-stone-400"
                  )}
                />
                <span className="max-w-[115px] truncate">{lockedNodeName}</span>
              </div>
            ) : (
              <Popover
                side="top"
                align="left"
                trigger={() => (
                  <button
                    type="button"
                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        nodes.length > 0 ? "bg-emerald-500" : "bg-stone-400"
                      )}
                    />
                    <span className="max-w-[100px] truncate">{nodeLabel}</span>
                    <ChevronDown size={11.5} strokeWidth={1.8} className="opacity-60" />
                  </button>
                )}
              >
                {(close) => (
                  <div className="space-y-0.5">
                    <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                      执行机器节点
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectNode("");
                        close();
                      }}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-[12px] px-2.5 py-2 text-left text-[13px] transition-colors",
                        !selectedNodeId
                          ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)]"
                      )}
                    >
                      <Layers size={13.5} strokeWidth={1.75} className="text-[var(--text-muted)]" />
                      <span className="flex-1">自动选择 ({nodes.length} 在线)</span>
                      {!selectedNodeId && <Check size={14} strokeWidth={2} />}
                    </button>
                    {nodes.map((n) => {
                      const selected = selectedNodeId === n.nodeId;
                      return (
                        <button
                          key={n.nodeId}
                          type="button"
                          onClick={() => {
                            onSelectNode(n.nodeId);
                            close();
                          }}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-[12px] px-2.5 py-2 text-left text-[13px] transition-colors",
                            selected
                              ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)]"
                          )}
                        >
                          <Cpu size={13.5} strokeWidth={1.75} className="text-emerald-500" />
                          <span className="flex-1 truncate">
                            {cleanNodeName(n.nodeName)}
                            {n.busy ? " · 忙碌" : ""}
                          </span>
                          {selected && <Check size={14} strokeWidth={2} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </Popover>
            )}
          </div>

          {/* Send / Stop action */}
          <div className="flex shrink-0 items-center gap-1.5">
            {isBusy && (
              <button
                type="button"
                onClick={onStop}
                title="停止生成"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-red-500/12 text-red-600 transition-all hover:bg-red-500/20 active:scale-95 dark:text-red-400"
              >
                <Square size={13.5} fill="currentColor" strokeWidth={0} />
              </button>
            )}
            <button
              type="submit"
              disabled={!value.trim() || !connected || !session}
              title="发送"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)] transition-all hover:opacity-90 active:scale-95 disabled:opacity-25"
            >
              <ArrowUp size={17} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
