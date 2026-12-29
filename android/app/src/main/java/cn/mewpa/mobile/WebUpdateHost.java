package cn.mewpa.mobile;

import android.app.Activity;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.security.PublicKey;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

/** 专用后台队列，不占用通知入账线程，网页也不能传入下载地址。 */
final class WebUpdateHost {
    private static final String ROOT = "https://deng-jiehui.github.io/mewPA/";
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private final Activity activity;
    private volatile WebUpdate store;
    private volatile boolean closed;
    private volatile HttpsURLConnection network;
    private boolean checking;

    interface Callback {
        void accept(String state, String version);
    }

    WebUpdateHost(Activity activity) { this.activity = activity; }

    void start(Runnable load) {
        IO.execute(() -> {
            try {
                int id = activity.getResources().getIdentifier("mewpa_update_key","raw",activity.getPackageName());
                PublicKey key = WebUpdate.publicKey(activity.getResources().openRawResource(id));
                WebUpdate updates = new WebUpdate(activity.getNoBackupFilesDir().toPath().resolve("web-v1"),
                        name -> activity.getAssets().open(name), key);
                updates.boot();
                store = updates;
            } catch (Exception ignored) {
                // 存储不可用、缓存格式不兼容等情况仍能从已签名 APK 启动。
                store = null;
            }
            activity.runOnUiThread(() -> {
                if (closed) return;
                load.run();
                if (store != null && store.testing())
                    activity.getWindow().getDecorView().postDelayed(this::recover, 20000);
            });
        });
    }

    InputStream open(String path) throws IOException {
        WebUpdate app = store;
        return app == null ? activity.getAssets().open(path) : app.open(path);
    }

    private void recover() {
        if (closed || store == null || !store.testing()) return;
        IO.execute(() -> {
            if (closed || !store.testing()) return;
            try {
                if (!store.rollback()) return;
            } catch (IOException ignored) { store = null; }
            activity.runOnUiThread(() -> {
                if (!closed) activity.recreate();
            });
        });
    }

    void mounted(String build, Callback callback) {
        IO.execute(() -> {
            try {
                if (closed || store == null || !store.acknowledge(build)) {
                    callback.accept("unavailable","");
                    return;
                }
                callback.accept("current","");
            } catch (IOException ignored) {
                callback.accept("failed","");
            }
        });
    }

    void check(Callback callback) {
        if (checking || closed || store == null) {
            callback.accept(checking ? "checking" : "unavailable","");
            return;
        }
        checking = true;
        IO.execute(() -> {
            long deadline = System.nanoTime() + 90_000_000_000L;
            try {
                String result = store.stage(name -> {
                    if (closed || System.nanoTime() >= deadline) throw new IOException("更新中断");
                    return download(name);
                });
                if (!closed) callback.accept(result,store.nextVersion());
            } catch (Exception ignored) {
                if (!closed) callback.accept("failed","");
            } finally {
                activity.runOnUiThread(() -> checking = false);
            }
        });
    }

    boolean canApply() { return store != null && store.ready() && !closed; }
    void close() {
        closed = true;
        // 上一窗口关闭时中断网络等待，避免挡住同一更新队列的新窗口启动。
        HttpsURLConnection pending = network;
        if (pending != null) new Thread(pending::disconnect, "mewpa-update-close").start();
    }

    private InputStream download(String path) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(ROOT+path).openConnection();
        connection.setUseCaches(false);
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(8500);
        connection.setReadTimeout(16000);
        connection.setRequestProperty("Accept-Encoding","identity");
        connection.setRequestProperty("Cache-Control","no-cache");
        network = connection;
        try {
            if (closed) throw new IOException("更新已取消");
            if (connection.getResponseCode() != 200) throw new IOException("更新服务不可用");
            return new FilterInputStream(connection.getInputStream()) {
                @Override public void close() throws IOException {
                    try { super.close(); } finally { network = null; connection.disconnect(); }
                }
            };
        } catch (IOException | RuntimeException error) {
            network = null;
            connection.disconnect();
            throw error;
        }
    }
}
