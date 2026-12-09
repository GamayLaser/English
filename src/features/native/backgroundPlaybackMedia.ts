import { useEffect, useRef } from 'react';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { isAndroidApp, resolveApiUrl } from './nativeApp';
import { playbackController as controller, reportPlaybackError } from './backgroundPlayback';
import type { PlaybackState, PlaybackTrack } from './backgroundPlaybackController';
import { loadOfflineCatalog } from '../media/offlineCatalog';
import { findOfflineMediaRecord, normalizeRemoteKey } from '../media/offlineMediaStore';
import { resolveMediaUrl } from '../media/mediaUrl';
import {
  nativePlaybackAudible,
  nativeSessionMatchesSource,
  nativeVideoPresentation,
  type VideoPresentationBounds,
} from './nativePlaybackControl';

export interface BackgroundMediaOptions {
  source: string;
  media: () => HTMLMediaElement | null;
  loop?: { start: number; end: number };
  autoAdvance?: boolean;
  videoPresentation?: boolean | (() => boolean);
  videoAnchor?: () => HTMLElement | null;
  onState?: (state: PlaybackState) => void;
  /** @deprecated 网页不再从原生夺回 media，仅同步 UI */
  onRestore?: (state: PlaybackState) => void;
  onNativeState?: (state: PlaybackState) => void;
}

let playbackIntent = 0;

export async function buildPlaybackPlaylist(source: string) {
  const cached = findOfflineMediaRecord(source);
  const key = normalizeRemoteKey(cached?.remotePath ?? source);
  const catalog = await loadOfflineCatalog();
  const group = catalog.groups.find(g => g.items.some(i => normalizeRemoteKey(i.remoteUrl) === key));
  if (!group) throw new Error('播放目录中找不到此媒体，请更新 App');
  const tracks: PlaybackTrack[] = [];
  for (const item of group.items) {
    const record = findOfflineMediaRecord(item.remoteUrl);
    if (!navigator.onLine && !record) continue;
    if (record) {
      try {
        const stat = await Filesystem.stat({ path: record.localPath, directory: Directory.Data });
        if (stat.size <= 0 || stat.size !== record.bytes) continue;
      } catch { continue; }
    }
    if (!item.route || !item.progressKey) continue;
    tracks.push({
      id: item.id, title: item.title, subtitle: item.groupTitle, remoteUrl: item.remoteUrl,
      uri: record?.localUri ?? resolveApiUrl(resolveMediaUrl(item.remoteUrl)),
      route: item.route, progressKey: item.progressKey,
      ...(item.artworkUri ? { artworkUri: resolveApiUrl(item.artworkUri) } : {}),
    });
  }
  const index = tracks.findIndex(i => normalizeRemoteKey(i.remoteUrl) === key);
  if (index < 0) throw new Error('缓存文件缺失或不完整，请重新下载');
  return { tracks, index };
}

export interface NativePlaybackStartOptions {
  position?: number;
  rate?: number;
  playing?: boolean;
  loop?: { start: number; end: number };
  autoAdvance?: boolean;
  videoPresentation?: boolean;
}

/** 安卓：第一次点播放走原生，不切源、不回网页 media。 */
export async function startNativePlaybackForSource(source: string, options: NativePlaybackStartOptions = {}) {
  if (!isAndroidApp() || !source) return;
  const intent = ++playbackIntent;
  const { tracks, index } = await buildPlaybackPlaylist(source);
  if (intent !== playbackIntent) return;
  const m = { currentTime: options.position ?? 0, duration: 0, playbackRate: options.rate ?? 1, paused: true, pause() {}, play: async () => {} };
  await controller.startSession({
    items: tracks,
    index,
    position: options.position ?? 0,
    duration: 0,
    rate: options.rate ?? 1,
    playing: options.playing ?? true,
    loop: options.loop,
    autoAdvance: options.autoAdvance ?? false,
    videoPresentation: options.videoPresentation ?? false,
    enterNative: true,
  }, null);
  void m;
}

function boundsFromElement(el: HTMLElement): VideoPresentationBounds {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

function silenceDomMedia(media: () => HTMLMediaElement | null) {
  const m = media();
  if (!m) return;
  m.pause();
  m.removeAttribute('src');
  m.load();
}

/**
 * Android：网页 media 仅作占位；进度与出声一律来自原生 playbackState。
 */
export function useBackgroundMedia(options: BackgroundMediaOptions) {
  const latest = useRef(options);
  latest.current = options;
  const notify = (s: PlaybackState) => {
    latest.current.onNativeState?.(s);
    latest.current.onState?.(s);
    latest.current.onRestore?.(s);
  };

  useEffect(() => {
    if (!isAndroidApp() || !options.source) return;
    let disposed = false;
    silenceDomMedia(options.media);

    const onNativeEvent = (event: Event) => {
      const s = (event as CustomEvent<PlaybackState>).detail;
      if (!nativeSessionMatchesSource(latest.current.source)) return;
      silenceDomMedia(latest.current.media);
      notify(s);
    };

    const syncIfActive = () => {
      if (nativeSessionMatchesSource(latest.current.source)) {
        notify(controller.state);
      }
    };

    window.addEventListener('background-playback-state', onNativeEvent);
    document.addEventListener('visibilitychange', syncIfActive);
    syncIfActive();
    return () => {
      disposed = true;
      window.removeEventListener('background-playback-state', onNativeEvent);
      document.removeEventListener('visibilitychange', syncIfActive);
      if (disposed) void nativeVideoPresentation(false).catch(reportPlaybackError);
    };
  }, [options.source]);

  useEffect(() => {
    if (!isAndroidApp() || !options.source || !nativeSessionMatchesSource(options.source)) return;
    void controller.syncSession({
      loop: options.loop,
      autoAdvance: options.autoAdvance ?? false,
      videoPresentation: typeof options.videoPresentation === 'function' ? options.videoPresentation() : options.videoPresentation,
    }).catch(reportPlaybackError);
  }, [options.source, options.loop?.start, options.loop?.end, options.autoAdvance, options.videoPresentation]);

  useEffect(() => {
    if (!isAndroidApp()) return;
    const wantVideo = typeof options.videoPresentation === 'function' ? options.videoPresentation() : options.videoPresentation;
    if (!wantVideo || !nativeSessionMatchesSource(options.source)) {
      void nativeVideoPresentation(false).catch(reportPlaybackError);
      return;
    }
    const anchor = options.videoAnchor;
    if (!anchor) return;
    let frame = 0;
    const layout = () => {
      const el = anchor();
      if (!el || !nativeSessionMatchesSource(latest.current.source)) return;
      void nativeVideoPresentation(true, boundsFromElement(el)).catch(reportPlaybackError);
    };
    layout();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => layout()) : null;
    const el = anchor();
    ro?.observe(el ?? document.body);
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') layout();
      else void nativeVideoPresentation(false).catch(reportPlaybackError);
    });
    return () => {
      ro?.disconnect();
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
      void nativeVideoPresentation(false).catch(reportPlaybackError);
    };
  }, [options.source, options.videoPresentation, options.videoAnchor]);
}

export { nativePlaybackAudible, nativeSessionMatchesSource };