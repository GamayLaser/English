package com.gamay.english;

import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/** Only touches cacheDir/app-updates; application/offline data is never part of this lifecycle. */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    // A recreated Activity must share the download lock and progress with the previous bridge.
    private static final ExecutorService io = Executors.newFixedThreadPool(2);
    private static final AtomicBoolean downloading = new AtomicBoolean(false);
    private static final AtomicBoolean installing = new AtomicBoolean(false);
    private static final Object artifactLock = new Object();
    private static volatile boolean cancelled;
    private static volatile HttpURLConnection connection;
    private static volatile long downloadingVersionCode, received, total;
    private static String activeTransferId;
    private static final List<PluginCall> cancellationWaiters = new ArrayList<>();
    private static volatile AppUpdatePlugin eventTarget;

    @Override public void load() { eventTarget = this; }
    @Override protected void handleOnDestroy() { if (eventTarget == this) eventTarget = null; }
    private static void emit(String name, JSObject data) {
        AppUpdatePlugin target = eventTarget;
        if (target != null) target.notifyListeners(name, data);
    }

    private File directory() throws IOException {
        File dir = new File(getContext().getCacheDir(), "app-updates");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("无法创建更新缓存。");
        return dir;
    }
    private File file(String name) throws IOException { return new File(directory(), name); }
    private long version(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }
    @SuppressWarnings("deprecation")
    private int signatureFlags() { return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES; }
    private PackageInfo installed() throws Exception {
        return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), signatureFlags());
    }
    @SuppressWarnings("deprecation")
    private String signer(PackageInfo info) throws Exception {
        Signature[] signatures = Build.VERSION.SDK_INT >= 28
            ? (info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners()) : info.signatures;
        if (signatures == null || signatures.length != 1) throw new IllegalArgumentException("无法验证安装包签名，已停止更新。");
        return AppUpdateValidation.hex(MessageDigest.getInstance("SHA-256").digest(signatures[0].toByteArray()));
    }
    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }
    private void compatibility(JSONObject release, PackageInfo current) throws Exception {
        AppUpdateValidation.requireCompatible(current.packageName, version(current), signer(current), Build.VERSION.SDK_INT,
            release.getString("applicationId"), release.getLong("versionCode"), release.getString("signerSha256"), release.getInt("minAndroidSdk"));
    }
    private static long integer(JSONObject value, String key, long min, long max) throws Exception {
        Object raw = value.get(key);
        if (!(raw instanceof Number)) throw new IllegalArgumentException("更新信息无效，请稍后重试。");
        double number = ((Number) raw).doubleValue();
        if (!Double.isFinite(number) || number != Math.floor(number) || number < min || number > max)
            throw new IllegalArgumentException("更新信息无效，请稍后重试。");
        return ((Number) raw).longValue();
    }
    private JSONObject validateRelease(JSONObject input) throws Exception {
        JSONObject r = new JSONObject(input.toString());
        integer(r, "schemaVersion", 1, 1);
        integer(r, "versionCode", 1, 9007199254740991L);
        integer(r, "size", 1, AppUpdateValidation.MAX_BYTES);
        integer(r, "minAndroidSdk", 26, 99);
        String name = r.getString("versionName");
        String url = r.getString("apkUrl");
        if (!name.matches("\\d+\\.\\d+\\.\\d+(?:-[A-Za-z0-9.-]+)?") || !AppUpdateValidation.isTrustedUrl(url) ||
            !new URI(url).getRawPath().equals("/api/app-updates/releases/Cadence-" + name + ".apk") ||
            !r.getString("sha256").matches("[a-fA-F0-9]{64}") || !r.getString("signerSha256").matches("[a-fA-F0-9]{64}"))
            throw new IllegalArgumentException("更新信息无效，请稍后重试。");
        compatibility(r, installed());
        return r;
    }
    private void verifyApk(File apk, JSONObject release) throws Exception {
        PackageInfo current = installed();
        compatibility(release, current);
        AppUpdateValidation.verifyFile(apk, release.getLong("size"), release.getString("sha256"));
        PackageInfo archive = getContext().getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), signatureFlags());
        if (archive == null || archive.applicationInfo == null) throw new IllegalArgumentException("更新包无法解析，请重新下载。");
        AppUpdateValidation.requireCompatible(current.packageName, version(current), signer(current), Build.VERSION.SDK_INT,
            archive.packageName, version(archive), signer(archive), archive.applicationInfo.minSdkVersion);
        if (version(archive) != release.getLong("versionCode") || !release.getString("versionName").equals(archive.versionName) ||
            archive.applicationInfo.minSdkVersion != release.getInt("minAndroidSdk"))
            throw new IllegalArgumentException("更新包与发布信息不一致，请重新下载。");
    }
    private JSONObject pending() throws Exception {
        File manifest = file("pending.json");
        if (!manifest.isFile() || manifest.length() > 32 * 1024) return null;
        JSONObject release = validateRelease(new JSONObject(new String(Files.readAllBytes(manifest.toPath()), StandardCharsets.UTF_8)));
        verifyApk(file("update.apk"), release);
        return release;
    }
    private void discardPending() throws IOException {
        Files.deleteIfExists(file("pending.json").toPath());
        Files.deleteIfExists(file("pending.json.part").toPath());
        Files.deleteIfExists(file("update.apk").toPath());
    }
    private void reject(PluginCall call, Exception e) {
        String message = e instanceof IllegalArgumentException ? e.getMessage() : "更新操作失败，请检查网络后重试。";
        call.reject(message == null ? "更新操作失败，请重试。" : message);
    }
    @PluginMethod public void getInfo(PluginCall call) {
        io.execute(() -> {
            try {
                PackageInfo current = installed();
                JSObject result = new JSObject().put("applicationId", current.packageName).put("versionCode", version(current))
                    .put("versionName", current.versionName).put("signerSha256", signer(current))
                    .put("sdkInt", Build.VERSION.SDK_INT).put("canInstallPackages", canInstall());
                synchronized (artifactLock) {
                    if (!downloading.get()) {
                        Files.deleteIfExists(file("download.part").toPath());
                        Files.deleteIfExists(file("pending.json.part").toPath());
                    }
                    try {
                        JSONObject r = pending();
                        if (r != null) result.put("downloadedVersionCode", r.getLong("versionCode")).put("downloadedSha256", r.getString("sha256"));
                        else if (!downloading.get()) discardPending();
                    } catch (Exception invalidCache) { discardPending(); }
                    if (downloading.get() && downloadingVersionCode > 0) result.put("downloadingVersionCode", downloadingVersionCode).put("downloadReceived", received)
                        .put("downloadTotal", total).put("downloadPercent", total > 0 ? Math.min(99, (int)(received * 100 / total)) : 0)
                        .put("downloadTransferId", activeTransferId);
                }
                call.resolve(result);
            } catch (Exception e) { reject(call, e); }
        });
    }
    @PluginMethod public void downloadUpdate(PluginCall call) {
        String transferId = call.getString("transferId");
        if (transferId == null || !transferId.matches("[A-Za-z0-9._:-]{1,128}")) {
            call.reject("下载标识无效，请重新检查更新。"); return;
        }
        synchronized (artifactLock) {
            if (installing.get() || !downloading.compareAndSet(false, true)) { call.reject("更新操作正在进行，请稍候。"); return; }
            activeTransferId = transferId;
            cancelled = false;
        }
        io.execute(() -> {
            JSONObject release = null;
            Exception failure = null;
            boolean wasCancelled = false;
            try {
                release = validateRelease(call.getData());
                downloadingVersionCode = release.getLong("versionCode"); received = 0; total = release.getLong("size");
                synchronized (artifactLock) { discardPending(); }
                Files.deleteIfExists(file("download.part").toPath());
                download(release, transferId);
                synchronized (artifactLock) {
                    if (cancelled) throw new IllegalArgumentException("下载已取消。");
                    verifyApk(file("download.part"), release);
                    if (cancelled) throw new IllegalArgumentException("下载已取消。");
                    Files.move(file("download.part").toPath(), file("update.apk").toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                    try (FileOutputStream out = new FileOutputStream(file("pending.json.part"))) {
                        out.write(release.toString().getBytes(StandardCharsets.UTF_8)); out.getFD().sync();
                    }
                    Files.move(file("pending.json.part").toPath(), file("pending.json").toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                }
            } catch (Exception e) { wasCancelled = cancelled; failure = wasCancelled ? new IllegalArgumentException("下载已取消。") : e; }
            finally {
                HttpURLConnection active = connection; connection = null; if (active != null) active.disconnect();
                try { Files.deleteIfExists(file("download.part").toPath()); Files.deleteIfExists(file("pending.json.part").toPath()); } catch (IOException ignored) { }
            }
            // Keep acquisition, flag reset, terminal emission and cancellation acknowledgement ordered.
            // A retry cannot acquire this lock until the previous transfer's final event is enqueued.
            synchronized (artifactLock) {
                // Cancellation accepted before the terminal acknowledgement also wins the final-write race.
                if (cancelled && failure == null) {
                    wasCancelled = true;
                    failure = new IllegalArgumentException("下载已取消。");
                    try { discardPending(); } catch (IOException cleanupFailure) { failure = cleanupFailure; wasCancelled = false; }
                }
                received = 0; total = 0; downloadingVersionCode = 0; downloading.set(false);
                long completedVersion = release == null ? call.getData().optLong("versionCode", 0) : release.optLong("versionCode", 0);
                try {
                    if (failure == null) {
                        long completedSize = release.optLong("size");
                        emit("downloadProgress", new JSObject().put("transferId", transferId).put("received", completedSize).put("total", completedSize).put("percent", 100));
                        emit("downloadStateChanged", new JSObject().put("transferId", transferId).put("status", "ready").put("versionCode", completedVersion).put("sha256", release.optString("sha256")));
                        call.resolve(new JSObject().put("ready", true).put("versionCode", completedVersion).put("versionName", release.optString("versionName")));
                    } else {
                        String message = failure instanceof IllegalArgumentException ? failure.getMessage() : "更新操作失败，请检查网络后重试。";
                        emit("downloadStateChanged", new JSObject().put("transferId", transferId).put("status", wasCancelled ? "cancelled" : "error").put("versionCode", completedVersion).put("error", message));
                        reject(call, failure);
                    }
                } finally {
                    activeTransferId = null;
                    for (PluginCall waiter : cancellationWaiters) waiter.resolve();
                    cancellationWaiters.clear();
                }
            }
        });
    }
    private void download(JSONObject release, String transferId) throws Exception {
        URI url = new URI(release.getString("apkUrl"));
        for (int redirects = 0; redirects <= 5; redirects++) {
            if (cancelled) throw new IllegalArgumentException("下载已取消。");
            if (!AppUpdateValidation.isTrustedUrl(url.toString())) throw new IllegalArgumentException("更新下载地址不受信任。");
            HttpURLConnection c = (HttpURLConnection)url.toURL().openConnection(); connection = c;
            c.setInstanceFollowRedirects(false); c.setConnectTimeout(15000); c.setReadTimeout(30000);
            c.setRequestProperty("Accept-Encoding", "identity");
            try {
                int status = c.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = c.getHeaderField("Location");
                    if (location == null || redirects == 5) throw new IllegalArgumentException("更新下载重定向无效。");
                    url = url.resolve(location);
                    if (!AppUpdateValidation.isTrustedUrl(url.toString())) throw new IllegalArgumentException("更新下载地址不受信任。");
                    continue;
                }
                if (status != 200) throw new IOException("HTTP " + status);
                long length = c.getContentLengthLong();
                if (length > AppUpdateValidation.MAX_BYTES || (length >= 0 && length != total))
                    throw new IllegalArgumentException("更新包大小与发布信息不一致。");
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(file("download.part"))) {
                    byte[] buffer = new byte[64 * 1024]; int count; long lastEvent = 0;
                    while ((count = in.read(buffer)) != -1) {
                        if (cancelled) throw new IllegalArgumentException("下载已取消。");
                        received += count;
                        if (received > total || received > AppUpdateValidation.MAX_BYTES) throw new IllegalArgumentException("更新包超出允许大小。");
                        out.write(buffer, 0, count);
                        long now = android.os.SystemClock.elapsedRealtime();
                        if (now - lastEvent >= 150 || received == total) {
                            emit("downloadProgress", new JSObject().put("transferId", transferId).put("received", received).put("total", total).put("percent", Math.min(99, (int)(received * 100 / total))));
                            lastEvent = now;
                        }
                    }
                    out.getFD().sync();
                }
                return;
            } finally { c.disconnect(); if (connection == c) connection = null; }
        }
        throw new IllegalArgumentException("更新下载重定向次数过多。");
    }
    @PluginMethod public void cancelDownload(PluginCall call) {
        String transferId = call.getString("transferId");
        if (transferId == null || !transferId.matches("[A-Za-z0-9._:-]{1,128}")) {
            call.reject("下载标识无效，请重新检查更新。"); return;
        }
        HttpURLConnection active;
        synchronized (artifactLock) {
            if (!downloading.get() || !transferId.equals(activeTransferId)) { call.resolve(); return; }
            cancelled = true;
            cancellationWaiters.add(call);
            active = connection;
        }
        if (active != null) io.execute(active::disconnect);
    }
    @PluginMethod public void installUpdate(PluginCall call) {
        io.execute(() -> {
            try {
                synchronized (artifactLock) {
                    if (downloading.get() || installing.get()) throw new IllegalArgumentException("更新操作正在进行，请稍候。");
                    JSONObject r = pending();
                    if (r == null) throw new IllegalArgumentException("请先下载更新包。");
                    if (!canInstall()) { call.resolve(new JSObject().put("launched", false).put("permissionRequired", true)); return; }
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file("update.apk"));
                    Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    intent.setClipData(ClipData.newRawUri("Cadence update", uri));
                    installing.set(true);
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
                        try { getContext().startActivity(intent); call.resolve(new JSObject().put("launched", true).put("permissionRequired", false)); }
                        catch (Exception e) { reject(call, e); }
                        finally { installing.set(false); }
                    });
                }
            } catch (Exception e) { reject(call, e); }
        });
    }
    @PluginMethod public void openInstallSettings(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= 26) getContext().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                call.resolve();
            } catch (Exception e) { reject(call, e); }
        });
    }
}
