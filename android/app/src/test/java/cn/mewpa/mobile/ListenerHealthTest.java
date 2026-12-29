package cn.mewpa.mobile;

public final class ListenerHealthTest {
    private static int passed;

    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("监听状态异常，序号 " + passed);
        passed++;
    }

    public static void main(String[] args) {
        ListenerHealth h = new ListenerHealth();
        Object a = new Object(), b = new Object();
        check(!h.connected());
        check(!h.begin(false, true, true, 100));
        check(!h.begin(true, false, true, 110));
        check(h.begin(true, true, false, 120));
        check("waiting".equals(h.phase(121)));
        check(!h.begin(true, true, false, 130));
        check(!h.begin(true, true, true, 200));
        check(!h.connected());
        check("timeout".equals(h.phase(7000)));
        check(!h.begin(true, true, false, 7500));
        check(h.begin(true, true, true, 8100));
        h.failed();
        check("failed".equals(h.phase(8101)));
        h.bound(a);
        check(h.connected());
        check(!h.begin(true, true, true, 9000));
        check("connected".equals(h.phase(9900)));
        h.bound(b);
        check(!h.lost(a));
        check(h.connected());
        check(h.lost(b));
        check(!h.connected());
        check(!h.lost(b));
        check(h.begin(true, true, false, 11100));
        h.bound(b);
        h.failed();
        check(h.connected());
        check("connected".equals(h.phase(22200)));
        h.lost(b);
        check(h.begin(true, true, false, 22300));
        check(!h.begin(true, true, false, 30400));
        check(h.begin(true, true, false, 54900));
        h.clearAttempt();
        check("idle".equals(h.phase(55000)));
        check(h.begin(true, true, false, 55001));
        System.out.println("通知监听状态测试通过 " + passed + " 项");
    }
}
