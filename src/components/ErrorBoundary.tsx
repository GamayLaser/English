import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode; resetKey?: string };
type State = { error: Error | null };

/** Catches render errors so one broken page never turns the whole app white. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Cadence page crashed", error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const chunkError = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed/i.test(
      this.state.error.message,
    );
    return (
      <div role="alert" className="min-h-[60vh] grid place-items-center px-6 py-16">
        <div className="w-full max-w-md rounded-2xl zen-card p-6 text-center space-y-3" style={{ background: "var(--bg-surface)" }}>
          <p className="text-[12px] font-semibold tracking-[0.14em] uppercase" style={{ color: "var(--accent-primary)" }}>Cadence</p>
          <h1 className="text-lg font-semibold" style={{ color: "var(--text-primary)", fontFamily: "var(--font-serif)" }}>
            {chunkError ? "网站刚刚更新了" : "这个页面出了点问题"}
          </h1>
          <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {chunkError
              ? "需要重新加载一次以获取最新版本，你的学习记录不会丢失。"
              : "学习记录已经保存在本机和云端。可以重试，或者回到今日页继续学习。"}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <button
              type="button"
              className="inline-flex min-h-11 md:min-h-9 items-center rounded-xl px-4 text-[13px] font-medium ui-btn-primary"
              style={{ background: "var(--accent-primary)", color: "var(--accent-on-primary)" }}
              onClick={() => (chunkError ? window.location.reload() : this.setState({ error: null }))}
            >
              {chunkError ? "重新加载" : "重试"}
            </button>
            <button
              type="button"
              className="inline-flex min-h-11 md:min-h-9 items-center rounded-xl px-4 text-[13px] font-medium ui-btn-secondary"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border-strong)", color: "var(--text-primary)" }}
              onClick={() => { window.location.href = "/today"; }}
            >
              回到今日
            </button>
          </div>
        </div>
      </div>
    );
  }
}
