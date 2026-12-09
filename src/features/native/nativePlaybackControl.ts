import { BackgroundPlayback, playbackController } from './backgroundPlayback';
import type { PlaybackState } from './backgroundPlaybackController';
import { isAndroidApp } from './nativeApp';
import { findOfflineMediaRecord, normalizeRemoteKey } from '../media/offlineMediaStore';

export function isNativePlaybackOwner(): boolean {
  return isAndroidApp() && Boolean(playbackController.state.sessionId) && playbackController.state.owner === 'native';
}

export function nativeSessionMatchesSource(source: string): boolean {
  const s = playbackController.state;
  if (!s.sessionId || !source) return false;
  const key = normalizeRemoteKey(findOfflineMediaRecord(source)?.remotePath ?? source);
  const track = s.items[s.index];
  return normalizeRemoteKey(track?.remoteUrl ?? '') === key;
}

/** 原生在出声；仅按「意图在播且未缓冲」驱动 UI 时可用 nativePlaybackIntent。 */
export function nativePlaybackIntent(state: PlaybackState): boolean {
  return state.playing;
}

export function nativePlaybackAudible(state: PlaybackState): boolean {
  return state.playing && !state.buffering;
}

export function nativePlaybackBuffering(state: PlaybackState): boolean {
  return Boolean(state.playing && state.buffering);
}

export async function nativePlaybackCommand(action: 'play' | 'pause' | 'seek' | 'next' | 'previous', position?: number): Promise<void> {
  if (!isAndroidApp()) return;
  await BackgroundPlayback.command({ action, ...(position != null ? { position } : {}) });
}

export async function nativePlaybackSync(patch: Partial<PlaybackState>): Promise<void> {
  if (!isAndroidApp() || !playbackController.state.sessionId) return;
  await playbackController.syncSession(patch);
}

export interface VideoPresentationBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function nativeVideoPresentation(enabled: boolean, bounds?: VideoPresentationBounds): Promise<void> {
  if (!isAndroidApp()) return;
  await BackgroundPlayback.setVideoPresentation({
    enabled,
    x: bounds?.x ?? 0,
    y: bounds?.y ?? 0,
    width: bounds?.width ?? 0,
    height: bounds?.height ?? 0,
  });
}