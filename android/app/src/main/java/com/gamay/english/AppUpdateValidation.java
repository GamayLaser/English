package com.gamay.english;

import java.io.File;
import java.io.FileInputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.util.Locale;

/** Android-free security policy shared by the downloader and its unit tests. */
public final class AppUpdateValidation {
    public static final long MAX_BYTES = 512L * 1024 * 1024;
    private AppUpdateValidation() { }

    public static boolean isTrustedUrl(String value) {
        try {
            URI uri = new URI(value);
            return "https".equals(uri.getScheme()) && "riverains.top".equals(uri.getHost()) &&
                (uri.getPort() == -1 || uri.getPort() == 443) && uri.getRawUserInfo() == null &&
                uri.getRawQuery() == null && uri.getRawFragment() == null &&
                uri.getRawPath().matches("/api/app-updates/releases/Cadence-\\d+\\.\\d+\\.\\d+(?:-[A-Za-z0-9.-]+)?\\.apk");
        } catch (Exception ignored) { return false; }
    }

    public static void requireCompatible(String installedPackage, long installedVersion, String installedSigner,
            int sdk, String apkPackage, long apkVersion, String apkSigner, int minSdk) {
        if (!"com.gamay.english".equals(installedPackage) || !installedPackage.equals(apkPackage) ||
                installedSigner == null || !installedSigner.matches("[a-fA-F0-9]{64}") ||
                !installedSigner.equalsIgnoreCase(apkSigner)) {
            throw new IllegalArgumentException("新版与当前安装包不兼容，已停止更新。本地内容未更改。");
        }
        if (apkVersion <= installedVersion) throw new IllegalArgumentException("更新版本必须高于当前版本。");
        if (minSdk < 26 || sdk < minSdk) throw new IllegalArgumentException("当前安卓系统版本暂不支持此更新。");
    }

    public static void verifyFile(File file, long size, String hash) throws Exception {
        if (size <= 0 || size > MAX_BYTES || file.length() != size || hash == null || !hash.matches("[a-fA-F0-9]{64}"))
            throw new IllegalArgumentException("更新包大小无效或下载不完整，请重新下载。");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) digest.update(buffer, 0, read);
        }
        if (!hex(digest.digest()).equalsIgnoreCase(hash))
            throw new IllegalArgumentException("更新包校验失败，请重新下载。");
    }

    public static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) result.append(String.format(Locale.ROOT, "%02x", b & 255));
        return result.toString();
    }
}
