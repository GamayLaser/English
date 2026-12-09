import { checkAndroidCompatibility, parseAndroidRelease, type AndroidRelease, type InstalledAndroidApp } from "../../../shared/appUpdates";

export interface UpdateProgress { received: number; total: number; percent: number; transferId?: string }
export interface DownloadStateChanged { status: "ready" | "cancelled" | "error"; versionCode: number; sha256?: string; error?: string; transferId: string }
export interface AppUpdateBridge {
  getInfo(): Promise<InstalledAndroidApp>;
  downloadUpdate(release: AndroidRelease & { transferId: string }): Promise<{ ready: boolean; versionCode: number; versionName: string }>;
  installUpdate(): Promise<{ launched: boolean; permissionRequired: boolean }>;
  openInstallSettings(): Promise<void>;
  cancelDownload(options: { transferId: string }): Promise<void>;
  addListener(name: "downloadProgress", listener: (progress: UpdateProgress) => void): Promise<{ remove(): Promise<void> }>;
  addListener(name: "downloadStateChanged", listener: (event: DownloadStateChanged) => void): Promise<{ remove(): Promise<void> }>;
}
export type UpdateStatus = "idle" | "checking" | "web" | "current" | "available" | "downloading" | "cancelling" | "ready" | "permission" | "installing" | "launched" | "error" | "downloadError" | "incompatible";
export interface UpdateSnapshot { status: UpdateStatus; installed: InstalledAndroidApp | null; release: AndroidRelease | null; progress: UpdateProgress | null; error: string }

export async function fetchLatestAndroidRelease({ signal, timeoutMs = 15000, fetcher = fetch, resolveUrl = (path: string) => path }: {
  signal?: AbortSignal; timeoutMs?: number; fetcher?: typeof fetch; resolveUrl?: (path: string) => string;
} = {}): Promise<AndroidRelease> {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const response = await fetcher(resolveUrl("/api/app-updates/latest"), { cache: "no-store", credentials: "omit", signal: controller.signal });
    if (response.status === 503) throw new Error("新版安装包尚未发布，请稍后再检查。");
    if (!response.ok) throw new Error("暂时无法检查更新，请稍后重试。");
    return parseAndroidRelease(await response.json());
  } catch (error) {
    if (timedOut) throw new Error("检查更新超时，请检查网络后重试。");
    throw error;
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}

const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
function ready(info: InstalledAndroidApp, release: AndroidRelease) {
  return info.downloadedVersionCode === release.versionCode && info.downloadedSha256?.toLowerCase() === release.sha256;
}
function progressValue(value: UpdateProgress): UpdateProgress {
  return { received: Math.max(0, Number.isFinite(value.received) ? value.received : 0), total: Math.max(0, Number.isFinite(value.total) ? value.total : 0), percent: Math.max(0, Math.min(100, Number.isFinite(value.percent) ? value.percent : 0)) };
}

