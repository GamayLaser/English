# Android background playback and offline library

## Cadence 1.3.10 (versionCode 16)

Android keeps one Media3 ExoPlayer from the first play through Home, screen off and return.
This replaces the foreground HTML audio to background native transfer for reading, podcasts,
EnglishPod, American English and shows. The browser build continues to use normal HTML media.

### Playback ownership

* The Android course element exposes page controls and a native position clock through
  `useBackgroundMedia`. The adapter only affects the bound element. Audio elements stay
  paused. The visible video element plays muted and follows the native clock. Hiding the
  picture never sends pause to the service. The service disables its own video decoder.
* `startNative` validates the queue before replacing a session. Native controls carry
  session and track index so a delayed seek or pause cannot control a different chapter.
  Foreground reclaim is disabled for continuous sessions. The legacy mirrored-session
  path remains for compatibility and instrumentation.
* Establish the foreground service before requesting playback. Media3 handles focus.
  Do not introduce a separate focus probe or retry play on focus loss. A timeline
  advancing or isPlaying alone cannot establish whether the system is outputting sound.
* The service retains notification controls, speed, sentence loop, auto advance,
  and native listening intervals. A page using the native clock skips DOM activity credit.
  Persist only title and progress key for attributing native intervals after a reload.

### Regression checks

The Android workflow seeds an offline test profile only in the instrumentation app.
On Android 15 it exercises the packaged podcast and video pages with local test media,
including Home, more than ten seconds in the background and return. The podcast test
compares player identity and audio session ID. The video test reads the underlying
WebView frame time after resuming. The emulator speaker stream or the CI PulseAudio monitor checks the virtual output separately
for 440 and 880 Hz. A missing or short signal fails publication even if the progress
assertions pass. Physical device audio routing and OEM power policies require phone testing.

## Offline library

Add downloads / Downloading / Downloaded share the app header, card, dropdown, search and button components. Selection belongs to the current module/group/search; the explicit Download N action queues and starts serial downloads. Pause waits for the current file; failures retain actionable state. Cache health checks existence and expected byte size, not media codec validity. Batch deletion confirms the chosen records; deleting the playing cache stops playback first. Definite missing files permit removing only their stale metadata; transient errors preserve records. Existing download execution has no byte-range resume or native background-download guarantee.

## Verification

- Node regression suite: node --test scripts/test-*.mjs
- Native validation/JUnit and signed release build: Build Android APK workflow.
- AppUpdatePreservationTest: same-signature install -r preserves offline bytes, registry and WebView learning records.
- BackgroundPlaybackServiceTest: generated local WAV, real DOM-to-Home handoff, Activity recreation, platform media transport, speed/seek/range/focus/noisy and untouched cache bytes.
- OfflineDownloadsUiTest: packaged native-only route, three tabs, selection and search reset; captures light/dark phone screenshots.

Only publish a CI-verified immutable APK using scripts/publish-android-release.py, then verify public latest metadata and the complete APK SHA-256. Physical OEM power restrictions and system card rendering require practical device feedback.
