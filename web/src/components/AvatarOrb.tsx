import { memo, useState } from "react";
import { Bot, Layers, Orbit, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

const EDITH_AVATAR_VIDEO = "./avatars/edith-idle.mp4";
const EDITH_AVATAR_POSTER = "./avatars/edith-poster.jpg";

interface AvatarOrbProps {
  botId?: string | null;
  size?: "xs" | "sm" | "md" | "lg" | "xl" | "hero";
  breathing?: boolean;
  online?: boolean;
  className?: string;
}

const ORB_THEMES: Record<
  string,
  {
    bg: string;
    glow: string;
    icon: typeof Sparkles;
  }
> = {
  edith: {
    bg: "linear-gradient(135deg, #8B7CFF 0%, #B88CFF 50%, #F2A8D0 100%)",
    glow: "rgba(139, 124, 255, 0.34)",
    icon: Sparkles,
  },
  musk: {
    bg: "linear-gradient(135deg, #F97316 0%, #FB923C 52%, #FCD34D 100%)",
    glow: "rgba(249, 115, 22, 0.32)",
    icon: Orbit,
  },
  workspace: {
    bg: "linear-gradient(135deg, #3B82F6 0%, #60A5FA 52%, #93C5FD 100%)",
    glow: "rgba(59, 130, 246, 0.28)",
    icon: Layers,
  },
};

const FALLBACK_THEME = {
  bg: "linear-gradient(135deg, #14B8A6 0%, #34D399 55%, #A7F3D0 100%)",
  glow: "rgba(20, 184, 166, 0.3)",
  icon: Bot,
};

const SIZE_MAP = {
  xs: { box: "h-5 w-5", icon: 11, dot: "h-1.5 w-1.5" },
  sm: { box: "h-7 w-7", icon: 14, dot: "h-2 w-2" },
  md: { box: "h-9 w-9", icon: 16, dot: "h-2.5 w-2.5" },
  lg: { box: "h-11 w-11", icon: 20, dot: "h-2.5 w-2.5" },
  xl: { box: "h-16 w-16", icon: 28, dot: "h-3 w-3" },
  hero: { box: "h-[84px] w-[84px] md:h-[118px] md:w-[118px]", icon: 36, dot: "h-3.5 w-3.5" },
};

export function getAmbientHalo(botId?: string | null): string {
  if (botId === "edith") {
    return "radial-gradient(62% 55% at 50% 0%, rgba(155, 135, 255, 0.13) 0%, rgba(242, 168, 208, 0.06) 48%, transparent 100%)";
  }
  if (botId === "musk") {
    return "radial-gradient(62% 55% at 50% 0%, rgba(249, 115, 22, 0.11) 0%, rgba(251, 191, 36, 0.05) 48%, transparent 100%)";
  }
  return "radial-gradient(62% 55% at 50% 0%, rgba(96, 165, 250, 0.10) 0%, rgba(147, 197, 253, 0.04) 48%, transparent 100%)";
}

export function getAccentSoftBg(botId?: string | null): string {
  if (botId === "edith") return "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/20";
  if (botId === "musk") return "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/20";
  return "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20";
}

export const AvatarOrb = memo(function AvatarOrb({
  botId,
  size = "md",
  breathing = false,
  online = false,
  className,
}: AvatarOrbProps) {
  const [videoFailed, setVideoFailed] = useState(false);
  const key = botId || "workspace";
  const theme = ORB_THEMES[key] || FALLBACK_THEME;
  const Icon = theme.icon;
  const dim = SIZE_MAP[size];
  const isEdith = key === "edith";
  const useLiveVideo =
    isEdith &&
    !videoFailed &&
    (size === "hero" || size === "xl" || size === "lg" || size === "md" || breathing);
  const boxClass = isEdith && size === "xl" ? "h-24 w-24" : dim.box;

  return (
    <div className={cn("relative inline-flex shrink-0 items-center justify-center", className)}>
      {breathing && (
        <span
          className="pointer-events-none absolute inset-0 rounded-full animate-pulse-ring"
          style={{ background: theme.glow }}
        />
      )}
      <div
        className={cn(
          "relative flex items-center justify-center overflow-hidden rounded-full text-white shadow-sm",
          boxClass,
          breathing && "animate-muse-breathe",
          isEdith && "ring-1 ring-white/45 dark:ring-violet-300/30"
        )}
        style={{
          background: theme.bg,
          boxShadow: `0 6px 16px -4px ${theme.glow}, inset 0 1px 1.5px rgba(255,255,255,0.45)`,
        }}
      >
        {isEdith ? (
          useLiveVideo ? (
            <video
              src={EDITH_AVATAR_VIDEO}
              poster={EDITH_AVATAR_POSTER}
              autoPlay
              loop
              muted
              playsInline
              preload="auto"
              onError={() => setVideoFailed(true)}
              className="h-full w-full scale-[1.06] object-cover pointer-events-none select-none"
            />
          ) : (
            <img
              src={EDITH_AVATAR_POSTER}
              alt="伊迪丝"
              loading="lazy"
              draggable={false}
              className="h-full w-full scale-[1.06] object-cover pointer-events-none select-none"
            />
          )
        ) : (
          <Icon size={dim.icon} strokeWidth={1.85} />
        )}
      </div>
      {online && (
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 rounded-full bg-emerald-500 ring-2 ring-[var(--bg-surface)]",
            dim.dot
          )}
        />
      )}
    </div>
  );
});
