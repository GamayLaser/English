export const ANDROID_APPLICATION_ID = "com.gamay.english";
export const MAX_APK_BYTES = 512 * 1024 * 1024;

export interface AndroidRelease {
  schemaVersion: 1;
  applicationId: typeof ANDROID_APPLICATION_ID;
  versionCode: number;
  versionName: string;
  apkUrl: string;
  size: number;
  sha256: string;
  signerSha256: string;
  minAndroidSdk: number;
  publishedAt: string;
  releaseNotes: string[];
}

export interface InstalledAndroidApp {
  applicationId: string;
  versionCode: number;
  versionName: string;
  signerSha256: string;
  sdkInt: number;
  canInstallPackages: boolean;
  downloadedVersionCode?: number;
  downloadedSha256?: string;
  downloadingVersionCode?: number;
  downloadReceived?: number;
  downloadTotal?: number;
  downloadPercent?: number;
  downloadTransferId?: string;
}

export function isTrustedApkUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "riverains.top" && (!url.port || url.port === "443") &&
      !url.username && !url.password && !url.search && !url.hash &&
      /^\/api\/app-updates\/releases\/Cadence-\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?\.apk$/.test(url.pathname);
  } catch { return false; }
}

export function parseAndroidRelease(input: unknown): AndroidRelease {
  const value = input as Partial<AndroidRelease> | null;
  if (!value || value.schemaVersion !== 1 || value.applicationId !== ANDROID_APPLICATION_ID ||
      !Number.isSafeInteger(value.versionCode) || value.versionCode! <= 0 ||
      typeof value.versionName !== "string" || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(value.versionName) ||
      typeof value.apkUrl !== "string" || !isTrustedApkUrl(value.apkUrl) ||
      !Number.isSafeInteger(value.size) || value.size! <= 0 || value.size! > MAX_APK_BYTES ||
      typeof value.sha256 !== "string" || !/^[a-f\d]{64}$/i.test(value.sha256) ||
      typeof value.signerSha256 !== "string" || !/^[a-f\d]{64}$/i.test(value.signerSha256) ||
      !Number.isSafeInteger(value.minAndroidSdk) || value.minAndroidSdk! < 26 || value.minAndroidSdk! > 99 ||
      typeof value.publishedAt !== "string" || !Number.isFinite(Date.parse(value.publishedAt)) ||
      !Array.isArray(value.releaseNotes) || value.releaseNotes.length > 20 ||
      !value.releaseNotes.every(note => typeof note === "string" && note.length <= 500)) {
    throw new Error("更新信息无效，请稍后重试。");
  }
  const release = value as AndroidRelease;
  if (new URL(release.apkUrl).pathname !== `/api/app-updates/releases/Cadence-${release.versionName}.apk`) {
    throw new Error("更新包信息不一致，请稍后重试。");
  }
  return { ...release, sha256: release.sha256.toLowerCase(), signerSha256: release.signerSha256.toLowerCase() };
}

export function checkAndroidCompatibility(installed: InstalledAndroidApp, release: AndroidRelease): "current" | "available" {
  if (installed.applicationId !== release.applicationId || installed.signerSha256.toLowerCase() !== release.signerSha256) {
    throw new Error("新版与当前安装包不兼容，已停止更新。本地内容未更改。");
  }
  if (installed.sdkInt < release.minAndroidSdk) throw new Error("当前安卓系统版本暂不支持此更新。");
  return release.versionCode > installed.versionCode ? "available" : "current";
}
