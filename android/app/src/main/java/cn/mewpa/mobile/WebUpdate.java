package cn.mewpa.mobile;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 网页资源使用独立签名，发布目录只能提供静态文件，不能更新原生代码或更换信任根。 */
final class WebUpdate {
    interface Source {
        InputStream open(String name) throws IOException;
    }

    private static final int BRIDGE = 1;
    private static final int MANIFEST_LIMIT = 49152;
    private static final Pattern VERSION = Pattern.compile(
        "(0|[1-9]\\d{0,3})\\.(0|[1-9]\\d{0,2})\\.(0|[1-9]\\d{0,2})(?:-preview\\.([1-9]\\d{0,2}))?");
    private static final Pattern ASSET = Pattern.compile(
        "index\\.html|words\\.bin|pdf-cmaps\\.bin|synsets\\.txt|manifest\\.webmanifest|"
        + "(?:MODEL-NOTICE|THIRD-PARTY)\\.txt|icons/(?:friend\\.svg|mark\\.svg|icon-\\d+\\.png)|"
        + "assets/[a-zA-Z0-9][\\w.-]*-[\\w-]{8}\\.(?:m?js|css)");
    private static final Pattern HASH = Pattern.compile("[0-9a-f]{64}");

    private static final class Asset {
        final String digest;
        final int size;
        Asset(String hash, int bytes) {
            digest = hash;
            size = bytes;
        }
    }

    private static final class Release {
        final Map<String,Asset> files = new LinkedHashMap<>();
        final String build;
        final String version;
        final long order;
        final int bridge;
        final byte[] manifest;
        Release(byte[] bytes) throws IOException {
            manifest = bytes;
            String[] lines = new String(bytes, StandardCharsets.US_ASCII).split("\n", -1);
            if (lines.length < 7 || lines.length > 133 || !lines[lines.length-1].isEmpty()
                    || !"mewPA-web/1".equals(lines[0]) || !lines[2].matches("[1-9][0-9]{0,3}")
                    || !lines[3].matches("[0-9a-f]{18}")) throw new IOException("无效的更新清单");
            version = lines[1];
            Matcher match = VERSION.matcher(version);
            if (!match.matches() || "999".equals(match.group(4))) throw new IOException("无效的版本号");
            long number = Long.parseLong(match.group(1));
            for (int i = 2; i <= 4; i++)
                number = number * 1000 + (match.group(i) == null ? 999 : Integer.parseInt(match.group(i)));
            order = number;
            bridge = Integer.parseInt(lines[2]);
            build = lines[3];
            long total = 0;
            boolean script = false;
            for (int i = 4; i < lines.length-1; i++) {
                String[] parts = lines[i].split(" ", -1);
                if (parts.length != 3 || !HASH.matcher(parts[0]).matches()
                        || !parts[1].matches("[1-9][0-9]{0,7}")) throw new IOException("无效的资源记录");
                int bytesCount = Integer.parseInt(parts[1]);
                String name = parts[2];
                total += bytesCount;
                if (bytesCount > 16*1024*1024 || total > 32*1024*1024 || name.contains("..")
                        || name.length() > 160 || !ASSET.matcher(name).matches() || files.containsKey(name))
                    throw new IOException("无效的资源路径或大小");
                if (name.endsWith(".js")) script = true;
                files.put(name, new Asset(parts[0], bytesCount));
            }
            if (!files.containsKey("index.html") || !script) throw new IOException("缺少入口文件");
        }
    }

    private final Path root;
    private final Path objects;
    private final Source apk;
    private final PublicKey key;
    private final Release builtIn;
    private volatile Release active;
    private volatile Release prepared;
    private volatile boolean testing;
    private long blocked;

