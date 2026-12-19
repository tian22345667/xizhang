package com.xizhang.ledger;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + APP_HOST + "/index.html";
    private static final int REQ_FILE_CHOOSER = 4201;
    public static final String EXTRA_ACCESS_PAYMENT = "xizhang_access_payment";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private String pendingShare = "";
    private File shareDir;
    private int shareSeq = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        shareDir = new File(getCacheDir(), "share");
        if (!shareDir.exists()) shareDir.mkdirs();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFFF3F6F5);
        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        Window w = getWindow();
        w.setStatusBarColor(0xFFF3F6F5);
        w.setNavigationBarColor(0xFFFFFFFF);
        if (Build.VERSION.SDK_INT >= 27) {
            w.getDecorView().setSystemUiVisibility(
                    w.getDecorView().getSystemUiVisibility()
                            | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                            | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        } else if (Build.VERSION.SDK_INT >= 23) {
            w.getDecorView().setSystemUiVisibility(
                    w.getDecorView().getSystemUiVisibility() | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        }

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " XiZhangApp/2.0");
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(false);
        if (Build.VERSION.SDK_INT >= 33) {
            try { s.setAlgorithmicDarkeningAllowed(false); } catch (Exception ignored) {}
        }
        webView.setBackgroundColor(0xFFF3F6F5);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.addJavascriptInterface(new Bridge(), "XiZhang");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && APP_HOST.equals(uri.getHost())) {
                    return serveAppUri(uri);
                }
                return super.shouldInterceptRequest(view, request);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType("image/*");
                    pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(Intent.createChooser(pick, "选择支付截图"), REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    filePathCallback = null;
                    try {
                        Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                        fallback.addCategory(Intent.CATEGORY_OPENABLE);
                        fallback.setType("image/*");
                        fallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                        startActivityForResult(Intent.createChooser(fallback, "选择支付截图"), REQ_FILE_CHOOSER);
                    } catch (Exception e2) {
                        filePathCallback = null;
                        return false;
                    }
                }
                return true;
            }
        });

        handleShareIntent(getIntent());
        webView.loadUrl(START_URL);

        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                        != PackageManager.PERMISSION_GRANTED) {
            try {
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 4301);
            } catch (Exception ignored) {
            }
        }
    }

    private void startGuardService() {
        try {
            Intent i = new Intent(this, LedgerGuardService.class);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(i);
            else startService(i);
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        try {
            boolean autoAccess = getSharedPreferences("xizhang_prefs", MODE_PRIVATE)
                    .getBoolean("autoAccess", true);
            if (autoAccess && LedgerAccessibilityService.isServiceConnected()) {
                startGuardService();
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        boolean had = pendingShare != null && !pendingShare.isEmpty();
        handleShareIntent(intent);
        if (!had && pendingShare != null && !pendingShare.isEmpty() && webView != null) {
            webView.evaluateJavascript(
                    "window.onSharedContent && window.onSharedContent();", null);
        }
        if (intent != null && intent.getBooleanExtra(EXTRA_ACCESS_PAYMENT, false) && webView != null) {
            webView.evaluateJavascript(
                    "window.onAccessibilityPayment && window.onAccessibilityPayment();", null);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    ArrayList<Uri> list = new ArrayList<>();
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null) list.add(u);
                    }
                    if (!list.isEmpty()) results = list.toArray(new Uri[0]);
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
    }

    private void finishFromBack() {
        MainActivity.super.onBackPressed();
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            finishFromBack();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{return !!(window.onAndroidBack && window.onAndroidBack());}catch(e){return false;}})()",
                value -> {
                    if (!"true".equals(value)) {
                        finishFromBack();
                    }
                });
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return;
        }
        try {
            JSONObject payload = new JSONObject();
            JSONArray images = new JSONArray();
            ArrayList<Uri> uris = new ArrayList<>();
            if (Intent.ACTION_SEND.equals(action)) {
                Uri single = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (single != null) uris.add(single);
            } else {
                ArrayList<Uri> multi = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (multi != null) uris.addAll(multi);
            }
            int idx = 0;
            for (Uri u : uris) {
                if (idx >= 5) break;
                String name = copyShareUri(u, idx++);
                if (name != null) images.put("https://" + APP_HOST + "/share/" + name);
            }
            if (images.length() > 0) {
                payload.put("images", images);
            } else {
                CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                if (text != null && text.toString().trim().length() > 0) {
                    payload.put("text", text.toString());
                }
            }
            if (payload.length() > 0) {
                pendingShare = payload.toString();
            }
        } catch (Exception e) {
            pendingShare = "";
        }
    }

    private String copyShareUri(Uri uri, int idx) {
        String mime = getContentResolver().getType(uri);
        String ext = (mime != null && mime.contains("png")) ? "png"
                : (mime != null && mime.contains("webp")) ? "webp" : "jpg";
        String name = "share_" + System.currentTimeMillis() + "_" + (shareSeq++) + "_" + idx + "." + ext;
        File out = new File(shareDir, name);
        try (InputStream in = getContentResolver().openInputStream(uri);
             OutputStream os = new FileOutputStream(out)) {
            if (in == null) return null;
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            return name;
        } catch (Exception e) {
            return null;
        }
    }

    private static String pathOnly(String path) {
        if (path == null || path.isEmpty()) return "/index.html";
        return path;
    }

    private WebResourceResponse serveAppUri(Uri uri) {
        String path = pathOnly(uri.getPath());
        try {
            if (path.startsWith("/share/")) {
                String name = new File(path).getName();
                File f = new File(shareDir, name);
                if (!f.exists()) return notFound();
                return new WebResourceResponse(mimeFor(name), null, 200, "OK", null,
                        new FileInputStream(f));
            }
            String assetPath = "web" + path;
            InputStream in;
            try {
                in = getAssets().open(assetPath);
            } catch (IOException e) {
                if (!path.contains(".")) {
                    in = getAssets().open("web/index.html");
                } else {
                    return notFound();
                }
            }
            String mime = mimeFor(path);
            String encoding = isTextMime(mime) ? "utf-8" : null;
            return new WebResourceResponse(mime, encoding, 200, "OK", null, in);
        } catch (Exception e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null,
                new ByteArrayInputStream("Not Found".getBytes(StandardCharsets.UTF_8)));
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json")
                || mime.equals("image/svg+xml");
    }

    private static String mimeFor(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".gz")) return "application/gzip";
        return "application/octet-stream";
    }

    private String runOnUiSync(Callable<String> task) {
        FutureTask<String> ft = new FutureTask<>(task);
        runOnUiThread(ft);
        try {
            return ft.get(2, TimeUnit.SECONDS);
        } catch (Exception e) {
            return "";
        }
    }

    private boolean isNotificationAccessGranted() {
        try {
            String enabled = Settings.Secure.getString(getContentResolver(),
                    "enabled_notification_listeners");
            if (enabled == null || enabled.isEmpty()) return false;
            ComponentName mine = new ComponentName(this, LedgerNotificationService.class);
            String[] parts = enabled.split(":");
            for (String part : parts) {
                ComponentName cn = ComponentName.unflattenFromString(part);
                if (cn != null && mine.getPackageName().equals(cn.getPackageName())
                        && mine.getClassName().equals(cn.getClassName())) return true;
            }
        } catch (Exception e) { return false; }
        return false;
    }

    private boolean isAccessibilityGranted() {
        try {
            String enabled = Settings.Secure.getString(getContentResolver(),
                    "enabled_accessibility_services");
            if (enabled == null || enabled.isEmpty()) return false;
            ComponentName mine = new ComponentName(this,
                    com.google.android.accessibility.selecttospeak.SelectToSpeakService.class);
            String[] parts = enabled.split(":");
            for (String part : parts) {
                ComponentName cn = ComponentName.unflattenFromString(part);
                if (cn != null && mine.getPackageName().equals(cn.getPackageName())
                        && mine.getClassName().equals(cn.getClassName())) return true;
            }
        } catch (Exception e) { return false; }
        return false;
    }

    private class Bridge {
        @JavascriptInterface
        public String hasAccessibilityAccess() {
            return isAccessibilityGranted() ? "true" : "false";
        }

        @JavascriptInterface
        public String isAccessibilityConnected() {
            return LedgerAccessibilityService.isServiceConnected() ? "true" : "false";
        }

        @JavascriptInterface
        public String getAccessLog() {
            return LedgerAccessibilityService.getLogText();
        }

        @JavascriptInterface
        public void clearAccessLog() {
            LedgerAccessibilityService.clearLog();
        }

        @JavascriptInterface
        public void openAppDetails() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
                    } catch (Exception e2) {
                    }
                }
            });
        }

        @JavascriptInterface
        public void setAutoAccess(boolean enabled) {
            try {
                getSharedPreferences("xizhang_prefs", MODE_PRIVATE).edit()
                        .putBoolean("autoAccess", enabled).commit();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void openAccessibilitySettings() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                    startActivity(i);
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(Settings.ACTION_SETTINGS));
                    } catch (Exception e2) {}
                }
            });
        }

        @JavascriptInterface
        public String consumeAccessibility() {
            try {
                SharedPreferences sp = getSharedPreferences("xizhang_access", MODE_PRIVATE);
                String p = sp.getString("pending", "");
                sp.edit().remove("pending").commit();
                return p == null ? "" : p;
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface
        public String hasNotificationAccess() {
            return isNotificationAccessGranted() ? "true" : "false";
        }

        @JavascriptInterface
        public void openNotificationAccess() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
                    startActivity(i);
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(Settings.ACTION_SETTINGS));
                    } catch (Exception e2) {}
                }
            });
        }

        @JavascriptInterface
        public String pullNotifications() {
            synchronized (LedgerNotificationService.QUEUE_LOCK) {
                try {
                    SharedPreferences sp = getSharedPreferences("xizhang_notify", MODE_PRIVATE);
                    String q = sp.getString("queue", "[]");
                    sp.edit().remove("queue").commit();
                    return q == null ? "[]" : q;
                } catch (Exception e) { return "[]"; }
            }
        }

        @JavascriptInterface
        public String getPendingShare() {
            String out = pendingShare == null ? "" : pendingShare;
            pendingShare = "";
            return out;
        }

        @JavascriptInterface
        public String readClipboard() {
            return runOnUiSync(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm == null || !cm.hasPrimaryClip()) return "";
                    ClipData clip = cm.getPrimaryClip();
                    if (clip == null || clip.getItemCount() == 0) return "";
                    CharSequence cs = clip.getItemAt(0).coerceToText(MainActivity.this);
                    return cs == null ? "" : cs.toString();
                } catch (Exception e) {
                    return "";
                }
            });
        }

        @JavascriptInterface
        public String saveFile(String name, String mime, String content) {
            String safeName = name == null ? ("汐账-" + System.currentTimeMillis() + ".txt") : name;
            safeName = safeName.replace('/', '_').replace('\\', '_');
            String safeMime = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    cv.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    cv.put(MediaStore.Downloads.RELATIVE_PATH,
                            android.os.Environment.DIRECTORY_DOWNLOADS + "/汐账");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) return "导出没成功，再试一次";
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                        if (os == null) return "导出没成功，再试一次";
                        os.write((content == null ? "" : content).getBytes(StandardCharsets.UTF_8));
                        os.flush();
                    }
                    return "已导出到「下载/汐账」：" + safeName;
                } else {
                    File dir = getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) dir = getFilesDir();
                    File out = new File(dir, safeName);
                    try (FileOutputStream os = new FileOutputStream(out)) {
                        os.write((content == null ? "" : content).getBytes(StandardCharsets.UTF_8));
                    }
                    return "已导出：" + out.getAbsolutePath();
                }
            } catch (Exception e) {
                return "导出没成功，再试一次";
            }
        }
    }
}
