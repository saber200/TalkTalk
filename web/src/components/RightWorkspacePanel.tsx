import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  Blocks,
  Check,
  Cloud,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Globe,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { MarkdownContent } from "@/components/MarkdownContent";
import type { DocViewerTarget } from "@/components/DocViewerDialog";
import {
  SNAPSHOT_SCRIPT,
  buildClickScript,
  buildScrollScript,
  buildTypeScript,
} from "@/lib/browserAgentScripts";
import { apiUrl, cn, copyTextToClipboard } from "@/lib/utils";
import type { PluginRightPanelTab } from "@/types";

export type RightPanelMode = "doc" | "browser" | string;

export interface RightWorkspacePanelHandle {
  executeBrowserCommand: (
    action: string,
    params?: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
}

interface ElectronWebviewEl extends HTMLElement {
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  getURL?: () => string;
  getTitle?: () => string;
  getWebContentsId?: () => number;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  loadURL?: (url: string) => Promise<void>;
  executeJavaScript?: <T = unknown>(code: string, userGesture?: boolean) => Promise<T>;
}

interface LoadedDoc {
  filename: string;
  ext: string;
  content: string;
  source: "cloud_cache" | "live";
  nodeName?: string;
  cachedAt?: number;
}

interface RightWorkspacePanelProps {
  open: boolean;
  mode: RightPanelMode;
  onChangeMode: (mode: RightPanelMode) => void;
  width: number;
  onChangeWidth: (width: number) => void;
  docTarget: DocViewerTarget | null;
  browserUrl: string;
  onNavigateBrowser: (url: string) => void;
  token: string;
  pluginTabs?: PluginRightPanelTab[];
  onClose: () => void;
  onOpenLocalDoc: (href: string, label: string, nodeId?: string) => void;
  onOpenExternalUrl: (url: string) => void;
  onRevealFile: (filePath: string, nodeId?: string) => void;
  onOpenFileNative: (filePath: string, nodeId?: string) => void;
  onQuoteToInput: (text: string) => void;
  onSendPageToAssistant: (promptText: string) => void;
}

function normalizeBrowserUrl(input: string): string {
  const raw = input.trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^(localhost|127\.0\.0\.1|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(raw)) {
    return `http://${raw}`;
  }
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+/.test(raw)) {
    return `https://${raw}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(raw)}`;
}

const isElectronEnv =
  typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent || "");

export const RightWorkspacePanel = forwardRef<
  RightWorkspacePanelHandle,
  RightWorkspacePanelProps
