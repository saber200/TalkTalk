import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

interface OverlayScrollAreaProps {
  children: ReactNode;
  className?: string;
  viewportClassName?: string;
}

/**
 * 真正的浮动（Overlay）滚动容器：
 * - 隐藏原生占位滚动条，0px 布局宽度占用，绝不挤压内部样式
 * - 滚动、悬停或拖拽时柔和浮现半透明细滑块，空闲自动淡出
 * - 支持鼠标拖拽滑块与点击轨道定位，跨 macOS / Windows 表现一致
 */
export function OverlayScrollArea({
  children,
  className,
  viewportClassName,
}: OverlayScrollAreaProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    startY: number;
    startScrollTop: number;
    maxScrollTop: number;
    maxThumbTop: number;
  } | null>(null);

  const [thumb, setThumb] = useState({
    visible: false,
    height: 0,
    top: 0,
  });
  const [scrolling, setScrolling] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);

  const updateThumb = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;

    const { clientHeight, scrollHeight, scrollTop } = el;
    const maxScroll = scrollHeight - clientHeight;
    if (maxScroll <= 1 || clientHeight <= 0) {
      setThumb((prev) =>
        prev.visible ? { visible: false, height: 0, top: 0 } : prev
      );
      return;
    }

    const trackPadding = 4;
    const trackHeight = Math.max(0, clientHeight - trackPadding * 2);
    const thumbHeight = Math.max(
      28,
      Math.min(trackHeight, (clientHeight / scrollHeight) * trackHeight)
    );
    const maxThumbTop = Math.max(0, trackHeight - thumbHeight);
    const thumbTop =
      maxScroll > 0 ? (scrollTop / maxScroll) * maxThumbTop : 0;

    setThumb({
      visible: true,
      height: thumbHeight,
      top: thumbTop,
    });
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport) return;

    updateThumb();

    const ro = new ResizeObserver(() => updateThumb());
    ro.observe(viewport);
    if (content) ro.observe(content);

    const mo = new MutationObserver(() => updateThumb());
    mo.observe(viewport, { childList: true, subtree: true, attributes: false });

    return () => {
      ro.disconnect();
      mo.disconnect();
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, [updateThumb]);

  const handleScroll = useCallback(() => {
    updateThumb();
    setScrolling(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setScrolling(false);
      hideTimerRef.current = null;
    }, 850);
  }, [updateThumb]);

  useEffect(() => {
    if (!dragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      const state = dragStateRef.current;
      const el = viewportRef.current;
      if (!state || !el || state.maxThumbTop <= 0) return;

      const deltaY = e.clientY - state.startY;
      const ratio = deltaY / state.maxThumbTop;
      el.scrollTop = Math.max(
        0,
        Math.min(state.maxScrollTop, state.startScrollTop + ratio * state.maxScrollTop)
      );
    };

    const handleMouseUp = () => {
      dragStateRef.current = null;
      setDragging(false);
    };

    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [dragging]);

  const handleThumbMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = viewportRef.current;
    if (!el) return;

    const maxScrollTop = el.scrollHeight - el.clientHeight;
    const trackHeight = Math.max(0, el.clientHeight - 8);
    const maxThumbTop = Math.max(0, trackHeight - thumb.height);

    dragStateRef.current = {
      startY: e.clientY,
      startScrollTop: el.scrollTop,
      maxScrollTop,
      maxThumbTop,
    };
    setDragging(true);
  };

  const showThumb = thumb.visible && (scrolling || hovered || dragging);

  return (
    <div
      className={cn("relative min-h-0 overflow-hidden", className)}
      onMouseEnter={() => {
        updateThumb();
        setHovered(true);
      }}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        ref={viewportRef}
        onScroll={handleScroll}
        className={cn(
          "no-scrollbar h-full w-full overflow-y-auto",
          viewportClassName
        )}
      >
        <div ref={contentRef} className="min-w-0">
          {children}
        </div>
      </div>

      {thumb.visible && (
        <div
          aria-hidden
          className="pointer-events-none absolute top-1 right-[3px] bottom-1 z-20 w-[6px] select-none"
        >
          <div
            onMouseDown={handleThumbMouseDown}
            style={{
              height: `${thumb.height}px`,
              transform: `translateY(${thumb.top}px)`,
            }}
            className={cn(
              "pointer-events-auto absolute top-0 right-0 rounded-full transition-[opacity,background-color,width] duration-200",
              dragging
                ? "w-[6px] bg-[rgba(138,132,125,0.52)] opacity-100"
                : showThumb
                  ? "w-[4.5px] bg-[rgba(138,132,125,0.3)] opacity-100 hover:w-[6px] hover:bg-[rgba(138,132,125,0.46)]"
                  : "pointer-events-none w-[4.5px] bg-[rgba(138,132,125,0.28)] opacity-0"
            )}
          />
        </div>
      )}
    </div>
  );
}
