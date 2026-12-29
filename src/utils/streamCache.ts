import type { EpisodeItem, RelatedVideoItem, SeasonGroup, SubtitleTrack } from '../types';

export interface CachedResolvedStream {
  ok: boolean;
  reason?: string;
  mediaUrl?: string;
  embedUrl?: string;
  isHls?: boolean;
  downloadable?: boolean;
  referer?: string;
  title?: string;
  description?: string;
  thumbnail?: string;
  year?: string;
  subtitles?: SubtitleTrack[];
  episodes?: EpisodeItem[];
  seasons?: SeasonGroup[];
  relatedItems?: RelatedVideoItem[];
  episodesReason?: string;
  candidates?: Array<{
    mediaUrl?: string;
    embedUrl?: string;
    isHls?: boolean;
    downloadable?: boolean;
    label?: string;
  }>;
  cachedAt: number;
}

const STREAM_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes
const MAX_CACHE_ENTRIES = 80;
const SESSION_KEY = 'vega_resolved_streams_v2';

const memoryCache = new Map<string, CachedResolvedStream>();
const inFlightRequests = new Map<string, Promise<CachedResolvedStream>>();
let hydratedFromSession = false;

function normalizeKey(pageUrl: string): string {
  return pageUrl.trim().replace(/#.*$/, '');
}

function hydrateSessionCache(): void {
  if (hydratedFromSession || typeof sessionStorage === 'undefined') return;
  hydratedFromSession = true;
  try {
    sessionStorage.removeItem('vega_resolved_streams_v1');
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedResolvedStream>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && entry.ok && now - entry.cachedAt < STREAM_CACHE_TTL_MS) {
        memoryCache.set(key, entry);
      }
    }
  } catch {
    // ignore storage errors
  }
}

function persistSessionCache(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    const obj: Record<string, CachedResolvedStream> = {};
    const entries = Array.from(memoryCache.entries()).slice(-MAX_CACHE_ENTRIES);
    for (const [k, v] of entries) {
      if (v.ok) obj[k] = v;
    }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(obj));
  } catch {
    // ignore quota errors
  }
}

export function getCachedStream(pageUrl: string | undefined): CachedResolvedStream | null {
  if (!pageUrl || pageUrl.startsWith('local://')) return null;
  hydrateSessionCache();
  const key = normalizeKey(pageUrl);
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > STREAM_CACHE_TTL_MS) {
    memoryCache.delete(key);
    return null;
  }
  return entry;
}

export function setCachedStream(pageUrl: string, entry: CachedResolvedStream): void {
  if (!pageUrl || pageUrl.startsWith('local://') || !entry.ok) return;
  hydrateSessionCache();
  const key = normalizeKey(pageUrl);
  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, entry);
  persistSessionCache();
}

export function evictCachedStream(pageUrl: string | undefined): void {
  if (!pageUrl) return;
  hydrateSessionCache();
  memoryCache.delete(normalizeKey(pageUrl));
  persistSessionCache();
}

export function clearStreamCacheForTests(): void {
  memoryCache.clear();
  inFlightRequests.clear();
}

export async function resolveStreamWithCache(
  pageUrl: string,
  options?: { forceRefresh?: boolean; signal?: AbortSignal }
): Promise<CachedResolvedStream> {
  const key = normalizeKey(pageUrl);
  if (options?.forceRefresh) {
    evictCachedStream(key);
  } else {
    const hit = getCachedStream(key);
    if (hit) return hit;
  }

  const existingFlight = inFlightRequests.get(key);
  if (existingFlight && !options?.forceRefresh) {
    return existingFlight;
  }

  const task = (async (): Promise<CachedResolvedStream> => {
    const res = await fetch('/api/resolve-video', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageUrl: key,
        forceRefresh: Boolean(options?.forceRefresh),
      }),
      signal: options?.signal,
    });
    let data: Omit<CachedResolvedStream, 'cachedAt'>;
    try {
      data = await res.json();
    } catch {
      return {
        ok: false,
        reason: `Could not load this video page (server returned ${res.status}).`,
        cachedAt: Date.now(),
      };
    }
    const result: CachedResolvedStream = {
      ...data,
      ok: Boolean(res.ok && data.ok),
      cachedAt: Date.now(),
    };
    if (result.ok) {
      setCachedStream(key, result);
    }
    return result;
  })();

  if (!options?.signal) {
    inFlightRequests.set(key, task);
    task.finally(() => {
      if (inFlightRequests.get(key) === task) {
        inFlightRequests.delete(key);
      }
    });
  }

  return task;
}

/**
 * Fire-and-forget pre-resolve when a user opens a movie or series details page
 * so playback starts instantly on tap.
 */
export function prefetchStream(pageUrl: string | undefined): void {
  if (!pageUrl || pageUrl.startsWith('local://') || !/^https?:\/\//i.test(pageUrl)) return;
  if (getCachedStream(pageUrl)) return;
  resolveStreamWithCache(pageUrl).catch(() => {
    // Silent prefetch failure; real tap will surface any error cleanly
  });
}

export async function clearServerCache(): Promise<void> {
  await fetch('/api/cache-clear', { method: 'POST' });
  memoryCache.clear();
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem('vega_resolved_streams_v1');
    }
  } catch {
    // ignore
  }
}

