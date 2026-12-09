import { useState, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";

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
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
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

export function MarkdownContent({
  text,
  onOpenLocalDoc,
}: {
  text: string;
  onOpenLocalDoc?: (href: string, label: string) => void;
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
          a: ({ href, children }) => {
            const rawHref = String(href || "");
            const isLocalDoc =
              Boolean(onOpenLocalDoc) &&
              rawHref.startsWith("file://") &&
              LOCAL_DOC_EXT_RE.test(rawHref);
            if (isLocalDoc) {
              const label =
                typeof children === "string"
                  ? children
                  : Array.isArray(children)
                    ? children.map((c) => (typeof c === "string" ? c : "")).join("")
                    : "";
              return (
                <a
                  href="#doc-preview"
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenLocalDoc?.(rawHref, label || "文档预览");
                  }}
                  title="点击在 TalkTalk 内预览文档"
                  className="cursor-pointer underline decoration-violet-400/60 underline-offset-2 hover:decoration-violet-500"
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
}
