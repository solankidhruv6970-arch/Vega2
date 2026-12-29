import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { load } from 'cheerio';
import { assertSafePublicUrl, readBodyWithLimit, safeFetch } from './server/urlGuard.ts';
import {
  cleanText,
  extractFromHtml,
  mergeSeasonGroups,
  resolveSafeUrl,
  resolveVideoFromHtml,
  toOfficialEmbedUrl,
} from './server/extractor.ts';
import { escapeHtml, renderVideosOnlyBrowserHtml } from './server/browserView.ts';
import {
  detectBinaryMediaMime,
  formatUpstreamErrorMessage,
  getOriginSafe,
  inferMediaContentType,
  isAllowedProxyContentType,
  isHlsUrlOrType,
  isHtmlHeadBytes,
  parseRangeHeader,
} from './server/proxyHelpers.ts';
import {
  clearMediaCaches,
  getCachedMediaChunk,
  getCachedResolve,
  getMediaCacheStats,
  setCachedMediaChunk,
  setCachedResolve,
  sliceCachedChunkForRange,
} from './server/mediaCache.ts';
import { streamHlsDownload } from './server/hlsDownloader.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// Security headers for app responses
app.use((_, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

// Proxy MIME inference and allowlist live in ./server/proxyHelpers.ts

function sanitizeReferer(rawRef: string | undefined): string | null {
  if (!rawRef || typeof rawRef !== 'string') return null;
  if (rawRef.includes('\r') || rawRef.includes('\n')) return null;
  try {
    const parsed = new URL(rawRef.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function rewriteHlsPlaylist(playlistText: string, playlistUrl: string, referer: string | null): string {
  const makeProxy = (rawTarget: string): string => {
    const abs = resolveSafeUrl(rawTarget, playlistUrl);
    if (!abs) return rawTarget;
    const params = new URLSearchParams({ url: abs, seg: '1' });
    if (referer) params.set('ref', referer);
    return `/api/proxy?${params.toString()}`;
  };

  return playlistText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, #EXT-X-I-FRAME-STREAM-INF, etc.
        return line.replace(/URI="([^"]+)"/gi, (_, uri) => `URI="${makeProxy(uri)}"`);
      }
      return makeProxy(trimmed);
    })
    .join('\n');
}

function sanitizeFilename(input: string): string {
  return (
    input
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'vega_media'
  );
}

async function safeFetchWithRetry(
  url: string,
  options: Parameters<typeof safeFetch>[1] = {},
  retries = 1
): Promise<Awaited<ReturnType<typeof safeFetch>>> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const result = await safeFetch(url, options);
      if (
        attempt < retries &&
        (result.response.status === 429 ||
          result.response.status === 502 ||
          result.response.status === 503 ||
          result.response.status === 504)
      ) {
        await result.response.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        continue;
      }
      return result;
    } catch (err) {
      lastErr = err;
      const msg = (err as Error)?.message || '';
      const isPermanent = /restricted network|invalid|unsupported/i.test(msg);
      if (isPermanent || attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Could not connect to that site.');
}

// POST /api/extract — Fetches a public website page and extracts photos, videos, titles, pagination, search form
app.post('/api/extract', async (req, res) => {
  try {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ ok: false, reason: 'Please enter a valid web link.' });
    }
    res.setHeader('Cache-Control', 'no-store');

    // Open Internet Archive details pages return direct MP4/WebM files immediately
    try {
      const ia = await tryResolveInternetArchiveItem(rawUrl);
      if (ia && ia.ok && typeof ia.mediaUrl === 'string') {
        return res.json({
          ok: true,
          siteTitle: typeof ia.title === 'string' ? ia.title : 'Internet Archive',
          year: typeof ia.year === 'string' ? ia.year : undefined,
          description: typeof ia.description === 'string' ? ia.description : undefined,
          items: [
            {
              id: `ia-${Buffer.from(rawUrl).toString('hex').slice(0, 14)}`,
              kind: 'video',
              title: typeof ia.title === 'string' ? ia.title : 'Internet Archive video',
              thumbnail: typeof ia.thumbnail === 'string' ? ia.thumbnail : '',
              mediaUrl: ia.mediaUrl,
              pageUrl: rawUrl,
              description: typeof ia.description === 'string' ? ia.description : undefined,
              isHls: Boolean(ia.isHls),
              downloadable: true,
              needsResolve: false,
              referer: 'https://archive.org/',
              episodes: Array.isArray(ia.episodes) ? ia.episodes : undefined,
            },
          ],
          nextPageUrl: null,
          searchTemplate: null,
          episodes: Array.isArray(ia.episodes) ? ia.episodes : [],
        });
      }
    } catch {
      // Fall through to standard page extraction
    }

    const { response, finalUrl } = await safeFetchWithRetry(rawUrl, { timeoutMs: 18000 }, 1);
    const contentType = response.headers.get('content-type') || '';

    // Direct image/video URL support
    if (contentType.startsWith('image/')) {
      return res.json({
        ok: true,
        siteTitle: new URL(finalUrl).hostname.replace(/^www\./, ''),
        items: [
          {
            id: 'direct-image',
            kind: 'photo',
            title: decodeURIComponent(new URL(finalUrl).pathname.split('/').pop() || 'Photo'),
            thumbnail: finalUrl,
            mediaUrl: finalUrl,
            pageUrl: finalUrl,
            mimeType: contentType.split(';')[0],
            downloadable: true,
          },
        ],
        nextPageUrl: null,
        searchTemplate: null,
        episodes: [],
      });
    }

    const isHtmlResponse = /text\/html|application\/xhtml\+xml/i.test(contentType);
    if (
      !isHtmlResponse &&
      (contentType.startsWith('video/') ||
        contentType.includes('mpegurl') ||
        /\.m3u8(\?|#|$)/i.test(finalUrl) ||
        /\.(mp4|webm|m4v|mov|mkv|ogv)(\?|#|$)/i.test(finalUrl))
    ) {
      const isHls = contentType.includes('mpegurl') || /\.m3u8(\?|#|$)/i.test(finalUrl);
      return res.json({
        ok: true,
        siteTitle: new URL(finalUrl).hostname.replace(/^www\./, ''),
        items: [
          {
            id: 'direct-video',
            kind: 'video',
            title: decodeURIComponent(new URL(finalUrl).pathname.split('/').pop() || 'Video'),
            thumbnail: '',
            mediaUrl: finalUrl,
            pageUrl: finalUrl,
            mimeType: contentType.split(';')[0],
            downloadable: true,
            isHls,
          },
        ],
        nextPageUrl: null,
        searchTemplate: null,
        episodes: [],
      });
    }

    const html = await readBodyWithLimit(response, 4 * 1024 * 1024);
    const extracted = extractFromHtml(html, finalUrl, response.status);

    if (extracted.blocked) {
      return res.json({
        ok: false,
        blocked: true,
        reason: extracted.reason,
        siteTitle: extracted.siteTitle,
        items: [],
        nextPageUrl: null,
        searchTemplate: null,
        episodes: [],
      });
    }

    const directItems = extracted.items.map((entry) => {
      if (entry.kind !== 'video') return entry;
      const isDirectFile =
        Boolean(entry.mediaUrl) &&
        entry.mediaUrl !== entry.embedUrl &&
        /\.(mp4|webm|m4v|mov|mkv|ogv|m3u8)(\?|#|$)/i.test(entry.mediaUrl);
      if (isDirectFile) {
        return { ...entry, embedUrl: undefined, needsResolve: false };
      }
      const officialEmbed =
        toOfficialEmbedUrl(entry.pageUrl || '') ||
        toOfficialEmbedUrl(entry.embedUrl || '') ||
        toOfficialEmbedUrl(entry.mediaUrl || '');
      if (officialEmbed) {
        return {
          ...entry,
          embedUrl: officialEmbed,
          mediaUrl: entry.mediaUrl || officialEmbed,
          needsResolve: false,
          downloadable: false,
        };
      }
      return {
        ...entry,
        embedUrl: undefined,
        needsResolve: Boolean(entry.pageUrl || entry.mediaUrl),
        downloadable: false,
      };
    });

    return res.json({
      ok: true,
      ...extracted,
      items: directItems,
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      reason: (err as Error)?.message || 'Unable to load this source right now.',
    });
  }
});

// POST /api/search-site — Searches inside a single source using its own search form/URL
app.post('/api/search-site', async (req, res) => {
  try {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const urlTemplate =
      typeof req.body?.searchTemplate?.urlTemplate === 'string'
        ? req.body.searchTemplate.urlTemplate.trim()
        : '';

    if (!query) {
      return res.status(400).json({ ok: false, supported: true, items: [], reason: 'Enter a search term.' });
    }
    if (!urlTemplate || !urlTemplate.includes('{query}')) {
      return res.json({
        ok: false,
        supported: false,
        items: [],
        reason: 'This source does not provide a search form.',
      });
    }

    const targetUrl = urlTemplate.replace('{query}', encodeURIComponent(query));
    const { response, finalUrl } = await safeFetch(targetUrl, { timeoutMs: 12000 });
    const html = await readBodyWithLimit(response, 4 * 1024 * 1024);
    const extracted = extractFromHtml(html, finalUrl, response.status);

    if (extracted.blocked) {
      return res.json({
        ok: false,
        supported: true,
        blocked: true,
        items: [],
        reason: extracted.reason,
      });
    }

    return res.json({
      ok: true,
      supported: true,
      items: extracted.items,
      nextPageUrl: extracted.nextPageUrl,
    });
  } catch (err) {
    return res.json({
      ok: false,
      supported: true,
      items: [],
      reason: (err as Error)?.message || 'Site search failed. Showing loaded titles instead.',
    });
  }
});

// GET /api/discover?q=... — Safe web discovery for the Add Source in-app browser
app.get('/api/discover', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q || q.length > 120) {
      return res.status(400).json({ ok: false, results: [], reason: 'Enter a site name or topic to search.' });
    }

    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
    const { response } = await safeFetch(searchUrl, { timeoutMs: 10000 });
    const html = await readBodyWithLimit(response, 2 * 1024 * 1024);
    const $ = load(html);

    const results: Array<{ title: string; url: string; snippet: string }> = [];
    $('.result').each((_, el) => {
      if (results.length >= 10) return;
      const node = $(el);
      const linkEl = node.find('.result__a').first();
      const rawHref = linkEl.attr('href') || '';
      let resolved = rawHref;

      // DuckDuckGo wraps links in /l/?uddg=<encoded>
      if (rawHref.includes('uddg=')) {
        try {
          const u = new URL(rawHref, 'https://duckduckgo.com');
          const uddg = u.searchParams.get('uddg');
          if (uddg) resolved = decodeURIComponent(uddg);
        } catch {
          // keep rawHref
        }
      }

      const safeHref = resolveSafeUrl(resolved, 'https://duckduckgo.com');
      const title = cleanText(linkEl.text());
      const snippet = cleanText(node.find('.result__snippet').text());
      if (safeHref && title) {
        results.push({ title, url: safeHref, snippet });
      }
    });

    return res.json({ ok: true, results });
  } catch (err) {
    return res.json({
      ok: false,
      results: [],
      reason: (err as Error)?.message || 'Could not search right now. Try pasting a direct link instead.',
    });
  }
});

