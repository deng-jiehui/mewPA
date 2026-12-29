package cn.mewpa.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.Context;
import android.content.ComponentName;
import android.graphics.Color;
import android.net.Uri;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.view.WindowInsetsController;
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
    private static final int IMPORT = 101, EXPORT = 102, MEDIA = 103, DICTATE = 104;
    private String dictationId;
    private TextToSpeech speaker;
    private int speechVersion;
    private PermissionRequest pendingMedia;
    private boolean permissionDialog;
    private static volatile WeakReference<MainActivity> active = new WeakReference<>(null);
    private WebView browser;
    private WebMessagePort channel;
    private ValueCallback<Uri[]> choose;
    private String exportId;
    private byte[] exportPayload;
    private ReceiptQueue queue;
    private WebUpdateHost updates;

    static void signalNotifications() {
        MainActivity instance = active.get();
        if (instance != null) {
            instance.runOnUiThread(() -> instance.send("{\"event\":\"ledger-notifications\"}"));
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        queue = ReceiptQueue.get(this);
        browser = new WebView(this);
        updates = new WebUpdateHost(this);
        browser.setBackgroundColor(Color.rgb(245, 246, 240));
        browser.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        // 让父容器裁出可用区域。WebView 自己的 padding 并不可靠地改变网页视口。
        FrameLayout safeRoot = new FrameLayout(this);
        safeRoot.setBackgroundColor(Color.rgb(249, 249, 251));
        safeRoot.addView(browser, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            safeRoot.setOnApplyWindowInsetsListener((view, insets) -> {
                int barsType = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout();
                android.graphics.Insets bars = insets.getInsetsIgnoringVisibility(barsType);
                android.graphics.Insets keyboard = insets.getInsets(WindowInsets.Type.ime());
                int cutout = insets.getDisplayCutout() == null ? 0 : insets.getDisplayCutout().getSafeInsetTop();
                int fallback = Math.round(24 * view.getResources().getDisplayMetrics().density);
                view.setPadding(Math.max(bars.left, keyboard.left), WebPolicy.safeTop(bars.top, cutout, fallback),
                        Math.max(bars.right, keyboard.right), WebPolicy.safeBottom(bars.bottom, keyboard.bottom));
                return new WindowInsets.Builder(insets)
                        .setInsets(barsType | WindowInsets.Type.ime(), android.graphics.Insets.NONE)
                        .setInsetsIgnoringVisibility(barsType, android.graphics.Insets.NONE)
                        .setDisplayCutout(null).build();
            });
        }
        setContentView(safeRoot);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController chrome = getWindow().getInsetsController();
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (chrome != null) chrome.setSystemBarsAppearance(light, light);
            safeRoot.requestApplyInsets();
        }
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setBlockNetworkLoads(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " MewPAAndroid/1.8.2");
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
                releaseMediaRequest();
                disconnect();
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                String permission = permissionFor(request);
                if (permissionDialog || permission == null) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) {
                    grantResource(request, permission);
                    return;
                }
                pendingMedia = request;
                permissionDialog = true;
                try {
                    requestPermissions(new String[]{permission}, MEDIA);
                } catch (RuntimeException unavailable) {
                    permissionDialog = false;
                    releaseMediaRequest();
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingMedia == request) pendingMedia = null;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (!WebPolicy.isPage(view.getUrl()) || choose != null) return false;
                choose = result;
                String[] accepts = params.getAcceptTypes();
                boolean images = accepts != null && accepts.length == 1 && "image/*".equals(accepts[0]);
                boolean audio = accepts != null && accepts.length == 1 && "audio/*".equals(accepts[0]);
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(images ? "image/*" : audio ? "audio/*" : "*/*")
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE)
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
        updates.start(() -> browser.loadUrl(INDEX));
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
                        200, "OK", headers, updates.open(path));
            } catch (IOException ignored) { /* 一律不回退到网络 */ }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void disconnect() {
        if (channel != null) channel.close();
        channel = null;
    }

    private String permissionFor(PermissionRequest request) {
        if (isFinishing() || isDestroyed() || request.getOrigin() == null) return null;
        String origin = request.getOrigin().toString();
        if (WebPolicy.allowCamera(browser.getUrl(), origin, request.getResources())) return Manifest.permission.CAMERA;
        if (WebPolicy.allowMicrophone(browser.getUrl(), origin, request.getResources())) return Manifest.permission.RECORD_AUDIO;
        return null;
    }

    private static void grantResource(PermissionRequest request, String permission) {
        String resource = Manifest.permission.CAMERA.equals(permission)
                ? PermissionRequest.RESOURCE_VIDEO_CAPTURE : PermissionRequest.RESOURCE_AUDIO_CAPTURE;
        request.grant(new String[]{resource});
    }

    private void releaseMediaRequest() {
        PermissionRequest request = pendingMedia;
        pendingMedia = null;
        if (request != null) request.deny();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != MEDIA) return;
        permissionDialog = false;
        PermissionRequest request = pendingMedia;
        pendingMedia = null;
        if (request == null) return;
        String permission = permissionFor(request);
        if (permission != null && permissions.length == 1 && permission.equals(permissions[0])
                && results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED) {
            grantResource(request, permission);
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
            } else if (method.equals("webMounted") || method.equals("checkWebUpdate")) {
                WebMessagePort sender = channel;
                WebUpdateHost.Callback result = (status, version) -> runOnUiThread(() -> {
                    if (sender != channel || isDestroyed()) return;
                    Map<String,String> response = new HashMap<>();
                    response.put("state", status);
                    response.put("version", version);
                    reply(id, new JSONObject(response), null);
                });
                if (method.equals("webMounted")) updates.mounted(args.optString("build"), result);
                else updates.check(result);
            } else if (method.equals("applyWebUpdate")) {
                if (!updates.canApply()) {
                    reply(id, null, "没有可用更新");
                    return;
                }
                reply(id, true, null);
                browser.post(() -> { if (!isDestroyed()) recreate(); });
            } else if (method.equals("openDraft")) {
                try {
                    startActivity(DeviceApps.draft(args));
                    reply(id, true, null);
                } catch (Exception unavailable) {
                    reply(id, null, "请检查内容或安装可处理此草稿的应用");
                }
            } else if (method.equals("dictate")) {
                dictate(id);
            } else if (method.equals("readText")) {
                speak(id, args.optString("text"));
            } else if (method.equals("wechatNotifications")) {
                try {
                    startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, PaymentParser.WECHAT));
                    reply(id, true, null);
                } catch (RuntimeException unavailable) {
                    reply(id, null, "请在系统设置中查看微信的通知权限");
                }
            } else if (method.equals("reconnectListener") || method.equals("repairListener")) {
                boolean repair = method.equals("repairListener");
                Context app = getApplicationContext();
                ReceiptQueue.IO.execute(() -> {
                    try {
                        PaymentListener.ensure(app, true, repair);
                        reply(id, true, null);
                    } catch (RuntimeException ignored) {
                        reply(id, null, "系统未接受连接请求，请检查通知使用权");
                    }
                });
            } else if (method.equals("listenerAppSettings")) {
                try {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", getPackageName(), null)));
                    reply(id, true, null);
                } catch (RuntimeException unavailable) {
                    reply(id, null, "请长按 mewPA 图标，打开应用信息中的耗电管理");
                }
            } else if (method.equals("openSettings")) {
                boolean opened = openSettings();
                reply(id, opened, opened ? null : "请在系统设置中打开“通知使用权”");
            } else if (method.equals("setEnabled") && args.getBoolean("enabled")) {
                new AlertDialog.Builder(this)
                        .setTitle("授权mewPA访问支付通知？")
                        .setMessage("系统通知使用权覆盖设备通知。mewPA仅在本机筛选微信和支付宝发来的明确支付提醒，"
                                + "不保存聊天和通知原文。隐藏内容只标记状态，明确的付款提示可手动补全。不会发起支付。可随时停用。")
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
                if (enable) PaymentListener.ensure(getApplicationContext(), false, false);
                else PaymentListener.clearAttempt();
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
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                String listener = new ComponentName(this, PaymentListener.class).flattenToString();
                startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                        .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, listener));
                return true;
            } catch (RuntimeException ignored) { /* 厂商系统可能只提供通知使用权总表。 */ }
        }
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
                case "dismissHint": queue.dismissHint(args.getString("id")); break;
                default: reply(id, null, "设备不支持该操作"); return;
            }
            reply(id, true, null);
        } catch (Exception ignored) {
            reply(id, null, "无法访问本机通知暂存区");
        }
    }

    private void dictate(String id) {
        if (dictationId != null) {
            reply(id, null, "请先结束上一次听写");
            return;
        }
        try {
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
                    .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            dictationId = id;
            startActivityForResult(intent, DICTATE);
        } catch (RuntimeException exception) {
            dictationId = null;
            reply(id, null, "设备没有系统听写服务，请使用键盘语音或配对电脑。");
        }
    }

    private void stopReading() {
        if (speaker != null) {
            speaker.stop();
            speaker.shutdown();
            speaker = null;
        }
    }

    private void speak(String id, String text) {
        stopReading();
        final int version = ++speechVersion;
        if (text.isEmpty()) {
            reply(id, true, null);
            return;
        }
        if (text.length() > TextToSpeech.getMaxSpeechInputLength()) {
            reply(id, null, "内容太长，请分段朗读");
            return;
        }
        speaker = new TextToSpeech(this, status -> runOnUiThread(() -> {
            if (version != speechVersion || speaker == null || isDestroyed()) return;
            if (status == TextToSpeech.SUCCESS && speaker.getVoices() != null) {
                for (Voice voice : speaker.getVoices()) {
                    if (!voice.isNetworkConnectionRequired() && "zh".equals(voice.getLocale().getLanguage())
                            && speaker.setVoice(voice) == TextToSpeech.SUCCESS) {
                        speaker.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                            @Override public void onStart(String key) {}
                            @Override public void onDone(String key) { completed(); }
                            @Override public void onError(String key) { completed(); }
                            private void completed() {
                                runOnUiThread(() -> {
                                    if (version == speechVersion && !isDestroyed()) {
                                        send("{\"event\":\"reading-finished\"}");
                                        stopReading();
                                    }
                                });
                            }
                        });
                        if (speaker.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.SUCCESS) {
                            reply(id, true, null);
                            return;
                        }
                    }
                }
            }
            stopReading();
            reply(id, null, "请在系统设置中安装中文离线语音");
        }));
    }

    private void beginExport(String id, JSONObject args) throws Exception {
        String type = args.getString("mime");
        String name = args.getString("filename");
        if (exportId != null || !(type.equals("application/json") || type.equals("text/csv") || type.equals("text/calendar"))
                || !name.matches("[\\p{L}\\p{N}_ .-]{1,124}\\.(?:csv|json|ics)")) {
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
        if (code == DICTATE && dictationId != null) {
            String id = dictationId;
            dictationId = null;
            java.util.ArrayList<String> words = result == RESULT_OK && data != null
                    ? data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) : null;
            if (words == null || words.isEmpty()) reply(id, null, "未收到听写内容");
            else reply(id, words.get(0), null);
            return;
        }
        Uri uri = (result == RESULT_OK && data != null) ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (code == IMPORT && choose != null) {
            ValueCallback<Uri[]> callback = choose;
            choose = null;
            if (result == RESULT_OK && data != null && data.getClipData() != null) {
                android.content.ClipData clip = data.getClipData();
                java.util.ArrayList<Uri> files = new java.util.ArrayList<>();
                for (int i=0; i<Math.min(clip.getItemCount(), 4); ++i) {
                    Uri item = clip.getItemAt(i).getUri();
                    if (item != null && "content".equals(item.getScheme())) files.add(item);
                }
                callback.onReceiveValue(files.toArray(new Uri[0]));
            } else {
                callback.onReceiveValue(uri == null ? null : new Uri[]{uri});
            }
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
        Context app = getApplicationContext();
        ReceiptQueue.IO.execute(() -> PaymentListener.ensure(app, false, false));
        if (WebPolicy.isPage(browser.getUrl())) {
            browser.evaluateJavascript("window.dispatchEvent(new Event('mew-resume'))", null);
        }
        signalNotifications();
    }

    @Override
    protected void onPause() {
        if (active.get() == this) active.clear();
        if (!permissionDialog && WebPolicy.isPage(browser.getUrl())) {
            browser.evaluateJavascript("window.dispatchEvent(new Event('mew-pause'))", null);
        }
        stopReading();
        browser.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        updates.close();
        releaseMediaRequest();
        if (choose != null) choose.onReceiveValue(null);
        choose = null;
        exportPayload = null;
        disconnect();
        stopReading();
        browser.destroy();
        super.onDestroy();
    }
}
