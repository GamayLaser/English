# Android first-handoff silent playback (1.3.7)

Scope: keep the existing web foreground player and native background ExoPlayer. No second playback engine.

## Symptom

First time the app is sent to the background while audio is playing: handoff appears to succeed, sound plays for a few seconds, then audio goes silent while the position keeps advancing. Pause + play from the notification restores sound for the rest of the session; previous/next keep working afterward.

## Root cause (verified in code)

1. Novel chapters use `new Audio()` outside the document. The 1.3.6 handoff script only called `document.querySelectorAll('audio,video')`, so the novel player kept playing (WebView-muted) and continued to hold Android audio focus after ExoPlayer started.
2. ExoPlayer therefore starts while Chromium still owns or is releasing focus. That matches a short audible window followed by a silent native player whose play intent and position still advance. Notification pause/play re-requests focus after the web element has finally paused, which is why recovery is permanent for that session.
3. Podcast/DOM players were paused by the old script, but the fixed 350ms timer could still start ExoPlayer before focus was released.

Codex's branch correctly introduced `__cadencePauseForNative` / `pauseForHandoff` for detached Audio and fail-closed acknowledgement. It incorrectly unmuted the WebView immediately after the pause ack (`muteWeb(false)` before/with `enter`), which invites the WebView back into the focus contest during native ownership. Pause acknowledgement is also not the same as focus release.

## Fix

- Keep controller pause acknowledgement for detached novel Audio and DOM media.
- Retry pause up to twice if the ack is not actually paused; fail closed afterward.
- After a good ack, wait ~180ms for Chromium to drop audio focus, then start ExoPlayer.
- Keep the WebView muted for the entire native ownership period (same as 1.3.6). Unmute only when ownership returns to web, the session stops, or a pending handoff is cancelled back to the foreground.
- Refuse `takeForeground` while the Activity is paused; block late web `play()` while backgrounded; restore the matching foreground element if a handoff is cancelled mid-flight.
- During the first 15s after handoff, restore volume to 1 and re-assert `play()` if transient focus suppression appears. Logcat tag `CadencePlayback` records state without URLs, tokens, or API keys.

## Validation

Node controller regressions, production web build, and Android instrumentation (detached slow ack, rejected background reclaim). Emulators still have no reliable audible output; physical device listening is required for the exact silent-after-seconds symptom.

Release only with the established signer and applicationId. Publish through `scripts/publish-android-release.py` and verify `/api/app-updates/latest`.