// GET /api/browse?url=... — Safe preview metadata for the Add Source in-app browser
app.get('/api/browse', async (req, res) => {
  try {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ ok: false, reason: 'Missing link.' });
    }
    res.setHeader('Cache-Control', 'no-store');

    try {
      const ia = await tryResolveInternetArchiveItem(rawUrl);
      if (ia && ia.ok && typeof ia.mediaUrl === 'string') {
        const videoList = Array.isArray(ia.episodes) && ia.episodes.length > 0
          ? (ia.episodes as Array<Record<string, unknown>>).map((ep) => ({
              id: String(ep.id || 'ia-vid'),
              title: String(ep.title || ia.title || 'Video'),
              thumbnail: typeof ia.thumbnail === 'string' ? ia.thumbnail : '',
              pageUrl: rawUrl,
              mediaUrl: String(ep.mediaUrl || ia.mediaUrl),
              isHls: Boolean(ep.isHls),
              downloadable: true,
              needsResolve: false,
            }))
          : [
              {
                id: `ia-${Buffer.from(rawUrl).toString('hex').slice(0, 14)}`,
                title: typeof ia.title === 'string' ? ia.title : 'Internet Archive video',
                thumbnail: typeof ia.thumbnail === 'string' ? ia.thumbnail : '',
                pageUrl: rawUrl,
                mediaUrl: ia.mediaUrl,
                isHls: Boolean(ia.isHls),
                downloadable: true,
                needsResolve: false,
              },
            ];
        return res.json({
          ok: true,
          preview: {
            title: typeof ia.title === 'string' ? ia.title : 'Internet Archive',
            url: rawUrl,
            description: typeof ia.description === 'string' ? ia.description : undefined,
            photoCount: 0,
            videoCount: videoList.length,
            sampleThumbnails: ia.thumbnail ? [String(ia.thumbnail)] : [],
            videos: videoList,
          },
        });
      }
    } catch {
      // Fall through to HTML preview
    }

    const { response, finalUrl } = await safeFetch(rawUrl, { timeoutMs: 10000 });
    const html = await readBodyWithLimit(response, 3 * 1024 * 1024);
    const extracted = extractFromHtml(html, finalUrl, response.status);

    if (extracted.blocked) {
      return res.json({
        ok: true,
        preview: {
          title: extracted.siteTitle,
          url: finalUrl,
          photoCount: 0,
          videoCount: 0,
          sampleThumbnails: [],
          blocked: true,
          reason: extracted.reason,
        },
      });
    }

    const videoItems = extracted.items
      .filter((i) => i.kind === 'video')
      .map((i) => {
        const officialEmbed =
          toOfficialEmbedUrl(i.pageUrl || '') ||
          toOfficialEmbedUrl(i.embedUrl || '') ||
          toOfficialEmbedUrl(i.mediaUrl || '');
        const isDirect =
          Boolean(i.mediaUrl) &&
          i.mediaUrl !== i.embedUrl &&
          /\.(mp4|webm|m4v|mov|mkv|ogv|m3u8)(\?|#|$)/i.test(i.mediaUrl);
        return {
          id: i.id,
          title: i.title,
          thumbnail: i.thumbnail || '',
          pageUrl: i.pageUrl || i.mediaUrl || finalUrl,
          mediaUrl: isDirect ? i.mediaUrl : officialEmbed || i.mediaUrl || i.pageUrl || finalUrl,
          embedUrl: officialEmbed || undefined,
          duration: i.duration,
          isHls: Boolean(isDirect && /\.m3u8(\?|#|$)/i.test(i.mediaUrl)),
          downloadable: Boolean(isDirect),
          needsResolve: !isDirect && !officialEmbed,
        };
      });
    const photoCount = extracted.items.filter((i) => i.kind === 'photo').length;
    const videoCount = videoItems.length;
    const sampleThumbnails = videoItems
      .map((i) => i.thumbnail)
      .filter(Boolean)
      .slice(0, 4);

    return res.json({
      ok: true,
      preview: {
        title: extracted.siteTitle,
        url: finalUrl,
        iconUrl: extracted.siteIcon,
        description: extracted.description,
        photoCount,
        videoCount,
        sampleThumbnails,
        videos: videoItems,
      },
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      reason: (err as Error)?.message || 'Could not preview that site.',
    });
  }
});

