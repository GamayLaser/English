package com.gamay.english;

import org.junit.Test;
import static org.junit.Assert.*;
import java.io.File;

public class PlaybackValidationTest {
    @Test public void routesCannotEscapeIntoExternalNavigation() {
        assertTrue(PlaybackValidation.route("/shows?episode=12"));
        assertTrue(PlaybackValidation.route("/today#chapter=3"));
        assertTrue(PlaybackValidation.route("/reading?chapter=vol-1-001"));
        assertFalse(PlaybackValidation.route("//evil.test/shows"));
        assertFalse(PlaybackValidation.route("/shows/../admin"));
        assertFalse(PlaybackValidation.route("/shows?x=\n"));
        assertFalse(PlaybackValidation.route("https://evil.test"));
    }
    @Test public void canonicalSourceIdentitySupportsRelativeCatalogPaths() {
        assertTrue(PlaybackValidation.identity("/novels/vol-1/001.mp3"));
        assertTrue(PlaybackValidation.identity("/englishpod/englishpod-dialogue-0001.mp3"));
        assertFalse(PlaybackValidation.identity("/novels/../secret.mp3"));
        assertFalse(PlaybackValidation.identity("file:///private/media.mp3"));
        assertFalse(PlaybackValidation.identity("//evil.test/audio.mp3"));
        assertFalse(PlaybackValidation.identity("/novels/vol-1%2f001.mp3"));
        assertFalse(PlaybackValidation.identity("/novels/%2e%2e/001.mp3"));
    }
    @Test public void mediaMustBeHttpsOrInsideCompletedOfflineCache() throws Exception {
        File root = new File(System.getProperty("java.io.tmpdir"), "cadence-test-cache");
        assertTrue(root.mkdirs() || root.isDirectory());
        File media = new File(root, "sample.wav");
        java.nio.file.Files.write(media.toPath(), new byte[] {1, 2});
        assertTrue(PlaybackValidation.media(media.toURI().toString(), root));
        assertFalse(PlaybackValidation.media(new File(root, "../secret").toURI().toString(), root));
        assertFalse(PlaybackValidation.media(new File(root, "missing").toURI().toString(), root));
        File pending = new File(root, "incomplete.wav.part-download");
        java.nio.file.Files.write(pending.toPath(), new byte[] {1, 2});
        assertFalse(PlaybackValidation.media(pending.toURI().toString(), root));
        assertFalse(PlaybackValidation.media("http://example.org/a.mp3", root));
        assertFalse(PlaybackValidation.media("https://user:password@example.org/a", root));
        assertTrue(PlaybackValidation.media("https://example.org/a.mp3?x=2", root));
    }
    @Test public void finiteBoundsRejectNanAndInfinity() {
        assertTrue(PlaybackValidation.number(0, 0, 100));
        assertFalse(PlaybackValidation.number(Double.NaN, 0, 100));
        assertFalse(PlaybackValidation.number(Double.POSITIVE_INFINITY, 0, 100));
        assertFalse(PlaybackValidation.number(-1, 0, 100));
    }
}