/** Native transfers outlive page mounts. This client never touches learning/media storage. */
export class AppUpdateClient {
  private state: UpdateSnapshot = { status: "idle", installed: null, release: null, progress: null, error: "" };
  private listeners = new Set<() => void>();
  private checking: AbortController | null = null;
  private statusBeforeCheck: UpdateStatus = "idle";
  private downloadAttempt = 0;
  private pendingDownload = false;
  private activeTransferId: string | null = null;
  constructor(private deps: { native: boolean; bridge: AppUpdateBridge; loadRelease: (signal: AbortSignal) => Promise<AndroidRelease> }) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(patch: Partial<UpdateSnapshot>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener()); }
  private reconcile(info: InstalledAndroidApp, release: AndroidRelease): UpdateStatus {
    if (checkAndroidCompatibility(info, release) === "current") return "current";
    if (ready(info, release)) return "ready";
    if (info.downloadingVersionCode === release.versionCode || this.pendingDownload) {
      if (!this.pendingDownload && info.downloadTransferId) this.activeTransferId = info.downloadTransferId;
      return "downloading";
    }
    return "available";
  }
  async refreshInfo() {
    if (!this.deps.native) return;
    let installed: InstalledAndroidApp;
    try {
      installed = await this.deps.bridge.getInfo();
    } catch {
      if (!this.checking && this.state.status !== "installing" && this.state.status !== "cancelling") this.set({ status: "error", error: "无法读取当前应用版本，请重新检查。" });
      return;
    }
    try {
      const status = this.checking ? "checking" : this.state.status === "installing" ? "installing" : this.state.status === "cancelling" ? "cancelling" : this.state.release ? this.reconcile(installed, this.state.release) : "idle";
      const progress = installed.downloadingVersionCode ? progressValue({ received: installed.downloadReceived ?? 0, total: installed.downloadTotal ?? 0, percent: installed.downloadPercent ?? 0 }) : this.state.progress;
      this.set({ installed, status: status === "ready" && this.state.status === "permission" && !installed.canInstallPackages ? "permission" : status, progress, error: "" });
    } catch (error) { this.set({ status: this.state.release ? "incompatible" : "error", error: message(error, "无法读取当前应用版本，请重试。") }); }
  }
  async check() {
    if (this.checking || this.state.status === "downloading" || this.state.status === "cancelling" || this.state.status === "installing") return;
    const controller = new AbortController(); this.checking = controller;
    this.statusBeforeCheck = this.state.status;
    this.set({ status: "checking", error: "" });
    try {
      const [raw, installed] = await Promise.all([this.deps.loadRelease(controller.signal), this.deps.native ? this.deps.bridge.getInfo() : Promise.resolve(null)]);
      if (controller.signal.aborted) return;
      const release = parseAndroidRelease(raw);
      this.set({ release, installed });
      try {
        const status = installed ? this.reconcile(installed, release) : "web";
        const progress = installed?.downloadingVersionCode ? progressValue({ received: installed.downloadReceived ?? 0, total: installed.downloadTotal ?? 0, percent: installed.downloadPercent ?? 0 }) : null;
        this.set({ status, progress });
      } catch (error) { this.set({ status: "incompatible", error: message(error, "当前安装包无法更新。") }); }
    } catch (error) {
      if (!controller.signal.aborted) this.set({ status: "error", error: message(error, "检查失败，请检查网络后重试。") });
    } finally { if (this.checking === controller) this.checking = null; }
  }
  cancelCheck() {
    if (!this.checking) return;
    this.checking.abort(); this.checking = null;
    this.set({ status: this.statusBeforeCheck });
  }
  async attachProgress() {
    if (!this.deps.native) return async () => {};
    const listener = await this.deps.bridge.addListener("downloadProgress", progress => {
      if (this.state.status === "downloading" && progress.transferId && progress.transferId === this.activeTransferId) this.set({ progress: progressValue(progress) });
    });
    try {
      const terminal = await this.deps.bridge.addListener("downloadStateChanged", event => {
        const release = this.state.release;
        if (!release || !event.transferId || event.transferId !== this.activeTransferId || event.versionCode !== release.versionCode || this.state.status !== "downloading") return;
        if (event.status === "ready") {
          if (event.sha256?.toLowerCase() === release.sha256) void this.refreshInfo();
        } else {
          ++this.downloadAttempt; this.pendingDownload = false; this.activeTransferId = null;
          this.set({ status: event.status === "cancelled" ? "available" : "downloadError", progress: null, error: event.status === "cancelled" ? "" : "安装包下载失败，请检查网络和可用空间后重试。" });
        }
      });
      return async () => { await Promise.all([listener.remove(), terminal.remove()]); };
    } catch (error) { await listener.remove(); throw error; }
  }
  async download() {
    const { release, installed, status } = this.state;
    if (!this.deps.native || !release || !installed || (status !== "available" && status !== "downloadError")) return;
    const attempt = ++this.downloadAttempt; this.pendingDownload = true;
    const transferId = crypto.randomUUID(); this.activeTransferId = transferId;
    this.set({ status: "downloading", progress: { received: 0, total: release.size, percent: 0 }, error: "" });
    try {
      checkAndroidCompatibility(installed, release);
      const result = await this.deps.bridge.downloadUpdate({ ...release, transferId });
      if (attempt !== this.downloadAttempt) return;
      if (!result.ready || result.versionCode !== release.versionCode) throw new Error("下载未完成，请重试。");
      this.pendingDownload = false;
      await this.refreshInfo();
      if (this.state.status !== "ready" && this.state.status !== "current") throw new Error("下载未完成，请重试。");
    } catch (error) {
      if (attempt === this.downloadAttempt) this.set({ status: "downloadError", error: "安装包下载失败，请检查网络和可用空间后重试。" });
    } finally { if (attempt === this.downloadAttempt) this.pendingDownload = false; }
  }
  async cancel() {
    if (!this.deps.native || this.state.status !== "downloading") return;
    const transferId = this.activeTransferId;
    if (!transferId) { this.set({ error: "暂时无法取消下载，请稍后重试。" }); return; }
    ++this.downloadAttempt;
    this.set({ status: "cancelling", error: "" });
    try {
      await this.deps.bridge.cancelDownload({ transferId }); this.pendingDownload = false; this.activeTransferId = null;
      this.set({ status: "available", progress: null, error: "" });
      await this.refreshInfo();
    } catch {
      this.pendingDownload = false;
      this.set({ status: "downloading", error: "暂时无法取消下载，请稍后重试。" });
    }
  }
  async install() {
    if (!this.deps.native || !["ready", "permission", "launched"].includes(this.state.status)) return;
    this.set({ status: "installing", error: "" });
    try {
      const installed = await this.deps.bridge.getInfo(); const release = this.state.release;
      if (!release) return;
      const status = this.reconcile(installed, release); this.set({ installed });
      if (status !== "ready") { this.set({ status }); return; }
      const result = await this.deps.bridge.installUpdate();
      this.set({ status: result.permissionRequired ? "permission" : result.launched ? "launched" : "ready", error: result.launched || result.permissionRequired ? "" : "未能打开安装界面，请重试。" });
    } catch (error) { this.set({ status: "error", error: "暂时无法安装，请重新检查更新后重试。本地内容未更改。" }); }
  }
  async openInstallSettings() {
    if (!this.deps.native || this.state.status !== "permission") return;
    try { await this.deps.bridge.openInstallSettings(); } catch { this.set({ error: "暂时无法打开设置，请重试。" }); }
  }
}
