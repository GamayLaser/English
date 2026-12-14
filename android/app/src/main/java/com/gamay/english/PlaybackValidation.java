package com.gamay.english;

import java.io.File;
import java.net.URI;

/** Pure validation shared by bridge and JVM tests. Never permits arbitrary app-private files. */
final class PlaybackValidation {
    static boolean number(double value, double min, double max) {
        return Double.isFinite(value) && value >= min && value <= max;
    }
    static boolean route(String value) {
        if (value == null || value.length() > 2048 || value.matches(".*[\\x00-\\x20\\\\].*")) return false;
        try {
            URI uri = new URI(value);
            return !uri.isAbsolute() && uri.getRawAuthority() == null
                && uri.getPath().matches("/(today|shows|podcasts|american-english|englishpod|reading|articles)");
        } catch (Exception e) { return false; }
    }
    static boolean identity(String value) {
        if (value == null || value.length() > 4096 || value.toLowerCase(java.util.Locale.ROOT).matches(".*%(2f|5c).*")) return false;
        if (value.startsWith("https://")) return media(value, new File("/unused"));
        try {
            URI uri = new URI(value);
            String path = uri.getPath();
            return !uri.isAbsolute() && uri.getRawAuthority() == null && uri.getQuery() == null && uri.getFragment() == null
                && (path.matches("/article-data/audio/ART[0-9]{4,}\\.mp3") || path.matches("/(novels|shows|podcasts|american-english|englishpod)/[^\\\\]+\\.(mp3|mp4|m4a|m4v|aac|wav|webm|mov)"))
                && !path.contains("/../") && !path.contains("/./") && !path.contains("//") && !path.contains(".part");
        } catch (Exception e) { return false; }
    }
    static boolean media(String value, File offlineRoot) {
        try {
            URI uri = new URI(value);
            if ("https".equals(uri.getScheme()))
                return uri.getHost() != null && uri.getUserInfo() == null && uri.getFragment() == null;
            if (!"file".equals(uri.getScheme()) || uri.getRawAuthority() != null || uri.getQuery() != null) return false;
            File file = new File(uri).getCanonicalFile();
            return file.getPath().startsWith(offlineRoot.getCanonicalPath() + File.separator)
                && !file.getName().endsWith(".part") && !file.getName().endsWith(".part-download") && file.isFile() && file.length() > 0;
        } catch (Exception e) { return false; }
    }
}
