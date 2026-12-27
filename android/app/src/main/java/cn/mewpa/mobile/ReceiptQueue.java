package cn.mewpa.mobile;

import android.app.NotificationManager;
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
        super(context, "pending.db", null, 1);
        app = context;
        preferences = context.getSharedPreferences("ledger_options", Context.MODE_PRIVATE);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE receipts (num INTEGER PRIMARY KEY, event TEXT NOT NULL UNIQUE, "
                + "channel TEXT NOT NULL, stamp TEXT NOT NULL, merchant TEXT NOT NULL, "
                + "amount INTEGER NOT NULL, kind TEXT NOT NULL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("需要升级本地数据");
    }

    boolean authorized() {
        NotificationManager nm = app.getSystemService(NotificationManager.class);
        return nm != null && nm.isNotificationListenerAccessGranted(new ComponentName(app, PaymentListener.class));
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
    }

    void add(long posted, long when, String eventId, PaymentParser receipt) {
        long since = enabledAt();
        if (since == 0L || posted < since || !authorized()) return;
        ContentValues values = new ContentValues();
        values.put("event", eventId);
        values.put("channel", receipt.source);
        values.put("stamp", new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).format(new Date(when)));
        values.put("merchant", receipt.merchant);
        values.put("amount", receipt.amountFen);
        values.put("kind", receipt.kind);
        long position = getWritableDatabase().insertWithOnConflict(
                "receipts", null, values, SQLiteDatabase.CONFLICT_IGNORE);
        if (position > 0) MainActivity.signalNotifications();
    }

    JSONObject status() throws Exception {
        try (Cursor cursor = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM receipts", null)) {
            cursor.moveToFirst();
            return new JSONObject().put("enabled", enabledAt() > 0).put("authorized", authorized())
                    .put("pending", cursor.getLong(0));
        }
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
                db.delete("receipts", "event = ?", new String[]{key});
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }
}
