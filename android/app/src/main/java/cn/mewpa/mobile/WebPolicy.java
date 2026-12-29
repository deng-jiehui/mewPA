package cn.mewpa.mobile;

import java.net.URI;
import java.util.regex.Pattern;

/** 只信任内置首页。远程服务仅供受限的 HTTPS 请求，禁止导航进应用。 */
final class WebPolicy {
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;
    static final String INDEX = ORIGIN + "/index.html";
    static final String CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https:; object-src 'none'; "
            + "base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'; "
            + "worker-src 'self'; manifest-src 'self'";
    private static final Pattern STATIC = Pattern.compile(
            "/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_@.-]+\\.(?:js|mjs|css|webmanifest|json|png|svg|webp|jpg|woff2?|txt|ico)");

    static boolean isPage(String url) {
        return url != null && (url.equals(INDEX) || url.startsWith(INDEX + "#"));
    }

    static int safeTop(int status, int cutout, int fallback) {
        int inset = Math.max(status, cutout);
        return inset > 0 ? inset : Math.max(0, fallback);
    }

    static int safeBottom(int nav, int keyboard) {
        return Math.max(nav, keyboard);
    }

    static boolean allowCamera(String page, String origin, String[] resources) {
        return isPage(page) && (ORIGIN.equals(origin) || (ORIGIN + "/").equals(origin))
                && resources != null && resources.length == 1
                && "android.webkit.resource.VIDEO_CAPTURE".equals(resources[0]);
    }

    static boolean allowMicrophone(String page, String origin, String[] resources) {
        return isPage(page) && (ORIGIN.equals(origin) || (ORIGIN + "/").equals(origin))
                && resources != null && resources.length == 1
                && "android.webkit.resource.AUDIO_CAPTURE".equals(resources[0]);
    }

    static boolean recipient(String kind, String value) {
        if (value == null || value.length() > 254) return false;
        if ("sms".equals(kind)) return value.isEmpty() || value.matches("\\+?\\d{3,20}");
        if ("mail".equals(kind)) return value.isEmpty() || value.matches("[\\w.+-]+@[\\w.-]+\\.[a-zA-Z]{2,}");
        return false;
    }

    static String asset(String url) {
        if (url == null || !url.startsWith(ORIGIN + "/")) return null;
        try {
            String path = URI.create(url).getRawPath();
            if ("/index.html".equals(path) || "/words.bin".equals(path) || "/pdf-cmaps.bin".equals(path) || (STATIC.matcher(path).matches() && !path.contains(".."))) {
                return path.substring(1);
            }
        } catch (IllegalArgumentException ignored) { /* 仅允许格式正确的静态资源 */ }
        return null;
    }

    static boolean service(String url, boolean main) {
        return !main && external(url) && url.startsWith("https://");
    }

    static boolean external(String url) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return false;
        try {
            URI uri = URI.create(url);
            return uri.getHost() != null && uri.getRawUserInfo() == null
                    && !HOST.equalsIgnoreCase(uri.getHost());
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }
}
