export interface CachedResolveEntry {
  data: unknown;
  expiresAt: number;
}

export interface CachedMediaChunk {
  url: string;
  referer: string | null;
  contentType: string;
  bytes: Buffer;
  totalLength: number | null;
  isComplete: boolean;
  isHlsPlaylist: boolean;
  storedAt: number;
  expiresAt: number;
}

const DEFAULT_RESOLVE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MEDIA_TTL_MS = 10 * 60 * 1000;
const MAX_RESOLVE_ENTRIES = 200;
const MAX_MEDIA_CACHE_BYTES = 24 * 1024 * 1024; // 24 MB hard cap

const resolveMap = new Map<string, CachedResolveEntry>();
const mediaMap = new Map<string, CachedMediaChunk>();
let mediaCacheBytes = 0;

export function normalizeCacheKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = '';
    return u.toString();
  } catch {
    return rawUrl.trim().replace(/#.*$/, '');
  }
}

export function mediaCacheKey(rawUrl: string, referer: string | null): string {
  return `${normalizeCacheKey(rawUrl)}::${referer ? normalizeCacheKey(referer) : ''}`;
}

export function getCachedResolve<T>(pageUrl: string): T | null {
  const key = normalizeCacheKey(pageUrl);
  const entry = resolveMap.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    resolveMap.delete(key);
    return null;
  }
  // Refresh LRU order
  resolveMap.delete(key);
  resolveMap.set(key, entry);
  return entry.data as T;
}

export function setCachedResolve(pageUrl: string, data: unknown, ttlMs = DEFAULT_RESOLVE_TTL_MS): void {
  const key = normalizeCacheKey(pageUrl);
  if (resolveMap.has(key)) {
    resolveMap.delete(key);
  }
  resolveMap.set(key, {
    data,
    expiresAt: Date.now() + ttlMs,
  });
  while (resolveMap.size > MAX_RESOLVE_ENTRIES) {
    const oldestKey = resolveMap.keys().next().value;
    if (oldestKey === undefined) break;
    resolveMap.delete(oldestKey);
  }
}

function pruneExpiredMedia(): void {
  const now = Date.now();
  for (const [k, entry] of mediaMap) {
    if (now > entry.expiresAt) {
      mediaCacheBytes = Math.max(0, mediaCacheBytes - entry.bytes.byteLength);
      mediaMap.delete(k);
    }
  }
}

export function getCachedMediaChunk(url: string, referer: string | null): CachedMediaChunk | null {
  const exactKey = mediaCacheKey(url, referer);
  let entry = mediaMap.get(exactKey);
  let usedKey = exactKey;
  if (!entry && referer) {
    const fallbackKey = mediaCacheKey(url, null);
    entry = mediaMap.get(fallbackKey);
    usedKey = fallbackKey;
  }
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    mediaCacheBytes = Math.max(0, mediaCacheBytes - entry.bytes.byteLength);
    mediaMap.delete(usedKey);
    return null;
  }
  // Refresh LRU order
  mediaMap.delete(usedKey);
  mediaMap.set(usedKey, entry);
  return entry;
}

export function setCachedMediaChunk(
  chunk: Omit<CachedMediaChunk, 'storedAt' | 'expiresAt'>,
  ttlMs = DEFAULT_MEDIA_TTL_MS
): boolean {
  if (!chunk.bytes || chunk.bytes.byteLength === 0) return false;
  if (chunk.bytes.byteLength > 4 * 1024 * 1024) return false; // Never store >4 MB single entry

  pruneExpiredMedia();
  const key = mediaCacheKey(chunk.url, chunk.referer);
  const existing = mediaMap.get(key);
  if (existing) {
    mediaCacheBytes = Math.max(0, mediaCacheBytes - existing.bytes.byteLength);
    mediaMap.delete(key);
  }

  while (mediaCacheBytes + chunk.bytes.byteLength > MAX_MEDIA_CACHE_BYTES && mediaMap.size > 0) {
    const oldestKey = mediaMap.keys().next().value;
    if (oldestKey === undefined) break;
    const oldEntry = mediaMap.get(oldestKey);
    if (oldEntry) {
      mediaCacheBytes = Math.max(0, mediaCacheBytes - oldEntry.bytes.byteLength);
    }
    mediaMap.delete(oldestKey);
  }

  mediaMap.set(key, {
    ...chunk,
    storedAt: Date.now(),
    expiresAt: Date.now() + ttlMs,
  });
  mediaCacheBytes += chunk.bytes.byteLength;
  return true;
}

export interface SlicedRangeResult {
  status: 200 | 206;
  slice: Buffer;
  contentRange?: string;
}

/**
 * Serves a request strictly from the cached prefix chunk if the requested byte range
 * falls completely within the cached bytes (returns null on cache miss for higher offsets).
 */
export function sliceCachedChunkForRange(
  chunk: CachedMediaChunk,
  rangeHeader: string | null
): SlicedRangeResult | null {
  const cachedLen = chunk.bytes.byteLength;
  if (cachedLen === 0) return null;

  if (!rangeHeader) {
    if (!chunk.isComplete) return null;
    return { status: 200, slice: chunk.bytes };
  }

  const m = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!m) return null;
  const startStr = m[1];
  const endStr = m[2];
  if (!startStr && !endStr) return null;

  if (!startStr) {
    // Suffix range (bytes=-N) only servable when full object is cached
    if (!chunk.isComplete) return null;
    const suffixLen = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    const start = Math.max(0, cachedLen - suffixLen);
    const slice = chunk.bytes.subarray(start, cachedLen);
    return {
      status: 206,
      slice,
      contentRange: `bytes ${start}-${cachedLen - 1}/${cachedLen}`,
    };
  }

  const start = Number.parseInt(startStr, 10);
  if (!Number.isFinite(start) || start < 0) return null;

  // Determine requested end (default to end of cached prefix if open-ended)
  const totalKnown = chunk.totalLength ?? (chunk.isComplete ? cachedLen : null);
  let end: number;
  if (endStr) {
    end = Number.parseInt(endStr, 10);
    if (!Number.isFinite(end) || end < start) return null;
    if (totalKnown !== null) {
      end = Math.min(end, totalKnown - 1);
    }
    if (end >= cachedLen) {
      // Requested bytes exceed our warm prefix — let upstream stream it cleanly
      return null;
    }
  } else {
    // Open-ended Range (bytes=0-): serve cached prefix instantly so playback starts without waiting
    if (start >= cachedLen) return null;
    end = cachedLen - 1;
  }

  const slice = chunk.bytes.subarray(start, end + 1);
  const totalLabel = totalKnown !== null ? String(totalKnown) : '*';
  return {
    status: 206,
    slice,
    contentRange: `bytes ${start}-${end}/${totalLabel}`,
  };
}

export function getMediaCacheStats(): {
  resolveEntries: number;
  mediaEntries: number;
  totalBytes: number;
  maxBytes: number;
} {
  pruneExpiredMedia();
  return {
    resolveEntries: resolveMap.size,
    mediaEntries: mediaMap.size,
    totalBytes: mediaCacheBytes,
    maxBytes: MAX_MEDIA_CACHE_BYTES,
  };
}

export function clearMediaCaches(): void {
  resolveMap.clear();
  mediaMap.clear();
  mediaCacheBytes = 0;
}
