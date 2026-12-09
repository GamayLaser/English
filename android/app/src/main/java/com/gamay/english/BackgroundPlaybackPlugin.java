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
    private void handOff(String id, java.util.function.Consumer<JSONObject> done) {
        main.post(() -> ready(() -> {
            JSONObject snap = service.snapshot();
            if (!id.equals(snap.optString("sessionId"))) { done.accept(snap); return; }
            if ("native".equals(snap.optString("owner"))) { done.accept(snap); return; }
            if (id.equals(activeHandoff)) { main.postDelayed(() -> handOff(id, done), 80); return; }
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
            };
            final int[] attempts = {0};
            final Runnable verifyPaused = new Runnable() {
                @Override public void run() {
                    if (started[0]) return;
                    getBridge().getWebView().evaluateJavascript(
                        "(function(){var m=[].slice.call(document.querySelectorAll('audio,video'));for(var i=0;i<m.length;i++){try{if(!m[i].paused)m[i].pause();}catch(e){}}return m.length===0||m.every(function(x){return x.paused});})()",
                        result -> {
                            if ("true".equals(result)) finish.run();
                            else if (++attempts[0] >= 40) finish.run();
                            else main.postDelayed(this, 50);
                        });
                }
            };
            verifyPaused.run();
            main.postDelayed(() -> { if (!started[0]) finish.run(); }, 2500);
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
        if (service == null) return;
        JSONObject state = service.snapshot();
        if (!"web".equals(state.optString("owner")) || state.optString("sessionId").isEmpty()) return;
        // Mirrored logical play intent is preserved: WebView auto-pause must not erase it.
        handOff(state.optString("sessionId"), next -> { if (!paused && "native".equals(next.optString("owner"))) emit("appResumed", next); });
    }
    @Override protected void handleOnResume() {
        paused = false;
        if (service == null) return;
        JSONObject state = service.snapshot();
        if (!"native".equals(state.optString("owner"))) { muteWeb(false); return; }
        // A pause/resume without a visibility change (dialogs, multi-window) gives the page no other cue to reclaim playback.
        emit("appResumed", state);
    }
    @Override protected void handleOnDestroy() {
        if (BackgroundPlaybackService.bridge.get() == this) BackgroundPlaybackService.bridge.clear();
        if (bound) { getContext().unbindService(connection); bound = false; }
        service = null; waiting.clear();
    }
}
