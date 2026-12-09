package com.gamay.english;

import static org.junit.Assert.*;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Run seed on version A, adb install -r version B (same signer), then verify. CI emulator only. */
@RunWith(AndroidJUnit4.class)
public class AppUpdatePreservationTest {
    private static final String OFFLINE_KEY = "english:offline-media-v1";
    private static final String LEARNING_KEY = "english:ci:learning-record:v1";
    private static final String SENTINEL = "Cadence offline bytes preserved across upgrade\n";
    private static final String LEARNING = "{\"lesson\":42,\"completed\":true,\"source\":\"ci-upgrade\"}";
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final Context context = instrumentation.getTargetContext();

    private File media() { return new File(context.getFilesDir(), "offline-media/ci-upgrade-sentinel.txt"); }
    private String registry() throws Exception {
        return "[{\"id\":\"ci-upgrade\",\"title\":\"CI sentinel\",\"module\":\"courses\",\"remotePath\":\"/ci-upgrade-sentinel.txt\",\"localPath\":\"offline-media/ci-upgrade-sentinel.txt\",\"localUri\":" + JSONObject.quote(media().toURI().toString()) + ",\"bytes\":" + SENTINEL.getBytes(StandardCharsets.UTF_8).length + ",\"downloadedAt\":1}]";
    }
    private long installedVersion() throws Exception {
        android.content.pm.PackageInfo p = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }
    private MainActivity launch() {
        Intent intent = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        return (MainActivity) instrumentation.startActivitySync(intent);
    }
    private String javascript(MainActivity activity, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> value = new AtomicReference<>();
        instrumentation.runOnMainSync(() -> activity.getBridge().getWebView().evaluateJavascript(script, result -> { value.set(result); done.countDown(); }));
        assertTrue("WebView javascript callback", done.await(10, TimeUnit.SECONDS));
        return value.get();
    }
    private void ready(MainActivity activity) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 30000;
        while (android.os.SystemClock.elapsedRealtime() < deadline) {
            if ("true".equals(javascript(activity, "location.origin === 'https://localhost' && document.readyState === 'complete'"))) return;
            Thread.sleep(100);
        }
        fail("Capacitor WebView did not load https://localhost");
    }
    @Test public void seedBeforeUpgrade() throws Exception {
        assertEquals("com.gamay.english", context.getPackageName());
        assertTrue(media().getParentFile().isDirectory() || media().getParentFile().mkdirs());
        Files.write(media().toPath(), SENTINEL.getBytes(StandardCharsets.UTF_8));
        assertTrue(context.getSharedPreferences("ci-upgrade", Context.MODE_PRIVATE).edit().putLong("seedVersion", installedVersion()).commit());
        MainActivity activity = launch();
        try {
            ready(activity);
            String script = "(function(){localStorage.setItem(" + JSONObject.quote(OFFLINE_KEY) + "," + JSONObject.quote(registry()) + ");localStorage.setItem(" + JSONObject.quote(LEARNING_KEY) + "," + JSONObject.quote(LEARNING) + ");return localStorage.getItem(" + JSONObject.quote(LEARNING_KEY) + ")=== " + JSONObject.quote(LEARNING) + ";})()";
            assertEquals("true", javascript(activity, script));
            // Chromium writes DOM storage asynchronously; allow its storage task to commit before adb force-stop.
            Thread.sleep(1500);
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }
    @Test public void verifyAfterUpgrade() throws Exception {
        long previous = context.getSharedPreferences("ci-upgrade", Context.MODE_PRIVATE).getLong("seedVersion", -1);
        assertTrue("seed must have run on a lower version", previous > 0 && installedVersion() > previous);
        assertEquals(SENTINEL, new String(Files.readAllBytes(media().toPath()), StandardCharsets.UTF_8));
        MainActivity activity = launch();
        try {
            ready(activity);
            assertEquals("true", javascript(activity, "localStorage.getItem(" + JSONObject.quote(OFFLINE_KEY) + ") === " + JSONObject.quote(registry())));
            assertEquals("true", javascript(activity, "localStorage.getItem(" + JSONObject.quote(LEARNING_KEY) + ") === " + JSONObject.quote(LEARNING)));
            assertNotNull("local native update plugin registered", activity.getBridge().getPlugin("AppUpdate"));
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }
}
