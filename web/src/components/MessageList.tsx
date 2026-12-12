import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  Brain,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Download,
  Forward,
  RefreshCw,
  Reply,
  Sparkles,
  TextSelect,
  X,
} from "lucide-react";
import { AvatarOrb, getAccentSoftBg } from "@/components/AvatarOrb";
import type { DocViewerTarget } from "@/components/DocViewerDialog";
import { MarkdownContent, type LinkContextInfo } from "@/components/MarkdownContent";
import { MediaAttachments } from "@/components/MediaAttachments";
import { apiUrl, cn, copyTextToClipboard, formatTime } from "@/lib/utils";
import type { BotInfo, ChatMessage, QuotedMessage, SessionInfo } from "@/types";

interface MessageListProps {
  session: SessionInfo | null;
  messages: ChatMessage[];
  bots: BotInfo[];
  token: string;
  onQuickPrompt: (text: string) => void;
  onOpenLocalDoc: (target: DocViewerTarget) => void;
  onOpenWebUrl: (url: string) => void;
  onLinkContextMenu: (e: React.MouseEvent, info: LinkContextInfo, nodeId: string) => void;
  onJumpToSession?: (sessionId: string) => void;
  selectionMode?: boolean;
  selectedMessageIds?: string[];
  onEnterSelectMode?: (initialMsgId: string) => void;
  onToggleSelectMessage?: (msgId: string) => void;
  onUndoAutoMemory?: (sessionId: string, messageId: string, documentId: string) => void;
  onCancelAutoReminder?: (reminderId: string, sessionId: string, messageId: string) => void;
  onConfirmSuggestedReminder?: (suggestionId: string, sessionId: string, messageId: string) => void;
  onDismissSuggestedReminder?: (suggestionId: string, sessionId: string, messageId: string) => void;
  onCompleteReminder?: (reminderId: string) => void;
  onReopenReminder?: (reminderId: string) => void;
  onCompleteOpenLoop?: (loopId: string) => void;
  onDismissOpenLoop?: (loopId: string) => void;
  onQuoteMessage?: (quote: QuotedMessage) => void;
}

const WORKSPACE_PROMPTS = [
  "帮我梳理今天最重要的 3 件事",
  "检查一下当前项目的最新状态",
  "给我拆解一个可落地的行动清单",
];

const ASSISTANT_PROMPTS: Record<string, string[]> = {
  edith: [
    "小七，帮我回忆一下最近定下的重点项目进度",
    "整理一下接下来的优先级和待拍板事项",
    "帮我起草一份简短直接的方案大纲",
  ],
  musk: [
    "用第一性原理拆解一下这个方案的成本结构",
    "帮我看看这个流程里有哪些可以删掉的冗余步骤",
    "如果把周期压缩到十分之一，应该怎么重新设计？",
  ],
};

function ThinkingPanel({
  thinking,
  isLive,
}: {
  thinking: string;
  isLive: boolean;
}) {
  const [userToggled, setUserToggled] = useState(false);
  const [expanded, setExpanded] = useState(isLive);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!userToggled) {
      setExpanded(isLive);
    }
  }, [isLive, userToggled]);

  useEffect(() => {
    if (isLive && expanded && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [thinking, isLive, expanded]);

  return (
    <div className="mb-2 overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/80">
      <button
        type="button"
        onClick={() => {
          setUserToggled(true);
          setExpanded((v) => !v);
        }}
        className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
      >
        <Brain size={13} strokeWidth={1.8} className={cn("shrink-0", isLive ? "text-violet-500 animate-pulse" : "text-[var(--text-muted)]")} />
        <span className="font-medium">
          {isLive ? "正在深度思考..." : "思考过程"}
        </span>
        <span className="ml-auto text-[var(--text-muted)]">
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      </button>
      {expanded && (
        <div
          ref={scrollRef}
          className="max-h-48 overflow-y-auto border-t border-[var(--border-subtle)]/70 px-3.5 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-muted)]"
        >
          {thinking}
        </div>
      )}
    </div>
  );
}

function LiveStatusPill({
  statusText,
  startedAt,
}: {
  statusText: string;
  startedAt?: number;
}) {
  const [elapsed, setElapsed] = useState(() =>
    startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0
  );

  useEffect(() => {
    const base = startedAt || Date.now();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const timeLabel =
    elapsed >= 60
      ? `${Math.floor(elapsed / 60)}m${String(elapsed % 60).padStart(2, "0")}s`
      : `${elapsed}s`;

  return (
    <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-[12px] text-[var(--text-secondary)] shadow-xs">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-violet-400 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-violet-500" />
      </span>
      <span>{statusText}</span>
      <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
        · {timeLabel}
      </span>
    </div>
  );
}

function CopyMsgButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title="复制内容"
      className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] opacity-65 transition-all hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:opacity-0 md:group-hover:opacity-100"
    >
      {copied ? (
        <Check size={12.5} strokeWidth={2} className="text-emerald-600 dark:text-emerald-400" />
      ) : (
        <Copy size={12.5} strokeWidth={1.75} />
      )}
    </button>
  );
}

function QuoteMsgButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title="引用到输入框"
      aria-label="引用到输入框"
      className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] opacity-65 transition-all hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:opacity-0 md:group-hover:opacity-100"
    >
      <Reply size={12.5} strokeWidth={1.8} />
    </button>
  );
}

function parseQuotedUserText(
  raw: string
): { quoteSender: string; quoteBody: string; body: string } | null {
  const m = String(raw || "").match(/^> 引用 ([^\n]+)：\r?\n((?:> .*(?:\r?\n|$))+)(?:\r?\n([\s\S]*))?$/);
  if (!m) return null;
  const quoteSender = m[1].trim();
  const quoteBody = m[2]
    .split(/\r?\n/)
    .map((line) => line.replace(/^> ?/, ""))
    .join("\n")
    .trim();
  const body = (m[3] || "").trim();
  return { quoteSender, quoteBody, body };
}

function parseCompactResultText(
  raw: string
): { heading: string; summary: string } | null {
  const m = String(raw || "").match(
    /^(✨\s*\*\*[^*\n]*压缩完成\*\*[^\n]*)(?:\r?\n\r?\n底层旧对话已轻装重置[^\n]*)?\r?\n\r?\n---\r?\n\r?([\s\S]+)$/
  );
  if (!m) return null;
  return {
    heading: m[1].trim(),
    summary: m[2].trim(),
  };
}

