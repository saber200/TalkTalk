import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  ImagePlus,
  Layers,
  Loader2,
  Mic,
  Plus,
  Reply,
  Send,
  Slash,
  Sparkles,
  Square,
  Terminal,
  Wand2,
  X,
} from "lucide-react";
import { AvatarOrb, getAccentSoftBg } from "@/components/AvatarOrb";
import { Popover } from "@/components/ui/Popover";
import { startWavRecording, type WavRecorderHandle } from "@/lib/audioRecorder";
import { apiUrl, cn, cleanNodeName } from "@/lib/utils";
import { formatTokenCount, type ContextUsageInfo } from "@/lib/preferences";
import type {
  BotInfo,
  ChatAttachment,
  CloudSkillInfo,
  DeviceInfo,
  ModelInfo,
  QueuedMessageItem,
  QuotedMessage,
  RunnerNode,
  SessionInfo,
} from "@/types";

interface SlashCommandItem {
  id: string;
  cmd: string;
  category: string;
  description: string;
  kind: "builtin" | "cloud";
  standalone?: boolean;
}

const BUILTIN_SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: "builtin-compact",
    cmd: "/compact",
    category: "agy 内置命令",
    description: "压缩当前对话上下文，释放窗口并省 token",
    kind: "builtin",
    standalone: true,
  },
  {
    id: "builtin-plan",
    cmd: "/plan",
    category: "agy 内置命令",
    description: "先制定分步执行计划，确认后再动手改代码",
    kind: "builtin",
  },
  {
    id: "builtin-boost",
    cmd: "/boost",
    category: "agy 内置命令",
    description: "深度思考模式：战略规划 + 多视角 + 严格验收",
    kind: "builtin",
  },
  {
    id: "builtin-goal",
    cmd: "/goal",
    category: "agy 内置命令",
    description: "长任务攻坚模式：死磕到底，不达目标不收工",
    kind: "builtin",
  },
  {
    id: "builtin-grill",
    cmd: "/grill-me",
    category: "agy 内置命令",
    description: "交互式灵魂拷问：通过一问一答帮你理清方案细节",
    kind: "builtin",
  },
  {
    id: "builtin-learn",
    cmd: "/learn",
    category: "agy 内置命令",
    description: "把这次纠正或踩坑经验沉淀下来，以后自动遵守",
    kind: "builtin",
  },
  {
    id: "builtin-browser",
    cmd: "/browser",
    category: "agy 内置命令",
    description: "启用浏览器自动化，上网检索或操作网页应用",
    kind: "builtin",
  },
  {
    id: "builtin-schedule",
    cmd: "/schedule",
    category: "agy 内置命令",
    description: "设置一次性定时提醒或周期性自动巡检任务",
    kind: "builtin",
  },
  {
    id: "builtin-teamwork",
    cmd: "/teamwork",
    category: "agy 内置命令",
    description: "召唤多 Agent 小队并行协作，适合大型复杂项目",
    kind: "builtin",
  },
];

interface ComposerProps {
  value: string;
  onChange: (val: string) => void;
  onSend: () => void;
  onStop: () => void;
  token: string;
  cloudSkills: CloudSkillInfo[];
  attachments: ChatAttachment[];
  onAddAttachment: (att: ChatAttachment) => void;
  onRemoveAttachment: (id: string) => void;
  queuedMessages: QueuedMessageItem[];
  onSendQueuedNow: (id: string) => void;
  onRemoveQueued: (id: string) => void;
  onToast: (text: string, level?: "info" | "success" | "error") => void;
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
  sendKey?: "enter" | "mod_enter";
  contextUsage?: ContextUsageInfo | null;
  onCompactSession?: () => void;
  quotedMessage?: QuotedMessage | null;
  onClearQuote?: () => void;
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
  "codex:gpt-5.4": "OpenAI Codex 旗舰 · 全能编程",
  "codex:gpt-5.3-codex": "OpenAI Codex 专精 · 工程代码",
  "codex:gpt-5.4-mini": "OpenAI Codex 轻量 · 快速响应",
  "claude:opus": "Claude Code 旗舰 · 深度架构",
  "claude:sonnet": "Claude Code 主力 · 均衡全能",
  "claude:haiku": "Claude Code 轻量 · 极速快答",
  "deepseek:deepseek-v4-pro": "DeepSeek 官方旗舰 · 深度推理",
  "deepseek:deepseek-flash": "DeepSeek 官方极速 · 离线直连",
  "deepseek:deepseek-v4.1-flash": "DeepSeek 官方极速 · 离线直连",
  "glm:glm-5.4": "智谱官方旗舰 · 国内直连",
  "glm:glm-5.3-flash": "智谱官方极速 · 国内直连",
};

const PROVIDER_LABELS: Record<string, string> = {
  antigravity: "Google Gemini",
  deepseek: "DeepSeek",
  glm: "智谱 GLM",
  codex: "OpenAI Codex",
  openai: "OpenAI",
  anthropic: "Anthropic Claude",
  claude: "Anthropic Claude",
  qwen: "通义千问",
  moonshot: "Moonshot Kimi",
  minimax: "MiniMax",
};