    static byte[] read(InputStream stream, int max) throws IOException {
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) != -1;) {
                if (out.size() + n > max) throw new IOException("文件超过上限");
                out.write(buffer,0,n);
            }
            return out.toByteArray();
        }
    }

    static PublicKey publicKey(InputStream stream) throws GeneralSecurityException, IOException {
        String data = new String(read(stream,2048), StandardCharsets.US_ASCII).trim();
        return KeyFactory.getInstance("RSA").generatePublic(
            new X509EncodedKeySpec(Base64.getDecoder().decode(data)));
    }

    WebUpdate(Path root, Source apk, PublicKey key) throws IOException {
        this.root = root;
        this.apk = apk;
        this.key = key;
        this.objects = Files.createDirectories(root.resolve("objects"));
        this.active = this.builtIn = new Release(read(apk.open("release.txt"),MANIFEST_LIMIT));
    }

    private Release verified(byte[] signed) throws IOException {
        int split = 0;
        while (split < signed.length && signed[split] != '\n') split++;
        if (split > 1024 || split == signed.length) throw new IOException("缺少发布签名");
        try {
            Signature signer = Signature.getInstance("SHA256withRSA");
            signer.initVerify(key);
            signer.update(signed,split+1,signed.length-split-1);
            if (!signer.verify(Base64.getDecoder().decode(java.util.Arrays.copyOf(signed,split))))
                throw new IOException("签名校验失败");
        } catch (GeneralSecurityException | IllegalArgumentException invalid) {
            throw new IOException("无效的发布签名",invalid);
        }
        return new Release(java.util.Arrays.copyOfRange(signed,split+1,signed.length));
    }

    private boolean embedded(String path, Asset entry) {
        Asset original = builtIn.files.get(path);
        return original != null && original.digest.equals(entry.digest) && original.size == entry.size;
    }

    private static void check(InputStream in, Asset entry, OutputStream target) throws IOException {
        MessageDigest sha;
        try {
            sha = MessageDigest.getInstance("SHA-256");
        } catch (GeneralSecurityException invalid) {
            throw new IOException(invalid);
        }
        byte[] buf = new byte[32768];
        int total = 0;
        for (int n; (n = in.read(buf)) != -1;) {
            total += n;
            if (total > entry.size) throw new IOException("资源过大");
            sha.update(buf,0,n);
            if (target != null) target.write(buf,0,n);
        }
        char[] alphabet = "0123456789abcdef".toCharArray();
        StringBuilder encoded = new StringBuilder(64);
        for (byte b : sha.digest()) encoded.append(alphabet[(b>>4)&15]).append(alphabet[b&15]);
        if (total != entry.size || !entry.digest.equals(encoded.toString()))
            throw new IOException("资源校验失败");
    }

    private boolean cached(Asset item) {
        Path file = objects.resolve(item.digest);
        if (!Files.isRegularFile(file)) return false;
        try (InputStream in = Files.newInputStream(file)) {
            check(in,item,null);
            return true;
        } catch (IOException invalid) {
            return false;
        }
    }

    private Release stored(String name, boolean verifyFiles) {
        Path pointer = root.resolve(name);
        if (!Files.isRegularFile(pointer)) return null;
        try {
            Release release = verified(read(Files.newInputStream(pointer),MANIFEST_LIMIT));
            if (release.bridge > BRIDGE || release.order <= builtIn.order) return null;
            if (verifyFiles) {
                for (Map.Entry<String,Asset> pair : release.files.entrySet()) {
                    if (!embedded(pair.getKey(),pair.getValue()) && !cached(pair.getValue())) return null;
                }
            }
            return release;
        } catch (IOException invalid) {
            return null;
        }
    }

    private static void swap(Path from, Path to) throws IOException {
        Files.move(from,to,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
    }

    /** 只有启动新页面时才切换。上一次试启动未确认就退出时，保留之前确认过的版本。 */
    synchronized void boot() throws IOException {
        Release previous = stored("stable", true);
        active = previous != null ? previous : builtIn;
        testing = false;
        Release failure = stored("blocked",false);
        blocked = failure == null ? 0 : failure.order;
        Release unfinished = stored("trying",false);
        if (unfinished != null && unfinished.order > blocked) {
            swap(root.resolve("trying"),root.resolve("blocked"));
            blocked = unfinished.order;
        }
        Release next = stored("ready",true);
        if (next != null && next.order > Math.max(active.order,blocked)) {
            swap(root.resolve("ready"),root.resolve("trying"));
            active = next;
            testing = true;
        }
        prepared = null;
        if (!testing) prune();
    }

    synchronized boolean acknowledge(String build) throws IOException {
        if (!active.build.equals(build)) return false;
        if (testing) {
            swap(root.resolve("trying"),root.resolve("stable"));
            testing = false;
            prune();
        }
        return true;
    }

    synchronized boolean rollback() throws IOException {
        if (!testing) return false;
        boot();
        return true;
    }

    boolean testing() { return testing; }
    boolean ready() { return prepared != null; }
    String nextVersion() {
        Release r = prepared;
        return r == null ? "" : r.version;
    }

    // 只清理更新器专用目录的无引用摘要文件，不访问用户数据库或附件。
    private void prune() {
        Set<String> keep = new HashSet<>();
        for (Asset asset : active.files.values()) keep.add(asset.digest);
        if (prepared != null) for (Asset asset : prepared.files.values()) keep.add(asset.digest);
        try (DirectoryStream<Path> paths = Files.newDirectoryStream(objects)) {
            for (Path path : paths) {
                String name = path.getFileName().toString();
                if (HASH.matcher(name).matches() && !keep.contains(name))
                    Files.deleteIfExists(path);
            }
        } catch (IOException ignored) { /* 本次清理失败不影响已确认版本 */ }
    }

    synchronized String stage(Source source) throws IOException {
        if (testing) throw new IOException("尚未完成启动");
        if (ready()) return "ready";
        byte[] signed = read(source.open("web-update.txt"),MANIFEST_LIMIT);
        Release next = verified(signed);
        if (next.order <= active.order) return "current";
        if (next.order <= blocked) return "rolledBack";
        if (next.bridge > BRIDGE) return "native";
        // 先验证完整签名再读资源。内置或已验证的同内容文件不再下载。
        try {
            for (Map.Entry<String,Asset> pair : next.files.entrySet()) {
                Asset entry = pair.getValue();
                if (embedded(pair.getKey(),entry) || cached(entry)) continue;
                Path scratch = root.resolve("part");
                try (InputStream in = source.open(pair.getKey());
                     OutputStream out = Files.newOutputStream(scratch)) {
                    check(in,entry,out);
                }
                swap(scratch,objects.resolve(entry.digest));
            }
            Path scratch = root.resolve("pointer");
            Files.write(scratch,signed);
            swap(scratch,root.resolve("ready"));
            prepared = next;
            return "ready";
        } finally {
            if (!ready()) prune();
            Files.deleteIfExists(root.resolve("part"));
            Files.deleteIfExists(root.resolve("pointer"));
        }
    }

    InputStream open(String path) throws IOException {
        // 单次读取始终来自当前清单。即使正在后台准备新版，也不混用两版文件。
        Release r = active;
        if (path.equals("release.txt")) return new ByteArrayInputStream(r.manifest);
        Asset item = r.files.get(path);
        if (item == null) throw new IOException("资源不在清单内");
        if (embedded(path,item)) return apk.open(path);
        return Files.newInputStream(objects.resolve(item.digest));
    }
}
