import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PopoverProps {
  trigger: (open: boolean) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  side?: "top" | "bottom";
  className?: string;
}

export function Popover({
  trigger,
  children,
  align = "left",
  side = "top",
  className,
}: PopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-flex">
      <div onClick={() => setOpen((v) => !v)} className="inline-flex">
        {trigger(open)}
      </div>
      {open && (
        <div
          className={cn(
            "absolute z-40 min-w-[210px] rounded-[18px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 animate-popover-in",
            side === "top" ? "bottom-full mb-2 origin-bottom" : "top-full mt-2 origin-top",
            align === "left" ? "left-0" : "right-0",
            className
          )}
          style={{ boxShadow: "var(--shadow-popover)" }}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