function inferProvider(modelId: string, explicitProvider?: string): string {
  const raw = String(explicitProvider || "").trim().toLowerCase();
  if (raw) return raw;
  const id = String(modelId || "").trim().toLowerCase();
  if (id.includes(":")) return id.split(":")[0] || "other";
  if (id.startsWith("gemini")) return "antigravity";
  if (id.startsWith("gpt-") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")) {
    return "openai";
  }
  if (id.startsWith("claude")) return "anthropic";
  if (id.startsWith("deepseek")) return "deepseek";
  if (id.startsWith("glm")) return "glm";
  return "other";
}

function formatProviderLabel(providerId: string): string {
  const key = providerId.toLowerCase();
  if (PROVIDER_LABELS[key]) return PROVIDER_LABELS[key];
  if (key === "other") return "其他模型";
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function parseModelId(modelId: string): { family: string; effort: EffortLevel; hasEffortSuffix: boolean } {
  const m = String(modelId || "gemini-4-neon-medium").match(/^(.*)-(low|medium|high)$/i);
  if (m) {
    return { family: m[1], effort: m[2].toLowerCase() as EffortLevel, hasEffortSuffix: true };
  }
  return { family: modelId || "gemini-4-neon", effort: "medium", hasEffortSuffix: false };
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

async function prepareImagePayload(file: File): Promise<{ mime: string; dataBase64: string; filename: string }> {
  const filename = file.name || `image-${Date.now()}.png`;
  // Keep GIF as-is; softly compress large PNG/JPG/WEBP above 1.8MB or >2048px so upload is instant
  if (file.type === "image/gif" || file.size <= 1.8 * 1024 * 1024) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
    return {
      mime: file.type || "image/png",
      dataBase64: dataUrl,
      filename,
    };
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("解析图片失败"));
      el.src = bitmapUrl;
    });
    const maxDim = 2048;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("画布初始化失败");
    ctx.drawImage(img, 0, 0, w, h);
    const outMime = file.type === "image/png" && file.size < 4 * 1024 * 1024 ? "image/png" : "image/jpeg";
    const dataUrl = canvas.toDataURL(outMime, 0.88);
    return { mime: outMime, dataBase64: dataUrl, filename };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  token,
  cloudSkills,
  attachments,
  onAddAttachment,
  onRemoveAttachment,
  queuedMessages,
  onSendQueuedNow,
  onRemoveQueued,
  onToast,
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
  sendKey = "enter",
  contextUsage = null,
  onCompactSession,
  quotedMessage = null,
  onClearQuote,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (quotedMessage) {
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    }
  }, [quotedMessage]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileMenuPage, setMobileMenuPage] = useState<"root" | "model" | "device" | "bot">("root");
  const [dragOver, setDragOver] = useState(false);
  const [slashManualOpen, setSlashManualOpen] = useState(false);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);
  const [voiceState, setVoiceState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const recorderRef = useRef<WavRecorderHandle | null>(null);
  const voiceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (voiceTimerRef.current !== null) window.clearInterval(voiceTimerRef.current);
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
    };
  }, []);

  const stopVoiceTimer = () => {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  };

  const handleToggleVoice = async () => {
    if (voiceState === "transcribing") return;
    if (voiceState === "idle") {
      try {
        const handle = await startWavRecording();
        recorderRef.current = handle;
        setVoiceSeconds(0);
        setVoiceState("recording");
        stopVoiceTimer();
        voiceTimerRef.current = window.setInterval(() => {
          setVoiceSeconds((s) => s + 1);
        }, 1000);
      } catch (err) {
        onToast(
          err instanceof Error ? err.message : "无法开启麦克风，请检查系统麦克风权限",
          "error"
        );
      }
      return;
    }

    // Stop recording and transcribe via cloud /api/stt
    stopVoiceTimer();
    const handle = recorderRef.current;
    recorderRef.current = null;
    if (!handle) {
      setVoiceState("idle");
      return;
    }
    setVoiceState("transcribing");
    try {
      const wavBlob = await handle.stop();
      if (wavBlob.size < 2000) {
        setVoiceState("idle");
        return;
      }
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取录音失败"));
        reader.readAsDataURL(wavBlob);
      });
      const resp = await fetch(apiUrl("/api/stt"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ dataBase64: b64 }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(json?.error || `识别失败 (${resp.status})`);
      }
      const text = String(json?.text || "").trim();
      if (text) {
        const nextVal = value.trim() ? `${value.trimEnd()} ${text}` : text;
        onChange(nextVal);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(nextVal.length, nextVal.length);
          }
        });
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "语音转文字失败", "error");
    } finally {
      setVoiceState("idle");
      setVoiceSeconds(0);
    }
  };

  const handleCancelVoice = () => {
    stopVoiceTimer();
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    setVoiceState("idle");
    setVoiceSeconds(0);
  };

  // Detect `/query` at the beginning of input (before any whitespace)
  const slashMatch = useMemo(() => {
    const m = value.match(/^\/([^\s]*)$/);
    return m ? m[1].toLowerCase() : null;
  }, [value]);

  const slashMenuOpen = slashMatch !== null || slashManualOpen;

  const filteredSlashItems = useMemo(() => {
    const cloudItems: SlashCommandItem[] = (cloudSkills || []).map((s) => ({
      id: `cloud-${s.id}`,
      cmd: `/${s.name}`,
      category: s.category || "云端自建技能",
      description: s.description || "云端托管自建技能",
      kind: "cloud",
    }));
    const all = [...BUILTIN_SLASH_COMMANDS, ...cloudItems];
    const q = (slashMatch || "").trim();
    if (!q) return all;
    return all.filter(
      (item) =>
        item.cmd.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    );
  }, [cloudSkills, slashMatch]);

  const groupedSlashItems = useMemo(() => {
    const groups: Array<{ category: string; items: Array<{ item: SlashCommandItem; flatIdx: number }> }> = [];
    const map = new Map<string, Array<{ item: SlashCommandItem; flatIdx: number }>>();
    filteredSlashItems.forEach((item, flatIdx) => {
      let arr = map.get(item.category);
      if (!arr) {
        arr = [];
        map.set(item.category, arr);
        groups.push({ category: item.category, items: arr });
      }
      arr.push({ item, flatIdx });
    });
    return groups;
  }, [filteredSlashItems]);

  useEffect(() => {
    setSlashActiveIdx(0);
  }, [slashMatch, slashManualOpen]);

  const applySlashItem = (item: SlashCommandItem) => {
    const nextVal = item.standalone ? item.cmd : `${item.cmd} `;
    onChange(nextVal);
    setSlashManualOpen(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextVal.length, nextVal.length);
      }
    });
  };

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

  const isNarrowViewport =
    typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)")?.matches;

  const placeholder = isNarrowViewport
    ? isBusy
      ? "继续补充…"
      : "发消息"
    : session?.kind === "assistant"
      ? isBusy
        ? `随时补充或插话，${activeAssistant?.name || "助理"} 将直接接管最新指令…`
        : `发消息给 ${activeAssistant?.name || "助理"}…`
      : isBusy
        ? "当前任务执行中，发送将加入排队（可点「立即发送」打断插队）…"
        : invokedBot
          ? `在当前工作台借用 ${invokedBot.name} 能力…`
          : "输入想法或任务，Enter 发送…";

  const parsedModel = useMemo(() => parseModelId(selectedModel), [selectedModel]);

  const modelFamilies = useMemo(() => {
    const map = new Map<
      string,
      { id: string; label: string; hint: string; hasEffort: boolean; provider: string }
    >();
    for (const m of models) {
      const { family, hasEffortSuffix } = parseModelId(m.id);
      const provider = inferProvider(m.id, m.provider);
      const existing = map.get(family);
      if (!existing) {
        map.set(family, {
          id: family,
          label: formatFamilyLabel(family, m.label),
          hint:
            FAMILY_HINTS[family] ||
            (family.startsWith("codex:")
              ? "OpenAI Codex · 按当前账号套餐动态同步"
              : family.startsWith("claude:")
                ? "Claude Code · 按当前账号套餐动态同步"
                : "通用模型"),
          hasEffort: hasEffortSuffix,
          provider,
        });
      } else if (hasEffortSuffix && !existing.hasEffort) {
        existing.hasEffort = true;
      }
    }
    if (!map.size) {
      map.set("gemini-4-neon", {
        id: "gemini-4-neon",
        label: "Gemini 4 Neon",
        hint: FAMILY_HINTS["gemini-4-neon"],
        hasEffort: true,
        provider: "antigravity",
      });
    }
    return Array.from(map.values());
  }, [models]);

  const modelGroups = useMemo(() => {
    const groups = new Map<
      string,
      {
        providerId: string;
        providerLabel: string;
        families: typeof modelFamilies;
      }
    >();
    for (const fam of modelFamilies) {
      let group = groups.get(fam.provider);
      if (!group) {
        group = {
          providerId: fam.provider,
          providerLabel: formatProviderLabel(fam.provider),
          families: [],
        };
        groups.set(fam.provider, group);
      }
      group.families.push(fam);
    }
    return Array.from(groups.values());
  }, [modelFamilies]);

  const currentFamily =
    modelFamilies.find((f) => f.id === parsedModel.family) || modelFamilies[0];
  const currentEffortIdx = Math.max(
    0,
    EFFORT_STEPS.findIndex((s) => s.key === parsedModel.effort)
  );
  const currentEffort = EFFORT_STEPS[currentEffortIdx] || EFFORT_STEPS[1];

  const shortModelLabel = currentFamily.hasEffort
    ? `${currentFamily.label.replace(/^Gemini\s+/i, "G")} · ${currentEffort.short}`
    : currentFamily.label.replace(/\s*\((?:智谱)?官方\)\s*$/g, "");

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

  const uploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    const remaining = Math.max(0, 4 - attachments.length);
    if (remaining === 0) {
      onToast("每条消息最多附带 4 张图片", "info");
      return;
    }
    const batch = files.slice(0, remaining);
    setUploadingCount((c) => c + batch.length);
    for (const file of batch) {
      try {
        const prepared = await prepareImagePayload(file);
        const res = await fetch(apiUrl("/api/upload"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(prepared),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        onAddAttachment({
          id: json.id,
          filename: json.filename,
          mime: json.mime,
          url: json.url,
        });
      } catch (err) {
        onToast(err instanceof Error ? err.message : "图片上传失败", "error");
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      uploadFiles(imageFiles);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLFormElement>) => {
    if (e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault();
      setDragOver(true);
    }
  };

  const handleDragLeave = () => setDragOver(false);

  const handleDrop = (e: DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer?.files?.length) {
      uploadFiles(e.dataTransfer.files);
    }
  };

  const canSend =
    (Boolean(value.trim()) || attachments.length > 0 || Boolean(quotedMessage)) &&
    uploadingCount === 0 &&
    connected &&
    Boolean(session);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSend) return;
    onSend();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenuOpen && filteredSlashItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashActiveIdx((idx) => (idx + 1) % filteredSlashItems.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashActiveIdx((idx) => (idx - 1 + filteredSlashItems.length) % filteredSlashItems.length);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlashManualOpen(false);
        return;
      }
      if (
        (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) &&
        !e.nativeEvent.isComposing &&
        (value.trim() === "" || value.startsWith("/"))
      ) {
        const activeItem = filteredSlashItems[slashActiveIdx] || filteredSlashItems[0];
        if (activeItem && value.trim() !== activeItem.cmd) {
          e.preventDefault();
          applySlashItem(activeItem);
          return;
        }
      }
    }
    const isSendTrigger =
      sendKey === "mod_enter"
        ? e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing
        : e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing;
    if (isSendTrigger) {
      e.preventDefault();
      if (canSend) {
        setSlashManualOpen(false);
        onSend();
      }
    }
  };

  return (
    <div className="shrink-0 px-3.5 pt-1 pb-[calc(env(safe-area-inset-bottom)+76px)] md:px-6 md:pb-5">
      <div className="relative mx-auto w-full max-w-[440px] md:max-w-[780px]">
        {/* Queued Messages Strip (Workspace mode: interrupt & send immediately, or wait in order) */}
        {queuedMessages.length > 0 && (
          <div className="mb-2 space-y-1.5 rounded-[18px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/90 px-3 py-2 backdrop-blur-md animate-popover-in origin-bottom">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <Clock size={11.5} strokeWidth={1.85} />
                <span>排队中 ({queuedMessages.length}) · 当前任务结束后自动发送</span>
              </span>
            </div>
            <div className="space-y-1">
              {queuedMessages.map((q) => (
                <div
                  key={q.id}
                  className="flex items-center gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                >
                  <div className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--text-primary)]">
                    {q.text || (q.attachments.length > 0 ? `[${q.attachments.length} 张图片]` : "")}
                    {q.text && q.attachments.length > 0 && (
                      <span className="ml-1.5 text-[11px] text-[var(--text-muted)]">
                        +{q.attachments.length}图
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onSendQueuedNow(q.id)}
                    title="停掉当前任务，立即插入并处理这条消息"
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--bg-bubble-user)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-bubble-user)] transition-opacity hover:opacity-90 active:scale-95"
                  >
                    <Send size={10.5} strokeWidth={2} />
                    <span>立即发送</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveQueued(q.id)}
                    title="取消排队"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X size={12} strokeWidth={1.9} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Slash Commands & Cloud Skills Popover Menu */}
        {slashMenuOpen && (
          <div
            className="absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-[20px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/96 backdrop-blur-2xl animate-popover-in origin-bottom"
            style={{ boxShadow: "var(--shadow-popover)" }}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                <Terminal size={12.5} strokeWidth={1.85} />
                <span>命令与云端技能库</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  · 支持输入中英文关键词筛选
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSlashManualOpen(false)}
                className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X size={12} />
              </button>
            </div>

            <div className="max-h-[300px] overflow-y-auto p-1.5">
              {groupedSlashItems.length === 0 ? (
                <div className="px-3 py-5 text-center text-[12.5px] text-[var(--text-muted)]">
                  未匹配到相关命令或云端技能
                </div>
              ) : (
                groupedSlashItems.map((group) => (
                  <div key={group.category} className="mb-1.5 last:mb-0">
                    <div className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-wide text-[var(--text-muted)]">
                      {group.category}
                    </div>
                    <div className="space-y-0.5">
                      {group.items.map(({ item, flatIdx }) => {
                        const isActive = flatIdx === slashActiveIdx;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onMouseEnter={() => setSlashActiveIdx(flatIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applySlashItem(item);
                            }}
                            className={cn(
                              "flex w-full items-center justify-between gap-3 rounded-[12px] px-2.5 py-2 text-left transition-colors",
                              isActive
                                ? "bg-[var(--bg-surface-hover)]"
                                : "hover:bg-[var(--bg-surface-soft)]"
                            )}
                          >
                            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                              <span className="shrink-0 font-mono text-[12.5px] font-semibold text-[var(--text-primary)]">
                                {item.cmd}
                              </span>
                              <span className="min-w-0 truncate text-[11.5px] text-[var(--text-muted)]">
                                {item.description}
                              </span>
                            </div>
                            <span
                              className={cn(
                                "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                                item.kind === "cloud"
                                  ? "bg-indigo-500/12 text-indigo-600 dark:text-indigo-300"
                                  : "bg-[var(--bg-surface-soft)] text-[var(--text-muted)]"
                              )}
                            >
                              {item.kind === "cloud" ? "云端" : "内置"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

      {/* Mobile Apple-grade Native Action Menu (triggered by + button, < 768px only) */}
      {mobileToolsOpen && (
        <>
          <div
            className="fixed inset-0 z-20 bg-black/35 backdrop-blur-[2px] md:hidden"
            onClick={() => {
              setMobileToolsOpen(false);
              setMobileMenuPage("root");
            }}
          />
          <div className="animate-popover-in origin-bottom-left absolute right-0 bottom-full left-0 z-30 mb-2.5 overflow-hidden rounded-[22px] border border-black/10 bg-white/95 shadow-[0_18px_48px_-8px_rgba(0,0,0,0.28)] backdrop-blur-2xl dark:border-white/14 dark:bg-[#1a1a1e]/96 dark:shadow-[0_22px_54px_-8px_rgba(0,0,0,0.82)] md:hidden">
            {mobileMenuPage === "root" && (
              <div className="divide-y divide-[var(--border-subtle)]">
                {/* Primary actions */}
                <div className="p-1.5">
                  <button
                    type="button"
                    disabled={!connected || !session || attachments.length >= 4}
                    onClick={() => {
                      setMobileToolsOpen(false);
                      setMobileMenuPage("root");
                      fileInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[15px] text-[var(--text-primary)] transition-colors active:bg-[var(--bg-surface-hover)] disabled:opacity-40"
                  >
                    <ImagePlus size={18} strokeWidth={1.75} className="text-[var(--text-secondary)]" />
                    <span className="flex-1">上传图片</span>
                  </button>
                  <button
                    type="button"
                    disabled={!connected || !session}
                    onClick={() => {
                      setMobileToolsOpen(false);
                      setMobileMenuPage("root");
                      setSlashManualOpen(true);
                    }}
                    className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[15px] text-[var(--text-primary)] transition-colors active:bg-[var(--bg-surface-hover)] disabled:opacity-40"
                  >
                    <Slash size={18} strokeWidth={1.85} className="text-[var(--text-secondary)]" />
                    <span className="flex-1">命令与技能</span>
                  </button>
                </div>

                {/* Config submenus */}
                <div className="p-1.5">
                  <button
                    type="button"
                    onClick={() => setMobileMenuPage("model")}
                    className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[15px] text-[var(--text-primary)] transition-colors active:bg-[var(--bg-surface-hover)]"
                  >
                    <Wand2 size={18} strokeWidth={1.75} className="text-[var(--text-secondary)]" />
                    <span className="flex-1">模型与思考</span>
                    <span className="max-w-[130px] truncate text-[13px] text-[var(--text-muted)]">
                      {shortModelLabel}
                    </span>
                    <ChevronRight size={16} className="text-[var(--text-muted)]" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setMobileMenuPage("device")}
                    className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[15px] text-[var(--text-primary)] transition-colors active:bg-[var(--bg-surface-hover)]"
                  >
                    <Cpu size={18} strokeWidth={1.75} className="text-[var(--text-secondary)]" />
                    <span className="flex-1">执行设备</span>
                    <span className="inline-flex max-w-[130px] items-center gap-1.5 truncate text-[13px] text-[var(--text-muted)]">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          lockedNodeId
                            ? lockedOnlineNode
                              ? "bg-emerald-500"
                              : "bg-amber-500"
                            : "bg-emerald-500"
                        )}
                      />
                      <span className="truncate">
                        {lockedNodeId
                          ? lockedNodeName
                          : cleanNodeName(
                              nodes.find((n) => n.nodeId === selectedNodeId)?.nodeName ||
                                nodes[0]?.nodeName ||
                                "未选择"
                            )}
                      </span>
                    </span>
                    <ChevronRight size={16} className="text-[var(--text-muted)]" />
                  </button>

                  {session?.kind === "workspace" && (
                    <button
                      type="button"
                      onClick={() => setMobileMenuPage("bot")}
                      className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[15px] text-[var(--text-primary)] transition-colors active:bg-[var(--bg-surface-hover)]"
                    >
                      <Sparkles size={18} strokeWidth={1.75} className="text-[var(--text-secondary)]" />
                      <span className="flex-1">借用助理</span>
                      <span className="max-w-[120px] truncate text-[13px] text-[var(--text-muted)]">
                        {invokedBot ? invokedBot.name : "原生工作台"}
                      </span>
                      <ChevronRight size={16} className="text-[var(--text-muted)]" />
                    </button>
                  )}

                  {contextUsage && contextUsage.turnCount > 0 && (
                    <button
                      type="button"
                      disabled={!connected || isBusy || !onCompactSession}
                      onClick={() => {
                        setMobileToolsOpen(false);
                        setMobileMenuPage("root");
                        onCompactSession?.();
                      }}
                      className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[15px] text-[var(--text-primary)] transition-colors active:bg-[var(--bg-surface-hover)] disabled:opacity-40"
                    >
                      <Brain size={18} strokeWidth={1.75} className="text-[var(--text-secondary)]" />
                      <span className="flex-1">压缩上下文</span>
                      <span className="text-[13px] tabular-nums text-[var(--text-muted)]">
                        已用 {Math.round(contextUsage.percent)}%
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {mobileMenuPage === "model" && (
              <div className="p-2">
                <button
                  type="button"
                  onClick={() => setMobileMenuPage("root")}
                  className="mb-1 flex items-center gap-1 rounded-xl px-2 py-1.5 text-[13.5px] font-medium text-[var(--text-muted)] active:text-[var(--text-primary)]"
                >
                  <ChevronLeft size={16} />
                  <span>模型与思考强度</span>
                </button>
                <div className="max-h-[52vh] overflow-y-auto overscroll-contain pr-0.5">
                  {modelGroups.map((group, groupIdx) => (
                    <div
                      key={group.providerId}
                      className={cn(
                        groupIdx > 0 && "mt-2 border-t border-[var(--border-subtle)] pt-2"
                      )}
                    >
                      <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                        {group.providerLabel}
                      </div>
                      <div className="space-y-0.5">
                        {group.families.map((fam) => {
                          const selected = fam.id === currentFamily.id;
                          return (
                            <button
                              key={fam.id}
                              type="button"
                              onClick={() =>
                                onSelectModel(fam.hasEffort ? `${fam.id}-${currentEffort.key}` : fam.id)
                              }
                              className={cn(
                                "flex w-full items-center justify-between rounded-[14px] px-3 py-2.5 text-left text-[14.5px] transition-colors",
                                selected
                                  ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                                  : "text-[var(--text-secondary)] active:bg-[var(--bg-surface-soft)]"
                              )}
                            >
                              <span>{fam.label}</span>
                              {selected && <Check size={16} strokeWidth={2.2} />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
                {currentFamily.hasEffort && (
                <div className="mt-2.5 border-t border-[var(--border-subtle)] px-2 pt-2.5 pb-1">
                  <div className="mb-2 text-[12px] text-[var(--text-muted)]">思考强度</div>
                  <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[var(--bg-surface-soft)] p-1">
                    {EFFORT_STEPS.map((step) => {
                      const selected = step.key === currentEffort.key;
                      return (
                        <button
                          key={step.key}
                          type="button"
                          onClick={() => onSelectModel(`${currentFamily.id}-${step.key}`)}
                          className={cn(
                            "rounded-xl py-1.5 text-[12.5px] transition-all",
                            selected
                              ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs"
                              : "text-[var(--text-muted)]"
                          )}
                        >
                          {step.short}
                        </button>
                      );
                    })}
                  </div>
                </div>
                )}
              </div>
            )}

            {mobileMenuPage === "device" && (
              <div className="p-2">
                <button
                  type="button"
                  onClick={() => setMobileMenuPage("root")}
                  className="mb-1 flex items-center gap-1 rounded-xl px-2 py-1.5 text-[13.5px] font-medium text-[var(--text-muted)] active:text-[var(--text-primary)]"
                >
                  <ChevronLeft size={16} />
                  <span>执行设备</span>
                </button>
                {lockedNodeId ? (
                  <div className="px-3 py-3 text-[13.5px] text-[var(--text-secondary)]">
                    当前会话已绑定到「{lockedNodeName}」执行
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {nodes.map((n) => {
                      const selected = n.nodeId === selectedNodeId;
                      return (
                        <button
                          key={n.nodeId}
                          type="button"
                          onClick={() => {
                            onSelectNode(n.nodeId);
                            setMobileMenuPage("root");
                            setMobileToolsOpen(false);
                          }}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[14.5px]",
                            selected
                              ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] active:bg-[var(--bg-surface-soft)]"
                          )}
                        >
                          <span className="h-2 w-2 rounded-full bg-emerald-500" />
                          <span className="flex-1 truncate">{cleanNodeName(n.nodeName)}</span>
                          {selected && <Check size={16} strokeWidth={2.2} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {mobileMenuPage === "bot" && (
              <div className="p-2">
                <button
                  type="button"
                  onClick={() => setMobileMenuPage("root")}
                  className="mb-1 flex items-center gap-1 rounded-xl px-2 py-1.5 text-[13.5px] font-medium text-[var(--text-muted)] active:text-[var(--text-primary)]"
                >
                  <ChevronLeft size={16} />
                  <span>借用助理能力</span>
                </button>
                <div className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      onSetInvokeBot(null);
                      setMobileMenuPage("root");
                      setMobileToolsOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[14.5px]",
                      !invokedBot
                        ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)]"
                    )}
                  >
                    <AvatarOrb botId="workspace" size="xs" />
                    <span className="flex-1">原生工作台（不调用）</span>
                    {!invokedBot && <Check size={16} strokeWidth={2.2} />}
                  </button>
                  {bots.map((b) => {
                    const selected = invokedBot?.id === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          onSetInvokeBot(b.id);
                          setMobileMenuPage("root");
                          setMobileToolsOpen(false);
                        }}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[14.5px]",
                          selected
                            ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)]"
                        )}
                      >
                        <AvatarOrb botId={b.id} size="xs" />
                        <span className="flex-1">{b.name}</span>
                        {selected && <Check size={16} strokeWidth={2.2} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <form
        onSubmit={handleSubmit}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "max-md:tt-liquid-glass rounded-[28px] border bg-[var(--bg-surface)] px-2 py-1.5 transition-all focus-within:border-[var(--border-strong)] focus-within:ring-4 focus-within:ring-[var(--ring-focus)] md:rounded-[26px] md:px-3.5 md:pt-3 md:pb-2.5",
          dragOver
            ? "border-[var(--border-strong)] ring-4 ring-[var(--ring-focus)]"
            : "border-[var(--border-subtle)]"
        )}
        style={{ boxShadow: "var(--shadow-float)" }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              uploadFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />

        {/* Quoted message preview strip */}
        {quotedMessage && (
          <div
            className={cn(
              "mb-2.5 flex items-start gap-2.5 rounded-[14px] border border-[var(--border-strong)] border-l-[3px] bg-[var(--bg-surface-soft)] px-3 py-2 text-[13px]",
              quotedMessage.isError ? "border-l-red-500" : "border-l-violet-500"
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-primary)]">
                <Reply
                  size={12.5}
                  strokeWidth={2.2}
                  className={cn(
                    "shrink-0",
                    quotedMessage.isError ? "text-red-500" : "text-violet-500"
                  )}
                />
                <span className="truncate">引用 {quotedMessage.sender}</span>
                {quotedMessage.isError && (
                  <span className="rounded-full bg-red-500/15 px-1.5 py-0 text-[10.5px] font-medium text-red-600 dark:text-red-400">
                    报错
                  </span>
                )}
              </div>
              <div className="mt-0.5 line-clamp-2 break-words text-[12.5px] leading-snug text-[var(--text-secondary)]">
                {quotedMessage.text}
              </div>
            </div>
            {onClearQuote && (
              <button
                type="button"
                onClick={onClearQuote}
                title="取消引用"
                aria-label="取消引用"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X size={13.5} strokeWidth={2} />
              </button>
            )}
          </div>
        )}

        {/* Pending image attachments strip */}
        {(attachments.length > 0 || uploadingCount > 0) && (
          <div className="mb-2.5 flex flex-wrap items-center gap-2 px-1">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="group relative h-16 w-16 overflow-hidden rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]"
              >
                <img
                  src={`${apiUrl(att.url)}?token=${encodeURIComponent(token)}`}
                  alt={att.filename}
                  className="h-full w-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  title="移除图片"
                  className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white opacity-90 transition-opacity hover:bg-black/85"
                >
                  <X size={11} strokeWidth={2.2} />
                </button>
              </div>
            ))}
            {uploadingCount > 0 && (
              <div className="flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-[12px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-soft)] text-[10.5px] text-[var(--text-muted)]">
                <Loader2 size={15} className="animate-spin" />
                <span>上传中</span>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-1.5 md:block">
          {/* Mobile Minimal '+' Spring Trigger (< 768px only) */}
          <button
            type="button"
            disabled={!connected || !session}
            onClick={() => {
              setMobileMenuPage("root");
              setMobileToolsOpen((v) => !v);
            }}
            aria-label="展开工具与模型选项"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-all duration-300 ease-[var(--ease-spring)] active:scale-90 hover:text-[var(--text-primary)] disabled:opacity-40 md:hidden"
          >
            <Plus
              size={20}
              strokeWidth={1.9}
              className={cn(
                "transition-transform duration-300 ease-[var(--ease-spring)]",
                mobileToolsOpen && "rotate-45 text-[var(--text-primary)]"
              )}
            />
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => {
              const nextVal = e.target.value;
              if (slashManualOpen && nextVal.length > 0 && !nextVal.startsWith("/")) {
                setSlashManualOpen(false);
              }
              onChange(nextVal);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={placeholder}
            disabled={!connected || !session}
            className="block max-h-[140px] min-h-[36px] w-full resize-none bg-transparent px-1 py-[6px] text-[15px] leading-[24px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none disabled:opacity-50 md:max-h-[160px] md:min-h-[26px] md:px-1.5 md:py-0 md:leading-relaxed"
          />

          {/* Mobile Minimal Right Controls: Voice / Stop / Send (< 768px only) */}
          <div className="flex shrink-0 items-center gap-1 md:hidden">
            {voiceState === "recording" && (
              <div className="inline-flex h-8 items-center gap-1 rounded-full bg-red-500/15 px-2 text-[11px] font-medium text-red-400">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" />
                <span className="tabular-nums">
                  {String(Math.floor(voiceSeconds / 60)).padStart(2, "0")}:
                  {String(voiceSeconds % 60).padStart(2, "0")}
                </span>
              </div>
            )}

            {isBusy && (
              <button
                type="button"
                onClick={onStop}
                title="停止生成"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-red-500/18 text-red-400 transition-transform active:scale-90"
              >
                <Square size={13} fill="currentColor" strokeWidth={0} />
              </button>
            )}

            {canSend ? (
              <button
                type="submit"
                title="发送"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)] transition-transform duration-200 ease-[var(--ease-spring)] active:scale-90"
              >
                <ArrowUp size={17} strokeWidth={2.3} />
              </button>
            ) : (
              <button
                type="button"
                disabled={!connected || !session || voiceState === "transcribing"}
                onClick={handleToggleVoice}
                aria-label="语音输入"
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full transition-all duration-200 active:scale-90 disabled:opacity-40",
                  voiceState === "recording"
                    ? "bg-red-500 text-white"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                )}
              >
                {voiceState === "transcribing" ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : voiceState === "recording" ? (
                  <Square size={12.5} fill="currentColor" strokeWidth={0} />
                ) : (
                  <Mic size={19} strokeWidth={1.85} />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Bottom inline toolbar (Desktop Only) */}
        <div className="mt-2 hidden items-center justify-between gap-2 pt-1 md:flex">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Slash Commands & Cloud Skills Quick Button */}
            <button
              type="button"
              onClick={() => setSlashManualOpen((v) => !v)}
              disabled={!connected || !session}
              title="内置命令与云端自建 Skills（也可直接输入 / 触发）"
              className={cn(
                "inline-flex h-8 w-8 items-center justify-center rounded-full border transition-colors disabled:opacity-40",
                slashMenuOpen
                  ? "border-[var(--border-strong)] bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              )}
            >
              <Slash size={13.5} strokeWidth={2} />
            </button>

            {/* Image Upload Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!connected || !session || attachments.length >= 4}
              title="上传图片（也支持直接粘贴截图或拖拽图片）"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <ImagePlus size={14.5} strokeWidth={1.8} />
            </button>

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
              className="w-[280px] p-2"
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
                <div className="flex flex-col">
                  <div className="shrink-0 px-2 pb-1.5 pt-1 text-[11px] font-medium text-[var(--text-muted)]">
                    选择模型
                  </div>
                  <div className="max-h-[min(360px,50vh)] overflow-y-auto overscroll-contain pr-0.5">
                    {modelGroups.map((group, groupIdx) => (
                      <div
                        key={group.providerId}
                        className={cn(
                          groupIdx > 0 && "mt-2 border-t border-[var(--border-subtle)] pt-2"
                        )}
                      >
                        <div className="px-2 pb-1 text-[10.5px] font-medium tracking-wide text-[var(--text-muted)]">
                          {group.providerLabel}
                        </div>
                        <div className="space-y-0.5">
                          {group.families.map((fam) => {
                            const selected = fam.id === currentFamily.id;
                            return (
                              <button
                                key={fam.id}
                                type="button"
                                onClick={() =>
                                  onSelectModel(
                                    fam.hasEffort ? `${fam.id}-${currentEffort.key}` : fam.id
                                  )
                                }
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
                      </div>
                    ))}
                  </div>

                  {/* Thinking Effort Slider */}
                  {currentFamily.hasEffort && (
                  <div className="mt-2 shrink-0 border-t border-[var(--border-subtle)] px-2 pt-2.5 pb-1">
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
                  )}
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

          {/* Context Watermark + Voice STT + Send / Stop action */}
          <div className="flex shrink-0 items-center gap-1.5">
            {contextUsage && contextUsage.turnCount > 0 && (
              (() => {
                const pct = Math.min(100, Math.max(0, contextUsage.percent));
                const warnThreshold = contextUsage.thresholdPercent > 0 ? contextUsage.thresholdPercent : 85;
                const isDanger = pct >= warnThreshold;
                const isWarn = !isDanger && pct >= Math.max(50, warnThreshold - 15);
                const r = 6;
                const c = 2 * Math.PI * r;
                const dashOffset = c * (1 - Math.max(pct, 2) / 100);
                const displayPct = pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`;
                return (
                  <button
                    type="button"
                    disabled={!connected || isBusy || !onCompactSession}
                    onClick={() => onCompactSession?.()}
                    title={`上下文占用 ${formatTokenCount(contextUsage.usedTokens)} / ${formatTokenCount(contextUsage.limitTokens)} (${pct.toFixed(1)}%) · 点击立即 /compact 压缩${contextUsage.thresholdPercent > 0 ? ` · 满 ${contextUsage.thresholdPercent}% 自动压缩` : ""}`}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border px-2 text-[11.5px] font-medium tabular-nums transition-all active:scale-95 disabled:opacity-50",
                      isDanger
                        ? "border-red-500/40 bg-red-500/10 text-red-600 hover:bg-red-500/18 dark:text-red-400"
                        : isWarn
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/18 dark:text-amber-300"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    )}
                  >
                    <svg width="15" height="15" viewBox="0 0 16 16" className="-rotate-90 shrink-0">
                      <circle
                        cx="8"
                        cy="8"
                        r={r}
                        fill="none"
                        stroke="currentColor"
                        strokeOpacity="0.2"
                        strokeWidth="2"
                      />
                      <circle
                        cx="8"
                        cy="8"
                        r={r}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeDasharray={c}
                        strokeDashoffset={dashOffset}
                      />
                    </svg>
                    <span>{displayPct}</span>
                  </button>
                );
              })()
            )}
            {voiceState === "recording" && (
              <div className="inline-flex h-8 items-center gap-1.5 rounded-full border border-red-500/35 bg-red-500/10 px-2.5 text-[11.5px] font-medium text-red-600 dark:text-red-400">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                <span className="tabular-nums">
                  {String(Math.floor(voiceSeconds / 60)).padStart(2, "0")}:
                  {String(voiceSeconds % 60).padStart(2, "0")}
                </span>
                <button
                  type="button"
                  onClick={handleCancelVoice}
                  title="取消录音"
                  className="ml-0.5 rounded-full p-0.5 hover:bg-red-500/20"
                >
                  <X size={11.5} />
                </button>
              </div>
            )}
            <button
              type="button"
              disabled={!connected || !session || voiceState === "transcribing"}
              onClick={handleToggleVoice}
              title={
                voiceState === "recording"
                  ? "点击结束并转成文字"
                  : voiceState === "transcribing"
                    ? "正在语音转文字..."
                    : "语音转文字输入（点击开始说话，再点结束）"
              }
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-full border transition-all active:scale-95 disabled:opacity-40",
                voiceState === "recording"
                  ? "border-red-500 bg-red-500 text-white shadow-sm hover:bg-red-600"
                  : voiceState === "transcribing"
                    ? "border-violet-500/40 bg-violet-500/12 text-violet-600 dark:text-violet-300"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              )}
            >
              {voiceState === "transcribing" ? (
                <Loader2 size={15} className="animate-spin" />
              ) : voiceState === "recording" ? (
                <Square size={12.5} fill="currentColor" strokeWidth={0} />
              ) : (
                <Mic size={15.5} strokeWidth={1.9} />
              )}
            </button>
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
              disabled={!canSend}
              title="发送"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg-bubble-user)] text-[var(--text-bubble-user)] transition-all hover:opacity-90 active:scale-95 disabled:opacity-25"
            >
              <ArrowUp size={17} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </form>
      </div>
    </div>
  );
}