// GET /api/info?url=... — Detailed metadata (poster, description, video, episodes)
app.get('/api/info', async (req, res) => {
  try {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ ok: false, reason: 'Missing page link.' });
    }

    const { response, finalUrl } = await safeFetch(rawUrl, { timeoutMs: 10000 });
    const html = await readBodyWithLimit(response, 3 * 1024 * 1024);
    const extracted = extractFromHtml(html, finalUrl, response.status);

    let mergedSeasons = extracted.seasons;
    let mergedEpisodes = extracted.episodes;

    // Fetch additional linked season pages in parallel (bounded to 6 extra seasons)
    if (!extracted.blocked && extracted.seasonLinks?.length) {
      const existingNums = new Set(extracted.seasons.map((s) => s.seasonNumber));
      const pendingLinks = extracted.seasonLinks
        .filter((sl) => !existingNums.has(sl.seasonNumber))
        .slice(0, 6);

      if (pendingLinks.length > 0) {
        const results = await Promise.allSettled(
          pendingLinks.map(async (sl) => {
            const subRes = await safeFetch(sl.url, { timeoutMs: 7000 });
            const subHtml = await readBodyWithLimit(subRes.response, 2 * 1024 * 1024);
            const subExtracted = extractFromHtml(subHtml, subRes.finalUrl, subRes.response.status);
            if (subExtracted.blocked) return null;
            const tagged = subExtracted.episodes.map((ep) => ({
              ...ep,
              season: sl.seasonNumber,
              seasonLabel: sl.label,
            }));
            return {
              seasonNumber: sl.seasonNumber,
              label: sl.label,
              pageUrl: subRes.finalUrl,
              episodes: tagged,
            };
          })
        );

        const extraGroups = results.flatMap((r) =>
          r.status === 'fulfilled' && r.value && r.value.episodes.length > 0 ? [r.value] : []
        );

        if (extraGroups.length > 0) {
          const merged = mergeSeasonGroups([...extracted.seasons, ...extraGroups]);
          mergedSeasons = merged.seasons;
          mergedEpisodes = merged.episodes;
        }
      }
    }

    return res.json({
      ok: !extracted.blocked,
      ...extracted,
      seasons: mergedSeasons,
      episodes: mergedEpisodes,
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      reason: (err as Error)?.message || 'Could not load item details.',
    });
  }
});

