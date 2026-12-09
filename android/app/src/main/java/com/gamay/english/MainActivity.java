package com.gamay.english;

import android.graphics.Rect;
import android.os.Bundle;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(BackgroundPlaybackPlugin.class);
        registerPlugin(ReaderSelectionPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { navigateBack(); }
        });
    }

    /** Page overlays first, then WebView history; leave the app only when nothing is left to go back to. */
    private void navigateBack() {
        WebView web = getBridge() == null ? null : getBridge().getWebView();
        if (web == null) { moveTaskToBack(true); return; }
        web.evaluateJavascript("typeof window.__cadenceBack==='function'&&window.__cadenceBack()===true", handled -> {
            if ("true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            // Backgrounding instead of finishing keeps the episode, reading position and playback alive.
            else moveTaskToBack(true);
        });
    }

    @Override
    public ActionMode onWindowStartingActionMode(ActionMode.Callback callback, int type) {
        if (type != ActionMode.TYPE_FLOATING || !ReaderSelectionPlugin.suppressMenu) return super.onWindowStartingActionMode(callback, type);
        // Declining the mode makes Chromium clear the selection, so the mode runs with an empty menu to keep the handles.
        return super.onWindowStartingActionMode(new ActionMode.Callback2() {
            @Override public boolean onCreateActionMode(ActionMode mode, Menu menu) {
                boolean created = callback.onCreateActionMode(mode, menu); menu.clear(); return created;
            }
            @Override public boolean onPrepareActionMode(ActionMode mode, Menu menu) {
                boolean changed = callback.onPrepareActionMode(mode, menu); menu.clear(); return changed;
            }
            @Override public boolean onActionItemClicked(ActionMode mode, MenuItem item) { return callback.onActionItemClicked(mode, item); }
            @Override public void onDestroyActionMode(ActionMode mode) { callback.onDestroyActionMode(mode); }
            @Override public void onGetContentRect(ActionMode mode, View view, Rect outRect) {
                if (callback instanceof ActionMode.Callback2) ((ActionMode.Callback2) callback).onGetContentRect(mode, view, outRect);
                else super.onGetContentRect(mode, view, outRect);
            }
        }, type);
    }
}
