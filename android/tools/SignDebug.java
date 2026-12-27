import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;

import java.io.File;
import java.io.FileInputStream;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Collections;

/** 仅用于本地测试包。生产分发请使用自管签名和官方 Android 发布流程。 */
public final class SignDebug {
    public static void main(String[] args) throws Exception {
        KeyStore store = KeyStore.getInstance("PKCS12");
        char[] password = System.getenv("MEWPA_TEST_PASSWORD").toCharArray();
        try (FileInputStream input = new FileInputStream(args[0])) {
            store.load(input, password);
        }
        PrivateKey key = (PrivateKey) store.getKey("mewpa", password);
        X509Certificate cert = (X509Certificate) store.getCertificate("mewpa");
        ApkSigner.SignerConfig signing = new ApkSigner.SignerConfig.Builder(
                "MEWPA", key, Collections.singletonList(cert)).build();
        File output = new File(args[2]);
        new ApkSigner.Builder(Collections.singletonList(signing))
                .setInputApk(new File(args[1]))
                .setOutputApk(output)
                .setMinSdkVersion(27)
                .setV1SigningEnabled(true)
                .setV2SigningEnabled(true)
                .setV3SigningEnabled(true)
                .setV4SigningEnabled(false)
                .setAlignmentPreserved(true)
                .build().sign();
        ApkVerifier.Result result = new ApkVerifier.Builder(output)
                .setMinCheckedPlatformVersion(27)
                .setMaxCheckedPlatformVersion(35)
                .build().verify();
        if (!result.isVerified() || !result.isVerifiedUsingV2Scheme()
                || !result.isVerifiedUsingV3Scheme()) {
            throw new IllegalStateException(result.getErrors().toString());
        }
        System.out.println("APK verified, v1=" + result.isVerifiedUsingV1Scheme()
                + " v2=" + result.isVerifiedUsingV2Scheme() + " v3=" + result.isVerifiedUsingV3Scheme());
    }
}