function CompactResultPanel({
  heading,
  summary,
  onOpenLocalDoc,
  onOpenWebUrl,
  onLinkContextMenu,
}: {
  heading: string;
  summary: string;
  onOpenLocalDoc?: (href: string, label: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onLinkContextMenu?: (e: React.MouseEvent, info: LinkContextInfo) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="space-y-2.5">
      <MarkdownContent
        text={heading}
        onOpenLocalDoc={onOpenLocalDoc}
        onOpenWebUrl={onOpenWebUrl}
        onLinkContextMenu={onLinkContextMenu}
      />
      <div className="overflow-hidden rounded-[12px] border border-[var(--border-subtle)]/80 bg-[var(--bg-surface-soft)]/60">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span>{expanded ? "收起压缩摘要" : "查看压缩摘要"}</span>
          <span className="ml-auto text-[var(--text-muted)]">
            {expanded ? <ChevronDown size={13.5} /> : <ChevronRight size={13.5} />}
          </span>
        </button>
        {expanded && (
          <div className="max-h-80 overflow-y-auto border-t border-[var(--border-subtle)]/70 px-3.5 py-2.5 text-[12.5px]">
            <MarkdownContent
              text={summary}
              onOpenLocalDoc={onOpenLocalDoc}
              onOpenWebUrl={onOpenWebUrl}
              onLinkContextMenu={onLinkContextMenu}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function HandoffContextCard({
  handoff,
  createdAt,
  onJumpToSession,
}: {
  handoff: NonNullable<ChatMessage["handoff"]>;
  createdAt: number;
  onJumpToSession?: (sessionId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="group flex flex-col items-end animate-fade-up">
      <div
        className="w-full max-w-[92%] overflow-hidden rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] md:max-w-[78%]"
        style={{ boxShadow: "var(--shadow-soft)" }}
      >
        {/* Top bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)]/80 bg-[var(--bg-surface-soft)]/75 px-4 py-2.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/12 px-2 py-0.5 text-[11px] font-medium text-violet-600 dark:text-violet-300">
            <Forward size={11} strokeWidth={2} />
            <span>会话移交</span>
          </span>
          <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
            {handoff.sourceSessionTitle}
          </span>
          {handoff.compressionMode === "verbatim" ? (
            <span className="inline-flex items-center rounded-full bg-sky-500/12 px-2 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">
              原文直传
            </span>
          ) : handoff.savedPercent > 0 ? (
            <span className="inline-flex items-center rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              {handoff.compressionMode === "llm" ? "AI 压缩" : "压缩"}省 {handoff.savedPercent}%
            </span>
          ) : handoff.compressionMode === "llm" ? (
            <span className="inline-flex items-center rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              AI 结构化压缩
            </span>
          ) : null}
          <span className="ml-auto font-mono text-[11px] text-[var(--text-muted)]">
            #{handoff.id}
          </span>
        </div>

        {/* Body */}
        <div className="space-y-2.5 px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[var(--text-muted)]">
            <span>原对话 {handoff.sourceMessageCount} 条</span>
            {handoff.sourceProject && <span>· 项目 {handoff.sourceProject}</span>}
            {handoff.sourceNodeName && <span>· {handoff.sourceNodeName}</span>}
            <span>
              · {handoff.originalChars} → {handoff.compressedChars} 字
            </span>
            {onJumpToSession && (
              <button
                type="button"
                onClick={() => onJumpToSession(handoff.sourceSessionId)}
                className="ml-auto inline-flex items-center gap-0.5 text-[11.5px] font-medium text-violet-600 hover:underline dark:text-violet-400"
              >
                <span>溯源原会话</span>
                <ArrowUpRight size={12} strokeWidth={2} />
              </button>
            )}
          </div>

          {handoff.note && (
            <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[13px] leading-relaxed text-[var(--text-primary)]">
              <span className="mr-1.5 text-[11.5px] font-medium text-[var(--text-muted)]">
                附言：
              </span>
              {handoff.note}
            </div>
          )}

          {/* Collapsible compressed summary */}
          <div className="overflow-hidden rounded-[12px] border border-[var(--border-subtle)]/80 bg-[var(--bg-surface-soft)]/50">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <span>{expanded ? "收起压缩上下文" : "展开查看压缩上下文"}</span>
              <span className="ml-auto text-[var(--text-muted)]">
                {expanded ? <ChevronDown size={13.5} /> : <ChevronRight size={13.5} />}
              </span>
            </button>
            {expanded ? (
              <div className="max-h-72 overflow-y-auto border-t border-[var(--border-subtle)]/70 px-3.5 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                {handoff.summary}
              </div>
            ) : (
              <div className="line-clamp-3 border-t border-[var(--border-subtle)]/50 px-3.5 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
                {handoff.summary}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="mt-1 flex items-center gap-1.5 pr-1 text-[11px] text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100">
        <span>{formatTime(createdAt)}</span>
      </div>
    </div>
  );
}

export const MessageList = memo(
  function MessageList({
    session,
    messages,
    bots,
    token,
    onQuickPrompt,
    onOpenLocalDoc,
    onOpenWebUrl,
    onLinkContextMenu,
    onJumpToSession,
    selectionMode = false,
    selectedMessageIds,
    onEnterSelectMode,
    onToggleSelectMessage,
    onUndoAutoMemory,
    onCancelAutoReminder,
    onConfirmSuggestedReminder,
    onDismissSuggestedReminder,
    onCompleteReminder,
    onReopenReminder,
    onCompleteOpenLoop,
    onDismissOpenLoop,
    onQuoteMessage,
  }: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const lastSessionIdRef = useRef<string | null>(null);
  const stickToBottomRef = useRef(true);
  const ignoreScrollUntilRef = useRef(0);
  const [lightboxImg, setLightboxImg] = useState<{ url: string; filename: string } | null>(null);
  const [expandedTagKey, setExpandedTagKey] = useState<string | null>(null);
  const [bubbleMenu, setBubbleMenu] = useState<{
    msgId: string;
    text: string;
    sender: string;
    isError?: boolean;
    x: number;
    y: number;
  } | null>(null);
  const [selectTextModal, setSelectTextModal] = useState<string | null>(null);
  const [selectCopied, setSelectCopied] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);
  const selectedSet = new Set(selectedMessageIds || []);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchOriginRef.current = null;
  };

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (selectionMode) setBubbleMenu(null);
  }, [selectionMode]);

  const openBubbleMenuAt = (
    msgId: string,
    text: string,
    sender: string,
    isError: boolean,
    clientX: number,
    clientY: number
  ) => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {}
    try {
      navigator.vibrate?.(12);
    } catch {}
    const menuW = 152;
    const menuH = text ? 168 : 48;
    const x = Math.max(12, Math.min(clientX - menuW / 2, window.innerWidth - menuW - 12));
    const y = Math.max(12, Math.min(clientY - menuH - 18, window.innerHeight - menuH - 12));
    setBubbleMenu({ msgId, text, sender, isError, x, y });
  };

  const makeBubblePressHandlers = (
    msgId: string,
    text: string,
    selectable: boolean,
    sender = "消息",
    isError = false
  ) => {
    if (!selectable || selectionMode) return {};
    return {
      onTouchStart: (e: React.TouchEvent) => {
        if (e.touches.length !== 1) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest("a, button")) return;
        const touch = e.touches[0];
        touchOriginRef.current = { x: touch.clientX, y: touch.clientY };
        clearLongPress();
        touchOriginRef.current = { x: touch.clientX, y: touch.clientY };
        longPressTimerRef.current = window.setTimeout(() => {
          longPressTimerRef.current = null;
          openBubbleMenuAt(msgId, text, sender, isError, touch.clientX, touch.clientY);
        }, 450);
      },
      onTouchMove: (e: React.TouchEvent) => {
        if (!touchOriginRef.current || e.touches.length !== 1) return;
        const touch = e.touches[0];
        const dx = Math.abs(touch.clientX - touchOriginRef.current.x);
        const dy = Math.abs(touch.clientY - touchOriginRef.current.y);
        if (dx > 10 || dy > 10) {
          clearLongPress();
        }
      },
      onTouchEnd: clearLongPress,
      onTouchCancel: clearLongPress,
      onContextMenu: (e: React.MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest("a")) return;
        const sel = window.getSelection()?.toString();
        if (sel && sel.trim().length > 0) return;
        e.preventDefault();
        openBubbleMenuAt(msgId, text, sender, isError, e.clientX, e.clientY);
      },
    };
  };

  const snapToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    ignoreScrollUntilRef.current = performance.now() + 80;
    el.scrollTop = el.scrollHeight;
  };

  const handleScroll = () => {
    if (performance.now() < ignoreScrollUntilRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distFromBottom < 120;
  };

  // Instant jump to bottom before paint when switching sessions
  useLayoutEffect(() => {
    const sid = session?.id || null;
    if (sid !== lastSessionIdRef.current) {
      lastSessionIdRef.current = sid;
      stickToBottomRef.current = true;
      snapToBottom();
    }
  }, [session?.id, messages.length]);

  // Follow new messages / streaming deltas when stuck to bottom
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    snapToBottom();
  }, [
    messages.length,
    messages[messages.length - 1]?.text,
    messages[messages.length - 1]?.statusText,
  ]);

  // Keep snapped to bottom when async videos/images expand content height
  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (stickToBottomRef.current) {
        snapToBottom();
      }
    });
    ro.observe(contentEl);
    return () => ro.disconnect();
  }, [session?.id, messages.length > 0]);

  const getBot = (id?: string | null) => bots.find((b) => b.id === id) || null;

  if (!messages.length) {
    const isAssistant = session?.kind === "assistant";
    const activeBot = isAssistant
      ? getBot(session?.botId)
      : session?.invokeBotId
        ? getBot(session.invokeBotId)
        : null;

    const prompts = isAssistant
      ? ASSISTANT_PROMPTS[activeBot?.id || ""] || WORKSPACE_PROMPTS
      : WORKSPACE_PROMPTS;

    return (
      <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-5 pt-[calc(env(safe-area-inset-top)+88px)] pb-10 md:py-10">
        <div className="flex max-w-[540px] flex-col items-center text-center animate-fade-up">
          {activeBot && (
            <AvatarOrb
              botId={activeBot.id}
              size="xl"
              breathing
              className="mb-5"
            />
          )}
          <h2 className="text-[21px] font-semibold tracking-tight text-[var(--text-primary)]">
            {isAssistant
              ? `和 ${activeBot?.name || "助理"} 聊聊`
              : session?.title && session.title !== "新对话"
                ? session.title
                : "工作台已就位"}
          </h2>
          <p className="mt-2 max-w-[440px] text-balance text-[14px] leading-relaxed text-[var(--text-muted)]">
            {isAssistant
              ? activeBot?.bio || "随时以 TA 的记忆和决策能力为你处理事务。"
              : activeBot
                ? `当前工作台临时借用「${activeBot.name}」的能力进行对话，记录保留在工作台，不会归档到助理名下。`
                : "原生工作台独立会话。你也可以随时在下方输入坞挂载任意助理的能力。"}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
            {prompts.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onQuickPrompt(p)}
                className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] shadow-xs transition-all hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] active:scale-[0.98]"
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-[calc(env(safe-area-inset-top)+92px)] pb-6 md:px-6 md:pt-4"
    >
      <div ref={contentRef} className="mx-auto flex w-full min-w-0 max-w-[780px] flex-col gap-5">
        {messages.map((msg) => {
          if (msg.role === "system") {
            const ref = msg.handoffRef;
            return (
              <div key={msg.id} className="group flex items-center justify-center gap-1.5">
                <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3.5 py-1 text-[12px] text-[var(--text-muted)]">
                  <span>{msg.text}</span>
                  {ref && onJumpToSession && (
                    <button
                      type="button"
                      onClick={() => onJumpToSession(ref.targetSessionId)}
                      className="inline-flex items-center gap-0.5 font-medium text-violet-600 hover:underline dark:text-violet-400"
                    >
                      <span>前往「{ref.targetBotName}」</span>
                      <ArrowUpRight size={12} strokeWidth={2} />
                    </button>
                  )}
                </div>
                {msg.text && onQuoteMessage && (
                  <QuoteMsgButton
                    onClick={() =>
                      onQuoteMessage({
                        id: msg.id,
                        sender: "系统提示",
                        text: msg.text,
                        isError: /出错|失败|异常|error|未启用|未配置/i.test(msg.text),
                      })
                    }
                  />
                )}
              </div>
            );
          }

          if (msg.role === "user") {
            if (msg.handoff) {
              return (
                <HandoffContextCard
                  key={msg.id}
                  handoff={msg.handoff}
                  createdAt={msg.createdAt}
                  onJumpToSession={onJumpToSession}
                />
              );
            }
            const imgs = Array.isArray(msg.attachments) ? msg.attachments : [];
            const hasContent = String(msg.text || "").trim().length > 0 || imgs.length > 0;
            const selectable = Boolean(hasContent && onEnterSelectMode);
            const isSelected = selectedSet.has(msg.id);
            const pressHandlers = makeBubblePressHandlers(msg.id, msg.text || "", selectable, "老板", false);
            return (
              <div
                key={msg.id}
                onClick={
                  selectionMode && selectable
                    ? () => onToggleSelectMessage?.(msg.id)
                    : undefined
                }
                className={cn(
                  "group flex items-start gap-2.5 animate-fade-up rounded-[18px] transition-colors",
                  selectionMode && selectable && "cursor-pointer px-2 py-1.5 -mx-2 hover:bg-[var(--bg-surface-hover)]/60",
                  selectionMode && isSelected && "bg-violet-500/8"
                )}
              >
                {selectionMode && (
                  <div className="mt-2.5 shrink-0">
                    {selectable ? (
                      <span
                        className={cn(
                          "flex h-5 w-5 items-center justify-center rounded-full border transition-colors",
                          isSelected
                            ? "border-violet-600 bg-violet-600 text-white"
                            : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        )}
                      >
                        {isSelected && <Check size={12} strokeWidth={2.6} />}
                      </span>
                    ) : (
                      <span className="block h-5 w-5" />
                    )}
                  </div>
                )}
                <div className="flex min-w-0 flex-1 flex-col items-end">
                {imgs.length > 0 && (
                  <div
                    {...pressHandlers}
                    className="mb-1.5 flex max-w-[85%] flex-wrap justify-end gap-2 md:max-w-[72%]"
                  >
                    {imgs.map((att) => {
                      const imgSrc = `${apiUrl(att.url)}?token=${encodeURIComponent(token)}`;
                      return (
                        <button
                          key={att.id}
                          type="button"
                          onClick={(e) => {
                            if (selectionMode) return;
                            e.stopPropagation();
                            setLightboxImg({ url: imgSrc, filename: att.filename });
                          }}
                          className="group/img relative overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-soft)] transition-transform hover:scale-[1.02]"
                          title={`查看大图：${att.filename}`}
                        >
                          <img
                            src={imgSrc}
                            alt={att.filename}
                            loading="lazy"
                            className="max-h-[220px] max-w-[240px] object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                )}
                {msg.text && (() => {
                  const parsedQuote = parseQuotedUserText(msg.text);
                  return (
                    <div
                      {...pressHandlers}
                      className="max-w-[85%] break-words [overflow-wrap:anywhere] rounded-[22px] rounded-br-[6px] bg-[var(--bg-bubble-user)] px-4.5 py-3 text-[14.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-bubble-user)] md:max-w-[72%]"
                      style={{ boxShadow: "var(--shadow-soft)" }}
                    >
                      {parsedQuote ? (
                        <div className="space-y-2.5">
                          <div
                            className={cn(
                              "rounded-[12px] border border-current/15 border-l-[3px] px-3 py-2 text-[12.5px] leading-snug text-[var(--text-bubble-user)]",
                              parsedQuote.quoteSender.includes("报错")
                                ? "border-l-red-500 bg-red-500/12"
                                : "border-l-violet-500 bg-current/[0.08]"
                            )}
                          >
                            <div className="mb-1 flex items-center gap-1 text-[11.5px] font-semibold opacity-80">
                              <Reply size={12} strokeWidth={2.2} className="shrink-0" />
                              <span>引用 {parsedQuote.quoteSender}</span>
                            </div>
                            <div className="line-clamp-3 break-words opacity-95">
                              {parsedQuote.quoteBody}
                            </div>
                          </div>
                          {parsedQuote.body && <div>{parsedQuote.body}</div>}
                        </div>
                      ) : (
                        msg.text
                      )}
                    </div>
                  );
                })()}
                <div className="mt-1 flex items-center gap-1 pr-1 text-[11px] text-[var(--text-muted)] opacity-70 transition-opacity md:opacity-0 md:group-hover:opacity-100">
                  {msg.text && onQuoteMessage && (
                    <QuoteMsgButton
                      onClick={() => {
                        const parsed = parseQuotedUserText(msg.text);
                        onQuoteMessage({
                          id: msg.id,
                          sender: "老板",
                          text: parsed?.body || msg.text,
                        });
                      }}
                    />
                  )}
                  {msg.text && <CopyMsgButton text={msg.text} />}
                  <span>{formatTime(msg.createdAt)}</span>
                </div>
                </div>
              </div>
            );
          }

          // Assistant / Workspace reply
          const displayBotId = msg.botId || "workspace";
          const displayName = msg.botName || "工作台";
          const aiImgs = Array.isArray(msg.attachments) ? msg.attachments : [];
          const aiSelectable = Boolean(
            !msg.streaming &&
              (String(msg.text || "").trim().length > 0 || aiImgs.length > 0) &&
              onEnterSelectMode
          );
          const aiSelected = selectedSet.has(msg.id);
          const aiPressHandlers = makeBubblePressHandlers(
            msg.id,
            msg.text || "",
            aiSelectable,
            displayName,
            Boolean(msg.error)
          );

          return (
            <div
              key={msg.id}
              onClick={
                selectionMode && aiSelectable
                  ? () => onToggleSelectMessage?.(msg.id)
                  : undefined
              }
              className={cn(
                "group flex items-start gap-3 animate-fade-up rounded-[18px] transition-colors",
                selectionMode && aiSelectable && "cursor-pointer px-2 py-1.5 -mx-2 hover:bg-[var(--bg-surface-hover)]/60",
                selectionMode && aiSelected && "bg-violet-500/8"
              )}
            >
              {selectionMode && (
                <div className="mt-2 shrink-0">
                  {aiSelectable ? (
                    <span
                      className={cn(
                        "flex h-5 w-5 items-center justify-center rounded-full border transition-colors",
                        aiSelected
                          ? "border-violet-600 bg-violet-600 text-white"
                          : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                      )}
                    >
                      {aiSelected && <Check size={12} strokeWidth={2.6} />}
                    </span>
                  ) : (
                    <span className="block h-5 w-5" />
                  )}
                </div>
              )}
              {displayBotId !== "workspace" && (
                <AvatarOrb
                  botId={displayBotId}
                  size="sm"
                  breathing={Boolean(msg.streaming)}
                  className="mt-0.5"
                />
              )}

              <div className="min-w-0 flex-1">
                {/* Header meta */}
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[12px]">
                  <span className="font-medium text-[var(--text-primary)]">
                    {displayName}
                  </span>
                  {msg.invokedAssistant && (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2 py-0 text-[11px] leading-[18px]",
                        getAccentSoftBg(msg.botId)
                      )}
                    >
                      <Sparkles size={10} strokeWidth={2} />
                      <span>借用能力</span>
                    </span>
                  )}
                  {msg.nodeName && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface-soft)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                      <Cpu size={10.5} strokeWidth={1.75} />
                      <span>{msg.nodeName}</span>
                    </span>
                  )}
                  {Boolean(msg.syncedCount && msg.syncedCount > 0) && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface-soft)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                      <RefreshCw size={10} strokeWidth={1.8} />
                      <span>接力 {msg.syncedCount} 条</span>
                    </span>
                  )}
                  {Boolean(msg.recalledCount && msg.recalledCount > 0) && (
                    <span
                      title="本轮发消息前已从云端 Hindsight 自动检索注入相关记忆"
                      className="inline-flex items-center gap-1 rounded-full bg-violet-500/10 px-2 py-0.5 text-[11px] text-violet-600 dark:text-violet-400"
                    >
                      <Brain size={10} strokeWidth={1.8} />
                      <span>召回 {msg.recalledCount} 条</span>
                    </span>
                  )}
                  {msg.durationSec ? (
                    <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--text-muted)]">
                      <Clock size={10.5} strokeWidth={1.75} />
                      <span>{msg.durationSec.toFixed(1)}s</span>
                    </span>
                  ) : null}
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {formatTime(msg.createdAt)}
                  </span>
                  {msg.text && !msg.streaming && onQuoteMessage && (
                    <QuoteMsgButton
                      onClick={() =>
                        onQuoteMessage({
                          id: msg.id,
                          sender: displayName,
                          text: msg.text,
                          isError: Boolean(msg.error),
                        })
                      }
                    />
                  )}
                  {msg.text && !msg.streaming && <CopyMsgButton text={msg.text} />}
                </div>

                {/* Layer 2 Process Status Pill */}
                {msg.streaming && msg.statusText && (
                  <LiveStatusPill statusText={msg.statusText} startedAt={msg.createdAt} />
                )}

                {/* Collapsible Thinking Process Panel */}
                {msg.thinking && (
                  <ThinkingPanel
                    thinking={msg.thinking}
                    isLive={Boolean(msg.streaming && !msg.text)}
                  />
                )}

                {/* Response Surface */}
                {(msg.text || msg.streaming) && (
                  <div
                    {...aiPressHandlers}
                    className={cn(
                      "rounded-[22px] rounded-tl-[6px] border px-4.5 py-3.5 transition-all",
                      msg.error
                        ? "border-red-500/25 bg-red-500/6"
                        : "border-[var(--border-subtle)] bg-[var(--bg-bubble-ai)]"
                    )}
                    style={{ boxShadow: "var(--shadow-soft)" }}
                  >
                    {msg.proactiveCard && (
                      <div className="mb-2 flex items-center gap-1.5 border-b border-violet-500/20 pb-1.5 text-[12px] font-medium text-violet-600 dark:text-violet-300">
                        <Sparkles size={13} strokeWidth={2} />
                        <span>主动跟进 · {msg.proactiveCard.title}</span>
                        <span className="rounded-full bg-violet-500/12 px-1.5 py-0.5 text-[10.5px] font-normal">
                          {msg.proactiveCard.timeWindow}
                        </span>
                      </div>
                    )}
                    {msg.reminderCard && (
                      <div className="mb-2 flex items-center gap-1.5 border-b border-amber-500/20 pb-1.5 text-[12px] font-medium text-amber-600 dark:text-amber-400">
                        <Bell size={13} strokeWidth={2} />
                        <span>云端定时提醒</span>
                        <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10.5px] font-normal">
                          {msg.reminderCard.repeatText}
                        </span>
                      </div>
                    )}
                    {msg.error && (
                      <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-red-600 dark:text-red-400">
                        <AlertCircle size={14} strokeWidth={1.85} />
                        <span>执行异常</span>
                      </div>
                    )}
                    {msg.text ? (
                      (() => {
                        const compactParsed = !msg.streaming ? parseCompactResultText(msg.text) : null;
                        const handleLocalDoc = (href: string, label: string) =>
                          onOpenLocalDoc({
                            nodeId: msg.nodeId || session?.nodeId || "",
                            filePath: href,
                            label,
                          });
                        const handleContextMenu = (e: React.MouseEvent, info: LinkContextInfo) =>
                          onLinkContextMenu(e, info, msg.nodeId || session?.nodeId || "");
                        return (
                          <>
                            {compactParsed ? (
                              <CompactResultPanel
                                heading={compactParsed.heading}
                                summary={compactParsed.summary}
                                onOpenLocalDoc={handleLocalDoc}
                                onOpenWebUrl={onOpenWebUrl}
                                onLinkContextMenu={handleContextMenu}
                              />
                            ) : (
                              <MarkdownContent
                                text={msg.text}
                                onOpenLocalDoc={handleLocalDoc}
                                onOpenWebUrl={onOpenWebUrl}
                                onLinkContextMenu={handleContextMenu}
                              />
                            )}
                            {!msg.streaming && !compactParsed && (
                              <MediaAttachments
                                text={msg.text}
                                nodeId={msg.nodeId || session?.nodeId}
                                nodeName={msg.nodeName}
                                token={token}
                              />
                            )}
                        {msg.proactiveCard && (onCompleteOpenLoop || onDismissOpenLoop) && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)]/70 pt-2">
                            {onCompleteOpenLoop && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onCompleteOpenLoop(msg.proactiveCard!.loopId);
                                }}
                                className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                              >
                                <Check size={11.5} strokeWidth={2.2} />
                                <span>已闭环</span>
                              </button>
                            )}
                            {onDismissOpenLoop && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDismissOpenLoop(msg.proactiveCard!.loopId);
                                }}
                                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 py-0.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                              >
                                <span>不再跟进</span>
                              </button>
                            )}
                          </div>
                        )}
                        {msg.reminderCard && (onCompleteReminder || onReopenReminder) && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)]/70 pt-2">
                            {onCompleteReminder && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onCompleteReminder(msg.reminderCard!.reminderId);
                                }}
                                className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                              >
                                <Check size={11.5} strokeWidth={2.2} />
                                <span>已完成</span>
                              </button>
                            )}
                            {onReopenReminder && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onReopenReminder(msg.reminderCard!.reminderId);
                                }}
                                className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11.5px] font-medium text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
                              >
                                <Clock size={11.5} strokeWidth={2} />
                                <span>10分钟后再提醒</span>
                              </button>
                            )}
                          </div>
                        )}
                          </>
                        );
                      })()
                    ) : (
                      <div className="flex items-center gap-1.5 py-1">
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--text-muted)] [animation-delay:-0.25s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--text-muted)] [animation-delay:-0.12s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--text-muted)]" />
                      </div>
                    )}
                  </div>
                )}

                {/* Lightweight Butler Badges below assistant bubble (autoMemory / autoReminder / suggestedReminder) */}
                {(msg.autoMemory || msg.autoReminder || (msg.suggestedReminder && msg.suggestedReminder.status !== "dismissed")) && !msg.streaming && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {msg.autoMemory && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const k = `mem:${msg.id}`;
                            setExpandedTagKey((prev) => (prev === k ? null : k));
                          }}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                            msg.autoMemory.undone
                              ? "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-muted)] line-through opacity-70"
                              : "border-violet-500/25 bg-violet-500/8 text-violet-700 hover:bg-violet-500/15 dark:text-violet-300"
                          )}
                        >
                          <Brain size={11} strokeWidth={1.9} />
                          <span>
                            {msg.autoMemory.undone
                              ? "已撤销记忆"
                              : `已记住 · ${msg.autoMemory.category}`}
                          </span>
                        </button>
                        {expandedTagKey === `mem:${msg.id}` && !msg.autoMemory.undone && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-1.5 flex max-w-[360px] items-center justify-between gap-3 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)] shadow-sm"
                          >
                            <span className="min-w-0 flex-1 truncate">
                              {msg.autoMemory.summary}
                            </span>
                            {onUndoAutoMemory && session?.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  onUndoAutoMemory(
                                    session.id,
                                    msg.id,
                                    msg.autoMemory!.documentId
                                  );
                                  setExpandedTagKey(null);
                                }}
                                className="shrink-0 rounded-full bg-red-500/10 px-2.5 py-0.5 text-[11.5px] font-medium text-red-600 transition-colors hover:bg-red-500/20 dark:text-red-400"
                              >
                                撤销记住
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {msg.autoReminder && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const k = `rem:${msg.id}`;
                            setExpandedTagKey((prev) => (prev === k ? null : k));
                          }}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                            msg.autoReminder.cancelled
                              ? "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-muted)] line-through opacity-70"
                              : "border-amber-500/30 bg-amber-500/10 text-amber-700 hover:bg-amber-500/18 dark:text-amber-300"
                          )}
                        >
                          <Bell size={11} strokeWidth={1.9} />
                          <span>
                            {msg.autoReminder.cancelled
                              ? "已取消提醒"
                              : `已设提醒 · ${msg.autoReminder.timeLabel}`}
                          </span>
                        </button>
                        {expandedTagKey === `rem:${msg.id}` && !msg.autoReminder.cancelled && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-1.5 flex max-w-[360px] items-center justify-between gap-3 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)] shadow-sm"
                          >
                            <span className="min-w-0 flex-1 truncate">
                              {msg.autoReminder.content}
                            </span>
                            {onCancelAutoReminder && session?.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  onCancelAutoReminder(
                                    msg.autoReminder!.id,
                                    session.id,
                                    msg.id
                                  );
                                  setExpandedTagKey(null);
                                }}
                                className="shrink-0 rounded-full bg-red-500/10 px-2.5 py-0.5 text-[11.5px] font-medium text-red-600 transition-colors hover:bg-red-500/20 dark:text-red-400"
                              >
                                取消提醒
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {msg.suggestedReminder && msg.suggestedReminder.status === "pending_confirm" && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex flex-wrap items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/8 px-3 py-1 text-[11.5px] text-amber-800 dark:text-amber-200"
                      >
                        <Bell size={11.5} strokeWidth={2} className="shrink-0 text-amber-500" />
                        <span className="max-w-[240px] truncate">
                          定提醒？{msg.suggestedReminder.timeLabel} · {msg.suggestedReminder.content}
                        </span>
                        {onConfirmSuggestedReminder && session?.id && (
                          <button
                            type="button"
                            onClick={() =>
                              onConfirmSuggestedReminder(
                                msg.suggestedReminder!.id,
                                session.id,
                                msg.id
                              )
                            }
                            className="rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-amber-600"
                          >
                            确认定上
                          </button>
                        )}
                        {onDismissSuggestedReminder && session?.id && (
                          <button
                            type="button"
                            onClick={() =>
                              onDismissSuggestedReminder(
                                msg.suggestedReminder!.id,
                                session.id,
                                msg.id
                              )
                            }
                            className="rounded-full px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                          >
                            不用
                          </button>
                        )}
                      </div>
                    )}

                    {msg.suggestedReminder && msg.suggestedReminder.status === "confirmed" && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                        <Check size={11} strokeWidth={2.2} />
                        <span>已确认设提醒 · {msg.suggestedReminder.timeLabel}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div className="h-1" />
      </div>

      {/* Bubble Long-Press / Right-Click Action Menu */}
      {bubbleMenu && (
        <div
          className="fixed inset-0 z-50"
          onClick={() => setBubbleMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setBubbleMenu(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ left: bubbleMenu.x, top: bubbleMenu.y }}
            data-tt-bubble-menu="1"
            className="fixed w-[148px] select-none rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[13px] text-[var(--text-primary)] shadow-xl backdrop-blur-md"
          >
            {bubbleMenu.text && (
              <>
                {onQuoteMessage && (
                  <button
                    type="button"
                    onClick={() => {
                      const { msgId, text, sender, isError } = bubbleMenu;
                      setBubbleMenu(null);
                      const parsed = parseQuotedUserText(text);
                      onQuoteMessage({
                        id: msgId,
                        sender,
                        text: parsed?.body || text,
                        isError,
                      });
                    }}
                    className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                  >
                    <Reply size={14} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                    <span>引用</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await copyTextToClipboard(bubbleMenu.text);
                    setBubbleMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                >
                  <Copy size={14} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                  <span>复制全文</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const txt = bubbleMenu.text;
                    setBubbleMenu(null);
                    setSelectCopied(false);
                    setSelectTextModal(txt);
                  }}
                  className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                >
                  <TextSelect size={14} strokeWidth={1.8} className="text-[var(--text-secondary)]" />
                  <span>选择文本</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                const id = bubbleMenu.msgId;
                setBubbleMenu(null);
                onEnterSelectMode?.(id);
              }}
              className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
            >
              <CheckSquare size={14} strokeWidth={1.8} className="text-violet-600 dark:text-violet-400" />
              <span>多选</span>
            </button>
          </div>
        </div>
      )}

      {/* Free Text Selection Sheet (for partial word/line copying on mobile without long-press conflicts) */}
      {selectTextModal !== null && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectTextModal(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-3 backdrop-blur-xs animate-fade-in md:items-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[82dvh] w-full max-w-[600px] flex-col overflow-hidden rounded-[20px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl animate-modal-in"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
              <div>
                <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                  自由选择文本
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  可自由长按或拖动选中任意文字片段复制
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextToClipboard(selectTextModal);
                    if (ok) {
                      setSelectCopied(true);
                      setTimeout(() => setSelectCopied(false), 1600);
                    }
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                  {selectCopied ? (
                    <>
                      <Check size={12.5} className="text-emerald-600 dark:text-emerald-400" />
                      <span>已复制全部</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12.5} />
                      <span>复制全部</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectTextModal(null)}
                  aria-label="关闭"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div
              data-tt-selectable="1"
              className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[15px] leading-relaxed whitespace-pre-wrap break-words text-[var(--text-primary)]"
            >
              {selectTextModal}
            </div>
          </div>
        </div>
      )}

      {/* User Image Lightbox */}
      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90vh] max-w-[92vw] flex-col items-center gap-3"
          >
            <img
              src={lightboxImg.url}
              alt={lightboxImg.filename}
              className="max-h-[82vh] max-w-[90vw] rounded-[16px] object-contain shadow-2xl"
            />
            <div className="flex items-center gap-2 rounded-full bg-black/60 px-3.5 py-1.5 text-[12px] text-white/90 backdrop-blur-md">
              <span className="max-w-[220px] truncate">{lightboxImg.filename}</span>
              <a
                href={lightboxImg.url}
                download={lightboxImg.filename}
                className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-white hover:bg-white/25"
              >
                <Download size={12} />
                <span>下载</span>
              </a>
              <button
                type="button"
                onClick={() => setLightboxImg(null)}
                className="rounded-full p-1 hover:bg-white/20"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
},
  (prev, next) =>
    prev.session?.id === next.session?.id &&
    prev.session?.title === next.session?.title &&
    prev.session?.invokeBotId === next.session?.invokeBotId &&
    prev.messages === next.messages &&
    prev.bots === next.bots &&
    prev.token === next.token &&
    prev.selectionMode === next.selectionMode &&
    prev.selectedMessageIds === next.selectedMessageIds
);
