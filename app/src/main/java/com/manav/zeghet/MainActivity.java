package com.manav.zeghet;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;

public class MainActivity extends Activity {
    private WebView web;
    private Bridge bridge;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        WebView.setWebContentsDebuggingEnabled(
                (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.bg));
        root.addView(web);
        setContentView(root);
        root.setOnApplyWindowInsetsListener((v, in) -> { // keep clear of the status bar, buttons and keyboard
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            return v.onApplyWindowInsets(in);
        });
        root.setBackgroundColor(getColor(R.color.bg));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setTextZoom((int) (100 * Math.min(1.4f, getResources().getConfiguration().fontScale)));
        web.setWebViewClient(new WebViewClient() { // only ever shows the app's own page
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
        });
        bridge = new Bridge(this);
        web.addJavascriptInterface(bridge, "Native");
        web.loadUrl("file:///android_asset/index.html");
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
    }

    void js(String code) { runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); }); }

    private void back() {
        web.evaluateJavascript("window.onBack ? window.onBack() : false", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }

    @Override public void onBackPressed() { back(); }

    void askNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
    }

    @Override protected void onActivityResult(int request, int result, android.content.Intent data) {
        super.onActivityResult(request, result, data);
        bridge.onFilePicked(request, result == RESULT_OK && data != null ? data.getData() : null);
    }

    @Override protected void onStop() { super.onStop(); bridge.stopRecorder(); bridge.cancelListening(); js("window.onHide && window.onHide()"); }

    @Override protected void onResume() { super.onResume(); js("window.onShow && window.onShow()"); }

    @Override protected void onDestroy() { bridge.close(); web.destroy(); web = null; super.onDestroy(); }
}
