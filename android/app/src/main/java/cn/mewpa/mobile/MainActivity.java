package cn.mewpa.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

public final class MainActivity extends Activity {
    private static final String ORIGIN = WebPolicy.ORIGIN;
    private static final String INDEX = WebPolicy.INDEX;
    private static final int IMPORT = 101, EXPORT = 102, CAMERA = 103;
    private PermissionRequest pendingCamera;
    private boolean cameraDialog;
    private static volatile WeakReference<MainActivity> active = new WeakReference<>(null);
    private WebView browser;
    private WebMessagePort channel;
    private ValueCallback<Uri[]> choose;
    private String exportId;
    private byte[] exportPayload;
    private ReceiptQueue queue;

    static void signalNotifications() {
        MainActivity instance = active.get();
        if (instance != null) {
            instance.runOnUiThread(() -> instance.send("{\"event\":\"ledger-notifications\"}"));
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        queue = ReceiptQueue.get(this);
        browser = new WebView(this);
        browser.setBackgroundColor(Color.rgb(245, 246, 240));
        browser.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            browser.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bounds = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(bounds.left, bounds.top, bounds.right, bounds.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(browser);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setBlockNetworkLoads(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " MewPAAndroid/1.1");
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false);
        WebView.setWebContentsDebuggingEnabled(false);
        browser.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (WebPolicy.isPage(url)) return false;
                if (request.isForMainFrame() && request.hasGesture() && WebPolicy.external(url)) {
                    try {
                        Intent open = new Intent(Intent.ACTION_VIEW, request.getUrl());
                        open.addCategory(Intent.CATEGORY_BROWSABLE);
                        startActivity(open);
                    } catch (RuntimeException ignored) { /* 没有可接收该链接的浏览器 */ }
                }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                return asset(request);
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (!WebPolicy.isPage(url) || !WebPolicy.isPage(v.getUrl()) || channel != null) return;
                WebMessagePort[] pair = v.createWebMessageChannel();
                channel = pair[0];
                channel.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort port, WebMessage msg) {
                        if (channel == port && WebPolicy.isPage(browser.getUrl())) receive(msg.getData());
                    }
                });
                v.postWebMessage(new WebMessage("mewpa-bridge", new WebMessagePort[]{pair[1]}),
                        Uri.parse(ORIGIN));
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                releaseCameraRequest();
                disconnect();
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (cameraDialog || !canUseCamera(request)) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    grantVideo(request);
                    return;
                }
                pendingCamera = request;
                cameraDialog = true;
                try {
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
                } catch (RuntimeException unavailable) {
                    cameraDialog = false;
                    releaseCameraRequest();
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingCamera == request) pendingCamera = null;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (!WebPolicy.isPage(view.getUrl()) || choose != null) return false;
                choose = result;
                String[] accepts = params.getAcceptTypes();
                boolean images = accepts != null && accepts.length == 1 && "image/*".equals(accepts[0]);
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(images ? "image/*" : "*/*")
                        .putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                try {
                    startActivityForResult(pick, IMPORT);
                } catch (RuntimeException unavailable) {
                    choose = null;
                    result.onReceiveValue(null);
                }
                return true;
            }
        });
        browser.loadUrl(INDEX);
    }

    private WebResourceResponse asset(WebResourceRequest request) {
        String url = request.getUrl().toString();
        if (WebPolicy.service(url, request.isForMainFrame())) return null;
        String path = WebPolicy.asset(url);
        if (path != null && "GET".equals(request.getMethod())) {
            String mime = path.endsWith(".html") ? "text/html"
                    : (path.endsWith(".js") || path.endsWith(".mjs")) ? "text/javascript"
                    : path.endsWith(".bin") ? "application/octet-stream"
                    : path.endsWith(".png") ? "image/png"
                    : path.endsWith(".svg") ? "image/svg+xml"
                    : path.endsWith(".css") ? "text/css"
                    : path.endsWith(".webp") ? "image/webp"
                    : path.endsWith(".jpg") ? "image/jpeg"
                    : path.endsWith(".ico") ? "image/x-icon"
                    : path.endsWith(".woff2") ? "font/woff2"
                    : path.endsWith(".woff") ? "font/woff"
                    : path.endsWith(".json") ? "application/json"
                    : path.endsWith(".webmanifest") ? "application/manifest+json" : "text/plain";
            try {
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-store");
                headers.put("X-Content-Type-Options", "nosniff");
                headers.put("Referrer-Policy", "no-referrer");
                headers.put("Content-Security-Policy", WebPolicy.CSP);
                return new WebResourceResponse(mime, (path.endsWith(".png") || path.endsWith(".bin")) ? null : "UTF-8",
                        200, "OK", headers, getAssets().open(path));
            } catch (IOException ignored) { /* 一律不回退到网络 */ }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void disconnect() {
        if (channel != null) channel.close();
        channel = null;
    }

    private boolean canUseCamera(PermissionRequest request) {
        return !isFinishing() && !isDestroyed() && request.getOrigin() != null
                && WebPolicy.allowCamera(browser.getUrl(), request.getOrigin().toString(), request.getResources());
    }

    private static void grantVideo(PermissionRequest request) {
        request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
    }

    private void releaseCameraRequest() {
        PermissionRequest request = pendingCamera;
        pendingCamera = null;
        if (request != null) request.deny();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != CAMERA) return;
        cameraDialog = false;
        PermissionRequest request = pendingCamera;
        pendingCamera = null;
        if (request == null) return;
        if (permissions.length == 1 && Manifest.permission.CAMERA.equals(permissions[0])
                && results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED
                && canUseCamera(request)) {
            grantVideo(request);
        } else {
            request.deny();
        }
    }

    private void send(String data) {
        if (!isDestroyed() && channel != null && WebPolicy.isPage(browser.getUrl())) {
            channel.postMessage(new WebMessage(data));
        }
    }

    private void reply(String id, Object value, String error) {
        try {
            String json = new JSONObject().put("id", id).put("ok", error == null)
                    .put("result", value).put("error", error).toString();
            runOnUiThread(() -> send(json));
        } catch (Exception ignored) { /* 请求失败时由页面提供重试 */ }
    }

    private void receive(String raw) {
        if (raw == null || raw.length() > 32 * 1024 * 1024) return;
        try {
            JSONObject call = new JSONObject(raw);
            String id = call.getString("id");
            if (!id.matches("[0-9]{1,12}")) return;
            String method = call.getString("method");
            JSONObject args = call.getJSONObject("args");
            if (method.equals("tap") && "0".equals(id)) {
                if (browser.hasWindowFocus() && WebPolicy.isPage(browser.getUrl())) {
                    browser.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                }
            } else if (method.equals("openSettings")) {
                boolean opened = openSettings();
                reply(id, opened, opened ? null : "请在系统设置中打开“通知使用权”");
            } else if (method.equals("setEnabled") && args.getBoolean("enabled")) {
                new AlertDialog.Builder(this)
                        .setTitle("授权mewPA访问支付通知？")
                        .setMessage("系统通知使用权覆盖设备通知。mewPA仅在本机筛选微信和支付宝发来的明确支付提醒，"
                                + "跳过聊天、验证码及其他应用，不上传。可能漏记，请定期导入官方账单。可在mewPA设置中随时停用。")
                        .setPositiveButton("同意并继续", (dialog, which) -> setEnabled(id, true))
                        .setNegativeButton("取消", (dialog, which) -> reply(id, null, "未开启采集"))
                        .setOnCancelListener(dialog -> reply(id, null, "未开启采集"))
                        .show();
            } else if (method.equals("setEnabled")) {
                setEnabled(id, false);
            } else if (method.equals("exportFile")) {
                beginExport(id, args);
            } else {
                ReceiptQueue.IO.execute(() -> handleQueue(id, method, args));
            }
        } catch (Exception ignored) { /* 不记录含账目或请求字段的异常正文 */ }
    }

    private void setEnabled(String id, boolean enable) {
        ReceiptQueue.IO.execute(() -> {
            try {
                queue.setEnabled(enable);
                JSONObject state = queue.status();
                if (enable && !state.getBoolean("authorized")) {
                    runOnUiThread(() -> { if (!isDestroyed()) openSettings(); });
                }
                reply(id, state, null);
            } catch (Exception ignored) {
                reply(id, null, "无法更新采集设置");
            }
        });
    }

    private boolean openSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private void handleQueue(String id, String method, JSONObject args) {
        try {
            switch (method) {
                case "status": reply(id, queue.status(), null); return;
                case "list": reply(id, queue.list(), null); return;
                case "ack": queue.acknowledge(args.getJSONArray("ids")); break;
                case "clear": queue.clear(); break;
                default: reply(id, null, "设备不支持该操作"); return;
            }
            reply(id, true, null);
        } catch (Exception ignored) {
            reply(id, null, "无法访问本机通知暂存区");
        }
    }

    private void beginExport(String id, JSONObject args) throws Exception {
        String type = args.getString("mime");
        String name = args.getString("filename");
        if (exportId != null || !(type.equals("application/json") || type.equals("text/csv"))
                || !name.matches("[\\p{L}\\p{N}_ .-]{1,124}\\.(?:csv|json)")) {
            reply(id, null, "请先完成上次导出");
            return;
        }
        exportId = id;
        exportPayload = args.getString("content").getBytes(StandardCharsets.UTF_8);
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType(type)
                    .putExtra(Intent.EXTRA_LOCAL_ONLY, true).putExtra(Intent.EXTRA_TITLE, name), EXPORT);
        } catch (RuntimeException ignored) {
            exportPayload = null;
            exportId = null;
            reply(id, null, "请检查系统文件管理器");
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        Uri uri = (result == RESULT_OK && data != null) ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (code == IMPORT && choose != null) {
            ValueCallback<Uri[]> callback = choose;
            choose = null;
            callback.onReceiveValue(uri == null ? null : new Uri[]{uri});
        } else if (code == EXPORT && exportId != null) {
            String id = exportId;
            byte[] payload = exportPayload;
            exportId = null;
            exportPayload = null;
            if (uri == null) {
                reply(id, null, "导出已取消");
                return;
            }
            final Uri destination = uri;
            ReceiptQueue.IO.execute(() -> {
                try (OutputStream stream = getContentResolver().openOutputStream(destination, "wt")) {
                    if (stream == null) throw new IOException();
                    stream.write(payload);
                    stream.flush();
                } catch (IOException | RuntimeException ignored) {
                    reply(id, null, "文件未保存，请重试");
                    return;
                }
                reply(id, true, null);
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (!WebPolicy.isPage(browser.getUrl())) {
            finish();
            return;
        }
        browser.evaluateJavascript("window.dispatchEvent(new Event('mew-back',{cancelable:true}))", value -> {
            if ("false".equals(value)) return;
            if (browser.canGoBack()) browser.goBack(); else finish();
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        active = new WeakReference<>(this);
        browser.onResume();
        signalNotifications();
    }

    @Override
    protected void onPause() {
        if (active.get() == this) active.clear();
        if (!cameraDialog && WebPolicy.isPage(browser.getUrl())) {
            browser.evaluateJavascript("window.dispatchEvent(new Event('mew-pause'))", null);
        }
        browser.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        releaseCameraRequest();
        if (choose != null) choose.onReceiveValue(null);
        choose = null;
        exportPayload = null;
        disconnect();
        browser.destroy();
        super.onDestroy();
    }
}
