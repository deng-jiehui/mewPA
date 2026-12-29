package cn.mewpa.mobile;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.PublicKey;
import java.util.Arrays;
import java.util.Comparator;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** 发布验收：使用安装包内的真实公钥，走手机使用的同一条验签与切换路径。 */
public final class VerifyUpdate {
    private static InputStream asset(ZipFile file, String name) throws IOException {
        ZipEntry entry = file.getEntry(name);
        if (entry == null) throw new IOException("缺少 " + name);
        return file.getInputStream(entry);
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 2 && !(args.length == 3 && "--upgrade".equals(args[2])))
            throw new IllegalArgumentException("需要 APK 和已签名站点目录。旧版 APK 验证时追加 --upgrade");
        boolean upgrade = args.length == 3;
        Path site = Paths.get(args[1]);
        Path root = Files.createTempDirectory("mewpa-site-test-");
        try (ZipFile apk = new ZipFile(args[0])) {
            PublicKey key = WebUpdate.publicKey(asset(apk, "res/raw/mewpa_update_key.txt"));
            WebUpdate.Source remote = path -> Files.newInputStream(site.resolve(path));
            WebUpdate current = new WebUpdate(root.resolve("current"),
                    name -> asset(apk, "assets/" + name), key);
            current.boot();
            if (!upgrade && !"current".equals(current.stage(remote))) throw new IOException("版本应相同");
            String manifest = new String(Files.readAllBytes(site.resolve("release.txt")),StandardCharsets.US_ASCII);
            String[] rows = manifest.split("\n");
            if (upgrade) {
                if (!"ready".equals(current.stage(remote)) || !current.ready())
                    throw new IOException("旧版没有准备好更新");
                current.boot();
                if (!current.testing() || !current.acknowledge(rows[3]))
                    throw new IOException("旧版更新后的确认失败");
                current.boot();
                if (!"current".equals(current.stage(remote))) throw new IOException("出现重复升级");
                for (int i=4; i<rows.length; i++) {
                    String name = rows[i].split(" ")[2];
                    if (!Arrays.equals(WebUpdate.read(current.open(name),16*1024*1024),
                            Files.readAllBytes(site.resolve(name)))) throw new IOException("旧版升级资源不一致 "+name);
                }
                System.out.println("旧 APK 升级至 " + rows[1] + "，启动复核通过 " + (rows.length-4) + " 项");
                return;
            }
            // 模拟一份只有旧首页和旧代码的底包，使所有新资源都要重新读取并验证。
            String hash = new String(new char[64]).replace('\0','0');
            byte[] old = ("mewPA-web/1\n0.0.0\n1\n000000000000000000\n" + hash +
                    " 1 index.html\n" + hash + " 1 assets/index-00000000.js\n")
                    .getBytes(StandardCharsets.US_ASCII);
            WebUpdate.Source base = name -> new ByteArrayInputStream(old);
            WebUpdate previous = new WebUpdate(root.resolve("previous"),base,key);
            previous.boot();
            if (!"ready".equals(previous.stage(remote))) throw new IOException("未完成更新");
            previous.boot();
            if (!previous.testing() || !previous.acknowledge(rows[3])) throw new IOException("启动确认失败");
            previous.boot();
            for (int i = 4; i < rows.length; i++) {
                String name = rows[i].split(" ")[2];
                byte[] result = WebUpdate.read(previous.open(name),16*1024*1024);
                if (!Arrays.equals(result, Files.readAllBytes(site.resolve(name))) ||
                        !Arrays.equals(result, WebUpdate.read(asset(apk,"assets/"+name),16*1024*1024)))
                    throw new IOException("内容不一致 " + name);
            }
            System.out.println("已用 APK 公钥验证网页升级与再次启动，校验 " + (rows.length-4) + " 个资源");
        } finally {
            try (java.util.stream.Stream<Path> paths = Files.walk(root)) {
                for (Path p : (Iterable<Path>) paths.sorted(Comparator.reverseOrder())::iterator)
                    Files.deleteIfExists(p);
            }
        }
    }
}
