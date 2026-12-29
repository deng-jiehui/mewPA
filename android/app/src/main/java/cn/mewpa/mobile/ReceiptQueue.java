package cn.mewpa.mobile;

import android.app.ActivityManager;
import android.app.NotificationManager;
import android.os.Build;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 启用状态和通知缓冲仅保存在应用沙盒。数据库读写共用一个后台线程。 */
final class ReceiptQueue extends SQLiteOpenHelper {
    static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static ReceiptQueue instance;
    private final Context app;
    private final SharedPreferences preferences;

    static synchronized ReceiptQueue get(Context context) {
        if (instance == null) instance = new ReceiptQueue(context.getApplicationContext());
        return instance;
    }

    private ReceiptQueue(Context context) {
        super(context, "pending.db", null, 2);
        app = context;
        preferences = context.getSharedPreferences("ledger_options", Context.MODE_PRIVATE);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE receipts (num INTEGER PRIMARY KEY, event TEXT NOT NULL UNIQUE, "
                + "channel TEXT NOT NULL, stamp TEXT NOT NULL, merchant TEXT NOT NULL, "
                + "amount INTEGER NOT NULL, kind TEXT NOT NULL)");
        createHints(db);
    }

    private static void createHints(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS hints (event TEXT PRIMARY KEY, channel TEXT NOT NULL, stamp TEXT NOT NULL)");
        db.execSQL("CREATE TABLE IF NOT EXISTS resolved (event TEXT PRIMARY KEY)");
    }

