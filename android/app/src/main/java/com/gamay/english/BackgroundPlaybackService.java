package com.gamay.english;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.*;
import androidx.media3.common.*;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.mp3.Mp3Extractor;
import org.json.*;
import java.io.File;
import java.lang.ref.WeakReference;

/** Mutable playback state is confined to the main looper and survives Activity reconstruction. */
public class BackgroundPlaybackService extends Service {
    static BackgroundPlaybackService current;
    static WeakReference<BackgroundPlaybackPlugin> bridge = new WeakReference<>(null);
    static String openRoute;
    static final String OPEN = "cadence.openPlayback";
    private static final String CHANNEL = "cadence.playback";
    private static final int NOTICE = 302;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private JSONObject state = idle();
    private ExoPlayer player;
    private MediaSession session;
    private boolean changing, foreground;
    private long sequence;
    private String pendingHandoff;
    private PowerManager.WakeLock wakeLock;
    private int ensureGeneration;
    private boolean webSilenced;
    private boolean loopRestarting;
    private long suppressLoopUntil;
    private boolean videoWanted;
    private java.lang.ref.WeakReference<androidx.media3.ui.PlayerView> videoView = new java.lang.ref.WeakReference<>(null);
    private final java.util.ArrayList<JSONObject> activityIntervals = new java.util.ArrayList<>();
    private JSONObject interval;
    private void checkpointActivity(boolean close) {
        long now = System.currentTimeMillis();
        if (interval != null) {
            long start = interval.optLong("occurredAt");
            put(interval, "endedAt", Math.max(start, Math.min(now, start + 60000)));
            if (close || now >= start + 60000) interval = null;
        }
        if (!close && interval == null && nativeOwner() && player != null && player.isPlaying() && item() != null) {
            interval = new JSONObject(); put(interval, "id", "native-" + java.util.UUID.randomUUID());
            put(interval, "progressKey", item().optString("progressKey")); put(interval, "occurredAt", now); put(interval, "endedAt", now);
            activityIntervals.add(interval);
            if (activityIntervals.size() > 512) activityIntervals.remove(0);
        }
    }
    void prepareHandoff(String id) { pendingHandoff = id; }
    void cancelHandoff() { pendingHandoff = null; }
    private Bitmap artwork;
    private String artworkKey = "";
    private final java.util.concurrent.ExecutorService artExecutor = java.util.concurrent.Executors.newSingleThreadExecutor();
    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { command("pause", 0); }
    };
    static JSONObject idle() {
        JSONObject s = new JSONObject();
        put(s, "sessionId", ""); put(s, "items", new JSONArray()); put(s, "index", -1);
        put(s, "position", 0); put(s, "duration", 0); put(s, "rate", 1);
        put(s, "playing", false); put(s, "owner", "web"); put(s, "sequence", 0); return s;
    }
    static void put(JSONObject target, String key, Object value) {
        try { target.put(key, value); } catch (JSONException e) { throw new IllegalArgumentException(key, e); }
    }
    private boolean nativeOwner() { return "native".equals(state.optString("owner")); }
    private boolean active() { return !state.optString("sessionId").isEmpty(); }
    private JSONObject item() { return state.optJSONArray("items").optJSONObject(state.optInt("index")); }
    @Override public void onCreate() {
        super.onCreate(); current = this;
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "音频播放", NotificationManager.IMPORTANCE_LOW));
        session = new MediaSession(this, "Cadence playback");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { command("play", 0); }
            @Override public void onPause() { command("pause", 0); }
            @Override public void onSkipToNext() { command("next", 0); }
            @Override public void onSkipToPrevious() { command("previous", 0); }
            @Override public void onSeekTo(long pos) { command("seek", pos / 1000d); }
            @Override public void onStop() { stopSession(null); }
            @Override public void onSetPlaybackSpeed(float speed) {
                if (nativeOwner() && player != null && PlaybackValidation.number(speed, .25, 4)) {
                    put(state, "rate", speed); player.setPlaybackSpeed(speed); publish();
                }
            }
        }, handler);
        androidx.core.content.ContextCompat.registerReceiver(this, noisy, new IntentFilter(android.media.AudioManager.ACTION_AUDIO_BECOMING_NOISY), androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED);
        handler.post(tick);
    }
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (nativeOwner() && player != null) {
                snapshotPlayer();
                applyLoop();
                publish();
            }
            handler.postDelayed(this, 250);
        }
    };
    @Override public IBinder onBind(Intent intent) { return new LocalBinder(); }
    class LocalBinder extends Binder { BackgroundPlaybackService service() { return BackgroundPlaybackService.this; } }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.hasExtra("action")) command(intent.getStringExtra("action"), 0);
        return START_NOT_STICKY;
    }
    private JSONObject validate(JSONObject input) throws Exception {
        JSONObject s = new JSONObject(input.toString());
        if (s.optString("sessionId").isEmpty() || s.optString("sessionId").length() > 200) throw new IllegalArgumentException("sessionId");
        JSONArray items = s.getJSONArray("items");
        if (items.length() == 0 || items.length() > 2000) throw new IllegalArgumentException("items");
        File root = new File(getFilesDir(), "offline-media");
        for (int i = 0; i < items.length(); i++) {
            JSONObject t = items.getJSONObject(i);
            if (t.optString("id").isEmpty() || t.optString("title").isEmpty() || t.optString("title").length() > 500
                || t.optString("subtitle").length() > 1000 || t.optString("progressKey").isEmpty() || t.optString("progressKey").length() > 500
                || !PlaybackValidation.route(t.optString("route")) || !PlaybackValidation.media(t.optString("uri"), root)
                || !PlaybackValidation.identity(t.optString("remoteUrl"))) throw new IllegalArgumentException("Invalid playback track");
            if (t.has("artworkUri") && !PlaybackValidation.media(t.optString("artworkUri"), root)) throw new IllegalArgumentException("artworkUri");
            if (t.has("duration") && !PlaybackValidation.number(t.getDouble("duration"), 0, 604800)) throw new IllegalArgumentException("track duration");
        }
        if (!PlaybackValidation.number(s.getDouble("index"), 0, items.length() - 1) || s.getDouble("index") != s.getInt("index")
            || !PlaybackValidation.number(s.getDouble("position"), 0, 604800) || !PlaybackValidation.number(s.optDouble("duration", 0), 0, 604800)
            || !PlaybackValidation.number(s.getDouble("rate"), .25, 4)) throw new IllegalArgumentException("Playback bounds");
        JSONObject loop = s.optJSONObject("loop");
        if (loop != null && (!PlaybackValidation.number(loop.getDouble("start"), 0, 604800)
            || !PlaybackValidation.number(loop.getDouble("end"), loop.getDouble("start") + .05, 604800)
            || (s.optDouble("duration", 0) > 0 && loop.getDouble("end") > s.getDouble("duration")))) throw new IllegalArgumentException("loop bounds");
        put(s, "owner", "web"); return s;
    }
    JSONObject mirror(JSONObject input) throws Exception {
        String sid = input.optString("sessionId");
        if (active() && state.optString("sessionId").equals(sid) && nativeOwner()) return patchNative(input);
        if (active() && state.optString("sessionId").equals(sid) && state.optString("sessionId").equals(pendingHandoff)) return snapshot();
        JSONObject next = validate(input); next.remove("endedSessionId"); releasePlayer(); state = next; publish(); return snapshot();
    }
    private JSONObject patchNative(JSONObject input) throws Exception {
        if (!input.optString("sessionId").equals(state.optString("sessionId"))) throw new IllegalArgumentException("sessionId");
        if (input.has("loop")) {
            JSONObject loop = input.optJSONObject("loop");
            if (loop == null) state.remove("loop");
            else {
                if (!PlaybackValidation.number(loop.getDouble("start"), 0, 604800)
                    || !PlaybackValidation.number(loop.getDouble("end"), loop.getDouble("start") + .05, 604800)) throw new IllegalArgumentException("loop bounds");
                put(state, "loop", loop);
            }
        }
        if (input.has("autoAdvance")) put(state, "autoAdvance", input.optBoolean("autoAdvance"));
        if (input.has("videoPresentation")) videoWanted = input.optBoolean("videoPresentation");
        boolean rateChanged = false;
        if (input.has("rate")) {
            double rate = input.getDouble("rate");
            if (!PlaybackValidation.number(rate, .25, 4)) throw new IllegalArgumentException("rate");
            if (Math.abs(rate - state.optDouble("rate", 1)) > 0.01) { put(state, "rate", rate); rateChanged = true; }
        }
        boolean intentChanged = false;
        if (input.has("playing") && input.optBoolean("playing") != state.optBoolean("playing")) {
            put(state, "playing", input.optBoolean("playing")); intentChanged = true;
        }
        if (player != null) {
            if (rateChanged) player.setPlaybackSpeed((float) state.optDouble("rate", 1));
            if (intentChanged) {
                if (state.optBoolean("playing")) { state.remove("error"); player.play(); }
                else player.pause();
            }
            // Echoed progress from the page must not seek; that aborts the HTTP read (ExoPlayer 2000) and stutters.
        }
        snapshotPlayer(); publish(); return snapshot();
    }
    void setVideoWanted(boolean wanted) { videoWanted = wanted; if (!wanted) clearVideoSurface(); }
    boolean videoWanted() { return videoWanted; }
    void attachVideoSurface(androidx.media3.ui.PlayerView view) {
        if (player == null || view == null) return;
        androidx.media3.ui.PlayerView previous = videoView.get();
        if (previous != null && previous != view) previous.setPlayer(null);
        videoView = new java.lang.ref.WeakReference<>(view);
        if (view.getPlayer() == player) return;
        view.setPlayer(player);
    }
    void clearVideoSurface() {
        androidx.media3.ui.PlayerView view = videoView.get();
        if (view != null) view.setPlayer(null);
        videoView = new java.lang.ref.WeakReference<>(null);
        if (player != null) player.clearVideoSurface();
    }
    JSONObject enter(String id) {
        if (!active() || !state.optString("sessionId").equals(id) || nativeOwner()) return snapshot();
        pendingHandoff = null;
        webSilenced = false;
        try {
            startService(new Intent(this, BackgroundPlaybackService.class));
            put(state, "owner", "native");
            DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setUserAgent("Cadence/Android")
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(20000)
                .setReadTimeoutMs(20000);
            DefaultDataSource.Factory sources = new DefaultDataSource.Factory(this, http);
            boolean video = currentIsVideo();
            // Keep already-heard audio so a backward sentence tap or a loop does not reopen the file.
            DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBackBuffer(video ? 20_000 : 20 * 60 * 1000, true)
                .build();
            DefaultExtractorsFactory extractors = new DefaultExtractorsFactory()
                .setConstantBitrateSeekingEnabled(true)
                .setMp3ExtractorFlags(Mp3Extractor.FLAG_ENABLE_INDEX_SEEKING);
            player = new ExoPlayer.Builder(this, new DefaultMediaSourceFactory(sources, extractors))
                .setLoadControl(loadControl)
                .build();
            final ExoPlayer ownedPlayer = player;
            player.setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(), true);
            // Network wake mode holds a Wi-Fi lock; screen-off streaming otherwise stalls in buffering.
            player.setHandleAudioBecomingNoisy(true); player.setWakeMode(C.WAKE_MODE_NETWORK);
            player.addListener(new Player.Listener() {
                @Override public void onEvents(Player p, Player.Events events) { if (player == ownedPlayer && !changing && nativeOwner()) { snapshotPlayer(); publish(); } }
                @Override public void onIsPlayingChanged(boolean playingNow) {
                    if (player != ownedPlayer || changing || !nativeOwner()) return;
                    if (playingNow && !webSilenced) {
                        webSilenced = true;
                        BackgroundPlaybackPlugin plugin = bridge.get();
                        if (plugin != null) plugin.silenceWebMedia();
                    }
                    snapshotPlayer(); publish();
                    if (!playingNow && state.optBoolean("playing") && player.getPlayerError() == null
                        && player.getPlaybackState() != Player.STATE_BUFFERING) scheduleEnsurePlaying();
                }
                @Override public void onPlaybackStateChanged(int status) {
                    if (player != ownedPlayer || changing || !nativeOwner()) return;
                    if (status == Player.STATE_READY && state.optBoolean("playing")) scheduleEnsurePlaying();
                    if (status != Player.STATE_ENDED) return;
                    if (state.optJSONObject("loop") != null) { loopRestarting = true; player.seekTo((long)(state.optJSONObject("loop").optDouble("start") * 1000)); player.play(); }
                    else if (state.optBoolean("autoAdvance", false) && state.optInt("index") + 1 < state.optJSONArray("items").length()) { put(state, "playing", true); move(1); }
                    else { put(state, "playing", false); publish(); }
                }
                @Override public void onPlayerError(PlaybackException error) { if (player != ownedPlayer) return; put(state, "error", "无法播放此媒体（" + error.errorCode + "）"); put(state, "playing", false); publish(); }
                @Override public void onVideoSizeChanged(androidx.media3.common.VideoSize videoSize) {
                    if (player != ownedPlayer || videoSize.width <= 0) return;
                    put(state, "videoWidth", videoSize.width); put(state, "videoHeight", videoSize.height); publish();
                }
            });
            loadCurrent(); snapshotPlayer(); updateCard(true); scheduleEnsurePlaying();
            BackgroundPlaybackPlugin plugin = bridge.get();
            if (plugin != null && videoWanted) plugin.attachVideoIfPresenting();
        } catch (Exception error) { releasePlayer(); put(state, "owner", "web"); state.remove("buffering"); put(state, "error", "无法启动后台播放"); put(state, "playing", false); }
        publish(); return snapshot();
    }
    private boolean currentIsVideo() {
        String uri = item() == null ? "" : item().optString("uri").toLowerCase(java.util.Locale.ROOT);
        int query = uri.indexOf('?');
        if (query >= 0) uri = uri.substring(0, query);
        return uri.endsWith(".mp4") || uri.endsWith(".m4v") || uri.endsWith(".webm") || uri.endsWith(".mov");
    }
    /** Seek back to the loop start once, then wait until playback is inside the sentence again. */
    private void applyLoop() {
        JSONObject loop = state.optJSONObject("loop");
        if (player == null || loop == null || !state.optBoolean("playing") || SystemClock.uptimeMillis() < suppressLoopUntil) {
            loopRestarting = false;
            return;
        }
        long start = (long) (loop.optDouble("start") * 1000);
        long end = (long) (loop.optDouble("end") * 1000);
        long pos = player.getCurrentPosition();
        if (loopRestarting) {
            if (pos + 120 < end && pos + 80 >= start) loopRestarting = false;
            return;
        }
        if (pos >= end - 30) {
            loopRestarting = true;
            player.seekTo(start);
        }
    }
    private void loadCurrent() {
        changing = true; boolean play = state.optBoolean("playing");
        JSONObject loop = state.optJSONObject("loop");
        if (loop != null && (state.optDouble("position") < loop.optDouble("start") || state.optDouble("position") >= loop.optDouble("end"))) put(state, "position", loop.optDouble("start"));
        player.setMediaItem(MediaItem.fromUri(item().optString("uri")), (long)(state.optDouble("position") * 1000));
        player.setPlaybackSpeed((float)state.optDouble("rate", 1)); player.prepare(); player.setPlayWhenReady(play); changing = false;
    }
    JSONObject take(String id) {
        if (active() && state.optString("sessionId").equals(id) && nativeOwner()) { snapshotPlayer(); releasePlayer(); put(state, "owner", "web"); state.remove("buffering"); publish(); }
        return snapshot();
    }
    private void snapshotPlayer() {
        if (player == null || changing) return;
        checkpointActivity(!player.isPlaying());
        put(state, "position", Math.max(0, player.getCurrentPosition()) / 1000d);
        if (player.getDuration() != C.TIME_UNSET) put(state, "duration", Math.max(0, player.getDuration()) / 1000d);
        // Transient focus loss suppresses playback while retaining playWhenReady for resumption.
        boolean intent = player.getPlayWhenReady() && player.getPlaybackSuppressionReason() == Player.PLAYBACK_SUPPRESSION_REASON_NONE
            && player.getPlaybackState() != Player.STATE_ENDED && player.getPlayerError() == null;
        put(state, "playing", intent);
        // "playing" is the play intent; only isPlaying() means audio is actually being rendered.
        put(state, "buffering", intent && !player.isPlaying());
    }
    JSONObject snapshot() {
        if (nativeOwner()) snapshotPlayer();
        put(state, "activityIntervals", new JSONArray(activityIntervals));
        try { return new JSONObject(state.toString()); } catch (Exception e) { throw new IllegalStateException(e); }
    }
    void command(String action, double position) {
        if (!active()) return;
        if ("stop".equals(action)) { stopSession(null); return; }
        if (!nativeOwner()) { sendCommand(action, position); return; }
        if (player == null) return;
        switch (action) {
            case "play": state.remove("error"); updateCard(true); player.play(); break;
            case "pause": player.pause(); break;
            case "next": move(1); break;
            case "previous": move(-1); break;
            case "seek":
                if (!PlaybackValidation.number(position, 0, 604800)) throw new IllegalArgumentException("position");
                double duration = state.optDouble("duration");
                // A text tap may leave the current sentence before the page sends the new loop.
                suppressLoopUntil = SystemClock.uptimeMillis() + 700;
                loopRestarting = false;
                player.seekTo((long)(Math.min(position, duration > 0 ? duration : position) * 1000)); break;
            default: throw new IllegalArgumentException("action");
        }
        snapshotPlayer(); publish();
    }
    private void move(int delta) {
        int next = state.optInt("index") + delta;
        if (next < 0 || next >= state.optJSONArray("items").length()) return;
        checkpointActivity(true);
        put(state, "index", next); put(state, "position", 0); put(state, "duration", item().optDouble("duration", 0));
        state.remove("loop"); state.remove("error"); loadCurrent(); publish();
    }
    private void sendCommand(String action, double position) {
        JSONObject event = new JSONObject(); put(event, "sessionId", state.optString("sessionId")); put(event, "action", action);
        if ("seek".equals(action)) put(event, "position", position);
        BackgroundPlaybackPlugin plugin = bridge.get(); if (plugin != null) plugin.emit("playbackCommand", event);
    }
    JSONObject stopSession(String id) {
        if (id != null && !id.equals(state.optString("sessionId"))) return snapshot();
        if (!active()) return snapshot();
        String endedSessionId = state.optString("sessionId");
        releasePlayer(); state = idle(); put(state, "endedSessionId", endedSessionId); publish(); stopSelf(); return snapshot();
    }
    private void scheduleEnsurePlaying() {
        if (!nativeOwner() || player == null || !state.optBoolean("playing") || player.isPlaying()) return;
        final int gen = ++ensureGeneration;
        handler.postDelayed(() -> {
            if (gen != ensureGeneration || !nativeOwner() || player == null || player.isPlaying()) return;
            if (!state.optBoolean("playing") || player.getPlayerError() != null || player.getPlaybackState() == Player.STATE_IDLE) return;
            player.play();
        }, 750);
    }
    private void syncWakeLock() {
        boolean need = nativeOwner() && state.optBoolean("playing");
        if (need) {
            if (wakeLock == null) {
                wakeLock = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Cadence:playback");
                wakeLock.setReferenceCounted(false);
            }
            if (!wakeLock.isHeld()) wakeLock.acquire(12 * 60 * 60 * 1000L);
        } else if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
    }
    private void releasePlayer() {
        checkpointActivity(true); ensureGeneration++; changing = true;
        if (player != null) { clearVideoSurface(); player.release(); player = null; }
        changing = false; pendingHandoff = null; videoWanted = false; syncWakeLock();
    }
    private void publish() {
        put(state, "sequence", ++sequence); syncWakeLock(); updateCard(false);
        BackgroundPlaybackPlugin plugin = bridge.get(); if (plugin != null) plugin.emit("playbackState", snapshot());
    }
    MediaSession.Token mediaToken() { return session.getSessionToken(); }
    private PendingIntent action(String action, int request) {
        return PendingIntent.getService(this, request, new Intent(this, BackgroundPlaybackService.class).putExtra("action", action), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private void updateCard(boolean forceForeground) {
        if (!active()) {
            session.setActive(false); getSystemService(NotificationManager.class).cancel(NOTICE);
            if (foreground) { stopForeground(STOP_FOREGROUND_REMOVE); foreground = false; } return;
        }
        JSONObject track = item(); if (track == null) return;
        Intent open = new Intent(this, MainActivity.class).setAction(OPEN).putExtra("route", track.optString("route"))
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 301, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        session.setSessionActivity(tap); session.setActive(true);
        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP | PlaybackState.ACTION_SET_PLAYBACK_SPEED;
        boolean audible = nativeOwner() && player != null && player.isPlaying();
        boolean buffering = nativeOwner() && state.optBoolean("buffering");
        // System UI extrapolates progress from STATE_PLAYING, so silence must never be reported as playing.
        int status = state.has("error") ? PlaybackState.STATE_ERROR : audible ? PlaybackState.STATE_PLAYING
            : buffering ? PlaybackState.STATE_BUFFERING : PlaybackState.STATE_PAUSED;
        session.setPlaybackState(new PlaybackState.Builder().setActions(actions).setState(status,
            (long)(state.optDouble("position") * 1000), audible ? (float)state.optDouble("rate", 1) : 0f).build());
        String art = track.optString("artworkUri");
        if (!art.equals(artworkKey)) { artworkKey = art; artwork = null; fetchArtwork(art); }
        MediaMetadata.Builder metadata = new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, track.optString("title"))
            .putString(MediaMetadata.METADATA_KEY_ARTIST, track.optString("subtitle")).putLong(MediaMetadata.METADATA_KEY_DURATION, (long)(state.optDouble("duration") * 1000));
        if (artwork != null) metadata.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, artwork);
        session.setMetadata(metadata.build()); boolean playing = state.optBoolean("playing");
        Notification.Builder b = new Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(track.optString("title")).setContentText(buffering ? "正在缓冲…" : track.optString("subtitle")).setContentIntent(tap)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(true).setOngoing(playing)
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, "上一项", action("previous", 1)).build())
            .addAction(new Notification.Action.Builder(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, playing ? "暂停" : "播放", action(playing ? "pause" : "play", 2)).build())
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, "下一项", action("next", 3)).build())
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        if (artwork != null) b.setLargeIcon(artwork);
        if (forceForeground || (nativeOwner() && playing)) { startForeground(NOTICE, b.build()); foreground = true; }
        else { if (foreground) { stopForeground(STOP_FOREGROUND_DETACH); foreground = false; } getSystemService(NotificationManager.class).notify(NOTICE, b.build()); }
    }
    private void fetchArtwork(String uri) {
        if (uri.isEmpty()) return;
        artExecutor.execute(() -> {
            Bitmap bitmap = null;
            try {
                BitmapFactory.Options options = new BitmapFactory.Options(); options.inSampleSize = 4;
                if (uri.startsWith("file:")) bitmap = BitmapFactory.decodeFile(new File(new java.net.URI(uri)).getPath(), options);
                else {
                    java.net.HttpURLConnection c = (java.net.HttpURLConnection)new java.net.URL(uri).openConnection();
                    c.setInstanceFollowRedirects(false); c.setConnectTimeout(5000); c.setReadTimeout(5000);
                    try (java.io.InputStream in = c.getInputStream(); java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
                        byte[] buffer = new byte[8192]; int n;
                        while ((n = in.read(buffer)) != -1 && out.size() <= 2 * 1024 * 1024) out.write(buffer, 0, n);
                        byte[] bytes = out.toByteArray(); if (bytes.length <= 2 * 1024 * 1024) bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
                    } finally { c.disconnect(); }
                }
            } catch (Exception ignored) { }
            final Bitmap result = bitmap;
            handler.post(() -> { if (uri.equals(artworkKey) && current == this) { artwork = result; updateCard(false); } });
        });
    }
    @Override public void onDestroy() {
        handler.removeCallbacksAndMessages(null); releasePlayer(); if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        session.release(); unregisterReceiver(noisy); artExecutor.shutdownNow();
        if (current == this) current = null; super.onDestroy();
    }
}
