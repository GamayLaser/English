package com.gamay.english;

import android.content.*;
import android.os.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

@CapacitorPlugin(name = "BackgroundPlayback")
public class BackgroundPlaybackPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayList<Runnable> waiting = new ArrayList<>();
    private BackgroundPlaybackService service;
    private boolean bound, paused;
    private int lifecycleGeneration;
    private String activeHandoff;
    private Runnable cancelPendingHandoff;
    private final ArrayList<java.util.function.Consumer<JSONObject>> handoffWaiters = new ArrayList<>();
    private boolean muteWeb(boolean mute) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO)) return false;
        WebViewCompat.setAudioMuted(getBridge().getWebView(), mute); return true;
    }
    private static final String PAUSE_MEDIA = "document.querySelectorAll('audio,video').forEach(function(m){m.pause()})";
    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            service = ((BackgroundPlaybackService.LocalBinder) binder).service();
            for (Runnable run : new ArrayList<>(waiting)) run.run(); waiting.clear();
        }
        @Override public void onServiceDisconnected(ComponentName name) { service = null; bound = false; }
    };
    @Override public void load() {
        BackgroundPlaybackService.bridge = new WeakReference<>(this);
        captureOpen(getActivity().getIntent());
    }
    private void ready(Runnable run) {
        if (service != null) { run.run(); return; }
        waiting.add(run);
        if (!bound) bound = getContext().bindService(new Intent(getContext(), BackgroundPlaybackService.class), connection, Context.BIND_AUTO_CREATE);
        if (!bound) { waiting.clear(); throw new IllegalStateException("Playback service unavailable"); }
    }
    interface Work { JSONObject run() throws Exception; }
    private void invoke(PluginCall call, Work work) {
        main.post(() -> {
            try { ready(() -> { try { call.resolve(JSObject.fromJSONObject(work.run())); } catch (Exception e) { call.reject(e.getMessage()); } }); }
            catch (Exception e) { call.reject(e.getMessage()); }
        });
    }
    void emit(String event, JSONObject data) {
        try { notifyListeners(event, JSObject.fromJSONObject(data)); } catch (org.json.JSONException e) { throw new IllegalStateException(e); }
    }
    @PluginMethod public void setState(PluginCall call) {
        invoke(call, () -> { JSONObject state = service.mirror(call.getData()); if ("web".equals(state.optString("owner"))) muteWeb(false); return state; });
    }
    /**
     * First background handoff must pause every web player (including detached novel Audio), wait for
     * that pause to stick, give Chromium a beat to drop audio focus, then start ExoPlayer while the
     * WebView stays muted for the whole native ownership period. Starting ExoPlayer before the web
     * player releases focus produces a few seconds of sound followed by a silent but advancing player.
     */
    private boolean applySample(String id, String raw) {
        try {
            Object value = new org.json.JSONTokener(raw).nextValue();
            if (value instanceof String) value = new org.json.JSONTokener((String)value).nextValue();
            if (!(value instanceof JSONObject)) return false;
            JSONObject sample = (JSONObject)value;
            if (!id.equals(sample.optString("sessionId")) || !sample.optBoolean("paused")) return false;
            service.applyHandoffSample(id, sample.optDouble("position", -1), sample.optDouble("rate", 1));
            return true;
        } catch (Exception ignored) { return false; }
    }
    private String pauseScript(String id, double fallbackPosition) {
        return "(function(){var id=" + JSONObject.quote(id)
            + ";var sample=window.__cadencePauseForNative?window.__cadencePauseForNative(id):null;"
            + "var list=[].slice.call(document.querySelectorAll('audio,video'));var best=null;"
            + "for(var i=0;i<list.length;i++){var m=list[i];if(!best||!m.paused)best=m;try{m.pause()}catch(e){}}"
            + "if(!sample)sample={sessionId:id,position:best?best.currentTime:"
            + fallbackPosition + ",rate:best?best.playbackRate:1,paused:true};"
            + "sample.paused=!!sample.paused&&list.every(function(m){return m.paused});"
            + "return sample;})()";
    }
    private void handOff(String id, java.util.function.Consumer<JSONObject> done) {
        main.post(() -> ready(() -> {
            JSONObject snap = service.snapshot();
            if (!id.equals(snap.optString("sessionId")) || "native".equals(snap.optString("owner"))) { done.accept(snap); return; }
            if (id.equals(activeHandoff)) { handoffWaiters.add(done); return; }
            if (cancelPendingHandoff != null) cancelPendingHandoff.run();
            activeHandoff = id;
            service.prepareHandoff(id);
            muteWeb(true);
            final boolean[] finished = {false};
            final boolean background = paused;
            final int[] pauseAttempts = {0};
            java.util.function.Consumer<JSONObject> complete = state -> {
                if (finished[0]) return;
                finished[0] = true; activeHandoff = null; cancelPendingHandoff = null;
                done.accept(state);
                ArrayList<java.util.function.Consumer<JSONObject>> callbacks = new ArrayList<>(handoffWaiters);
                handoffWaiters.clear();
                for (java.util.function.Consumer<JSONObject> callback : callbacks) callback.accept(state);
            };
            cancelPendingHandoff = () -> {
                if (finished[0]) return;
                service.cancelHandoff(); muteWeb(false); complete.accept(service.snapshot());
            };
            Runnable fail = () -> {
                if (finished[0] || service == null) return;
                service.cancelHandoff(); muteWeb(false);
                JSONObject failure = service.snapshot();
                BackgroundPlaybackService.put(failure,"error","后台交接未完成，请返回页面后重试播放");
                emit("playbackState",failure); complete.accept(failure);
            };
            final Runnable[] requestPause = new Runnable[1];
            requestPause[0] = () -> {
                if (finished[0] || service == null || getBridge() == null || getBridge().getWebView() == null) return;
                getBridge().getWebView().evaluateJavascript(pauseScript(id, snap.optDouble("position", 0)), raw -> {
                    if (finished[0] || service == null) return;
                    if (!id.equals(service.snapshot().optString("sessionId")) || (background && !paused)) { cancelPendingHandoff.run(); return; }
                    if (!applySample(id, raw)) {
                        if (pauseAttempts[0]++ < 2) { main.postDelayed(requestPause[0], 120); return; }
                        fail.run();
                        return;
                    }
                    // Pause acknowledgement is not the same as audio-focus release. Keep the WebView
                    // muted for native ownership, and wait briefly so Chromium can drop focus first.
                    main.postDelayed(() -> {
                        if (finished[0] || service == null) return;
                        if (!id.equals(service.snapshot().optString("sessionId")) || (background && !paused)) { cancelPendingHandoff.run(); return; }
                        JSONObject state = service.enter(id);
                        // Stay muted while native owns audio; unmute only when ownership returns to web.
                        if (!"native".equals(state.optString("owner"))) muteWeb(false);
                        complete.accept(state);
                    }, 180);
                });
            };
            requestPause[0].run();
            main.postDelayed(fail, 2500);
        }));
    }
    @PluginMethod public void enterBackground(PluginCall call) {
        main.post(() -> ready(() -> {
            String id = call.getString("sessionId", "");
            JSONObject current = service.snapshot();
            if (!id.equals(current.optString("sessionId")) || "native".equals(current.optString("owner"))) { resolve(call, current); return; }
            handOff(id, state -> resolve(call, state));
        }));
    }
    @PluginMethod public void takeForeground(PluginCall call) {
        main.post(() -> ready(() -> {
            JSONObject current = service.snapshot();
            if (paused || !call.getString("sessionId", "").equals(current.optString("sessionId")) || !"native".equals(current.optString("owner"))) { resolve(call, current); return; }
            getBridge().getWebView().evaluateJavascript(PAUSE_MEDIA, ignored -> {
            if (paused) { resolve(call, service.snapshot()); return; }
            JSONObject state = service.take(call.getString("sessionId", ""));
            if ("web".equals(state.optString("owner"))) muteWeb(false);
            resolve(call, state);
            });
        }));
    }
    private void resolve(PluginCall call, JSONObject state) { try { call.resolve(JSObject.fromJSONObject(state)); } catch (Exception e) { call.reject(e.getMessage()); } }
    @PluginMethod public void getState(PluginCall call) { invoke(call, () -> service.snapshot()); }
    @PluginMethod public void stop(PluginCall call) {
        invoke(call, () -> {
            JSONObject state = service.stopSession(call.getString("sessionId"));
            if (state.optString("sessionId").isEmpty()) getBridge().getWebView().evaluateJavascript(PAUSE_MEDIA, ignored -> {
                if (service != null && service.snapshot().optString("sessionId").isEmpty()) muteWeb(false);
            });
            return state;
        });
    }
    @PluginMethod public void command(PluginCall call) {
        invoke(call, () -> {
            String action = call.getString("action", "");
            if (!java.util.Arrays.asList("play", "pause", "previous", "next", "seek", "stop").contains(action)) throw new IllegalArgumentException("action");
            double position = call.getDouble("position", 0d);
            if ("seek".equals(action) && !PlaybackValidation.number(position, 0, 604800)) throw new IllegalArgumentException("position");
            service.command(action, position); return service.snapshot();
        });
    }
    @PluginMethod public void consumeOpenRequest(PluginCall call) {
        main.post(() -> {
            JSObject result = new JSObject();
            if (BackgroundPlaybackService.openRoute != null) result.put("route", BackgroundPlaybackService.openRoute);
            BackgroundPlaybackService.openRoute = null; call.resolve(result);
        });
    }
    private void captureOpen(Intent intent) {
        if (intent == null || !BackgroundPlaybackService.OPEN.equals(intent.getAction())) return;
        String route = intent.getStringExtra("route");
        if (PlaybackValidation.route(route)) {
            BackgroundPlaybackService.openRoute = route;
            JSObject event = new JSObject(); event.put("route", route); notifyListeners("openPlayback", event, true);
        }
        intent.removeExtra("route");
    }
    @Override protected void handleOnNewIntent(Intent intent) { captureOpen(intent); }
    @Override protected void handleOnPause() {
        paused = true;
        final int lifecycle = ++lifecycleGeneration;
        try { emit("appPaused", new JSONObject()); } catch (RuntimeException ignored) { }
        if (getBridge() != null && getBridge().getWebView() != null)
            getBridge().getWebView().evaluateJavascript("window.__cadenceActivityPaused=true", ignored -> {});
        try {
            ready(() -> {
                if (!paused || lifecycle != lifecycleGeneration) return;
                JSONObject state = service.snapshot();
                if (!"web".equals(state.optString("owner")) || state.optString("sessionId").isEmpty()) return;
                handOff(state.optString("sessionId"), next -> { if (!paused && "native".equals(next.optString("owner"))) emit("appResumed", next); });
            });
        } catch (RuntimeException ignored) { }
    }
    @Override protected void handleOnResume() {
        paused = false;
        ++lifecycleGeneration;
        if (cancelPendingHandoff != null) cancelPendingHandoff.run();
        JSONObject state = service == null ? new JSONObject() : service.snapshot();
        if (service == null || !"native".equals(state.optString("owner"))) muteWeb(false);
        Runnable resume = () -> emit("appResumed", state);
        if (getBridge() != null && getBridge().getWebView() != null)
            getBridge().getWebView().evaluateJavascript("window.__cadenceActivityPaused=false", ignored -> resume.run());
        else resume.run();
    }
    @Override protected void handleOnDestroy() {
        if (BackgroundPlaybackService.bridge.get() == this) BackgroundPlaybackService.bridge.clear();
        if (bound) { getContext().unbindService(connection); bound = false; }
        service = null; waiting.clear();
    }
}