    // 保留最近一批已交接或已忽略的摘要，防止通知更新后反复提示补记。
    // 完整凭证仍交给账本按交易摘要核对，不会因忽略了提示而丢失。
    private static void resolveHint(SQLiteDatabase db, String event) {
        db.execSQL("INSERT OR IGNORE INTO resolved (event) VALUES (?)", new String[]{event});
        db.execSQL("DELETE FROM resolved WHERE rowid <= (SELECT rowid FROM resolved ORDER BY rowid DESC LIMIT 1 OFFSET 1024)");
        db.delete("hints", "event = ?", new String[]{event});
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) createHints(db);
    }

    boolean authorized() {
        try {
            NotificationManager nm = app.getSystemService(NotificationManager.class);
            return nm != null && nm.isNotificationListenerAccessGranted(new ComponentName(app, PaymentListener.class));
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    private boolean backgroundRestricted() {
        if (Build.VERSION.SDK_INT < 28) return false;
        try {
            ActivityManager manager = app.getSystemService(ActivityManager.class);
            return manager != null && manager.isBackgroundRestricted();
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    long enabledAt() {
        return preferences.getLong("enabled_at", 0L);
    }

    void setEnabled(boolean enable) {
        long old = enabledAt();
        long next = enable ? (old > 0 ? old : System.currentTimeMillis()) : 0;
        if (!preferences.edit().putLong("enabled_at", next).commit()) {
            throw new IllegalStateException("无法写入设置");
        }
        if (!enable) clear();
    }

    void clear() {
        getWritableDatabase().delete("receipts", null, null);
        getWritableDatabase().delete("hints", null, null);
        getWritableDatabase().delete("resolved", null, null);
        preferences.edit().remove("last_reason").remove("last_source").remove("last_time")
                .remove("masked_wechat").remove("masked_alipay").apply();
    }

    void accept(long posted, long when, String eventId, String source, PaymentParser.Signal signal) {
        long since = enabledAt();
        if (since == 0L || posted < since || !authorized()) return;
        if ("masked".equals(signal.state)) {
            // 只存渠道级提示，不按普通消息逐条记录，也不保存通知内容或时间。
            if (!preferences.getBoolean("masked_" + source, false)) {
                preferences.edit().putBoolean("masked_" + source, true).apply();
                MainActivity.signalNotifications();
            }
            return;
        }
        String stamp = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).format(new Date(when));
        ContentValues values = new ContentValues();
        values.put("event", eventId);
        values.put("channel", source);
        values.put("stamp", stamp);
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if ("hint".equals(signal.state)) {
                try (Cursor c = db.rawQuery("SELECT 1 FROM receipts WHERE event = ? "
                        + "UNION ALL SELECT 1 FROM resolved WHERE event = ?", new String[]{eventId, eventId})) {
                    if (c.moveToFirst()) return;
                }
                db.insertWithOnConflict("hints", null, values, SQLiteDatabase.CONFLICT_IGNORE);
            } else if (signal.receipt != null) {
                PaymentParser receipt = signal.receipt;
                values.put("merchant", receipt.merchant);
                values.put("amount", receipt.amountFen);
                values.put("kind", receipt.kind);
                db.insertWithOnConflict("receipts", null, values, SQLiteDatabase.CONFLICT_IGNORE);
                db.delete("hints", "event = ?", new String[]{eventId});
            } else {
                return;
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        preferences.edit().putString("last_reason", signal.state).putString("last_source", source)
                .putString("last_time", stamp).putBoolean("masked_" + source, false).apply();
        MainActivity.signalNotifications();
    }

    private int count(String table) {
        try (Cursor cursor = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM " + table, null)) {
            cursor.moveToFirst();
            return cursor.getInt(0);
        }
    }

    JSONObject status() throws Exception {
        boolean enabled = enabledAt() > 0;
        JSONArray hints = new JSONArray();
        if (enabled) {
            try (Cursor cursor = getReadableDatabase().rawQuery(
                    "SELECT event,channel,stamp FROM hints ORDER BY stamp DESC LIMIT 20", null)) {
                while (cursor.moveToNext()) {
                    hints.put(new JSONObject().put("id", cursor.getString(0))
                            .put("source", cursor.getString(1)).put("occurredAt", cursor.getString(2)));
                }
            }
        }
        boolean granted = authorized();
        boolean oppo = "OPPO".equalsIgnoreCase(Build.MANUFACTURER) || "OPPO".equalsIgnoreCase(Build.BRAND);
        String listener = enabled && granted ? PaymentListener.phase() : "idle";
        return new JSONObject().put("enabled", enabled).put("authorized", granted)
                .put("connected", "connected".equals(listener)).put("listener", listener)
                .put("oppo", oppo).put("backgroundRestricted", backgroundRestricted())
                .put("pending", count("receipts"))
                .put("hintCount", enabled ? count("hints") : 0).put("hints", hints)
                .put("wechatMasked", enabled && preferences.getBoolean("masked_wechat", false))
                .put("alipayMasked", enabled && preferences.getBoolean("masked_alipay", false))
                .put("lastReason", preferences.getString("last_reason", ""))
                .put("lastSource", preferences.getString("last_source", ""))
                .put("lastTime", preferences.getString("last_time", ""));
    }

    void dismissHint(String event) {
        if (!event.matches("[0-9a-f]{64}")) throw new IllegalArgumentException();
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            resolveHint(db, event);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        MainActivity.signalNotifications();
    }

    JSONArray list() throws Exception {
        JSONArray result = new JSONArray();
        if (enabledAt() == 0L) return result;
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT event, channel, stamp, amount, merchant, kind FROM receipts ORDER BY num LIMIT 100", null)) {
            while (cursor.moveToNext()) {
                result.put(new JSONObject().put("id", cursor.getString(0)).put("source", cursor.getString(1))
                        .put("occurredAt", cursor.getString(2)).put("amountFen", cursor.getLong(3))
                        .put("merchant", cursor.getString(4)).put("kind", cursor.getString(5)));
            }
        }
        return result;
    }

    void acknowledge(JSONArray ids) throws Exception {
        if (ids.length() > 100) throw new IllegalArgumentException();
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (int i = 0; i < ids.length(); i++) {
                String key = ids.getString(i);
                if (!key.matches("[0-9a-f]{64}")) throw new IllegalArgumentException();
                if (db.delete("receipts", "event = ?", new String[]{key}) > 0) resolveHint(db, key);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }
}
