import { useMemo, useState } from "react";
import {
  AlertCircle,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Maximize2,
  Music,
  RefreshCw,
  X,
} from "lucide-react";
import { apiUrl, cleanNodeName } from "@/lib/utils";

type MediaKind = "video" | "image" | "audio";

export interface ExtractedMedia {
  path: string;
  filename: string;
  kind: MediaKind;
}

const VIDEO_EXTS = new Set(["mp4", "mov", "webm", "m4v"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "ogg"]);

function classifyExt(p: string): MediaKind | null {
  const m = p.match(/\.([a-zA-Z0-9]+)$/);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (VIDEO_EXTS.has(ext)) return "video";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (AUDIO_EXTS.has(ext)) return "audio";
  return null;
}

function getBaseName(p: string): string {
  const clean = p.replace(/^file:\/\//i, "").replace(/\\/g, "/");
  const seg = clean.split("/").filter(Boolean).pop();
  return seg || clean;
}

function normalizeMediaKey(p: string): string {
  let k = p.replace(/^file:\/\//i, "").replace(/\\/g, "/");
  if (/^\/[A-Za-z]:\//.test(k)) k = k.slice(1);
  if (/^[A-Za-z]:\//.test(k)) k = k[0].toLowerCase() + k.slice(1);
  return k;
}

export function extractLocalMediaPaths(text: string): ExtractedMedia[] {
  if (!text) return [];
  const results: ExtractedMedia[] = [];
  const seen = new Set<string>();

  const addCandidate = (raw: string) => {
    const cleaned = raw
      .trim()
      .replace(/^[`'"]+|[`'",.;:!?）)】》]+$/g, "")
      .trim();
    if (!cleaned || /^https?:\/\//i.test(cleaned)) return;
    const kind = classifyExt(cleaned);
    if (!kind) return;
    const normKey = normalizeMediaKey(cleaned);
    if (seen.has(normKey)) return;
    seen.add(normKey);
    results.push({
      path: cleaned,
      filename: getBaseName(cleaned),
      kind,
    });
  };

  // 1) Backtick-wrapped paths (allows spaces inside paths cleanly)
  const backtickRe =
    /`((?:file:\/\/\/?|[A-Za-z]:[\\/]|~\/|\/)[^`\n\r]+?\.(?:mp4|mov|webm|m4v|png|jpe?g|webp|gif|mp3|wav|m4a|ogg))`/gi;
  for (const m of text.matchAll(backtickRe)) {
    addCandidate(m[1]);
  }

  // 2) Markdown file:// links: [label](file:///...)
  const mdFileRe =
    /\((file:\/\/\/?[^)\s]+?\.(?:mp4|mov|webm|m4v|png|jpe?g|webp|gif|mp3|wav|m4a|ogg))\)/gi;
  for (const m of text.matchAll(mdFileRe)) {
    addCandidate(m[1]);
  }

  // 3) Bare paths in text (Windows drive paths, POSIX /Users|/home|~/ paths)
  const bareRe =
    /(?:^|[\s([{"'：:])((?:[A-Za-z]:[\\/]|~\/|\/(?:Users|home|tmp|var|opt|srv|mnt|Volumes)\/)[^\s`'"<>()[\]{}]+?\.(?:mp4|mov|webm|m4v|png|jpe?g|webp|gif|mp3|wav|m4a|ogg))/gi;
  for (const m of text.matchAll(bareRe)) {
    addCandidate(m[1]);
  }

  return results.slice(0, 8);
}

interface MediaAttachmentsProps {
  text: string;
  nodeId?: string | null;
  nodeName?: string | null;
  token: string;
}

export function MediaAttachments({
  text,
  nodeId,
  nodeName,
  token,
}: MediaAttachmentsProps) {
  const items = useMemo(() => extractLocalMediaPaths(text), [text]);
  const [failedMap, setFailedMap] = useState<Record<string, boolean>>({});
  const [retryMap, setRetryMap] = useState<Record<string, number>>({});
  const [lightbox, setLightbox] = useState<{ url: string; filename: string; downloadUrl: string } | null>(null);

  if (!items.length || !nodeId || !token) return null;

  const deviceLabel = cleanNodeName(nodeName || nodeId);

  const buildUrl = (filePath: string, download = false, rev = 0) => {
    const params = new URLSearchParams({
      nodeId,
      path: filePath,
      token,
    });
    if (download) params.set("download", "1");
    if (rev > 0) params.set("_r", String(rev));
    return apiUrl(`/api/media?${params.toString()}`);
  };

  return (
    <div className="mt-3 space-y-2.5">
      {items.map((item) => {
        const rev = retryMap[item.path] || 0;
        const src = buildUrl(item.path, false, rev);
        const downloadHref = buildUrl(item.path, true, rev);
        const hasFailed = Boolean(failedMap[item.path]);

        if (item.kind === "video") {
          return (
            <div
              key={item.path}
              className="overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]"
            >
              {hasFailed ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-3 text-[12.5px] text-[var(--text-muted)]">
                  <div className="flex min-w-0 items-center gap-2">
                    <AlertCircle size={14} className="shrink-0 text-amber-500" />
                    <span className="truncate">
                      视频暂无法加载（{deviceLabel} 离线或文件不存在）：{item.filename}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFailedMap((prev) => ({ ...prev, [item.path]: false }));
                      setRetryMap((prev) => ({ ...prev, [item.path]: rev + 1 }));
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <RefreshCw size={11} />
                    <span>重试</span>
                  </button>
                </div>
              ) : (
                <div className="bg-black/95">
                  <video
                    key={`${item.path}-${rev}`}
                    src={src}
                    controls
                    playsInline
                    preload="metadata"
                    onError={() => setFailedMap((prev) => ({ ...prev, [item.path]: true }))}
                    className="max-h-[420px] w-full object-contain"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2 px-3.5 py-2 text-[12px] text-[var(--text-secondary)]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Film size={13.5} strokeWidth={1.8} className="shrink-0 text-violet-500" />
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    {item.filename}
                  </span>
                  <span className="hidden shrink-0 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)] sm:inline">
                    {deviceLabel}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <a
                    href={src}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="新窗口打开"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  >
                    <ExternalLink size={13} strokeWidth={1.8} />
                  </a>
                  <a
                    href={downloadHref}
                    download={item.filename}
                    title="下载视频"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  >
                    <Download size={13} strokeWidth={1.8} />
                  </a>
                </div>
              </div>
            </div>
          );
        }

        if (item.kind === "image") {
          return (
            <div
              key={item.path}
              className="inline-block max-w-full overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]"
            >
              {hasFailed ? (
                <div className="flex items-center gap-2 px-3.5 py-2.5 text-[12px] text-[var(--text-muted)]">
                  <AlertCircle size={13.5} className="shrink-0 text-amber-500" />
                  <span className="truncate">图片暂不可预览：{item.filename}</span>
                </div>
              ) : (
                <div
                  className="group/img relative cursor-zoom-in"
                  onClick={() =>
                    setLightbox({ url: src, filename: item.filename, downloadUrl: downloadHref })
                  }
                >
                  <img
                    key={`${item.path}-${rev}`}
                    src={src}
                    alt={item.filename}
                    loading="lazy"
                    onError={() => setFailedMap((prev) => ({ ...prev, [item.path]: true }))}
                    className="max-h-[340px] max-w-full object-contain"
                  />
                  <span className="absolute right-2.5 bottom-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-xs transition-opacity group-hover/img:opacity-100">
                    <Maximize2 size={13} />
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11.5px] text-[var(--text-muted)]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <ImageIcon size={12.5} strokeWidth={1.8} className="shrink-0" />
                  <span className="truncate">{item.filename}</span>
                </div>
                <a
                  href={downloadHref}
                  download={item.filename}
                  title="下载图片"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <Download size={12} strokeWidth={1.8} />
                </a>
              </div>
            </div>
          );
        }

        // Audio
        return (
          <div
            key={item.path}
            className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] p-3"
          >
            <div className="mb-2 flex items-center justify-between gap-2 text-[12px]">
              <div className="flex min-w-0 items-center gap-1.5">
                <Music size={13.5} strokeWidth={1.8} className="shrink-0 text-violet-500" />
                <span className="truncate font-medium text-[var(--text-primary)]">
                  {item.filename}
                </span>
                <span className="shrink-0 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                  {deviceLabel}
                </span>
              </div>
              <a
                href={downloadHref}
                download={item.filename}
                title="下载音频"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <Download size={12.5} strokeWidth={1.8} />
              </a>
            </div>
            {hasFailed ? (
              <div className="text-[12px] text-[var(--text-muted)]">
                音频暂无法加载（{deviceLabel} 离线或文件不存在）
              </div>
            ) : (
              <audio
                key={`${item.path}-${rev}`}
                src={src}
                controls
                preload="metadata"
                onError={() => setFailedMap((prev) => ({ ...prev, [item.path]: true }))}
                className="h-9 w-full"
              />
            )}
          </div>
        );
      })}

      {/* Fullscreen Image Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setLightbox(null)}
        >
          <div
            className="relative flex max-h-[90vh] max-w-[92vw] flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightbox.url}
              alt={lightbox.filename}
              className="max-h-[82vh] max-w-[90vw] rounded-[16px] object-contain shadow-2xl"
            />
            <div className="flex items-center gap-3 rounded-full bg-black/60 px-4 py-1.5 text-[12.5px] text-white backdrop-blur-md">
              <span className="max-w-[260px] truncate">{lightbox.filename}</span>
              <a
                href={lightbox.downloadUrl}
                download={lightbox.filename}
                className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 hover:bg-white/25"
              >
                <Download size={12} />
                <span>下载</span>
              </a>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
