import { memo, useState, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { copyTextToClipboard } from "@/lib/utils";

function CodeBlock({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<"code">) {
  const [copied, setCopied] = useState(false);
  const match = /language-([\w-]+)/.exec(className || "");
  const codeText = String(children).replace(/\n$/, "");
  const isBlock = Boolean(match) || codeText.includes("\n");

  if (!isBlock) {
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  }

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(codeText);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-[14px] border border-[var(--border-subtle)] bg-[var(--code-bg)]">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--code-header)] px-3.5 py-1.5 text-[11.5px] text-[var(--text-muted)]">
        <span className="font-mono tracking-wide lowercase">{match?.[1] || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          {copied ? (
            <>
              <Check size={12} strokeWidth={2} className="text-emerald-600 dark:text-emerald-400" />
              <span>已复制</span>
            </>
          ) : (
            <>
              <Copy size={12} strokeWidth={1.75} />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed">
        <code className="font-mono text-[var(--text-primary)]">{codeText}</code>
      </pre>
    </div>
  );
}

const LOCAL_DOC_EXT_RE =
  /\.(md|markdown|txt|csv|log|json|yaml|yml|ts|tsx|js|jsx|py|css|html|sh|ps1)(#.*)?$/i;

export interface LinkContextInfo {
  kind: "file" | "web";
  href: string;
  label: string;
  previewable?: boolean;
}

export const MarkdownContent = memo(
  function MarkdownContent({
    text,
    onOpenLocalDoc,
    onOpenWebUrl,
    onLinkContextMenu,
  }: {
    text: string;
    onOpenLocalDoc?: (href: string, label: string) => void;
    onOpenWebUrl?: (url: string) => void;
    onLinkContextMenu?: (e: React.MouseEvent, info: LinkContextInfo) => void;
  }) {
  return (
    <div className="muse-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => {
          if (/^file:\/\//i.test(url)) return url;
          return defaultUrlTransform(url);
        }}
        components={{
          code: CodeBlock,
          pre: ({ children }) => <>{children}</>,
          table: ({ children }) => (
            <div className="my-3 w-full max-w-full overflow-x-auto rounded-[10px] border border-[var(--border-subtle)]">
              <table className="!my-0 !border-0">{children}</table>
            </div>
          ),
          a: ({ href, children }) => {
            const rawHref = String(href || "");
            const label =
              typeof children === "string"
                ? children
                : Array.isArray(children)
                  ? children.map((c) => (typeof c === "string" ? c : "")).join("")
                  : "";

            if (rawHref.startsWith("file://")) {
              const previewable = LOCAL_DOC_EXT_RE.test(rawHref);
              return (
                <a
                  href="#doc-preview"
                  onClick={(e) => {
                    e.preventDefault();
                    if (previewable) {
                      onOpenLocalDoc?.(rawHref, label || "文档预览");
                    } else if (onLinkContextMenu) {
                      onLinkContextMenu(e, {
                        kind: "file",
                        href: rawHref,
                        label: label || rawHref,
                        previewable: false,
                      });
                    }
                  }}
                  onContextMenu={(e) => {
                    if (!onLinkContextMenu) return;
                    e.preventDefault();
                    onLinkContextMenu(e, {
                      kind: "file",
                      href: rawHref,
                      label: label || rawHref,
                      previewable,
                    });
                  }}
                  title={
                    previewable
                      ? "左键在右侧栏预览 · 右键显示定位/打开等选项"
                      : "右键可在访达 / 资源管理器中显示"
                  }
                  className="cursor-pointer underline decoration-violet-400/60 underline-offset-2 hover:decoration-violet-500"
                >
                  {children}
                </a>
              );
            }

            if (/^https?:\/\//i.test(rawHref)) {
              return (
                <a
                  href={rawHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (onOpenWebUrl && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                      e.preventDefault();
                      onOpenWebUrl(rawHref);
                    }
                  }}
                  onContextMenu={(e) => {
                    if (!onLinkContextMenu) return;
                    e.preventDefault();
                    onLinkContextMenu(e, {
                      kind: "web",
                      href: rawHref,
                      label: label || rawHref,
                    });
                  }}
                  title="左键在右侧内置浏览器打开 · 右键可在系统浏览器打开"
                >
                  {children}
                </a>
              );
            }

            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
        }}
      >
        {text || ""}
      </ReactMarkdown>
    </div>
  );
},
  (prev, next) => prev.text === next.text
);
