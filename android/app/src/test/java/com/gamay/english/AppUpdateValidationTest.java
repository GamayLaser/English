package com.gamay.english;
import static org.junit.Assert.*;
import org.junit.Test;
import java.io.File;
import java.io.FileOutputStream;

public class AppUpdateValidationTest {
    private static final String CERT = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    @Test public void trustsOnlyReleaseHttpsUrls() {
        assertTrue(AppUpdateValidation.isTrustedUrl("https://riverains.top/api/app-updates/releases/Cadence-1.2.3.apk"));
        assertTrue(AppUpdateValidation.isTrustedUrl("https://riverains.top:443/api/app-updates/releases/Cadence-1.2.3-beta.1.apk"));
        String[] bad = {"http://riverains.top/api/app-updates/releases/Cadence-1.2.3.apk", "https://evil.test/api/app-updates/releases/Cadence-1.2.3.apk", "https://user@riverains.top/api/app-updates/releases/Cadence-1.2.3.apk", "https://riverains.top:444/api/app-updates/releases/Cadence-1.2.3.apk", "https://riverains.top/api/app-updates/releases/Cadence-1.2.3.apk?q=1", "https://riverains.top/api/app-updates/releases/Cadence-1.2.3.apk#x", "https://riverains.top/api/app-updates/releases/../Cadence-1.2.3.apk", "https://riverains.top/api/app-updates/releases/Cadence-%31.2.3.apk"};
        for (String url : bad) assertFalse(url, AppUpdateValidation.isTrustedUrl(url));
    }
    @Test public void rejectsWrongPackageDowngradeSignerAndSdk() throws Exception {
        AppUpdateValidation.requireCompatible("com.gamay.english", 2, CERT, 28, "com.gamay.english", 3, CERT, 26);
        expectInvalid(() -> AppUpdateValidation.requireCompatible("com.gamay.english", 2, CERT, 28, "com.evil.app", 3, CERT, 26));
        expectInvalid(() -> AppUpdateValidation.requireCompatible("com.gamay.english", 2, CERT, 28, "com.gamay.english", 2, CERT, 26));
        expectInvalid(() -> AppUpdateValidation.requireCompatible("com.gamay.english", 2, CERT, 28, "com.gamay.english", 3, CERT.replace('a','b'), 26));
        expectInvalid(() -> AppUpdateValidation.requireCompatible("com.gamay.english", 2, CERT, 28, "com.gamay.english", 3, CERT, 29));
    }
    @Test public void verifiesActualBytesAndLength() throws Exception {
        File file = File.createTempFile("apk", ".tmp");
        try {
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(new byte[] {97,98,99}); }
            String hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
            AppUpdateValidation.verifyFile(file, 3, hash);
            expectInvalid(() -> AppUpdateValidation.verifyFile(file, 4, hash));
            expectInvalid(() -> AppUpdateValidation.verifyFile(file, 3, CERT));
            expectInvalid(() -> AppUpdateValidation.verifyFile(file, 0, hash));
        } finally { file.delete(); }
    }
    private interface Checked { void run() throws Exception; }
    private static void expectInvalid(Checked action) throws Exception {
        try { action.run(); fail("should reject incompatible or corrupt update"); }
        catch (IllegalArgumentException expected) { }
    }
}
