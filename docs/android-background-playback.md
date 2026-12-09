# Android background playback and offline library

Cadence 1.3.0 (versionCode 5) adds native sound while backgrounded and a unified three-tab download library. All changes use the established signing identity; app-private media, WebView storage, annotations and learning data are preserved.

## Playback ownership

Existing HTML audio/video controls, transcript layout and subtitle seeking remain foreground UI. The BackgroundPlayback Capacitor plugin mirrors their logical state to an internal foreground mediaPlayback service. The native ExoPlayer owns audio when the Activity backgrounds or a media page detaches; the visible matching ready page explicitly claims ownership back. No PiP is created. A modern WebView native audio mute guard prevents duplicate audible playback while JS pauses; old WebViews without MUTE_AUDIO wait for the DOM pause acknowledgement.

A single session ID, monotonic snapshots and serialized writes reject stale controls. Previous/next performs the complete handoff-command-route transaction before the old page can reclaim playback. A native terminal snapshot includes endedSessionId, so only the ended session is cleared. Notification routes are restricted internal content pages; URL requests are consumed once, allowing normal later selections.

The service publishes system MediaSession/MediaStyle metadata and previous/play-pause/next/seek controls, handles focus and noisy output, retains playback speed and sentence loop bounds, and can advance its prepared playlist while JS is suspended. Sources are resolved HTTPS or validated files under files/offline-media; canonical remote paths remain cache identities. Native wallclock listening intervals have stable IDs, are split at 60 seconds and retained in a bounded journal. Frontend credit is associated with the captured learning owner and uses existing interval deduplication.

## Offline library

Add downloads / Downloading / Downloaded share the app header, card, dropdown, search and button components. Selection belongs to the current module/group/search; the explicit Download N action queues and starts serial downloads. Pause waits for the current file; failures retain actionable state. Cache health checks existence and expected byte size, not media codec validity. Batch deletion confirms the chosen records; deleting the playing cache stops playback first. Definite missing files permit removing only their stale metadata; transient errors preserve records. Existing download execution has no byte-range resume or native background-download guarantee.

## Verification

- Node regression suite: node --test scripts/test-*.mjs
- Native validation/JUnit and signed release build: Build Android APK workflow.
- AppUpdatePreservationTest: same-signature install -r preserves offline bytes, registry and WebView learning records.
- BackgroundPlaybackServiceTest: generated local WAV, real DOM-to-Home handoff, Activity recreation, platform media transport, speed/seek/range/focus/noisy and untouched cache bytes.
- OfflineDownloadsUiTest: packaged native-only route, three tabs, selection and search reset; captures light/dark phone screenshots.

Only publish a CI-verified immutable APK using scripts/publish-android-release.py, then verify public latest metadata and the complete APK SHA-256. Physical OEM power restrictions and system card rendering require practical device feedback.
