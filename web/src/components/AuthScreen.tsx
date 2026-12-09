import { useState, type FormEvent } from "react";
import { ArrowRight, Loader2, ShieldCheck } from "lucide-react";
import { AvatarOrb, getAmbientHalo } from "@/components/AvatarOrb";
import { apiUrl } from "@/lib/utils";

interface AuthScreenProps {
  initialized: boolean;
  initialError?: string;
  onSuccess: (token: string) => void;
}

export function AuthScreen({ initialized, initialError = "", onSuccess }: AuthScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState(initialError);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const u = username.trim();
    if (!u || !password) return;

    if (!initialized && password !== password2) {
      setError("两次输入的密码不一致");
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = initialized ? "/api/auth/login" : "/api/auth/setup";
      const res = await fetch(apiUrl(endpoint), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "认证失败，请重试");
        return;
      }
      onSuccess(data.token);
    } catch {
      setError("无法连接到中继服务，请检查网络或稍后重试");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-full w-full items-center justify-center overflow-hidden bg-[var(--bg-canvas)] p-6">
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: getAmbientHalo("edith") }}
      />
      <div
        className="relative z-10 w-full max-w-[392px] rounded-[28px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 animate-fade-up"
        style={{ boxShadow: "var(--shadow-float)" }}
      >
        <div className="mb-7 flex flex-col items-center text-center">
          <AvatarOrb botId="edith" size="xl" breathing className="mb-4" />
          <h1 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
            {initialized ? "TalkTalk" : "创建老板专属账号"}
          </h1>
          <p className="mt-1.5 text-balance text-[13.5px] leading-relaxed text-[var(--text-muted)]">
            {initialized
              ? "私人 AI 工作台 · 随时随地与助理团同步协作"
              : "首次启用：设一个好记的账号密码，创建后将自动关闭注册"}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="用户名"
              autoComplete="username"
              autoFocus
              required
              className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-4 py-3 text-[14.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-all focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)] focus:ring-4 focus:ring-[var(--ring-focus)]"
            />
          </div>
          <div>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="密码"
              autoComplete={initialized ? "current-password" : "new-password"}
              required
              className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-4 py-3 text-[14.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-all focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)] focus:ring-4 focus:ring-[var(--ring-focus)]"
            />
          </div>
          {!initialized && (
            <div>
              <input
                type="password"
                value={password2}
                onChange={(e) => setPassword2(e.target.value)}
                placeholder="再次确认密码"
                autoComplete="new-password"
                required
                className="w-full rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface-soft)] px-4 py-3 text-[14.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-all focus:border-[var(--border-strong)] focus:bg-[var(--bg-surface)] focus:ring-4 focus:ring-[var(--ring-focus)]"
              />
            </div>
          )}

          {(error || initialError) && (
            <div className="rounded-[12px] border border-red-500/20 bg-red-500/8 px-3.5 py-2.5 text-[13px] text-red-600 dark:text-red-400">
              {error || initialError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--bg-bubble-user)] px-4 py-3 text-[14.5px] font-medium text-[var(--text-bubble-user)] transition-all hover:opacity-92 active:scale-[0.99] disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <>
                <span>{initialized ? "进入工作台" : "创建并进入工作台"}</span>
                <ArrowRight size={15} strokeWidth={2} />
              </>
            )}
          </button>
        </form>

        <div className="mt-6 flex items-center justify-center gap-1.5 text-[12px] text-[var(--text-muted)]">
          <ShieldCheck size={13} strokeWidth={1.75} />
          <span>90 天免密会话 · 端到端云端中继</span>
        </div>
      </div>
    </div>
  );
}
