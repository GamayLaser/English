# Android background handoff silence (1.3.8)

Scope: keep web foreground players and native background ExoPlayer. Cover every audible surface that can hold Android audio focus.

## Symptom (device-reported after 1.3.7)

- Novel: first background handoff sometimes stayed audible.
- Podcasts and 赖世雄美语 / EnglishPod: still went silent after a few seconds while progress advanced; notification pause/play recovered sound.
- Returning to novel reproduced the failure; killing the app did not permanently clear it.
- User asked that 影视 and every other audio/video path be included.

## Coverage map

| Content | Player | In DOM? | Background handoff |
|---|---|---|---|
| 小说 ReadingPractice | `new Audio()` | no | yes (`useBackgroundMedia`) |
| 播客 / EnglishPod PodcastsPage | `<audio>` | yes | yes |
| 赖世雄美语 AmericanEnglishPage | `<audio>` | yes | yes |
| 影视 ShowsPage (video + audio-only UI) | `<video>` | yes | yes |
| 听力 ListeningPractice CourseAudio | `<audio>` | yes | no dedicated session (must still pause on handoff) |
| 单词发音 vocab clips | `new Audio()` | no | no session (must still pause/mute on handoff) |
| TTS `speechSynthesis` | system | n/a | cancelled on handoff |

## Root cause (re-evaluated; 1.3.7 incomplete)

1. **Not only novel off-DOM Audio.** DOM players (podcast / American English / shows) also keep a warm Chromium media pipeline. A fixed ~180ms wait after pause is not a reliable audio-focus release signal, especially on later handoffs.
2. **Handoff mute race.** `setState` unmuted the WebView whenever mirrored owner stayed `"web"`. During `pendingHandoff` the snapshot owner is still web, so mid-handoff mirrors could call `muteWeb(false)` and let Chromium contest focus again after ExoPlayer started. That matches “a few seconds of sound, then silence, progress still moving” and “notification pause/play fixes it”.
3. **Incomplete pause set.** Orphan novel `Audio`, vocab clips, and speechSynthesis were not always paused. Page sentence-loop `requestAnimationFrame` handlers could call `play()`/`seek` if React `isPlaying` lagged behind the native pause.
4. Why novel “worked once”: cold WebView + small chapter file released focus fast enough for the 180ms heuristic; later sessions with larger podcast/course pipelines and unmuted mid-handoff mirrors failed consistently.

## Fix (1.3.8)

- Global media registry for DOM and off-DOM players; handoff pauses/mutes registry + `querySelectorAll('audio,video')`, stops vocab clips, cancels `speechSynthesis`.
- Keep WebView muted for the whole native ownership period; **do not unmute from `setState` while handoff is pending or Activity is paused**.
- After pause acknowledgement, probe `AUDIOFOCUS_GAIN` (retry with re-pause) before starting ExoPlayer; abandon the probe as ExoPlayer takes over.
- Extend post-handoff self-heal to 30s: restore volume and re-assert `play()` whenever intended playback is silent.
- Page sentence loops (podcast / shows / American English) no-op while `isWebPlaybackSuspended()`.
- Regression tests: registry silence helpers + instrumentation for DOM+detached dual pause.

## Validation

- `node --test scripts/test-background-playback.mjs`
- Android instrumentation (`BackgroundPlaybackServiceTest`)
- Physical device: novel, podcast, 赖世雄/EnglishPod, shows — background within first seconds and again after switching modules; confirm continuous sound without needing notification pause/play.

Do not publish until device confirmation. Release only with the established signer via `scripts/publish-android-release.py`.
