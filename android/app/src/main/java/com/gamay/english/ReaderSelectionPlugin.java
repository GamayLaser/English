package com.gamay.english;

import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The page reports, on touch start, whether the upcoming long-press selection is learning text. */
@CapacitorPlugin(name = "ReaderSelection")
public class ReaderSelectionPlugin extends Plugin {
    static volatile boolean suppressMenu;

    @PluginMethod public void setMenuSuppressed(PluginCall call) {
        suppressMenu = Boolean.TRUE.equals(call.getBoolean("suppressed", false));
        call.resolve();
    }
}
