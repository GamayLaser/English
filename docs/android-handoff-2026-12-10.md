# Android first-handoff repair (1.3.7)

Scope: keep web foreground playback and native background playback. No new playback engine.

Confirmed defects: fixed 350ms timer started native audio without a pause acknowledgement; querySelectorAll missed detached novel Audio objects; rejected foreground claims could still play DOM media.

Fixes: session-scoped controller pause callback, invalidation of queued mirrors, acknowledged native start with a fail-closed timeout, lifecycle cancellation and native refusal of paused-Activity foreground claims. Late DOM play is blocked while backgrounded. Diagnostic logcat tag CadencePlayback records state/intent/suppression/volume/audio-session for the first 15 seconds and transport commands, without content URLs, tokens or API keys.

Validation: two new controller regressions reproduced before fixes; full Node suite and production build. Android instrumentation adds slow acknowledgement for a detached audio element and a rejected foreground claim while Home is active. CI still uses a no-audio emulator: these tests verify ownership/decoding/timing, not audible physical output. The user's exact symptom needs phone listening validation; do not claim isPlaying() proves sound.

Release only after signed CI and instrumentation pass. Preserve the established signer and application ID. Verify public metadata and complete APK hash after publication.
