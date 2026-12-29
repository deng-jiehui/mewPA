package cn.mewpa.mobile;

import android.app.Notification;
import android.os.Bundle;
import android.content.ComponentName;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** 不扫描历史、不访问其他应用数据、不转发通知全文。无法明确判断时等待用户导入账单。 */
public final class PaymentListener extends NotificationListenerService {
    private static volatile boolean connected;
    static boolean connected() { return connected; }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        connected = true;
        MainActivity.signalNotifications();
    }

    @Override
    public void onListenerDisconnected() {
        super.onListenerDisconnected();
        connected = false;
        MainActivity.signalNotifications();
        ReceiptQueue queue = ReceiptQueue.get(this);
        if (queue.enabledAt() > 0L && queue.authorized()) {
            try {
                requestRebind(new ComponentName(this, PaymentListener.class));
            } catch (RuntimeException ignored) { /* 由系统管理重连。 */ }
        }
    }

    @Override
    public void onDestroy() {
        connected = false;
        super.onDestroy();
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null || !PaymentParser.supports(sbn.getPackageName())) return;
        ReceiptQueue queue = ReceiptQueue.get(this);
        long enabledAt = queue.enabledAt();
        long posted = sbn.getPostTime();
        if (enabledAt == 0 || posted < enabledAt) return;
        try {
            Notification n = sbn.getNotification();
            if (n == null || n.extras == null
                    || (n.flags & (Notification.FLAG_GROUP_SUMMARY | Notification.FLAG_ONGOING_EVENT)) != 0) return;
            String pkg = sbn.getPackageName();
            String title = text(n.extras, Notification.EXTRA_TITLE);
            boolean exact = PaymentParser.acceptsTitle(pkg, title);
            if (!exact && !PaymentParser.genericTitle(pkg, title)) return;
            boolean message = Notification.CATEGORY_MESSAGE.equals(n.category)
                    || n.extras.containsKey(Notification.EXTRA_MESSAGES);
            String body = text(n.extras, Notification.EXTRA_TEXT);
            String expanded = text(n.extras, Notification.EXTRA_BIG_TEXT);
            // 仅查看明确支付标题下最后一条结构化提醒，不遍历聊天记录。
            if (exact && expanded.isEmpty() && message) {
                Parcelable[] messages = n.extras.getParcelableArray(Notification.EXTRA_MESSAGES);
                if (messages != null && messages.length > 0 && messages[messages.length - 1] instanceof Bundle) {
                    expanded = text((Bundle) messages[messages.length - 1], "text");
                }
            }
            if (exact && expanded.isEmpty()) {
                CharSequence[] lines = n.extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
                if (lines != null && lines.length > 0 && lines.length <= 5) {
                    StringBuilder joined = new StringBuilder();
                    for (CharSequence line : lines) {
                        if (line == null || joined.length() + line.length() > 180) return;
                        if (joined.length() > 0) joined.append('\n');
                        joined.append(line);
                    }
                    expanded = joined.toString();
                }
            }
            PaymentParser.Signal signal = PaymentParser.assess(pkg, title, body, expanded, message);
            if (signal.state.equals("ignore")) return;
            long when = n.when >= enabledAt && n.when <= posted + 60000L ? n.when : posted;
            String eventId = digest(sbn.getKey() + "|" + when);
            String source = PaymentParser.WECHAT.equals(pkg) ? "wechat" : "alipay";
            ReceiptQueue.IO.execute(() -> {
                try {
                    queue.accept(posted, when, eventId, source, signal);
                } catch (RuntimeException ignored) {
                    // 通知是辅助线索。设备存储不可用时不写日志、不传输，不影响原支付应用。
                }
            });
        } catch (Exception ignored) {
            // 忽略格式异常的通知，绝不输出其内容。
        }
    }

    private static String text(Bundle bundle, String key) {
        CharSequence value = bundle.getCharSequence(key);
        if (value == null) return "";
        if (value.length() > 180) return "不支持的长通知";
        return value.toString().trim();
    }

    private static String digest(String input) throws Exception {
        byte[] result = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
        StringBuilder text = new StringBuilder(64);
        for (byte value : result) {
            text.append(Character.forDigit((value >> 4) & 15, 16));
            text.append(Character.forDigit(value & 15, 16));
        }
        return text.toString();
    }
}
