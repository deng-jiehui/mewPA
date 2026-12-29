package cn.mewpa.mobile;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.Signature;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

/** 测试目录与临时签名均独立，应用升级全程不使用用户密钥和网络。 */
public final class WebUpdateTest {
    private static final String BUILD = "1234567890abcdef00";
    private static final String SCRIPT = "assets/index-aBcd1234.js";
    private static int checks;
    private static void check(boolean ok) {
        checks++;
        if (!ok) throw new AssertionError("检查失败 " + checks);
    }

    private static final class Source implements WebUpdate.Source {
        final Map<String,byte[]> files = new HashMap<>();
        int bodies;
        public InputStream open(String name) throws IOException {
            if (!"web-update.txt".equals(name)) bodies++;
            byte[] bytes = files.get(name);
            if (bytes == null) throw new IOException("缺少文件");
            return new ByteArrayInputStream(bytes);
        }
    }

    private static byte[] data(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    private static String entry(String path, byte[] content) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(content);
        StringBuilder line = new StringBuilder();
        for (byte b : hash) line.append(String.format("%02x", b & 255));
        return line + " " + content.length + " " + path + "\n";
    }

    private static String release(Source source, String version, int bridge, String code) throws Exception {
        source.files.put("index.html", data("index" + version));
        source.files.put(SCRIPT, data(code));
        source.files.put("words.bin", data("same"));
        String body = "mewPA-web/1\n" + version + "\n" + bridge + "\n" + BUILD + "\n"
            + entry("index.html", source.files.get("index.html")) + entry(SCRIPT, source.files.get(SCRIPT))
            + entry("words.bin", source.files.get("words.bin"));
        source.files.put("release.txt", data(body));
        return body;
    }

    private static void sign(Source source, String body, KeyPair key) throws Exception {
        Signature s = Signature.getInstance("SHA256withRSA");
        s.initSign(key.getPrivate());
        s.update(data(body));
        source.files.put("web-update.txt", data(Base64.getEncoder().encodeToString(s.sign()) + "\n" + body));
    }

    private static void reject(WebUpdate store, Source files) throws Exception {
        try {
            store.stage(files);
            throw new AssertionError("错误的版本被接受");
        } catch (IOException expected) {
            checks++;
        }
    }

    private static String get(WebUpdate app, String name) throws IOException {
        try (InputStream file = app.open(name)) {
            byte[] buf = new byte[100];
            int size = file.read(buf);
            return new String(buf, 0, size, StandardCharsets.UTF_8);
        }
    }

    public static void main(String[] args) throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair pair = generator.generateKeyPair();
        Source base = new Source(), files = new Source();
        Path root = Files.createTempDirectory("mewpa-update-test-");
        try {
            release(base,"1.8.0-preview.1",1,"original");
            WebUpdate app = new WebUpdate(root, base, pair.getPublic());
            app.boot();
            check(get(app, SCRIPT).equals("original"));
            String body = release(files,"1.8.0-preview.2",1,"second");
            sign(files,body,generator.generateKeyPair());
            reject(app,files);
            check(files.bodies == 0);
            for (String bad : new String[]{"../file.txt","classes.dex","assets/bad.html","/etc/passwd","https://untrusted.example/","assets/index-aBcd1234.js?s=1","icons/../x.png"}) {
                sign(files, body.replace(SCRIPT,bad), pair);
                reject(app,files);
            }
            sign(files,body + entry(SCRIPT, data("second")), pair);
            reject(app,files);
            sign(files,body,pair);
            files.files.put(SCRIPT,data("broken"));
            reject(app,files);
            check(!app.ready() && get(app,SCRIPT).equals("original"));
            files.bodies = 0;
            files.files.put(SCRIPT,data("second"));
            check("ready".equals(app.stage(files)));
            check(files.bodies <= 2);
            check(app.ready() && get(app,SCRIPT).equals("original"));
            app = new WebUpdate(root,base,pair.getPublic());
            app.boot();
            check(app.testing() && get(app,SCRIPT).equals("second"));
            check(!app.acknowledge("stale"));
            check(app.acknowledge(BUILD) && !app.testing());
            app.boot();
            check(get(app,SCRIPT).equals("second"));
            sign(files,release(files,"1.8.0-preview.1",1,"old"),pair);
            check("current".equals(app.stage(files)));
            sign(files,release(files,"1.8.1",2,"native"),pair);
            check("native".equals(app.stage(files)) && !app.ready());
            sign(files,release(files,"1.8.1",1,"third"),pair);
            check("ready".equals(app.stage(files)));
            app.boot();
            check(get(app,SCRIPT).equals("third") && app.testing());
            // 未完成启动即退出，下一次启动必须用上次稳定版。
            app = new WebUpdate(root,base,pair.getPublic());
            app.boot();
            check(get(app,SCRIPT).equals("second") && !app.testing());
            check(!"ready".equals(app.stage(files)));
            sign(files,release(files,"1.8.2",1,"fourth"),pair);
            check("ready".equals(app.stage(files)));
            app.boot();
            check(get(app,SCRIPT).equals("fourth"));
            check(app.rollback() && get(app,SCRIPT).equals("second"));
            check(!app.rollback());
            // 缓存资源损坏后不会混用不同版本的文件。
            try (java.util.stream.Stream<Path> stream = Files.walk(root)) {
                for (Path p : (Iterable<Path>) stream::iterator) {
                    if (Files.isRegularFile(p) && Files.size(p)==6) Files.write(p,data("broken"));
                }
            }
            app.boot();
            check(get(app,SCRIPT).equals("original"));
            System.out.println("热更新签名、安装和回退检查通过 " + checks + " 项");
        } finally {
            try (java.util.stream.Stream<Path> paths = Files.walk(root)) {
                for (Path path : (Iterable<Path>) paths.sorted(java.util.Comparator.reverseOrder())::iterator)
                    Files.deleteIfExists(path);
            }
        }
    }
}