interface ArchiveFileEntry {
  name?: string;
  format?: string;
  source?: string;
  private?: string | boolean;
  title?: string;
  size?: string | number;
}

function encodeArchivePath(fileName: string): string {
  return fileName
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

async function tryResolveInternetArchiveItem(
  rawUrl: string
): Promise<Record<string, unknown> | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'archive.org' && host !== 'www.archive.org') return null;

  const match = parsed.pathname.match(/^\/(?:details|download)\/([^/?#]+)/i);
  if (!match || !match[1]) return null;
  if (/^\/download\//i.test(parsed.pathname) && /\.(mp4|webm|m4v|mov|mkv|ogv|m3u8)$/i.test(parsed.pathname)) {
    return null; // Already a direct file URL
  }

  const identifier = decodeURIComponent(match[1]);
  if (!/^[a-zA-Z0-9._-]+$/.test(identifier)) return null;

  const metaUrl = `https://archive.org/metadata/${encodeURIComponent(identifier)}`;
  const { response } = await safeFetch(metaUrl, { timeoutMs: 10000 });
  if (!response.ok) return null;

  const jsonText = await readBodyWithLimit(response, 2 * 1024 * 1024);
  const payload = JSON.parse(jsonText) as {
    is_dark?: boolean;
    metadata?: {
      title?: string | string[];
      description?: string | string[];
      year?: string | string[];
      date?: string | string[];
      'access-restricted-item'?: string | boolean;
    };
    files?: ArchiveFileEntry[];
  };

  const restricted =
    payload.is_dark === true ||
    payload.metadata?.['access-restricted-item'] === true ||
    String(payload.metadata?.['access-restricted-item'] || '').toLowerCase() === 'true';

  if (restricted) {
    return {
      ok: false,
      blocked: true,
      reason: 'This Internet Archive item is restricted and cannot be played directly in Vega.',
    };
  }

  const files = Array.isArray(payload.files) ? payload.files : [];
  const playableFiles = files.filter((f) => {
    if (!f?.name) return false;
    if (f.private === true || String(f.private).toLowerCase() === 'true') return false;
    return /\.(mp4|webm|m4v|ogv|m3u8)$/i.test(f.name);
  });

  if (playableFiles.length === 0) return null;

  // Prefer H.264 MP4, then WebM, then M4V/OGV/M3U8, preferring original/smaller derivative if many
  const scoreFile = (f: ArchiveFileEntry): number => {
    const name = (f.name || '').toLowerCase();
    const fmt = (f.format || '').toLowerCase();
    let score = 0;
    if (name.endsWith('.mp4')) score += 100;
    else if (name.endsWith('.webm')) score += 80;
    else if (name.endsWith('.m3u8')) score += 70;
    else if (name.endsWith('.m4v')) score += 60;
    else score += 30;
    if (fmt.includes('h.264') || fmt.includes('mpeg4')) score += 20;
    if (name.includes('.ia.mp4')) score -= 5;
    if (f.source === 'original') score += 5;
    return score;
  };

  const sorted = [...playableFiles].sort((a, b) => scoreFile(b) - scoreFile(a));
  const best = sorted[0];
  const makeUrl = (name: string) =>
    `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeArchivePath(name)}`;

  const titleRaw = Array.isArray(payload.metadata?.title)
    ? payload.metadata?.title[0]
    : payload.metadata?.title;
  const descRaw = Array.isArray(payload.metadata?.description)
    ? payload.metadata?.description[0]
    : payload.metadata?.description;
  const yearRaw = Array.isArray(payload.metadata?.year)
    ? payload.metadata?.year[0]
    : payload.metadata?.year || (Array.isArray(payload.metadata?.date) ? payload.metadata?.date[0] : payload.metadata?.date);

  const mediaUrl = makeUrl(best.name!);
  const isHls = /\.m3u8(\?|#|$)/i.test(mediaUrl);

  const candidates = sorted.slice(0, 6).map((f) => {
    const url = makeUrl(f.name!);
    return {
      mediaUrl: url,
      isHls: /\.m3u8(\?|#|$)/i.test(url),
      downloadable: true,
      label: f.format || (f.name?.split('/').pop() ?? 'Direct video'),
    };
  });

  const episodes = sorted.slice(0, 50).map((f, idx) => {
    const url = makeUrl(f.name!);
    const cleanFileTitle = f.title || (f.name || `Part ${idx + 1}`).split('/').pop()?.replace(/\.[^.]+$/, '') || `Part ${idx + 1}`;
    return {
      id: `ia-${identifier}-${idx + 1}`,
      number: idx + 1,
      title: cleanText(cleanFileTitle),
      pageUrl: rawUrl,
      mediaUrl: url,
      isHls: /\.m3u8(\?|#|$)/i.test(url),
      downloadable: true,
    };
  });

  return {
    ok: true,
    title: cleanText(titleRaw || identifier),
    description: descRaw ? cleanText(descRaw.replace(/<[^>]+>/g, ' ')) : undefined,
    year: yearRaw ? String(yearRaw).slice(0, 4) : undefined,
    thumbnail: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
    mediaUrl,
    isHls,
    downloadable: true,
    referer: 'https://archive.org/',
    candidates,
    episodes: sorted.length > 1 ? episodes : undefined,
  };
}

async function resolveVideoPage(
  rawUrl: string,
  reqOrigin: string | undefined,
  forceRefresh = false
): Promise<{ data: Record<string, unknown>; cacheHit: boolean }> {
  if (!forceRefresh) {
    const cached = getCachedResolve<Record<string, unknown>>(rawUrl);
    if (
      cached &&
      (cached.mediaUrl || (typeof cached.embedUrl === 'string' && toOfficialEmbedUrl(cached.embedUrl)))
    ) {
      return { data: cached, cacheHit: true };
    }
  }

  // Official embed players (YouTube, Vimeo, Dailymotion, Streamable, Rumble, OK.ru, Rutube, Archive.org)
  const directOfficialEmbed = toOfficialEmbedUrl(rawUrl);
  // Let Internet Archive details pages resolve to direct MP4/WebM files first!
  const isArchiveDetails = /^https?:\/\/(?:www\.)?archive\.org\/details\//i.test(rawUrl);
  if (directOfficialEmbed && !isArchiveDetails) {
    let metaTitle: string | undefined;
    let metaThumb: string | undefined;
    let metaDesc: string | undefined;
    try {
      const { response: pageRes, finalUrl: pageFinal } = await safeFetch(rawUrl, { timeoutMs: 7000 });
      const pageHtml = await readBodyWithLimit(pageRes, 1024 * 1024);
      const parsed = resolveVideoFromHtml(pageHtml, pageFinal, pageRes.status);
      metaTitle = parsed.title;
      metaThumb = parsed.thumbnail;
      metaDesc = parsed.description;
    } catch {
      // Embed URL is valid even if metadata fetch times out
    }
    const ytMatch = directOfficialEmbed.match(/youtube-nocookie\.com\/embed\/([a-zA-Z0-9_-]{6,})/i);
    const embedLabel = ytMatch
      ? 'YouTube player'
      : /vimeo/i.test(directOfficialEmbed)
        ? 'Vimeo player'
        : /dailymotion/i.test(directOfficialEmbed)
          ? 'Dailymotion player'
          : 'Official player';
    const officialPayload: Record<string, unknown> = {
      ok: true,
      embedUrl: directOfficialEmbed,
      downloadable: false,
      title: metaTitle || embedLabel.replace(' player', ' video'),
      thumbnail: metaThumb || (ytMatch ? `https://i.ytimg.com/vi/${ytMatch[1]}/hqdefault.jpg` : undefined),
      description: metaDesc,
      candidates: [
        {
          embedUrl: directOfficialEmbed,
          downloadable: false,
          label: embedLabel,
        },
      ],
    };
    setCachedResolve(rawUrl, officialPayload);
    return { data: officialPayload, cacheHit: false };
  }

  try {
    const archiveResult = await tryResolveInternetArchiveItem(rawUrl);
    if (archiveResult) {
      if (archiveResult.ok && archiveResult.mediaUrl) {
        setCachedResolve(rawUrl, archiveResult);
      }
      return { data: archiveResult, cacheHit: false };
    }
  } catch {
    // Fall through to normal HTML direct-link check if metadata API is unavailable
  }

  const { response, finalUrl } = await safeFetchWithRetry(rawUrl, { timeoutMs: 18000 }, 1);
  const contentType = (response.headers.get('content-type') || '').toLowerCase();

  const isHtmlResponse = /text\/html|application\/xhtml\+xml/i.test(contentType);
  if (
    !isHtmlResponse &&
    (contentType.startsWith('video/') ||
      contentType.includes('mpegurl') ||
      /\.m3u8(\?|#|$)/i.test(finalUrl) ||
      /\.(mp4|webm|m4v|mov|mkv|ogv)(\?|#|$)/i.test(finalUrl))
  ) {
    const isHls = contentType.includes('mpegurl') || /\.m3u8(\?|#|$)/i.test(finalUrl);
    const data: Record<string, unknown> = {
      ok: true,
      mediaUrl: finalUrl,
      isHls,
      downloadable: true,
      referer: new URL(finalUrl).origin + '/',
    };
    setCachedResolve(rawUrl, data);
    setCachedResolve(finalUrl, data);
    return { data, cacheHit: false };
  }

  const html = await readBodyWithLimit(response, 4 * 1024 * 1024);
  const resolved = resolveVideoFromHtml(html, finalUrl, response.status);

  // Kick off linked season page fetches IN PARALLEL with embed probing (bounded to 4 seasons & 2.8s max)
  // so multi-season pages never stall video playback startup!
  const seasonFetchPromise = (async () => {
    if (resolved.blocked || !resolved.seasonLinks?.length) return [];
    const existingNums = new Set((resolved.seasons ?? []).map((s) => s.seasonNumber));
    const pendingLinks = resolved.seasonLinks
      .filter((sl) => !existingNums.has(sl.seasonNumber))
      .slice(0, 4);
    if (!pendingLinks.length) return [];

    const fetchAll = Promise.allSettled(
      pendingLinks.map(async (sl) => {
        const subRes = await safeFetch(sl.url, { timeoutMs: 4500 });
        const subHtml = await readBodyWithLimit(subRes.response, 2 * 1024 * 1024);
        const subExtracted = extractFromHtml(subHtml, subRes.finalUrl, subRes.response.status);
        if (subExtracted.blocked) return null;
        const tagged = subExtracted.episodes.map((ep) => ({
          ...ep,
          season: sl.seasonNumber,
          seasonNumber: sl.seasonNumber,
          seasonLabel: sl.label,
        }));
        return {
          seasonNumber: sl.seasonNumber,
          label: sl.label,
          pageUrl: subRes.finalUrl,
          episodes: tagged,
        };
      })
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutGuard = new Promise<Awaited<typeof fetchAll>>((resolve) => {
      timer = setTimeout(() => resolve([]), 5000);
    });
    const seasonResults = await Promise.race([
      fetchAll.finally(() => {
        if (timer) clearTimeout(timer);
      }),
      timeoutGuard,
    ]);
    return seasonResults.flatMap((r) =>
      r.status === 'fulfilled' && r.value && r.value.episodes.length > 0 ? [r.value] : []
    );
  })();

  const applySeasonGroups = async () => {
    const extraGroups = await seasonFetchPromise;
    if (extraGroups.length > 0) {
      const merged = mergeSeasonGroups([...(resolved.seasons ?? []), ...extraGroups]);
      resolved.seasons = merged.seasons;
      resolved.episodes = merged.episodes;
      resolved.episodesReason = undefined;
    }
  };

  await applySeasonGroups();

  const directMediaUrl =
    resolved.mediaUrl &&
    resolved.mediaUrl !== resolved.embedUrl &&
    /\.(mp4|webm|m4v|mov|mkv|ogv|m3u8)(\?|#|$)/i.test(resolved.mediaUrl)
      ? resolved.mediaUrl
      : undefined;

  if (resolved.ok && directMediaUrl) {
    const directCandidates = [
      ...(resolved.candidates ?? []).filter(
        (c) =>
          c.mediaUrl &&
          !c.embedUrl &&
          /\.(mp4|webm|m4v|mov|mkv|ogv|m3u8)(\?|#|$)/i.test(c.mediaUrl)
      ),
    ];
    if (!directCandidates.some((c) => c.mediaUrl === directMediaUrl)) {
      directCandidates.unshift({
        mediaUrl: directMediaUrl,
        isHls: Boolean(resolved.isHls || /\.m3u8(\?|#|$)/i.test(directMediaUrl)),
        downloadable: true,
        label: resolved.isHls ? 'HLS stream' : 'Direct video',
      });
    }
    const cleanPayload: Record<string, unknown> = {
      ...resolved,
      ok: true,
      mediaUrl: directMediaUrl,
      embedUrl: undefined,
      isHls: Boolean(resolved.isHls || /\.m3u8(\?|#|$)/i.test(directMediaUrl)),
      downloadable: true,
      candidates: directCandidates,
    };
    setCachedResolve(rawUrl, cleanPayload);
    setCachedResolve(finalUrl, cleanPayload);
    return { data: cleanPayload, cacheHit: false };
  }

  const officialPageEmbed =
    toOfficialEmbedUrl(finalUrl) ||
    toOfficialEmbedUrl(resolved.embedUrl || '') ||
    toOfficialEmbedUrl(rawUrl);
  if (officialPageEmbed) {
    const label = /youtube/i.test(officialPageEmbed)
      ? 'YouTube player'
      : /vimeo/i.test(officialPageEmbed)
        ? 'Vimeo player'
        : /dailymotion/i.test(officialPageEmbed)
          ? 'Dailymotion player'
          : 'Official player';
    const officialPayload: Record<string, unknown> = {
      ...resolved,
      ok: true,
      mediaUrl: undefined,
      embedUrl: officialPageEmbed,
      downloadable: false,
      candidates: [
        {
          embedUrl: officialPageEmbed,
          downloadable: false,
          label,
        },
      ],
    };
    setCachedResolve(rawUrl, officialPayload);
    setCachedResolve(finalUrl, officialPayload);
    return { data: officialPayload, cacheHit: false };
  }

  return {
    data: {
      ok: false,
      blocked: Boolean(resolved.blocked),
      title: resolved.title,
      thumbnail: resolved.thumbnail,
      description: resolved.description,
      year: resolved.year,
      episodes: resolved.episodes,
      seasons: resolved.seasons,
      relatedItems: resolved.relatedItems,
      episodesReason: resolved.episodesReason,
      reason: resolved.blocked
        ? resolved.reason
        : 'This page does not provide a direct MP4, WebM, HLS file, or official embed player. Open the original page to watch it there.',
    },
    cacheHit: false,
  };
}

// POST /api/resolve-video — Resolves an individual video watch page to direct MP4/HLS stream or embed iframe
app.post('/api/resolve-video', async (req, res) => {
  try {
    const rawUrl = typeof req.body?.pageUrl === 'string' ? req.body.pageUrl.trim() : '';
    const forceRefresh = Boolean(req.body?.forceRefresh);
    if (!rawUrl) {
      return res.status(400).json({ ok: false, reason: 'Missing video page link.' });
    }
    const reqOrigin =
      getOriginSafe(typeof req.headers.origin === 'string' ? req.headers.origin : undefined) ??
      getOriginSafe(typeof req.headers.referer === 'string' ? req.headers.referer : undefined);

    const { data, cacheHit } = await resolveVideoPage(rawUrl, reqOrigin, forceRefresh);
    res.setHeader('X-Vega-Cache', cacheHit ? 'HIT' : 'MISS');
    return res.json(data);
  } catch (err) {
    return res.status(502).json({
      ok: false,
      reason: (err as Error)?.message || 'Unable to resolve this video right now.',
    });
  }
});

app.get('/api/cache-stats', (_, res) => {
  res.json({ ok: true, ...getMediaCacheStats() });
});

app.post('/api/cache-clear', (_, res) => {
  clearMediaCaches();
  res.json({ ok: true, ...getMediaCacheStats() });
});

// GET /api/browser-view?url=... — Strictly sandboxed Videos-Only Browser view (no site menus/headers/search bars, no allow-same-origin)
app.get('/api/browser-view', async (req, res) => {
  try {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).send('Missing web address.');
    }

    const { response, finalUrl } = await safeFetch(rawUrl, { timeoutMs: 12000 });
    const html = await readBodyWithLimit(response, 4 * 1024 * 1024);
    const extracted = extractFromHtml(html, finalUrl, response.status);
    const browserHtml = renderVideosOnlyBrowserHtml(extracted, finalUrl, html);

    // Strictly isolate the third-party view in an opaque sandbox origin (NO allow-same-origin)
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Content-Security-Policy',
      "sandbox allow-scripts allow-forms allow-presentation; default-src * 'unsafe-inline' 'unsafe-eval' data: blob:;"
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.send(browserHtml);
  } catch (err) {
    return res
      .status(502)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(
        `<!doctype html><html><body style="margin:0;padding:32px;background:#0a0a0c;color:#f5f5f7;font-family:system-ui,sans-serif;text-align:center;"><h3>Could not open this page</h3><p style="color:#9b9ca6;font-size:14px;">${escapeHtml((err as Error)?.message || 'The website could not be reached.')}</p></body></html>`
      );
  }
});

// GET /api/proxy?url=... — Safe streaming proxy for images, direct videos, HLS playlists, subtitles, and downloads (supports Range & Referer)
app.get('/api/proxy', async (req, res) => {
  try {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const isDownload = req.query.download === '1';
    const isSegmentHint = req.query.seg === '1';
    const requestedName = typeof req.query.filename === 'string' ? req.query.filename : '';
    const safeReferer = sanitizeReferer(typeof req.query.ref === 'string' ? req.query.ref : undefined);

    await assertSafePublicUrl(rawUrl);

    const isLikelyPlaylistUrl = !isDownload && /\.m3u8(\?|#|$)/i.test(rawUrl);
    const safeRange = isLikelyPlaylistUrl ? null : parseRangeHeader(req.headers.range);

    // Serve warmed HLS playlists & initial video prefix ranges instantaneously from RAM cache
    if (!isDownload) {
      const warm = getCachedMediaChunk(rawUrl, safeReferer);
      if (warm) {
        if (warm.isHlsPlaylist) {
          res.status(200);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('X-Vega-Cache', 'HIT');
          res.setHeader('Cache-Control', 'private, max-age=60');
          return res.send(warm.bytes);
        }
        const sliced = sliceCachedChunkForRange(warm, safeRange);
        if (sliced) {
          res.status(sliced.status);
          res.setHeader('Content-Type', warm.contentType);
          res.setHeader('Content-Length', String(sliced.slice.byteLength));
          res.setHeader('Accept-Ranges', 'bytes');
          if (sliced.contentRange) {
            res.setHeader('Content-Range', sliced.contentRange);
          }
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('X-Vega-Cache', 'HIT');
          res.setHeader('Cache-Control', 'private, max-age=3600');
          return res.end(sliced.slice);
        }
      }
    }

    const baseHeaders: Record<string, string> = { Accept: '*/*' };
    if (safeRange) {
      baseHeaders.Range = safeRange;
    }

    // Try with Referer+Origin first; some CDNs reject Origin (or third-party Referer) with 403/400.
    const headerAttempts: Array<Record<string, string>> = [];
    if (safeReferer) {
      const refOrigin = getOriginSafe(safeReferer);
      if (refOrigin) {
        headerAttempts.push({ ...baseHeaders, Referer: safeReferer, Origin: refOrigin });
      }
      headerAttempts.push({ ...baseHeaders, Referer: safeReferer });
    }
    headerAttempts.push({ ...baseHeaders });

    let response!: Response;
    let finalUrl = rawUrl;
    for (let i = 0; i < headerAttempts.length; i += 1) {
      const attempt = await safeFetchWithRetry(
        rawUrl,
        {
          timeoutMs: 25000,
          headers: headerAttempts[i],
        },
        1
      );
      response = attempt.response;
      finalUrl = attempt.finalUrl;

      const shouldRetryWithoutHeaders =
        i < headerAttempts.length - 1 &&
        (response.status === 400 || response.status === 403 || response.status === 401);
      if (!shouldRetryWithoutHeaders) {
        break;
      }
      await response.body?.cancel().catch(() => {});
    }

    if (!response.ok && response.status !== 206) {
      return res.status(response.status).send(formatUpstreamErrorMessage(response.status));
    }

    const rawContentType = response.headers.get('content-type');
    let contentType = inferMediaContentType(rawContentType, finalUrl);
    const maybeSniff =
      isSegmentHint ||
      contentType === 'text/plain' ||
      contentType === 'text/javascript' ||
      contentType === 'application/javascript' ||
      contentType === 'application/octet-stream' ||
      contentType === 'binary/octet-stream' ||
      !rawContentType;

    if (!maybeSniff && !isAllowedProxyContentType(contentType, finalUrl, isSegmentHint)) {
      return res.status(415).send('Unsupported media type.');
    }

    const isHlsPlaylist = isHlsUrlOrType(contentType, finalUrl);

    if (isHlsPlaylist) {
      const playlistText = await readBodyWithLimit(response, 2 * 1024 * 1024);
      if (isDownload) {
        await streamHlsDownload(
          res,
          finalUrl,
          safeReferer ?? `${new URL(finalUrl).origin}/`,
          requestedName || 'vega_video.ts',
          playlistText
        );
        return;
      }
      const rewritten = rewriteHlsPlaylist(
        playlistText,
        finalUrl,
        safeReferer ?? `${new URL(finalUrl).origin}/`
      );
      const buf = Buffer.from(rewritten, 'utf-8');
      setCachedMediaChunk({
        url: finalUrl,
        referer: safeReferer,
        contentType: 'application/vnd.apple.mpegurl',
        bytes: buf,
        totalLength: buf.byteLength,
        isComplete: true,
        isHlsPlaylist: true,
      });
      res.status(200);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.send(buf);
    }

    // Peek first chunk if content type is ambiguous or segment-hinted:
    // catch extensionless #EXTM3U playlists, sniff disguised MP4/TS/WebM headers, and block HTML pages.
    const reader = response.body ? response.body.getReader() : null;
    let firstChunk: Uint8Array | null = null;
    if (maybeSniff && reader) {
      const first = await reader.read();
      if (!first.done && first.value) {
        firstChunk = first.value;
        const headText = Buffer.from(firstChunk.subarray(0, 64))
          .toString('utf-8')
          .replace(/^\uFEFF/, '')
          .trimStart();
        if (headText.startsWith('#EXTM3U')) {
          const chunks: Buffer[] = [Buffer.from(firstChunk)];
          let total = firstChunk.byteLength;
          while (total < 2 * 1024 * 1024) {
            const nxt = await reader.read();
            if (nxt.done) break;
            if (nxt.value) {
              chunks.push(Buffer.from(nxt.value));
              total += nxt.value.byteLength;
            }
          }
          const playlistText = Buffer.concat(chunks, total).toString('utf-8');
          if (isDownload) {
            await streamHlsDownload(
              res,
              finalUrl,
              safeReferer ?? `${new URL(finalUrl).origin}/`,
              requestedName || 'vega_video.ts',
              playlistText
            );
            return;
          }
          const rewritten = rewriteHlsPlaylist(
            playlistText,
            finalUrl,
            safeReferer ?? `${new URL(finalUrl).origin}/`
          );
          const buf = Buffer.from(rewritten, 'utf-8');
          setCachedMediaChunk({
            url: finalUrl,
            referer: safeReferer,
            contentType: 'application/vnd.apple.mpegurl',
            bytes: buf,
            totalLength: buf.byteLength,
            isComplete: true,
            isHlsPlaylist: true,
          });
          res.status(200);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'private, max-age=60');
          return res.send(buf);
        }
        if (isHtmlHeadBytes(firstChunk)) {
          await reader.cancel().catch(() => {});
          return res.status(415).send('Unsupported media type.');
        }
        const sniffedMime = detectBinaryMediaMime(firstChunk);
        if (sniffedMime) {
          contentType = sniffedMime;
        }
      }
      if (!isAllowedProxyContentType(contentType, finalUrl, isSegmentHint)) {
        await reader.cancel().catch(() => {});
        return res.status(415).send('Unsupported media type.');
      }
    }

    res.status(response.status);
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const contentLength = response.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges) {
      res.setHeader('Accept-Ranges', acceptRanges);
    } else if (response.status === 206 || contentType.startsWith('video/') || contentType.startsWith('audio/')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (isDownload) {
      const safeName = sanitizeFilename(requestedName || 'vega_media');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    } else {
      res.setHeader('Cache-Control', 'private, max-age=3600');
    }

    if (!reader) {
      if (firstChunk) res.write(Buffer.from(firstChunk));
      return res.end();
    }

    // Cancel upstream only when the response socket closes before finishing (not req 'close', which fires immediately on GET)
    res.on('close', () => {
      if (!res.writableEnded) {
        reader?.cancel().catch(() => {});
      }
    });

    if (firstChunk) {
      if (!res.write(Buffer.from(firstChunk))) {
        await new Promise<void>((resolve) => {
          const onDone = () => {
            res.off('drain', onDone);
            res.off('close', onDone);
            resolve();
          };
          res.once('drain', onDone);
          res.once('close', onDone);
        });
      }
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.writableEnded || res.destroyed) break;
      if (!res.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => {
          const onDone = () => {
            res.off('drain', onDone);
            res.off('close', onDone);
            resolve();
          };
          res.once('drain', onDone);
          res.once('close', onDone);
        });
      }
    }
    if (!res.writableEnded) {
      res.end();
    }
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).send((err as Error)?.message || 'Media proxy error.');
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

// Explicitly serve /media/*.mp4, .webm, .m3u8, .vtt with proper MIME types and Range support
// so media requests never fall back to index.html in dev or production.
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT) || 3000;
  const distPath = path.resolve(__dirname, 'dist');
  const distMediaPath = path.resolve(distPath, 'media');
  const publicMediaPath = path.resolve(__dirname, 'public', 'media');

  const mediaStaticOptions: Parameters<typeof express.static>[1] = {
    acceptRanges: true,
    index: false,
    fallthrough: true,
    setHeaders(res, filePath) {
      if (/\.(mp4|m4v)$/i.test(filePath)) res.setHeader('Content-Type', 'video/mp4');
      else if (/\.webm$/i.test(filePath)) res.setHeader('Content-Type', 'video/webm');
      else if (/\.m3u8$/i.test(filePath)) res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      else if (/\.vtt$/i.test(filePath)) res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    },
  };

  if (isProd && fs.existsSync(distMediaPath)) {
    app.use('/media', express.static(distMediaPath, mediaStaticOptions));
  }
  if (fs.existsSync(publicMediaPath)) {
    app.use('/media', express.static(publicMediaPath, mediaStaticOptions));
  }
  app.use('/media', (req, res) => {
    res.status(404).type('text/plain').send(`Media file not found: ${req.path}`);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use('/api', (req, res) => {
      res.status(404).json({ ok: false, reason: `API route not found: ${req.path}` });
    });
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Vega server running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Vega server:', err);
  process.exit(1);
});