>(function RightWorkspacePanel(
  {
    open,
    mode,
    onChangeMode,
    width,
    onChangeWidth,
    docTarget,
    browserUrl,
    onNavigateBrowser,
    token,
    pluginTabs = [],
    onClose,
    onOpenLocalDoc,
    onOpenExternalUrl,
    onRevealFile,
    onOpenFileNative,
    onQuoteToInput,
    onSendPageToAssistant,
  },
  ref
) {
  const [resizing, setResizing] = useState(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(width);

  // Document viewer states
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [docError, setDocError] = useState("");
  const [doc, setDoc] = useState<LoadedDoc | null>(null);
  const [rawMode, setRawMode] = useState(false);
  const [copiedDoc, setCopiedDoc] = useState(false);

  // Browser states
  const [addressInput, setAddressInput] = useState(browserUrl);
  const [webviewLoading, setWebviewLoading] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [capturingPage, setCapturingPage] = useState(false);
  const webviewRef = useRef<ElectronWebviewEl | null>(null);

  const waitForWebviewReady = async (timeoutMs = 8000): Promise<ElectronWebviewEl | null> => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const wv = webviewRef.current;
      if (wv && typeof wv.executeJavaScript === "function") {
        return wv;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    return webviewRef.current;
  };

  useImperativeHandle(
    ref,
    () => ({
      executeBrowserCommand: async (action, params = {}) => {
        if (!isElectronEnv) {
          return { ok: false, error: "当前为普通网页版，仅 TalkTalk 桌面端支持内置浏览器控制" };
        }
        if (action === "open") {
          const targetUrl = normalizeBrowserUrl(String(params.url || ""));
          if (!targetUrl) return { ok: false, error: "缺少有效网址 url" };
          onNavigateBrowser(targetUrl);
          setAddressInput(targetUrl);
          // Wait briefly for webview mount + initial page load
          const wv = await waitForWebviewReady(8000);
          if (!wv) return { ok: false, error: "右侧浏览器视图未就绪" };
          await new Promise<void>((resolve) => {
            const done = () => {
              wv.removeEventListener("did-stop-loading", done);
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(done, 4500);
            wv.addEventListener("did-stop-loading", done);
          });
          return { ok: true, url: wv.getURL?.() || targetUrl, title: wv.getTitle?.() || "" };
        }

        if (action === "resize") {
          const targetW = Math.min(1100, Math.max(360, Math.round(Number(params.width || 760))));
          onChangeWidth(targetW);
          return { ok: true, width: targetW };
        }

        const wv = await waitForWebviewReady(4000);
        if (!wv || !wv.executeJavaScript) {
          return { ok: false, error: "右侧浏览器尚未打开任何网页，请先执行 open <url>" };
        }

        const desktopApi = (window as unknown as {
          talktalkDesktop?: {
            captureWebview?: (id: number) => Promise<Record<string, unknown>>;
            listWebviewFrames?: (id: number) => Promise<{
              ok: boolean;
              frames?: Array<{ index: number; name: string; url: string; isMain: boolean }>;
              error?: string;
            }>;
            execWebviewFrames?: (
              id: number,
              payload: {
                code: string;
                frameIndex?: number;
                allFrames?: boolean;
                injectFramePrefix?: boolean;
                userGesture?: boolean;
              }
            ) => Promise<{
              ok: boolean;
              frameCount?: number;
              index?: number;
              url?: string;
              value?: Record<string, unknown>;
              results?: Array<{
                index: number;
                url: string;
                name: string;
                ok: boolean;
                value?: Record<string, unknown>;
                error?: string;
              }>;
              error?: string;
            }>;
          };
        }).talktalkDesktop;
        const wcId = wv.getWebContentsId?.();
        const parseFrameFromRef = (refStr?: string): number | undefined => {
          const m = String(refStr || "").match(/^f(\d+)_e\d+$/i);
          return m ? Number(m[1]) : undefined;
        };
        const explicitFrame =
          params.frameIndex !== undefined && params.frameIndex !== null && params.frameIndex !== ""
            ? Number(params.frameIndex)
            : undefined;

        if (action === "frames") {
          if (desktopApi?.listWebviewFrames && wcId) {
            return await desktopApi.listWebviewFrames(wcId);
          }
          return { ok: true, frames: [{ index: 0, name: "", url: wv.getURL?.() || "", isMain: true }] };
        }

        if (action === "snapshot") {
          if (desktopApi?.execWebviewFrames && wcId) {
            if (explicitFrame !== undefined && Number.isInteger(explicitFrame)) {
              const r = await desktopApi.execWebviewFrames(wcId, {
                code: SNAPSHOT_SCRIPT,
                frameIndex: explicitFrame,
                injectFramePrefix: true,
              });
              if (!r.ok) return r;
              return (r.value as Record<string, unknown>) || { ok: false, error: "快照为空" };
            }
            const r = await desktopApi.execWebviewFrames(wcId, {
              code: SNAPSHOT_SCRIPT,
              allFrames: true,
              injectFramePrefix: true,
            });
            if (r.ok && Array.isArray(r.results)) {
              const validFrames = r.results.filter((f) => f.ok && f.value);
              const mainVal = (validFrames[0]?.value || {}) as Record<string, unknown>;
              const mergedElements: unknown[] = [];
              const textBlocks: string[] = [];
              const frameSummaries: Array<{ index: number; url: string; textLen: number; elementCount: number }> = [];
              for (const f of validFrames) {
                const v = f.value as {
                  title?: string;
                  url?: string;
                  text?: string;
                  elements?: unknown[];
                };
                const els = Array.isArray(v.elements) ? v.elements : [];
                const txt = String(v.text || "").trim();
                frameSummaries.push({
                  index: f.index,
                  url: f.url,
                  textLen: txt.length,
                  elementCount: els.length,
                });
                if (mergedElements.length < 140) {
                  mergedElements.push(...els.slice(0, 140 - mergedElements.length));
                }
                if (txt) {
                  textBlocks.push(
                    f.index === 0
                      ? txt
                      : `\n--- [iframe #${f.index}: ${f.url.slice(0, 100)}] ---\n${txt}`
                  );
                }
              }
              return {
                ok: true,
                url: wv.getURL?.() || mainVal.url || "",
                title: wv.getTitle?.() || mainVal.title || "",
                frameCount: r.frameCount || validFrames.length,
                frames: frameSummaries,
                elements: mergedElements,
                text: textBlocks.join("\n").slice(0, 16000),
              };
            }
          }
          const res = await wv.executeJavaScript<Record<string, unknown>>(
            SNAPSHOT_SCRIPT.replace(/__TT_FRAME_IDX__/g, "0")
          );
          return res || { ok: false, error: "获取页面快照失败" };
        }

        if (action === "click") {
          const refArg = params.ref ? String(params.ref) : undefined;
          const textArg = params.text ? String(params.text) : undefined;
          const script = buildClickScript(refArg, textArg);
          const targetFrame = explicitFrame ?? parseFrameFromRef(refArg);
          if (desktopApi?.execWebviewFrames && wcId) {
            if (targetFrame !== undefined) {
              const r = await desktopApi.execWebviewFrames(wcId, {
                code: script,
                frameIndex: targetFrame,
                userGesture: true,
              });
              return r.ok ? (r.value || { ok: true }) : r;
            }
            const r = await desktopApi.execWebviewFrames(wcId, {
              code: script,
              allFrames: true,
              userGesture: true,
            });
            if (r.ok && Array.isArray(r.results)) {
              const hit = r.results.find((f) => f.ok && f.value?.ok);
              if (hit?.value) return { ...hit.value, frameIndex: hit.index };
            }
            return { ok: false, error: "所有帧中均未找到目标元素（请先执行 snapshot 获取最新 ref）" };
          }
          return (await wv.executeJavaScript<Record<string, unknown>>(script, true)) || { ok: false };
        }

        if (action === "type") {
          const refArg = String(params.ref || "");
          const script = buildTypeScript(refArg, String(params.text || ""), Boolean(params.submit));
          const targetFrame = explicitFrame ?? parseFrameFromRef(refArg) ?? 0;
          if (desktopApi?.execWebviewFrames && wcId) {
            const r = await desktopApi.execWebviewFrames(wcId, {
              code: script,
              frameIndex: targetFrame,
              userGesture: true,
            });
            return r.ok ? (r.value || { ok: true }) : r;
          }
          return (await wv.executeJavaScript<Record<string, unknown>>(script, true)) || { ok: false };
        }

        if (action === "scroll") {
          const script = buildScrollScript(
            String(params.direction || "down"),
            Number(params.amount || 560)
          );
          if (desktopApi?.execWebviewFrames && wcId) {
            if (explicitFrame !== undefined) {
              const r = await desktopApi.execWebviewFrames(wcId, {
                code: script,
                frameIndex: explicitFrame,
              });
              return r.ok ? (r.value || { ok: true }) : r;
            }
            const r = await desktopApi.execWebviewFrames(wcId, {
              code: script,
              allFrames: true,
            });
            if (r.ok && Array.isArray(r.results)) {
              // Prefer the first frame whose container actually moved (e.g. embedded JoySpace table iframe)
              const movedHit = r.results.find((f) => f.ok && f.value?.ok && f.value?.moved);
              if (movedHit?.value) return { ...movedHit.value, frameIndex: movedHit.index };
              const anyOk = r.results.find((f) => f.ok && f.value?.ok);
              if (anyOk?.value) return { ...anyOk.value, frameIndex: anyOk.index };
            }
          }
          return (await wv.executeJavaScript<Record<string, unknown>>(script)) || { ok: false };
        }

        if (action === "eval") {
          const code = String(params.code || "").trim();
          if (!code) return { ok: false, error: "缺少要执行的 JS 代码" };
          if (desktopApi?.execWebviewFrames && wcId) {
            const r = await desktopApi.execWebviewFrames(wcId, {
              code,
              frameIndex: explicitFrame ?? 0,
            });
            return r.ok ? { ok: true, frameIndex: r.index, result: r.value } : r;
          }
          const val = await wv.executeJavaScript(code);
          return { ok: true, frameIndex: 0, result: val };
        }

        if (action === "screenshot") {
          if (!desktopApi?.captureWebview || !wcId) {
            return { ok: false, error: "截屏通道未就绪" };
          }
          return await desktopApi.captureWebview(wcId);
        }
        return { ok: false, error: `未知浏览器动作: ${action}` };
      },
    }),
    [onNavigateBrowser, onChangeWidth]
  );

  const handleSendCurrentPageToAssistant = async () => {
    const currentUrl = browserUrl || normalizeBrowserUrl(addressInput);
    if (!currentUrl) return;
    setCapturingPage(true);
    try {
      const wv = webviewRef.current;
      if (isElectronEnv && wv?.executeJavaScript) {
        const snap = await wv.executeJavaScript<{
          ok?: boolean;
          title?: string;
          url?: string;
          text?: string;
        }>(SNAPSHOT_SCRIPT);
        if (snap?.ok) {
          const excerpt = (snap.text || "").slice(0, 2200);
          onSendPageToAssistant(
            `请帮我看一下我右边浏览器正在看的网页：\n标题：${snap.title || "无标题"}\n网址：${snap.url || currentUrl}\n\n[页面正文摘录]\n${excerpt}`
          );
          return;
        }
      }
      onSendPageToAssistant(`请帮我看一下这个网页：${currentUrl}`);
    } catch {
      onSendPageToAssistant(`请帮我看一下这个网页：${currentUrl}`);
    } finally {
      setCapturingPage(false);
    }
  };

  useEffect(() => {
    setAddressInput(browserUrl);
  }, [browserUrl]);

  // Resize handle drag
  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: MouseEvent) => {
      const delta = startXRef.current - e.clientX;
      const maxW = Math.min(920, Math.floor(window.innerWidth * 0.68));
      const clamped = Math.max(340, Math.min(maxW, Math.round(startWidthRef.current + delta)));
      onChangeWidth(clamped);
    };
    const onUp = () => setResizing(false);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [resizing, onChangeWidth]);

  // Fetch document content when docTarget changes
  const fetchDoc = async (forceRefresh = false) => {
    if (!docTarget) return;
    setLoadingDoc(true);
    setDocError("");
    try {
      const params = new URLSearchParams();
      if (docTarget.nodeId) params.set("nodeId", docTarget.nodeId);
      params.set("path", docTarget.filePath);
      if (forceRefresh) params.set("refresh", "1");
      if (token) params.set("token", token);
      const res = await fetch(`${apiUrl("/api/doc")}?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `读取失败 (HTTP ${res.status})`);
      }
      setDoc({
        filename: data.filename || docTarget.label || "document.md",
        ext: (data.ext || "").toLowerCase(),
        content: String(data.content || ""),
        source: data.source === "live" ? "live" : "cloud_cache",
        nodeName: data.nodeName || "",
        cachedAt: data.cachedAt,
      });
    } catch (err) {
      setDocError(err instanceof Error ? err.message : "加载文档失败");
    } finally {
      setLoadingDoc(false);
    }
  };

  useEffect(() => {
    if (!docTarget) {
      setDoc(null);
      setDocError("");
      setRawMode(false);
      return;
    }
    setRawMode(false);
    fetchDoc(false);
  }, [docTarget?.nodeId, docTarget?.filePath]);

  // Attach Electron <webview> navigation listeners
  useEffect(() => {
    if (!open || mode !== "browser" || !isElectronEnv) return;
    const wv = webviewRef.current as
      | (HTMLElement & {
          canGoBack?: () => boolean;
          canGoForward?: () => boolean;
          getURL?: () => string;
          goBack?: () => void;
          goForward?: () => void;
          reload?: () => void;
        })
      | null;
    if (!wv) return;

    const syncNav = () => {
      try {
        setCanGoBack(Boolean(wv.canGoBack?.()));
        setCanGoForward(Boolean(wv.canGoForward?.()));
        const u = wv.getURL?.();
        if (u) setAddressInput(u);
      } catch {}
    };
    const onStart = () => setWebviewLoading(true);
    const onStop = () => {
      setWebviewLoading(false);
      syncNav();
    };

    wv.addEventListener("did-start-loading", onStart);
    wv.addEventListener("did-stop-loading", onStop);
    wv.addEventListener("did-navigate", syncNav);
    wv.addEventListener("did-navigate-in-page", syncNav);
    return () => {
      wv.removeEventListener("did-start-loading", onStart);
      wv.removeEventListener("did-stop-loading", onStop);
      wv.removeEventListener("did-navigate", syncNav);
      wv.removeEventListener("did-navigate-in-page", syncNav);
    };
  }, [open, mode, browserUrl]);

  if (!open) return null;

  const isMarkdown = !doc?.ext || doc.ext === "md" || doc.ext === "markdown";

  const handleCopyDoc = async () => {
    if (!doc?.content) return;
    const ok = await copyTextToClipboard(doc.content);
    if (ok) {
      setCopiedDoc(true);
      setTimeout(() => setCopiedDoc(false), 1800);
    }
  };

  const handleDownloadDoc = () => {
    if (!doc?.content) return;
    const blob = new Blob([doc.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = doc.filename || "document.md";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleAddressSubmit = (e: FormEvent) => {
    e.preventDefault();
    const next = normalizeBrowserUrl(addressInput);
    if (!next) return;
    setAddressInput(next);
    onNavigateBrowser(next);
  };

  const handleWebviewBack = () => {
    const wv = webviewRef.current as (HTMLElement & { goBack?: () => void }) | null;
    try {
      wv?.goBack?.();
    } catch {}
  };

  const handleWebviewForward = () => {
    const wv = webviewRef.current as (HTMLElement & { goForward?: () => void }) | null;
    try {
      wv?.goForward?.();
    } catch {}
  };

  const handleBrowserReload = () => {
    if (isElectronEnv) {
      const wv = webviewRef.current as (HTMLElement & { reload?: () => void }) | null;
      try {
        wv?.reload?.();
      } catch {}
    } else {
      setIframeKey((k) => k + 1);
    }
  };

  return (
    <aside
      className={cn(
        "fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl md:relative md:inset-auto md:z-10 md:shrink-0 md:shadow-none animate-view-in",
        resizing && "select-none"
      )}
      style={{
        width:
          typeof window !== "undefined" && window.innerWidth >= 768
            ? `min(${width}px, 78vw)`
            : undefined,
      }}
    >
      {/* Top Panel Header: Mode Switcher + Plugin Tabs + Close */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/70 px-3 py-2.5 backdrop-blur-md">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-[12px] bg-[var(--bg-surface-hover)] p-0.5 text-[12px]">
          <button
            type="button"
            onClick={() => onChangeMode("doc")}
            className={cn(
              "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-2.5 py-1 font-medium transition-all",
              mode === "doc"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
            )}
          >
            <FileText size={12.5} strokeWidth={1.85} />
            <span>文件预览</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("browser")}
            className={cn(
              "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-2.5 py-1 font-medium transition-all",
              mode === "browser"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
            )}
          >
            <Globe size={12.5} strokeWidth={1.85} />
            <span>浏览器</span>
          </button>
          {pluginTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeMode(tab.id)}
              className={cn(
                "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-2.5 py-1 font-medium transition-all",
                mode === tab.id
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              )}
            >
              <Blocks size={12} strokeWidth={1.85} />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          title="关闭右侧工作栏"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X size={15} strokeWidth={1.85} />
        </button>
      </div>

      {/* Mode 1: Document / Code Preview */}
      {mode === "doc" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {docTarget ? (
            <>
              {/* Doc Sub-toolbar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                      {doc?.filename || docTarget.label || "文件预览"}
                    </span>
                    {doc && (
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                          doc.source === "live"
                            ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                            : "bg-sky-500/12 text-sky-700 dark:text-sky-300"
                        )}
                      >
                        <Cloud size={9.5} />
                        {doc.source === "live" ? "实时" : "云端缓存"}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[11px] text-[var(--text-muted)]" title={docTarget.filePath}>
                    {docTarget.filePath}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onRevealFile(docTarget.filePath, docTarget.nodeId)}
                    title="在访达 / 资源管理器中显示"
                    className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <FolderOpen size={12} strokeWidth={1.85} />
                    <span>定位</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenFileNative(docTarget.filePath, docTarget.nodeId)}
                    title="用系统默认应用打开"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <ExternalLink size={12} strokeWidth={1.85} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onQuoteToInput(docTarget.filePath)}
                    title="引用文件路径到输入框"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <AtSign size={12} strokeWidth={1.85} />
                  </button>
                  {isMarkdown && doc && (
                    <button
                      type="button"
                      onClick={() => setRawMode((v) => !v)}
                      title={rawMode ? "切换渲染预览" : "切换源码查看"}
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      {rawMode ? <Eye size={12} /> : <Code2 size={12} />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCopyDoc}
                    disabled={!doc}
                    title="复制全文"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    {copiedDoc ? (
                      <Check size={12} className="text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy size={12} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadDoc}
                    disabled={!doc}
                    title="下载文件"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <Download size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => fetchDoc(true)}
                    disabled={loadingDoc}
                    title="刷新实时文件"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <RefreshCw size={12} className={loadingDoc ? "animate-spin" : ""} />
                  </button>
                </div>
              </div>

              {/* Doc Content Body */}
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                {loadingDoc && !doc ? (
                  <div className="flex flex-col items-center justify-center gap-2.5 py-20 text-[var(--text-muted)]">
                    <Loader2 size={22} className="animate-spin" />
                    <span className="text-[13px]">正在读取文档内容…</span>
                  </div>
                ) : docError ? (
                  <div className="mx-auto max-w-sm py-16 text-center">
                    <p className="text-[13.5px] font-medium text-red-600 dark:text-red-400">
                      {docError}
                    </p>
                    <button
                      type="button"
                      onClick={() => fetchDoc(true)}
                      className="mt-3 rounded-full bg-[var(--bg-bubble-user)] px-4 py-1.5 text-[12px] font-medium text-[var(--text-bubble-user)] hover:opacity-90"
                    >
                      重试读取
                    </button>
                  </div>
                ) : doc ? (
                  isMarkdown && !rawMode ? (
                    <MarkdownContent
                      text={doc.content}
                      onOpenLocalDoc={(href, label) => onOpenLocalDoc(href, label, docTarget.nodeId)}
                      onOpenWebUrl={(url) => {
                        onNavigateBrowser(url);
                        onChangeMode("browser");
                      }}
                    />
                  ) : (
                    <pre className="overflow-x-auto rounded-[14px] border border-[var(--border-subtle)] bg-[var(--code-bg)] p-4 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
                      {doc.content}
                    </pre>
                  )
                ) : null}
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-6 text-center text-[var(--text-muted)]">
              <FileText size={28} strokeWidth={1.4} className="opacity-50" />
              <p className="text-[13.5px] font-medium text-[var(--text-secondary)]">
                暂无打开的文件
              </p>
              <p className="text-[12px]">
                点击会话中任意文档或代码链接，即可在此处分屏预览；右键文件可直接定位到访达 / 资源管理器。
              </p>
            </div>
          )}
        </div>
      ) : mode === "browser" ? (
        /* Mode 2: Embedded Side Browser */
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Browser Navigation & Address Bar */}
          <form
            onSubmit={handleAddressSubmit}
            className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2"
          >
            {isElectronEnv && (
              <>
                <button
                  type="button"
                  onClick={handleWebviewBack}
                  disabled={!canGoBack}
                  title="后退"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-30"
                >
                  <ArrowLeft size={13.5} strokeWidth={1.85} />
                </button>
                <button
                  type="button"
                  onClick={handleWebviewForward}
                  disabled={!canGoForward}
                  title="前进"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-30"
                >
                  <ArrowRight size={13.5} strokeWidth={1.85} />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleBrowserReload}
              disabled={!browserUrl}
              title="刷新页面"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-30"
            >
              <RefreshCw size={13} strokeWidth={1.85} className={webviewLoading ? "animate-spin" : ""} />
            </button>

            <input
              type="text"
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              placeholder="输入网址或 localhost:端口，回车打开…"
              className="h-7 min-w-0 flex-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3 text-[12px] text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)]"
            />

            <button
              type="button"
              onClick={handleSendCurrentPageToAssistant}
              disabled={capturingPage || (!browserUrl && !addressInput.trim())}
              title="将当前网页标题、链接与正文摘录填给助理看"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--bg-bubble-user)] px-2.5 text-[11.5px] font-medium text-[var(--text-bubble-user)] transition-opacity hover:opacity-90 disabled:opacity-35"
            >
              {capturingPage ? (
                <Loader2 size={11.5} className="animate-spin" />
              ) : (
                <Sparkles size={11.5} strokeWidth={2} />
              )}
              <span className="hidden sm:inline">发给助理</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const u = browserUrl || normalizeBrowserUrl(addressInput);
                if (u) onOpenExternalUrl(u);
              }}
              disabled={!browserUrl && !addressInput.trim()}
              title="在系统默认浏览器中打开"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <ExternalLink size={12} strokeWidth={1.85} />
            </button>
          </form>

          {/* Browser Viewport */}
          <div className="relative min-h-0 flex-1 bg-white dark:bg-[#0f1014]">
            {!browserUrl ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] px-6 text-center text-[var(--text-muted)]">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--bg-surface)] shadow-xs ring-1 ring-[var(--border-subtle)]">
                  <Globe size={20} strokeWidth={1.6} />
                </div>
                <p className="text-[13.5px] font-medium text-[var(--text-primary)]">
                  内置侧栏浏览器（持久化登录态）
                </p>
                <p className="max-w-[270px] text-[12px] leading-relaxed">
                  登录一次永久记住，不再重复登录；点击上方「发给助理」或直接口头让助理帮你浏览、读页与操作。
                </p>
              </div>
            ) : isElectronEnv ? (
              // Electron native <webview> with persistent login partition
              <webview
                ref={webviewRef}
                src={browserUrl}
                partition="persist:talktalk-browser"
                allowpopups={true}
                className="h-full w-full"
              />
            ) : (
              <div className="flex h-full flex-col">
                <iframe
                  key={`${browserUrl}-${iframeKey}`}
                  src={browserUrl}
                  title="内置浏览器"
                  className="h-full w-full flex-1 border-0 bg-white"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                />
                <div className="flex shrink-0 items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
                  <span>网页版若遇网站拒绝嵌入，可点右侧在系统浏览器打开</span>
                  <button
                    type="button"
                    onClick={() => onOpenExternalUrl(browserUrl)}
                    className="font-medium text-[var(--text-primary)] underline underline-offset-2"
                  >
                    新标签打开
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Mode 3+: Sandboxed Plugin Extension Tab */
        (() => {
          const activeTab = pluginTabs.find((t) => t.id === mode);
          if (!activeTab) {
            return (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-[var(--text-muted)]">
                <Blocks size={26} strokeWidth={1.5} className="opacity-50" />
                <p>该插件面板已停用或未挂载到当前会话</p>
              </div>
            );
          }
          const sep = activeTab.url.includes("?") ? "&" : "?";
          const iframeSrc = `${apiUrl(activeTab.url)}${sep}token=${encodeURIComponent(token)}`;
          return (
            <div className="flex min-h-0 flex-1 flex-col">
              <iframe
                key={activeTab.id}
                src={iframeSrc}
                title={activeTab.label}
                sandbox="allow-scripts allow-same-origin allow-forms"
                className="h-full w-full flex-1 border-0 bg-transparent"
              />
            </div>
          );
        })()
      )}

      {/* Left Resize Drag Handle (Desktop, placed last to avoid aside > div:first-child drag CSS) */}
      <div
        role="separator"
        aria-orientation="vertical"
        style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
        onMouseDown={(e) => {
          e.preventDefault();
          startXRef.current = e.clientX;
          startWidthRef.current = width;
          setResizing(true);
        }}
        title="拖拽调整右侧栏宽度"
        className="group/rresize absolute top-0 bottom-0 -left-[7px] z-40 hidden w-[14px] cursor-col-resize items-center justify-center md:flex"
      >
        <span
          className={cn(
            "h-full w-[2.5px] transition-colors",
            resizing
              ? "bg-violet-500/85"
              : "bg-transparent group-hover/rresize:bg-[var(--border-strong)]"
          )}
        />
      </div>
    </aside>
  );
});
