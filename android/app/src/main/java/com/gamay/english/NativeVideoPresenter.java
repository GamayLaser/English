package com.gamay.english;

import android.graphics.Rect;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.media3.ui.PlayerView;
import android.app.Activity;

/** Full-screen WebView with a positioned ExoPlayer surface for show video mode. */
public class NativeVideoPresenter {
    private final Activity activity;
    private FrameLayout host;
    private PlayerView playerView;

    NativeVideoPresenter(Activity activity) {
        this.activity = activity;
    }

    private void ensure() {
        if (host != null) return;
        ViewGroup root = activity.findViewById(android.R.id.content);
        host = new FrameLayout(activity);
        playerView = new PlayerView(activity);
        playerView.setUseController(false);
        playerView.setKeepContentOnPlayerReset(true);
        host.addView(playerView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        host.setVisibility(android.view.View.GONE);
        root.addView(host, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    PlayerView view() {
        ensure();
        return playerView;
    }

    private Rect shown;
    void present(Rect bounds) {
        ensure();
        if (shown != null && shown.equals(bounds) && host.getVisibility() == android.view.View.VISIBLE) return;
        shown = new Rect(bounds);
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) host.getLayoutParams();
        lp.width = bounds.width();
        lp.height = bounds.height();
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.setMargins(bounds.left, bounds.top, 0, 0);
        host.setLayoutParams(lp);
        host.setVisibility(android.view.View.VISIBLE);
        host.bringToFront();
    }

    void dismiss() {
        shown = null;
        if (host != null) host.setVisibility(android.view.View.GONE);
        BackgroundPlaybackService service = BackgroundPlaybackService.current;
        if (service != null) service.clearVideoSurface();
    }
}