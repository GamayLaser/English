package com.gamay.english;

import static org.junit.Assert.*;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Exercise the packaged Android WebView, not a web-only mock of native gating. */
@RunWith(AndroidJUnit4.class)
public class OfflineDownloadsUiTest {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final Context context = instrumentation.getTargetContext();

    private String js(MainActivity activity, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> value = new AtomicReference<>();
        instrumentation.runOnMainSync(() -> activity.getBridge().getWebView().evaluateJavascript(script, result -> { value.set(result); done.countDown(); }));
        assertTrue("WebView callback", done.await(10, TimeUnit.SECONDS));
        return value.get();
    }
    private void until(MainActivity activity, String condition) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 30000;
        while (android.os.SystemClock.elapsedRealtime() < deadline) {
            if ("true".equals(js(activity, condition))) return;
            Thread.sleep(100);
        }
        fail("UI condition timed out: " + condition + "\n" + js(activity, "document.body.innerText.slice(0,3000)"));
    }
    private void screenshot(String name) throws Exception {
        instrumentation.waitForIdleSync();
        Thread.sleep(1200); // Allow the WebView compositor to present the asserted React view.
        Bitmap bitmap = instrumentation.getUiAutomation().takeScreenshot();
        assertNotNull("Screenshot", bitmap);
        File directory = new File(context.getExternalFilesDir(null), "qa-downloads");
        assertTrue(directory.isDirectory() || directory.mkdirs());
        try (FileOutputStream output = new FileOutputStream(new File(directory, name + ".png"))) {
            assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output));
        } finally { bitmap.recycle(); }
    }
    private void tab(MainActivity activity, String title) throws Exception {
        assertEquals("true", js(activity, "(()=>{const b=[...document.querySelectorAll('[role=tablist][aria-label=\"离线下载视图\"] [role=tab]')].find(x=>x.textContent.trim().startsWith('" + title + "'));if(!b)return false;b.click();return true})()"));
        until(activity, "[...document.querySelectorAll('[role=tablist][aria-label=\"离线下载视图\"] [role=tab]')].some(x=>x.textContent.trim().startsWith('" + title + "')&&x.getAttribute('aria-selected')==='true')");
    }
    @Test public void selectionResetsWithSearchAndAllThreeViewsRender() throws Exception {
        Intent intent = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        MainActivity activity = (MainActivity) instrumentation.startActivitySync(intent);
        try {
            until(activity, "location.origin==='https://localhost'&&document.readyState==='complete'");
            js(activity, OfflineProfile.SEED);
            instrumentation.runOnMainSync(() -> activity.getBridge().getWebView().loadUrl("https://localhost/downloads"));
            until(activity, "document.querySelector('[role=tablist][aria-label=\"离线下载视图\"]')!==null");
            tab(activity, "添加下载");
            until(activity, "[...document.querySelectorAll('input[type=checkbox]')].filter(x=>!x.disabled).length>1");
            js(activity, "(()=>{if(document.documentElement.getAttribute('data-theme')!=='light')document.querySelector('button[aria-label=\"切换主题\"]').click();return true})()");
            until(activity, "document.documentElement.getAttribute('data-theme')==='light'");
            screenshot("01-add-light");
            assertEquals("true", js(activity, "(()=>{const rows=[...document.querySelectorAll('input[type=checkbox]')].filter(x=>!x.disabled);rows[rows.length-1].click();return true})()"));
            until(activity, "[...document.querySelectorAll('button')].some(x=>/^下载\\s*1\\s*项$/.test(x.textContent.trim())&&!x.disabled)");
            screenshot("02-selected-light");
            // React's controlled input must see a genuine input event. No download is started.
            assertEquals("true", js(activity, "(()=>{const e=document.querySelector('input[aria-label=\"搜索下载内容\"]');if(!e)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'ci-no-such-title-98524');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()"));
            until(activity, "![...document.querySelectorAll('button')].some(x=>/^下载\\s*[1-9]\\d*\\s*项$/.test(x.textContent.trim())&&!x.disabled)");
            screenshot("03-filter-clears-selection");
            js(activity, "(()=>{const e=document.querySelector('input[aria-label=\"搜索下载内容\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()");
            until(activity, "[...document.querySelectorAll('input[type=checkbox]')].filter(x=>!x.disabled).length>1");
            assertEquals("Selection must not reappear when the search is cleared", "true", js(activity, "![...document.querySelectorAll('button')].some(x=>/^下载\\s*[1-9]\\d*\\s*项$/.test(x.textContent.trim())&&!x.disabled)"));
            tab(activity, "下载中");
            screenshot("04-transfers-light");
            tab(activity, "已下载");
            screenshot("05-library-light");
            assertEquals("true", js(activity, "(()=>{const b=document.querySelector('button[aria-label=\"切换主题\"]');if(!b)return false;b.click();return true})()"));
            until(activity, "document.documentElement.getAttribute('data-theme')==='dark'");
            screenshot("06-library-dark");
            assertEquals("true", js(activity, "document.documentElement.scrollWidth<=window.innerWidth+1"));
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }
}
