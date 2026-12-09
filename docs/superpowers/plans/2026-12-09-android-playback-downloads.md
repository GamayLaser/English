# Android playback and offline downloads implementation

User approved direct implementation, explicitly skipped mockups. Keep all existing cache and learning data. Worktree: codex/android-playback-downloads, base 8ba7f5b. Website API keys and paid website APIs must never be read or used.

## Independent tasks

1. Offline UI: replace DownloadsPage with Add downloads / Downloading / Downloaded tabs, shared Card/EnglishPageHeader/SelectDropdown/SearchField/Button styling. Remove decorative captions and standing instructions. Scope selection to the current filter; select all matching eligible entries; one explicit Download N action enqueues and starts. Completed tasks live in the cached library. True pause state waits for current transfer. Batch removal confirms and preserves learning data. Preserve and reuse caches, serial download queue and existing offline tests. Add meaningful model/queue regression coverage for changed selection and stopping rules. Root does not edit these UI files during agent work.
2. Android service: BackgroundPlaybackPlugin + internal foreground playback Service, system MediaSession + MediaStyle card (previous/play-pause/next, seek, metadata/art). Use native playback for background sound, no PiP. Foreground web video/text UI remains. Exactly one audible player owns playback: web while its page is active, native after handoff or page detach. Native lifecycle handles Activity background reliably even when JS is suspended. Audio focus/noisy handling, rate/range loop, ordered playlist, cached private files, error states and notification route restoration. No clearing WebView or offline files. Add real local-audio instrumentation coverage of background progression, media actions and preserved state.
3. Frontend bridge + players: a global tested coordinator and media element bindings for novels, shows, podcasts and both course types. Package source URLs and ordered group metadata before backgrounding. Transfer position/rate/loop atomically, ignore stale old-session events, stop the previous item before a new one. Background next/previous works without JS; native snapshots drive page selection, subtitle position and stored progress on return. Notification opens current item. Detached pages keep native playback. Existing explicit close stops playback. No autoplay from initial hydration.
4. Root integration/release: review protocol/integration, tests/build/browser checks, signed 1.3.0 versionCode 5, CI with background service tests and upgrade preservation, publish only verified artifact and validate online bytes. Merge concurrent main content safely.

## Native bridge contract (seconds, never milliseconds in JS)

Plugin name BackgroundPlayback.
PlaybackTrack = {id,title,subtitle?,uri,remoteUrl,artworkUri?,route,progressKey,duration?}; uri is resolved HTTPS media or validated private file URI; remoteUrl is canonical source identity. route is an allowed internal content route, progressKey is the existing per-content saved-position key.
PlaybackState = {sessionId,items,index,position,duration,playing,rate,owner:'web'|'native',loop?:{start,end},autoAdvance?:boolean,error?:string,sequence:number}.
setState(state input excluding owner/sequence): mirrors foreground state and metadata; never makes a second audible native player. Same-session stale web updates must not replace native ownership. A NEW user-started session replaces/stops the old session.
enterBackground({sessionId}): transfer latest logical state to native, start at matching position/rate/loop. Idempotent, and Activity onPause does this natively as fallback.
takeForeground({sessionId}): atomically stop native audio and return its latest logical state while changing owner to web. Only claim once the matching page/media is ready; never auto-claim for an unrelated page.
getState(): current PlaybackState or idle state {sessionId:'',items:[],index:-1,position:0,duration:0,playing:false,rate:1,owner:'web',sequence:0}.
command({action:'play'|'pause'|'previous'|'next'|'seek'|'stop',position?}): native owner executes immediately; web owner emits playbackCommand for web UI. A stop always releases playback resources.
stop({sessionId?}): stop that session (old session ID must not stop a newer one), release native/notification resources; do not delete media.
consumeOpenRequest(): {route?:string}; one-shot notification tap route, also handle a running Activity's new Intent.
Events playbackState (full state), playbackCommand ({sessionId,action,position?}), openPlayback ({route}). Service stores state independently of Activity/bridge; events target the current plugin after recreation.

Global frontend export needed by download management, from src/features/native/backgroundPlayback.ts:
getActivePlaybackRemoteUrl(): string | null
stopPlayback(): Promise<void>
UI agent may initially use these as pending imports, frontend agent supplies them.

## Verification and risk focus

- Baseline node suite: 117 passed.
- Handoff must remember intent to play despite WebView auto-pause, must avoid double sound, late responses and old route cleanup cancelling the new session.
- Previous/next is the current content directory (offline filters to available cached files), not download queue or unrelated libraries. Native queue contains playable sources and explicit navigation route.
- Keep native range loops working while JS is suspended; subtitle/UI catches up on return.
- Cache removal of playing item requires confirmation and explicit stop first; missing/corrupt caches cannot be shown as usable.
- Route restore must support cold start and warm Activity; never arbitrary external notification URLs.
- Download foreground-only execution and lack of byte-range resume remain existing limitations; state must be honest, not fake instant pause.
- CI runs native compile/JUnit and real emulator checks, not only source-string checks. Physical OEM battery policy remains a practical validation boundary.
