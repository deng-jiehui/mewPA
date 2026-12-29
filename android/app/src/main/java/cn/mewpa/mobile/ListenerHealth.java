package cn.mewpa.mobile;

/** 只接受系统回调作为已连接的依据。旧服务的迟到回调不能覆盖新实例。 */
final class ListenerHealth {
    static final long WAIT_MS = 6000L;
    private static final long AUTO_INTERVAL = 30000L;
    private Object owner;
    private long last = -1L;
    private boolean failed;

    synchronized boolean connected() { return owner != null; }

    synchronized void bound(Object token) {
        owner = token;
        clearAttempt();
    }

    synchronized boolean lost(Object token) {
        if (owner != token) return false;
        owner = null;
        clearAttempt();
        return true;
    }

    synchronized void clearAttempt() {
        last = -1L;
        failed = false;
    }

    synchronized boolean begin(boolean enabled, boolean granted, boolean manual, long now) {
        if (!enabled || !granted || connected()) return false;
        if (last >= 0L && (now - last < WAIT_MS && !failed || !manual && now - last < AUTO_INTERVAL)) {
            return false;
        }
        last = now;
        failed = false;
        return true;
    }

    synchronized void failed() {
        if (owner == null) failed = true;
    }

    synchronized String phase(long now) {
        if (connected()) return "connected";
        if (failed) return "failed";
        if (last < 0L) return "idle";
        return now - last < WAIT_MS ? "waiting" : "timeout";
    }
}
