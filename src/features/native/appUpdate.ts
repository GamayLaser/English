import { Capacitor, registerPlugin } from "@capacitor/core";
import { AppUpdateClient, fetchLatestAndroidRelease, type AppUpdateBridge } from "./appUpdateClient";
import { resolveApiUrl } from "./nativeApp";

export const isAndroidApp = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
export const appUpdateClient = new AppUpdateClient({
  native: isAndroidApp,
  bridge: registerPlugin<AppUpdateBridge>("AppUpdate"),
  loadRelease: signal => fetchLatestAndroidRelease({ signal, resolveUrl: resolveApiUrl }),
});
