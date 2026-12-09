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
    private String activeHandoff;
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
     * Native playback must not start until WebView media is actually paused; starting early leaves
     * ExoPlayer silent while play intent stays true (progress moves, no sound).
     */
    private void applySample(String id, String raw) {
        if (raw == null || "null".equals(raw) || "\"none\"".equals(raw)) return;
        String json = raw;
        if (json.length() >= 2 && json.charAt(0) == '"' && json.charAt(json.length() - 1) == '"')
            json = json.substring(1, json.length() - 1).replace("\\\"", "\"").replace("\\\\", "\\");
        try {
            JSONObject sample = new JSONObject(json);
            service.applyHandoffSample(id, sample.optDouble("position", -1), sample.optDouble("rate", 1));
        } catch (Exception ignored) { }
    }
    private void handOff(String id, java.util.function.Consumer<JSONObject> done) {
        main.post(() -> ready(() -> {
            JSONObject snap = service.snapshot();
            if (!id.equals(snap.optString("sessionId"))) { done.accept(snap); return; }
            if ("native".equals(snap.optString("owner"))) { done.accept(snap); return; }
            if (id.equals(activeHandoff)) { handoffWaiters.add(done); return; }
            activeHandoff = id;
            service.prepareHandoff(id);
            muteWeb(true);
            final boolean[] started = {false};
            final Runnable finish = () -> {
                if (started[0]) return;
                started[0] = true;
                activeHandoff = null;
                JSONObject state = service.enter(id);
                if (!"native".equals(state.optString("owner"))) muteWeb(false);
                done.accept(state);
                for (java.util.function.Consumer<JSONObject> waiter : new ArrayList<>(handoffWaiters)) waiter.accept(state);
                handoffWaiters.clear();
            };
            // Read the live element position, pause it, then wait so the WebView drops audio focus before ExoPlayer starts.
            double mirrored = snap.optDouble("position", 0);
            String script = "(function(){window.__cadenceActivityPaused=true;var list=[].slice.call(document.querySelectorAll('audio,video'));var best=null,delta=1e9,mirrored="
                + mirrored + ";for(var i=0;i<list.length;i++){var m=list[i];var d=Math.abs((m.currentTime||0)-mirrored);if((m.currentTime||0)>=0&&d<delta){best=m;delta=d;}try{m.pause()}catch(e){}}if(!best)return 'none';return JSON.stringify({position:best.currentTime,rate:best.playbackRate||1});})()";
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(script, raw -> { if (!started[0]) applySample(id, raw); });
            }
            // One short gap for the page to release audio focus, then this player runs uninterrupted.
            main.postDelayed(finish, 350);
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
            if (!call.getString("sessionId", "").equals(current.optString("sessionId")) || !"native".equals(current.optString("owner"))) { resolve(call, current); return; }
            getBridge().getWebView().evaluateJavascript(PAUSE_MEDIA, ignored -> {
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
        try { emit("appPaused", new JSONObject()); } catch (RuntimeException ignored) { }
        if (getBridge() != null && getBridge().getWebView() != null)
            getBridge().getWebView().evaluateJavascript("window.__cadenceActivityPaused=true", ignored -> {});
        try {
            ready(() -> {
                JSONObject state = service.snapshot();
                if (!"web".equals(state.optString("owner")) || state.optString("sessionId").isEmpty()) return;
                handOff(state.optString("sessionId"), next -> { if (!paused && "native".equals(next.optString("owner"))) emit("appResumed", next); });
            });
        } catch (RuntimeException ignored) { }
    }
    @Override protected void handleOnResume() {
        paused = false;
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
