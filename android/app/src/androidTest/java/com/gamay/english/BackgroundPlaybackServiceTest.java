package com.gamay.english;

import static org.junit.Assert.*;
import android.app.*;
import android.content.*;
import android.media.session.MediaController;
import android.os.*;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.nio.*;
import java.nio.file.Files;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;

/** No remote media or test-only player: real ExoPlayer WAV decoding and platform transports. */
@RunWith(AndroidJUnit4.class)
public class BackgroundPlaybackServiceTest {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final Context context = instrumentation.getTargetContext();
    interface Task<T> { T run() throws Exception; }
    private <T> T main(Task<T> task) throws Exception {
        AtomicReference<T> value = new AtomicReference<>(); AtomicReference<Throwable> failure = new AtomicReference<>();
        instrumentation.runOnMainSync(() -> { try { value.set(task.run()); } catch (Throwable e) { failure.set(e); } });
        if (failure.get() != null) throw new AssertionError(failure.get()); return value.get();
    }
    private JSONObject snapshot() throws Exception { return main(() -> BackgroundPlaybackService.current.snapshot()); }
    private String js(MainActivity activity, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1); AtomicReference<String> value = new AtomicReference<>();
        instrumentation.runOnMainSync(() -> activity.getBridge().getWebView().evaluateJavascript(script, result -> { value.set(result); done.countDown(); }));
        assertTrue("JavaScript callback", done.await(10, TimeUnit.SECONDS)); return value.get();
    }
    private void await(Task<Boolean> condition) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 15000;
        while (SystemClock.elapsedRealtime() < deadline) { if (condition.run()) return; Thread.sleep(100); }
        fail("Timed out waiting for playback condition; " + diagnostic());
    }
    private String diagnostic() throws Exception {
        return main(() -> {
            if(BackgroundPlaybackService.current==null)return "service absent";
            JSONObject state=BackgroundPlaybackService.current.snapshot();
            state.remove("items");
            state.remove("activityIntervals");
            return state.toString();
        });
    }
    private void deliverNoisyCallback() throws Exception {
        main(() -> {
            // Android protects this system broadcast: an app UID cannot send it.
            // Invoke the registered production receiver's real callback on its delivery looper.
            BackgroundPlaybackService service = BackgroundPlaybackService.current;
            java.lang.reflect.Field field = BackgroundPlaybackService.class.getDeclaredField("noisy");
            field.setAccessible(true);
            ((BroadcastReceiver)field.get(service)).onReceive(service, new Intent(android.media.AudioManager.ACTION_AUDIO_BECOMING_NOISY));
            return null;
        });
    }
    private void readyContent(MainActivity activity) throws Exception {
        await(() -> "true".equals(js(activity, "document.readyState==='complete' && !!window.Capacitor && location.origin==='https://localhost'")));
        js(activity, OfflineProfile.SEED);
        main(() -> { activity.getBridge().getWebView().loadUrl("https://localhost/today");return null; });
        await(() -> "true".equals(js(activity, "location.pathname==='/today' && !!document.querySelector('main') && !!window.__cadencePauseForNative")));
    }
    private void awaitProgress(String id, double before, double delta) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 15000;
        JSONObject last = snapshot();
        while (SystemClock.elapsedRealtime() < deadline) {
            last = snapshot();
            assertEquals("Playback session changed while waiting for background progress: " + diagnostic(), id, last.optString("sessionId"));
            assertEquals("Playback owner changed while waiting for background progress: " + diagnostic(), "native", last.optString("owner"));
            assertFalse("Native playback failed: " + diagnostic(), last.has("error"));
            if (last.optDouble("position") > before + delta) return;
            Thread.sleep(100);
        }
        fail("Audio did not advance in background by " + delta + " seconds from " + before + "; " + diagnostic());
    }
    private File wav() throws Exception { return wav(220); }
    private File wav(int frequency) throws Exception {
        File f = new File(context.getFilesDir(), "offline-media/ci-playback/fixture.wav");
        assertTrue(f.getParentFile().mkdirs() || f.getParentFile().isDirectory());
        int samples = 16000 * 30;
        ByteBuffer b = ByteBuffer.allocate(44 + samples * 2).order(ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes("US-ASCII")).putInt(36 + samples * 2).put("WAVEfmt ".getBytes("US-ASCII"));
        b.putInt(16).putShort((short)1).putShort((short)1).putInt(16000).putInt(32000).putShort((short)2).putShort((short)16);
        b.put("data".getBytes("US-ASCII")).putInt(samples * 2);
        for (int i = 0; i < samples; i++) b.putShort((short)(Math.sin(i * 2 * Math.PI * frequency / 16000) * 1500));
        Files.write(f.toPath(), b.array()); return f;
    }
    private JSONObject state(File f, String session) throws Exception {
        JSONArray items = new JSONArray();
        for (int i = 0; i < 2; i++) items.put(new JSONObject().put("id", "fixture-" + i).put("title", "本地音频 " + i)
            .put("subtitle", "CI fixture").put("uri", f.toURI().toString()).put("remoteUrl", "https://example.org/fixture-" + i + ".wav")
            .put("route", "/podcasts?item=fixture-" + i).put("progressKey", "english:ci:fixture-" + i).put("duration", 30));
        return new JSONObject().put("sessionId", session).put("items", items).put("index", 0).put("position", 1)
            .put("duration", 30).put("rate", 1).put("playing", true).put("autoAdvance", false);
    }
    @Test public void videoKeepsSoundAcrossHomeAndPictureResyncs() throws Exception {
        File file=new File(context.getFilesDir(),"offline-media/ci-playback/video.mp4");
        assertTrue(file.getParentFile().mkdirs() || file.getParentFile().isDirectory());
        try(java.io.InputStream asset=instrumentation.getContext().getAssets().open("video.mp4")){
            Files.copy(asset,file.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }
        MainActivity activity=(MainActivity)instrumentation.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            readyContent(activity);
            JSONObject cached=new JSONObject().put("id","L1E01 - Welcome").put("title","CI video").put("module","shows")
                .put("remotePath","/shows/L1E01%20-%20Welcome.mp4").put("localPath","offline-media/ci-playback/video.mp4")
                .put("localUri",android.net.Uri.fromFile(file).toString()).put("bytes",file.length()).put("downloadedAt",1);
            js(activity,"localStorage.setItem('english:offline-media-v1',JSON.stringify(["+cached+"]))");
            main(() -> { activity.getBridge().getWebView().loadUrl("https://localhost/shows?item=L1E01%20-%20Welcome");return null; });
            await(() -> "true".equals(js(activity,"!!document.querySelector('video[data-native-clock]') && document.querySelector('video').readyState>=1")));
            js(activity,"window._video=document.querySelector('video');window._frame=()=>Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime').get.call(_video);document.querySelector('button[aria-label=播放]').click()");
            await(() -> "true".equals(js(activity,"_video.muted && _frame()>.3 && Math.abs(_frame()-_video.currentTime)<.5")));
            String id=snapshot().getString("sessionId");
            assertTrue(snapshot().getBoolean("continuous"));
            context.startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            awaitProgress(id,snapshot().getDouble("position"),11);
            context.startActivity(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            await(() -> "true".equals(js(activity,"_video.muted && _frame()>10 && Math.abs(_frame()-_video.currentTime)<.5")));
            awaitProgress(id,snapshot().getDouble("position"),.8);
        } finally {
            main(()->{if(BackgroundPlaybackService.current!=null)BackgroundPlaybackService.current.stopSession(null);activity.finish();return null;});
        }
    }
    @Test public void podcastKeepsOneAudioSessionAcrossHomeAndReturn() throws Exception {
        File file = wav(440);
        MainActivity activity = (MainActivity)instrumentation.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            readyContent(activity);
            JSONObject cached = new JSONObject().put("id","ep-001").put("title","CI tone").put("module","podcasts")
                .put("remotePath","/podcasts/001.m4a").put("localPath","offline-media/ci-playback/fixture.wav")
                .put("localUri",android.net.Uri.fromFile(file).toString()).put("bytes",file.length()).put("downloadedAt",1);
            js(activity,"localStorage.setItem('english:offline-media-v1',JSON.stringify(["+cached+"]))");
            main(() -> { activity.getBridge().getWebView().loadUrl("https://localhost/podcasts?item=ep-001");return null; });
            await(() -> "true".equals(js(activity,"!!document.querySelector('audio[data-native-clock]')")));
            js(activity,"window._ciErrors=[];window.addEventListener('background-playback-error',e=>_ciErrors.push(e.detail));document.querySelector('audio[data-native-clock]').play().catch(e=>_ciErrors.push(String(e)))");
            await(() -> snapshot().optBoolean("continuous") && snapshot().optDouble("position")>.5);
            String id=snapshot().getString("sessionId");
            assertEquals("native",snapshot().getString("owner"));
            assertEquals("true",js(activity,"document.querySelector('audio[data-native-clock]').muted && Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'paused').get.call(document.querySelector('audio[data-native-clock]'))"));
            java.lang.reflect.Field field=BackgroundPlaybackService.class.getDeclaredField("player");
            field.setAccessible(true);
            androidx.media3.exoplayer.ExoPlayer player=main(()->(androidx.media3.exoplayer.ExoPlayer)field.get(BackgroundPlaybackService.current));
            int audioSession=main(player::getAudioSessionId);
            assertTrue(audioSession>0);
            context.startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            double before=snapshot().getDouble("position");
            awaitProgress(id,before,11);
            assertSame(player,main(()->field.get(BackgroundPlaybackService.current)));
            assertEquals(audioSession,main(player::getAudioSessionId).intValue());
            context.startActivity(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            await(() -> "true".equals(js(activity,"document.visibilityState==='visible'&&!document.querySelector('audio[data-native-clock]').paused")));
            awaitProgress(id,snapshot().getDouble("position"),.8);
            assertSame(player,main(()->field.get(BackgroundPlaybackService.current)));
            assertEquals("[]",js(activity,"_ciErrors"));
            js(activity,"document.querySelector('audio[data-native-clock]').pause()");
            await(()->!snapshot().getBoolean("playing"));
            js(activity,"document.querySelector('audio[data-native-clock]').currentTime=4");
            await(()->Math.abs(snapshot().getDouble("position")-4)<.2);
        } finally {
            main(()->{if(BackgroundPlaybackService.current!=null)BackgroundPlaybackService.current.stopSession(null);activity.finish();return null;});
        }
    }
    @Test public void activityHomeHandsOffRealWebAudioAndRestoresWithoutDoubleOwner() throws Exception {
        File f = wav(); byte[] bytes = Files.readAllBytes(f.toPath());
        MainActivity activity = (MainActivity)instrumentation.startActivitySync(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            readyContent(activity);
            main(() -> { activity.getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false); return null; });
            String local = "https://localhost/_capacitor_file_" + f.getAbsolutePath();
            js(activity, "window._ciAudio=document.createElement('audio');_ciAudio.src=" + JSONObject.quote(local) + ";document.body.appendChild(_ciAudio);_ciAudio.play().then(()=>window._ciPlaying=true).catch(e=>window._ciError=String(e));");
            await(() -> "true".equals(js(activity, "!!window._ciPlaying && _ciAudio.currentTime>0.2")));
            JSONObject s = state(f, "ci-lifecycle").put("position", Double.parseDouble(js(activity, "_ciAudio.currentTime")));
            js(activity, "window.Capacitor.nativePromise('BackgroundPlayback','setState'," + s + ").then(()=>window._ciMirrored=true)");
            await(() -> "true".equals(js(activity, "!!window._ciMirrored")));
            assertEquals("web", snapshot().getString("owner"));
            context.startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            await(() -> "native".equals(snapshot().getString("owner")));
            double position = snapshot().getDouble("position");
            awaitProgress("ci-lifecycle", position, .7);
            js(activity, "window.Capacitor.nativePromise('BackgroundPlayback','takeForeground',{sessionId:'ci-lifecycle'}).then(s=>window._ciRejectedOwner=s.owner)");
            await(() -> "\"native\"".equals(js(activity,"window._ciRejectedOwner")));
            assertEquals("background page cannot steal playback", "native", snapshot().getString("owner"));
            assertTrue("actual native playing interval journal", snapshot().getJSONArray("activityIntervals").length() > 0);
            // Warm notification launches the Activity, but native retains sound until ready-page claim.
            MediaController controller = main(() -> new MediaController(context, BackgroundPlaybackService.current.mediaToken()));
            controller.getSessionActivity().send();
            // send() returns before onResume. The audio was already paused on Home,
            // so its paused flag alone cannot establish a foreground page.
            await(() -> main(activity::hasWindowFocus)
                && "true".equals(js(activity, "document.visibilityState==='visible'")));
            await(() -> "true".equals(js(activity, "_ciAudio.paused")));
            assertEquals("native", snapshot().getString("owner"));
            js(activity, "window.Capacitor.nativePromise('BackgroundPlayback','takeForeground',{sessionId:'ci-lifecycle'}).then(s=>{window._ciRestored=s;_ciAudio.currentTime=s.position;if(s.playing)_ciAudio.play()})");
            await(() -> "web".equals(snapshot().getString("owner")));
            await(() -> "true".equals(js(activity, "!!window._ciRestored && !_ciAudio.paused")));
            assertArrayEquals(bytes, Files.readAllBytes(f.toPath()));
        } finally {
            js(activity, "if(window._ciAudio){_ciAudio.pause();_ciAudio.remove()}");
            main(() -> { if (BackgroundPlaybackService.current != null) BackgroundPlaybackService.current.stopSession(null); BackgroundPlaybackService.openRoute = null; activity.finish(); return null; });
        }
    }
    @Test public void slowPauseAcknowledgementIncludesDetachedAudioBeforeNativeStarts() throws Exception {
        File f=wav();
        MainActivity activity=(MainActivity)instrumentation.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            readyContent(activity);
            main(() -> { activity.getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);return null; });
            String local="https://localhost/_capacitor_file_"+f.getAbsolutePath();
            js(activity,"window._ciDetached=new Audio("+JSONObject.quote(local)+");_ciDetached.play().then(()=>window._ciDetachedPlaying=true)");
            await(() -> "true".equals(js(activity,"!!window._ciDetachedPlaying&&_ciDetached.currentTime>0.2")));
            JSONObject s=state(f,"ci-delayed");
            js(activity,"window.__cadencePauseForNative=function(id){var end=performance.now()+900;while(performance.now()<end){};_ciDetached.pause();return {sessionId:id,position:_ciDetached.currentTime,rate:1,paused:_ciDetached.paused}};window.Capacitor.nativePromise('BackgroundPlayback','setState',"+s+").then(()=>window.Capacitor.nativePromise('BackgroundPlayback','enterBackground',{sessionId:'ci-delayed'}))");
            await(() -> "ci-delayed".equals(snapshot().optString("sessionId")));
            Thread.sleep(500);
            assertEquals("must wait for detached audio pause, not the old 350ms timer","web",snapshot().getString("owner"));
            await(() -> "native".equals(snapshot().optString("owner")));
            assertEquals("true",js(activity,"_ciDetached.paused"));
            double position=snapshot().getDouble("position");awaitProgress("ci-delayed",position,.7);
        } finally {
            js(activity,"if(window._ciDetached)_ciDetached.pause();delete window.__cadencePauseForNative");
            main(() -> {if(BackgroundPlaybackService.current!=null)BackgroundPlaybackService.current.stopSession(null);activity.finish();return null;});
        }
    }
    @Test public void handoffPausesDomAndDetachedPlayersTogether() throws Exception {
        File f=wav();
        MainActivity activity=(MainActivity)instrumentation.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            readyContent(activity);
            main(() -> { activity.getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);return null; });
            String local="https://localhost/_capacitor_file_"+f.getAbsolutePath();
            js(activity,"window._ciDom=document.createElement('audio');_ciDom.src="+JSONObject.quote(local)+";document.body.appendChild(_ciDom);"
                + "window._ciDetached=new Audio("+JSONObject.quote(local)+");"
                + "window.__cadenceRegisteredMedia=function(){return [_ciDetached];};"
                + "Promise.all([_ciDom.play(),_ciDetached.play()]).then(()=>window._ciBoth=true)");
            await(() -> "true".equals(js(activity,"!!window._ciBoth&&_ciDom.currentTime>0.15&&_ciDetached.currentTime>0.15")));
            JSONObject s=state(f,"ci-both");
            js(activity,"window.__cadencePauseForNative=function(id){_ciDetached.pause();_ciDetached.muted=true;return {sessionId:id,position:_ciDetached.currentTime,rate:1,paused:_ciDetached.paused}};"
                + "window.Capacitor.nativePromise('BackgroundPlayback','setState',"+s+").then(()=>window.Capacitor.nativePromise('BackgroundPlayback','enterBackground',{sessionId:'ci-both'}))");
            await(() -> "native".equals(snapshot().optString("owner")));
            assertEquals("true", js(activity,"_ciDom.paused&&_ciDetached.paused&&!_ciDom.muted&&_ciDetached.muted"));
            awaitProgress("ci-both", snapshot().getDouble("position"), .5);
        } finally {
            js(activity,"if(window._ciDom){_ciDom.pause();_ciDom.remove()}if(window._ciDetached)_ciDetached.pause();delete window.__cadencePauseForNative;delete window.__cadenceRegisteredMedia");
            main(() -> {if(BackgroundPlaybackService.current!=null)BackgroundPlaybackService.current.stopSession(null);activity.finish();return null;});
        }
    }
    @Test public void backgroundPlaybackAndSystemTransportsPreserveCache() throws Exception {
        File f = wav(); byte[] original = Files.readAllBytes(f.toPath());
        MainActivity activity = (MainActivity)instrumentation.startActivitySync(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        CountDownLatch connected = new CountDownLatch(1);
        ServiceConnection connection = new ServiceConnection() {
            public void onServiceConnected(ComponentName name, IBinder binder) { connected.countDown(); }
            public void onServiceDisconnected(ComponentName name) { }
        };
        assertTrue(context.bindService(new Intent(context, BackgroundPlaybackService.class), connection, Context.BIND_AUTO_CREATE));
        assertTrue(connected.await(10, TimeUnit.SECONDS));
        try {
            readyContent(activity);
            JSONObject initial = state(f, "ci-first");
            main(() -> { BackgroundPlaybackService.current.mirror(initial); BackgroundPlaybackService.current.enter("ci-first"); return null; });
            await(() -> snapshot().optDouble("position") > 1.4);
            context.startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            double before = snapshot().getDouble("position");
            awaitProgress("ci-first", before, .8);
            assertEquals("native", snapshot().getString("owner"));
            main(() -> { activity.recreate(); return null; });
            Thread.sleep(500);
            assertEquals("ci-first", snapshot().getString("sessionId"));
            assertEquals("native", snapshot().getString("owner"));
            MediaController controller = main(() -> new MediaController(context, BackgroundPlaybackService.current.mediaToken()));
            MediaController.TransportControls controls = controller.getTransportControls();
            controls.pause(); await(() -> !snapshot().getBoolean("playing"));
            double paused = snapshot().getDouble("position"); Thread.sleep(600);
            assertEquals(paused, snapshot().getDouble("position"), .1);
            controls.seekTo(5000); await(() -> Math.abs(snapshot().getDouble("position") - 5) < .15);
            controls.skipToNext(); await(() -> snapshot().getInt("index") == 1);
            assertTrue(snapshot().getJSONArray("items").getJSONObject(1).getString("route").contains("fixture-1"));
            controls.skipToPrevious(); await(() -> snapshot().getInt("index") == 0);
            controls.setPlaybackSpeed(1.5f); await(() -> snapshot().getDouble("rate") == 1.5);
            controls.play(); await(() -> snapshot().getBoolean("playing"));
            // Activity is backgrounded. A cancelled alarm must not stop the next one.
            main(() -> {
                BackgroundPlaybackService service = BackgroundPlaybackService.current;
                service.setSleepTimer(System.currentTimeMillis() + 300, false);
                service.setSleepTimer(0, false);
                return null;
            });
            double speedStart = snapshot().getDouble("position"); Thread.sleep(1500);
            assertTrue("speed advances native timeline", snapshot().getDouble("position") > speedStart + 1.7);
            main(() -> BackgroundPlaybackService.current.setSleepTimer(System.currentTimeMillis() + 1600, false));
            controls.skipToNext();
            await(() -> snapshot().getInt("index") == 1);
            await(() -> !snapshot().getBoolean("playing"));
            JSONObject stopped = snapshot();
            assertEquals(0L, stopped.getLong("sleepRemainingMs"));
            assertFalse(stopped.optBoolean("ended"));
            Thread.sleep(450);
            assertEquals(stopped.getDouble("position"), snapshot().getDouble("position"), .1);
            controls.skipToPrevious();
            await(() -> snapshot().getInt("index") == 0);
            controls.seekTo(3000);
            controls.play();
            await(() -> snapshot().getBoolean("playing") && snapshot().getDouble("position") > 3);
            android.media.AudioManager audio = context.getSystemService(android.media.AudioManager.class);
            android.media.AudioFocusRequest focus = new android.media.AudioFocusRequest.Builder(android.media.AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).build())
                .setOnAudioFocusChangeListener(change -> { }, new Handler(Looper.getMainLooper())).build();
            if (audio.requestAudioFocus(focus) == android.media.AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                await(() -> !snapshot().getBoolean("playing"));
                audio.abandonAudioFocusRequest(focus);
                controls.play(); await(() -> snapshot().getBoolean("playing"));
            }
            // A late WebView pause and an old route cleanup cannot replace or stop native playback.
            initial.put("playing", false).put("position", 0);
            main(() -> { BackgroundPlaybackService.current.mirror(initial); BackgroundPlaybackService.current.stopSession("old-session"); return null; });
            assertTrue(snapshot().getBoolean("playing")); assertEquals("native", snapshot().getString("owner"));
            deliverNoisyCallback();
            await(() -> !snapshot().getBoolean("playing"));
            assertNotNull(main(() -> context.getSystemService(NotificationManager.class).getActiveNotifications()).length > 0 ? controller.getSessionActivity() : null);
            controller.getSessionActivity().send();
            await(() -> "/podcasts?item=fixture-0".equals(BackgroundPlaybackService.openRoute));
            JSONObject restored = main(() -> BackgroundPlaybackService.current.take("ci-first"));
            assertEquals("web", restored.getString("owner")); assertTrue(restored.getDouble("position") > 1);
            assertArrayEquals("cache bytes survive handoff and transports", original, Files.readAllBytes(f.toPath()));
            // Native range loop remains local, independent of WebView timers.
            JSONObject loop = state(f, "ci-loop").put("position", 2).put("rate", 1).put("loop", new JSONObject().put("start", 2).put("end", 3));
            main(() -> { BackgroundPlaybackService.current.mirror(loop); BackgroundPlaybackService.current.enter("ci-loop"); return null; });
            Thread.sleep(2500); assertTrue(snapshot().getDouble("position") >= 2); assertTrue(snapshot().getDouble("position") < 3.5);
            JSONObject newer = state(f, "ci-new");
            main(() -> { BackgroundPlaybackService.current.mirror(newer); BackgroundPlaybackService.current.stopSession("ci-loop"); return null; });
            assertEquals("ci-new", snapshot().getString("sessionId"));
            assertFalse(snapshot().has("endedSessionId"));
            long activeSequence = snapshot().getLong("sequence");
            controls.stop(); await(() -> snapshot().getString("sessionId").isEmpty());
            JSONObject terminal = snapshot();
            assertEquals("ci-new", terminal.getString("endedSessionId"));
            assertTrue(terminal.getLong("sequence") > activeSequence);
            assertTrue(terminal.getJSONArray("activityIntervals").length() > 0);
            main(() -> { BackgroundPlaybackService.current.stopSession(null); return null; });
            assertEquals("ci-new", snapshot().getString("endedSessionId"));
            assertEquals(terminal.getLong("sequence"), snapshot().getLong("sequence"));
            JSONObject afterStop = state(f, "ci-after-stop").put("endedSessionId", "ci-new");
            main(() -> { BackgroundPlaybackService.current.mirror(afterStop); BackgroundPlaybackService.current.stopSession("ci-new"); return null; });
            assertEquals("ci-after-stop", snapshot().getString("sessionId"));
            assertFalse(snapshot().has("endedSessionId"));
            assertArrayEquals(original, Files.readAllBytes(f.toPath()));
        } finally {
            main(() -> { if (BackgroundPlaybackService.current != null) BackgroundPlaybackService.current.stopSession(null); return null; });
            context.unbindService(connection);
            main(() -> { activity.finish(); return null; });
        }
    }
}
