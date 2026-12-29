package cn.mewpa.mobile;

public final class WebPolicyTest {
    private static int passed;

    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("应用页来源检查失败 " + passed);
        passed++;
    }

    public static void main(String[] args) {
        String host = "https://appassets.androidplatform.net";
        check(WebPolicy.isPage(host + "/index.html"));
        check("words.bin".equals(WebPolicy.asset(host + "/words.bin")));
        check(WebPolicy.asset(host + "/other.bin") == null);
        check("pdf-cmaps.bin".equals(WebPolicy.asset(host + "/pdf-cmaps.bin")));
        check("assets/pdf.worker.min-z12a8B_a.mjs".equals(WebPolicy.asset(host + "/assets/pdf.worker.min-z12a8B_a.mjs")));
        check(WebPolicy.CSP.contains("worker-src 'self'"));
        check(!WebPolicy.CSP.contains("unsafe-eval"));
        check(WebPolicy.asset(host + "/private.pdf") == null);
        check(WebPolicy.asset(host + "/assets/documents/notes.docx") == null);
        check(!WebPolicy.service(host + "/pdf-cmaps.bin", true));
        check(WebPolicy.isPage(host + "/index.html#ledger"));
        check(!WebPolicy.isPage(host + ".invalid/index.html"));
        check(!WebPolicy.isPage("http://appassets.androidplatform.net/index.html"));
        check(!WebPolicy.isPage(host + "@invalid/index.html"));
        check(!WebPolicy.isPage(host + "/assets/index.html"));
        check(!WebPolicy.isPage(host + "/icons/icon-512.png"));
        check(!WebPolicy.isPage("javascript:alert(1)"));
        check(!WebPolicy.isPage(null));
        check("assets/main-B_9r.js".equals(WebPolicy.asset(host + "/assets/main-B_9r.js")));
        check("icons/icon-512.png".equals(WebPolicy.asset(host + "/icons/icon-512.png")));
        check(WebPolicy.asset(host + "/../local.properties") == null);
        check(WebPolicy.asset(host + "/assets/%2e%2e/file.js") == null);
        check(WebPolicy.asset(host + "/assets/evil.html") == null);
        check(WebPolicy.asset("https://evil.com/index.html") == null);
        check(WebPolicy.service("https://api.example.org:8443/pa", false));
        check(!WebPolicy.service("https://api.example.org:8443/pa", true));
        check(!WebPolicy.service("http://api.example.org/pa", false));
        check(!WebPolicy.service("file:///etc/passwd", false));
        check(!WebPolicy.service("https://account:pwd@example.org", false));
        check(!WebPolicy.service(host + "/private", false));
        check(!WebPolicy.service("https://appassets.androidplatform.net:8443/private", false));
        check(!WebPolicy.service("https://evil.example.org/a.js", true));
        String video = "android.webkit.resource.VIDEO_CAPTURE";
        String[] capture = new String[]{video};
        check(WebPolicy.allowCamera(host + "/index.html", host, capture));
        check(WebPolicy.allowCamera(host + "/index.html#chat", host + "/", capture));
        check(!WebPolicy.allowCamera(host + "/other.html", host, capture));
        check(!WebPolicy.allowCamera(host + "/index.html", host + ".invalid", capture));
        check(!WebPolicy.allowCamera(host + "/index.html", "https://example.com", capture));
        check(!WebPolicy.allowCamera(host + "/index.html", host, new String[]{video, "android.webkit.resource.AUDIO_CAPTURE"}));
        check(!WebPolicy.allowCamera(host + "/index.html", host, new String[]{"android.webkit.resource.AUDIO_CAPTURE"}));
        check(!WebPolicy.allowCamera(host + "/index.html", host, new String[]{}));
        check(!WebPolicy.allowCamera(null, host, capture));
        String[] audio = new String[]{"android.webkit.resource.AUDIO_CAPTURE"};
        check(WebPolicy.allowMicrophone(host + "/index.html", host, audio));
        check(!WebPolicy.allowMicrophone(host + "/index.html", host, capture));
        check(!WebPolicy.allowMicrophone(host + "/index.html", "https://example.net", audio));
        check(!WebPolicy.allowMicrophone(host + "/index.html", host, new String[]{video, audio[0]}));
        check(!WebPolicy.allowMicrophone(host + "/index.html", host + "/else", audio));
        check(!WebPolicy.allowMicrophone(host + "/other.html", host, audio));
        check(WebPolicy.recipient("sms", "+8613800138000"));
        check(!WebPolicy.recipient("sms", "123?body=inject"));
        check(WebPolicy.recipient("mail", "demo+1@sample.org"));
        check(!WebPolicy.recipient("mail", "alice@test.org?bcc=other@example.com"));
        check(!WebPolicy.recipient("call", "13800138000"));
        check(!WebPolicy.recipient("mail", "first@test.org\nsecond@test.org"));
        check(WebPolicy.safeTop(90, 132, 72) == 132);
        check(WebPolicy.safeTop(110, 0, 72) == 110);
        check(WebPolicy.safeTop(0, 0, 72) == 72);
        check(WebPolicy.safeTop(54, 0, 72) == 54);
        check(WebPolicy.safeBottom(72, 932) == 932);
        check(WebPolicy.safeBottom(88, 0) == 88);
        System.out.println("应用来源检查通过 " + passed + " 项");
    }
}
