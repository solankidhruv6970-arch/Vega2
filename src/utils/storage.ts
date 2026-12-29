import type { CachedFeed, DownloadEntry, MediaItem, MediaSource, VegaSettings, WatchProgress } from '../types';

const KEYS = {
  sources: 'vega_sources_v1',
  selectedSource: 'vega_selected_source_v1',
  feedCache: 'vega_feed_cache_v4',
  watchlist: 'vega_watchlist_v1',
  progress: 'vega_watch_progress_v1',
  downloads: 'vega_downloads_v1',
  settings: 'vega_settings_v1',
} as const;

export const DEFAULT_SETTINGS: VegaSettings = {
  gridColumns: 'auto',
  cardDensity: 'comfortable',
  defaultSpeed: 1,
  skipSeconds: 10,
  autoRotate: true,
  autoPlayNext: true,
  subtitleSize: 'medium',
  subtitleBackground: 'subtle',
  defaultSubtitleLang: 'en',
  showCachedNotice: true,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadSources(): MediaSource[] | null {
  try {
    const raw = window.localStorage.getItem(KEYS.sources);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveSources(sources: MediaSource[]): void {
  writeJson(KEYS.sources, sources);
}

export function loadSelectedSourceId(): string | null {
  try {
    return window.localStorage.getItem(KEYS.selectedSource);
  } catch {
    return null;
  }
}

export function saveSelectedSourceId(id: string): void {
  try {
    window.localStorage.setItem(KEYS.selectedSource, id);
  } catch {
    // ignore
  }
}

export function loadFeedCache(): Record<string, CachedFeed> {
  try {
    window.localStorage.removeItem('vega_feed_cache_v1');
    window.localStorage.removeItem('vega_feed_cache_v2');
    window.localStorage.removeItem('vega_feed_cache_v3');
  } catch {
    // ignore
  }
  return readJson<Record<string, CachedFeed>>(KEYS.feedCache, {});
}

export function saveFeedCache(cache: Record<string, CachedFeed>): void {
  writeJson(KEYS.feedCache, cache);
}

export function loadWatchlist(): MediaItem[] {
  return readJson<MediaItem[]>(KEYS.watchlist, []);
}

export function saveWatchlist(items: MediaItem[]): void {
  writeJson(KEYS.watchlist, items);
}

export function loadWatchProgress(): Record<string, WatchProgress> {
  return readJson<Record<string, WatchProgress>>(KEYS.progress, {});
}

export function saveWatchProgress(progress: Record<string, WatchProgress>): void {
  writeJson(KEYS.progress, progress);
}

export function loadDownloads(): DownloadEntry[] {
  return readJson<DownloadEntry[]>(KEYS.downloads, []);
}

export function saveDownloads(entries: DownloadEntry[]): void {
  writeJson(KEYS.downloads, entries);
}

export function loadSettings(): VegaSettings {
  return { ...DEFAULT_SETTINGS, ...readJson<Partial<VegaSettings>>(KEYS.settings, {}) };
}

export function saveSettings(settings: VegaSettings): void {
  writeJson(KEYS.settings, settings);
}

export function clearCachedFeeds(): void {
  try {
    window.localStorage.removeItem(KEYS.feedCache);
    window.localStorage.removeItem('vega_feed_cache_v1');
    window.localStorage.removeItem('vega_feed_cache_v2');
    window.localStorage.removeItem('vega_feed_cache_v3');
  } catch {
    // ignore
  }
}

export function clearAllVegaData(): void {
  try {
    Object.values(KEYS).forEach((key) => window.localStorage.removeItem(key));
    window.localStorage.removeItem('vega_feed_cache_v1');
    window.localStorage.removeItem('vega_feed_cache_v2');
    window.localStorage.removeItem('vega_feed_cache_v3');
  } catch {
    // ignore
  }
}
