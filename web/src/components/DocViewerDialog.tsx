import { useEffect, useState } from "react";
import {
  Check,
  Cloud,
  Code2,
  Copy,
  Download,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { MarkdownContent } from "@/components/MarkdownContent";
import { apiUrl, cn, copyTextToClipboard } from "@/lib/utils";

export interface DocViewerTarget {
  nodeId: string;
  filePath: string;
  label?: string;
}

interface DocViewerDialogProps {
  target: DocViewerTarget | null;
  token: string;
  onClose: () => void;
}

interface LoadedDoc {
  filename: string;
  ext: string;
  content: string;
  source: "cloud_cache" | "live";
  nodeName?: string;
  cachedAt?: number;
}

export function DocViewerDialog({ target, token, onClose }: DocViewerDialogProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [doc, setDoc] = useState<LoadedDoc | null>(null);
  const [rawMode, setRawMode] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchDoc = async (forceRefresh = false) => {
    if (!target) return;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (target.nodeId) params.set("nodeId", target.nodeId);
      params.set("path", target.filePath);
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
        filename: data.filename || target.label || "document.md",
        ext: (data.ext || "").toLowerCase(),
        content: String(data.content || ""),
        source: data.source === "live" ? "live" : "cloud_cache",
        nodeName: data.nodeName || "",
        cachedAt: data.cachedAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载文档失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!target) {
      setDoc(null);
      setError("");
      setRawMode(false);
      return;
    }
    setRawMode(false);
    fetchDoc(false);
  }, [target?.nodeId, target?.filePath]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [target, onClose]);

  if (!target) return null;

  const isMarkdown = doc
    ? doc.ext === ".md" || doc.ext === ".markdown"
    : /\.(md|markdown)(#.*)?$/i.test(target.filePath);

  const handleCopy = async () => {
    if (!doc?.content) return;
    const ok = await copyTextToClipboard(doc.content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    if (!doc) return;
    const blob = new Blob([doc.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = doc.filename || "document.md";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-[880px] flex-col overflow-hidden rounded-[22px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl animate-fade-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-300">
              <FileText size={16} strokeWidth={1.85} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-[14.5px] font-semibold text-[var(--text-primary)]">
                  {doc?.filename || target.label || "文档预览"}
                </h3>
                {doc && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--bg-surface-soft)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                    <Cloud size={10} />
                    <span>{doc.source === "cloud_cache" ? "云端缓存" : "实时已缓存"}</span>
                  </span>
                )}
              </div>
              <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                {target.filePath}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {doc && isMarkdown && (
              <button
                type="button"
                onClick={() => setRawMode((v) => !v)}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                title={rawMode ? "切换到排版视图" : "切换到源码视图"}
              >
                {rawMode ? <Eye size={13} /> : <Code2 size={13} />}
                <span className="hidden sm:inline">{rawMode ? "排版" : "源码"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => fetchDoc(true)}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
              title="从设备重新拉取最新版本并更新云端缓存"
            >
              <RefreshCw size={12.5} className={cn(loading && "animate-spin")} />
              <span className="hidden sm:inline">刷新</span>
            </button>
            {doc && (
              <>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  title="复制全文"
                >
                  {copied ? (
                    <Check size={13} className="text-emerald-500" />
                  ) : (
                    <Copy size={12.5} />
                  )}
                  <span className="hidden sm:inline">{copied ? "已复制" : "复制"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  title="下载文件"
                >
                  <Download size={12.5} />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              title="关闭"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-[240px] flex-1 overflow-y-auto px-5 py-4 sm:px-7 sm:py-5">
          {loading && !doc ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-[13px] text-[var(--text-muted)]">
              <Loader2 size={22} className="animate-spin text-violet-500" />
              <span>正在加载文档...</span>
            </div>
          ) : error && !doc ? (
            <div className="rounded-2xl border border-red-500/20 bg-red-500/8 p-4 text-[13px] text-red-600 dark:text-red-400">
              {error}
            </div>
          ) : doc ? (
            isMarkdown && !rawMode ? (
              <MarkdownContent text={doc.content} />
            ) : (
              <pre className="overflow-x-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--code-bg)] p-4 font-mono text-[13px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
                {doc.content}
              </pre>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
