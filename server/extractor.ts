import * as cheerio from 'cheerio';
import crypto from 'node:crypto';

export type ExtractedKind = 'photo' | 'video';

export interface ExtractedItem {
  id: string;
  kind: ExtractedKind;
  title: string;
  thumbnail: string;
  mediaUrl: string;
  embedUrl?: string;
  pageUrl?: string;
  description?: string;
  duration?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  downloadable: boolean;
  isHls?: boolean;
  needsResolve?: boolean;
  referer?: string;
}

export interface ExtractedSearchTemplate {
  urlTemplate: string;
  method?: 'GET' | 'POST';
  paramName?: string;
}

export interface ExtractedEpisode {
  id: string;
  title: string;
  number?: number;
  episodeNumber?: number;
  season?: number;
  seasonNumber?: number;
  seasonLabel?: string;
  pageUrl: string;
  mediaUrl?: string;
  embedUrl?: string;
  thumbnail?: string;
  duration?: string;
}

export interface ExtractedSeason {
  seasonNumber: number;
  label: string;
  pageUrl?: string;
  episodes: ExtractedEpisode[];
}

export interface ExtractedSeasonLink {
  seasonNumber: number;
  label: string;
  url: string;
}

export interface ExtractedRelatedItem {
  id: string;
  title: string;
  thumbnail: string;
  pageUrl: string;
  mediaUrl?: string;
  embedUrl?: string;
  duration?: string;
  year?: string;
  isHls?: boolean;
  downloadable?: boolean;
  needsResolve?: boolean;
  referer?: string;
}

export interface ExtractedPage {
  blocked: boolean;
  reason?: string;
  emptyReason?: string;
  siteTitle: string;
  siteIcon?: string;
  description?: string;
  year?: string;
  items: ExtractedItem[];
  nextPageUrl: string | null;
  searchTemplate: ExtractedSearchTemplate | null;
  episodes: ExtractedEpisode[];
  seasons: ExtractedSeason[];
  seasonLinks?: ExtractedSeasonLink[];
  relatedItems?: ExtractedRelatedItem[];
  episodesReason?: string;
}

export interface ResolvedVideo {
  ok: boolean;
  blocked?: boolean;
  reason?: string;
  mediaUrl?: string;
  embedUrl?: string;
  isHls?: boolean;
  downloadable?: boolean;
  thumbnail?: string;
  title?: string;
  description?: string;
  year?: string;
  referer?: string;
  subtitles?: Array<{ label: string; lang: string; src: string }>;
  episodes?: ExtractedEpisode[];
  seasons?: ExtractedSeason[];
  seasonLinks?: ExtractedSeasonLink[];
  relatedItems?: ExtractedRelatedItem[];
  episodesReason?: string;
  candidates?: Array<{
    mediaUrl?: string;
    embedUrl?: string;
    isHls?: boolean;
    downloadable?: boolean;
    label?: string;
  }>;
}

const VIDEO_EXT_RE = /\.(mp4|m4v|webm|mov|mkv|m3u8|ogv)(\?|#|$)/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp)(\?|#|$)/i;
const HLS_RE = /\.m3u8(\?|#|$)/i;
const HTML_EXT_PATH_RE = /\/wiki\//i;
function isDirectVideoUrl(url: string): boolean {
  if (!VIDEO_EXT_RE.test(url)) return false;
  try {
    const pathname = new URL(url).pathname;
    if (HTML_EXT_PATH_RE.test(pathname)) return false;
  } catch {
    if (HTML_EXT_PATH_RE.test(url)) return false;
  }
  return true;
}
const SKIP_URL_RE =
  /(favicon|sprite|spacer|pixel|blank|1x1|tracking|analytics|doubleclick|googlesyndication|adserver|avatar-default|emoji)/i;

// Common video-page path patterns across video and anime streaming sites
const VIDEO_PAGE_PATH_RE =
  /(\/watch(\b|\?|\/)|\/videos?\/|\/v\/|\/embed\/|\/player\/|\/clips?\/|\/reels?\/|\/shorts?\/|\/movies?\/|\/episodes?\/|\/ep[\/\-_]|\/series\/|\/anime\/|\/cartoon\/|\/donghua\/|\/bangumi\/|\/ova\/|\/seasons?\/|\/shows?\/|\/titles?\/|\/details?\/|\/toons?\/|\/play\/|\/stream\/|\/view_video|\/media\/|\/film\/|[?&]v=[a-zA-Z0-9_-]{4,}|[?&](video|vid|viewkey|ep|episode)=)/i;

// Non-video navigation paths to avoid misclassifying as videos (do NOT reject trailing slash URLs!)
const NON_VIDEO_PATH_RE =
  /\/(login|signin|signup|register|account|profile|settings|privacy|terms|contact|about|help|faq|cookie|dmca|support|search|tags?|categor(y|ies)|genres?|users?|comments?|rss|feed|letter|page\/\d+)(\/|$)/i;

const KNOWN_EMBED_HOST_RE =
  /(youtube\.com\/embed|youtube-nocookie\.com\/embed|player\.vimeo\.com|dailymotion\.com\/embed|archive\.org\/embed|player\.twitch\.tv|streamable\.com\/e\/|rumble\.com\/embed|ok\.ru\/videoembed|vk\.com\/video_ext|blogger\.com\/video|streamtape|dood|mixdrop|filemoon|vidcloud|megacloud|mp4upload|vidhide|streamwish|vidsrc|abyss|short\.icu|kwik|rubystream|lulu|voe\.|vidoza|upstream|sbembed|vidplay|rabbitstream|vidlink|vidbinge|vidfast|multiembed|autoembed|2embed|smashy|superembed|moviesapi|embtaku|megaplay|rapid-cloud|dokicloud|mcloud|vizcloud|playhide|moonplayer|streamhub|sendvid|sibnet|mail\.ru\/video\/embed|fembed|yourupload|gcloud|dropload|goodstream|wolfstream|mycloud|\/embed\/|\/embed-|\/embed\?|\/player\/|\/player\?|\/e\/[a-z0-9_-]{4,}|\/v\/[a-z0-9_-]{4,})/i;

const SKIP_IFRAME_RE =
  /(doubleclick|googlesyndication|googletagmanager|google-analytics|facebook\.com\/plugins|twitter\.com\/widgets|platform\.twitter|instagram\.com\/embed|disqus\.com|recaptcha|hcaptcha|turnstile|challenges\.cloudflare|adservice|adserver|popads|exoclick|juicyads|trafficjunky|stripe\.com|paypal\.com|intercom|crisp\.chat|zendesk|about:blank|javascript:)/i;

export function isDedicatedEmbedUrl(rawUrl: string): boolean {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return false;
  if (SKIP_IFRAME_RE.test(rawUrl)) return false;
  if (KNOWN_EMBED_HOST_RE.test(rawUrl)) return true;
  if (toKnownEmbedUrl(rawUrl)) return true;
  return false;
}

export function isLikelyVideoIframe(
  iframeUrl: string,
  widthAttr?: string,
  heightAttr?: string
): boolean {
  if (!iframeUrl || !/^https?:\/\//i.test(iframeUrl)) return false;
  if (SKIP_IFRAME_RE.test(iframeUrl)) return false;
  if (KNOWN_EMBED_HOST_RE.test(iframeUrl)) return true;
  // Filter tiny 1x1 tracking pixels / zero-size hidden iframes
  const w = widthAttr ? Number.parseInt(widthAttr, 10) : NaN;
  const h = heightAttr ? Number.parseInt(heightAttr, 10) : NaN;
  if ((Number.isFinite(w) && w > 0 && w <= 40) || (Number.isFinite(h) && h > 0 && h <= 40)) {
    return false;
  }
  // Accept explicit iframe player/embed paths or iframes with sensible video dimensions
  if (/(\/embed|\/player|\/frame|\/e\/[a-z0-9_-]{4,})/i.test(iframeUrl)) {
    return true;
  }
  if (Number.isFinite(w) && Number.isFinite(h) && w >= 200 && h >= 120) {
    return true;
  }
  return false;
}

const DURATION_RE = /\b(\d{1,2}:\d{2}(?::\d{2})?)\b/;

export function resolveSafeUrl(raw: string | undefined | null, baseUrl: string): string | null {
  if (!raw) return null;
  const trimmed = raw
    .trim()
    .replace(/&amp;/gi, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&#38;/g, '&');
  if (!trimmed) return null;
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('vbscript:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('#')
  ) {
    return null;
  }
  try {
    const candidate = trimmed.startsWith('//')
      ? `${new URL(baseUrl).protocol}${trimmed}`
      : trimmed;
    const resolved = new URL(candidate, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

export function pickBestSrcsetCandidate(srcset: string | undefined, baseUrl: string): string | null {
  if (!srcset) return null;
  const candidates = srcset
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const parts = entry.split(/\s+/);
      const url = resolveSafeUrl(parts[0], baseUrl);
      if (!url) return null;
      let score = 1;
      const descriptor = parts[1] ?? '';
      if (descriptor.endsWith('w')) {
        const w = Number.parseFloat(descriptor);
        if (Number.isFinite(w)) score = w;
      } else if (descriptor.endsWith('x')) {
        const x = Number.parseFloat(descriptor);
        if (Number.isFinite(x)) score = x * 500;
      }
      return { url, score };
    })
    .filter((x): x is { url: string; score: number } => Boolean(x));

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].url;
}

export function cleanText(input: string | undefined | null): string {
  if (!input) return '';
  return input
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function humanizeFromUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const segment = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '');
    const withoutExt = segment.replace(/\.[a-z0-9]{2,5}$/i, '');
    const cleaned = withoutExt.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned && cleaned.length >= 2 && !/^\d+$/.test(cleaned)) {
      return cleaned.slice(0, 90);
    }
    return u.hostname.replace(/^www\./, '');
  } catch {
    return 'Untitled';
  }
}

export function formatIsoDuration(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) {
    const d = iso.match(DURATION_RE);
    return d ? d[1] : undefined;
  }
  const h = Number.parseInt(m[1] ?? '0', 10);
  const min = Number.parseInt(m[2] ?? '0', 10);
  const sec = Number.parseInt(m[3] ?? '0', 10);
  if (!h && !min && !sec) return undefined;
  if (h > 0) {
    return `${h}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${min}:${String(sec).padStart(2, '0')}`;
}

export function isLikelyTinyOrIcon(
  url: string,
  widthAttr?: string | number,
  heightAttr?: string | number,
  alt?: string
): boolean {
  const lower = url.toLowerCase();
  if (lower.endsWith('.svg') || lower.includes('.svg?')) return true;
  if (SKIP_URL_RE.test(lower)) return true;

  const w = Number(widthAttr);
  const h = Number(heightAttr);
  if (Number.isFinite(w) && w > 0 && w < 80) return true;
  if (Number.isFinite(h) && h > 0 && h < 80) return true;

  const lowerAlt = (alt ?? '').toLowerCase();
  if (lowerAlt === 'logo' || lowerAlt === 'icon' || lowerAlt === 'spacer') return true;
  return false;
}

export function makeItemId(key: string): string {
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 14);
}

/**
 * Converts known watch-page URLs (YouTube, Vimeo, Dailymotion, Internet Archive)
 * into their clean embeddable player URL.
 */
export function toKnownEmbedUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname.startsWith('/embed/')) return u.toString();
      const v = u.searchParams.get('v');
      if (v) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v)}?autoplay=1&rel=0`;
      const shortsOrLive = u.pathname.match(/^\/(?:shorts|live)\/([a-zA-Z0-9_-]{6,})/);
      if (shortsOrLive) {
        return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(shortsOrLive[1])}?autoplay=1&rel=0`;
      }
    }

    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id && id.length >= 6) {
        return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
      }
    }

    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      if (u.pathname.startsWith('/video/')) {
        const vm = u.pathname.match(/^\/video\/(\d{5,})/);
        if (vm) return `https://player.vimeo.com/video/${vm[1]}?autoplay=1`;
      }
      const m = u.pathname.match(/\/(\d{5,})(?:\/|$)/);
      if (m) return `https://player.vimeo.com/video/${m[1]}?autoplay=1`;
    }

    if (host === 'dailymotion.com' || host === 'geo.dailymotion.com') {
      const m = u.pathname.match(/\/video\/([a-zA-Z0-9]+)/);
      if (m) return `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1`;
    }

    if (host === 'dai.ly') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^[a-zA-Z0-9]{4,}$/.test(id)) {
        return `https://www.dailymotion.com/embed/video/${id}?autoplay=1`;
      }
    }

    if (host === 'archive.org') {
      const m = u.pathname.match(/^\/details\/([^/?#]+)/);
      if (m) return `https://archive.org/embed/${encodeURIComponent(m[1])}`;
    }

    if (host === 'streamable.com') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id && !id.startsWith('e')) return `https://streamable.com/e/${encodeURIComponent(id)}`;
    }

    if (host === 'ok.ru') {
      const m = u.pathname.match(/^\/(?:video|videoembed)\/(\d{5,})/);
      if (m) return `https://ok.ru/videoembed/${m[1]}`;
    }

    if (host === 'rutube.ru') {
      const m = u.pathname.match(/^\/video\/([a-zA-Z0-9]+)/);
      if (m) return `https://rutube.ru/play/embed/${m[1]}`;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Returns official public embed player URLs (YouTube, Vimeo, Dailymotion,
 * Streamable, Rumble, OK.ru, Rutube, and Internet Archive).
 */
export function toOfficialEmbedUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube-nocookie.com' ||
      host === 'youtu.be'
    ) {
      if (u.pathname.startsWith('/embed/')) {
        const id = u.pathname.slice('/embed/'.length).split('/')[0];
        if (id && /^[a-zA-Z0-9_-]{6,}$/.test(id)) {
          return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
        }
      }
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,}$/.test(v)) {
        return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v)}?autoplay=1&rel=0`;
      }
      const pathMatch =
        host === 'youtu.be'
          ? u.pathname.match(/^\/([a-zA-Z0-9_-]{6,})/)
          : u.pathname.match(/^\/(?:shorts|live)\/([a-zA-Z0-9_-]{6,})/);
      if (pathMatch) {
        return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(pathMatch[1])}?autoplay=1&rel=0`;
      }
    }
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const m = u.pathname.match(/^\/(?:video\/)?(\d{5,})(?:\/|$)/);
      if (m) return `https://player.vimeo.com/video/${m[1]}?autoplay=1`;
    }
    if (host === 'dailymotion.com' || host === 'geo.dailymotion.com') {
      const m = u.pathname.match(/^\/(?:embed\/)?video\/([a-zA-Z0-9]+)/);
      if (m) return `https://www.dailymotion.com/embed/video/${encodeURIComponent(m[1])}?autoplay=1`;
    }
    if (host === 'dai.ly') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^[a-zA-Z0-9]{4,}$/.test(id)) {
        return `https://www.dailymotion.com/embed/video/${encodeURIComponent(id)}?autoplay=1`;
      }
    }
    if (host === 'streamable.com') {
      const m = u.pathname.match(/^\/(?:e\/)?([a-zA-Z0-9_-]{4,})$/);
      if (m) return `https://streamable.com/e/${encodeURIComponent(m[1])}`;
    }
    if (host === 'rumble.com') {
      const m = u.pathname.match(/^\/embed\/([a-zA-Z0-9_-]+)/);
      if (m) return `https://rumble.com/embed/${encodeURIComponent(m[1])}/`;
    }
    if (host === 'ok.ru') {
      const m = u.pathname.match(/^\/(?:video|videoembed)\/(\d{5,})/);
      if (m) return `https://ok.ru/videoembed/${m[1]}`;
    }
    if (host === 'rutube.ru') {
      const m = u.pathname.match(/^\/(?:play\/embed|video)\/([a-zA-Z0-9]+)/);
      if (m) return `https://rutube.ru/play/embed/${encodeURIComponent(m[1])}`;
    }
    if (host === 'archive.org') {
      const m = u.pathname.match(/^\/(?:details|embed)\/([a-zA-Z0-9._-]+)/);
      if (m) return `https://archive.org/embed/${encodeURIComponent(m[1])}`;
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

export function detectAccessBlock(
  html: string,
  status: number,
  pageTitle: string
): { blocked: boolean; reason?: string } {
  if (status === 401) {
    return {
      blocked: true,
      reason: 'This site requires a sign-in to view its videos. Vega does not bypass logins.',
    };
  }
  if (status === 402) {
    return {
      blocked: true,
      reason: 'This content appears to be behind a paywall. Vega does not bypass paywalls.',
    };
  }
  if (status === 403) {
    return {
      blocked: true,
      reason: 'This site blocked automated access. Try opening a different public page.',
    };
  }
  if (status === 429) {
    return {
      blocked: true,
      reason: 'This site asked to slow down requests. Please try again in a moment.',
    };
  }
  if (status >= 400) {
    return {
      blocked: true,
      reason: `This page could not be loaded (server returned ${status}).`,
    };
  }

  const lowerTitle = pageTitle.toLowerCase();
  const sample = html.slice(0, 24000).toLowerCase();

  if (
    lowerTitle.includes('just a moment...') ||
    sample.includes('cf-browser-verification') ||
    sample.includes('attention required! | cloudflare') ||
    (sample.includes('g-recaptcha') && sample.includes('verify you are human'))
  ) {
    return {
      blocked: true,
      reason: 'This site requires a security verification check that Vega cannot bypass.',
    };
  }

  if (
    (sample.includes('widevine') && sample.includes('eme') && sample.includes('drm')) ||
    (sample.includes('encrypted-media') && sample.includes('paywall'))
  ) {
    return {
      blocked: true,
      reason: 'This content uses DRM or access protection. Vega cannot bypass DRM.',
    };
  }

  const hasPasswordInput = /<input[^>]+type=["']password["']/i.test(sample);
  const imgCount = (html.match(/<img\b/gi) ?? []).length;
  if (
    hasPasswordInput &&
    imgCount < 4 &&
    (lowerTitle.includes('sign in') || lowerTitle.includes('log in') || lowerTitle.includes('login'))
  ) {
    return {
      blocked: true,
      reason: 'This page requires signing in. Vega does not bypass login screens.',
    };
  }

  return { blocked: false };
}

function walkJsonLd(node: unknown, onObject: (obj: Record<string, unknown>) => void): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) walkJsonLd(item, onObject);
    return;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    onObject(obj);
    for (const value of Object.values(obj)) {
      if (typeof value === 'object' && value !== null) {
        walkJsonLd(value, onObject);
      }
    }
  }
}

export function decodeObfuscatedPayloads(rawText: string): string[] {
  const decoded: string[] = [];
  if (!rawText) return decoded;
  const seen = new Set<string>();
  const add = (val: string) => {
    const clean = val.trim();
    if (!clean || clean.length < 8 || clean.length > 20000 || seen.has(clean)) return;
    if (!/(https?:\/\/|\/\/[a-z0-9.-]+\.[a-z]{2,}|\.(?:m3u8|mp4|webm|m4v|mov|mkv)|<iframe|<video|<source)/i.test(clean)) {
      return;
    }
    seen.add(clean);
    decoded.push(clean);
  };

  // atob("...") / Base64.decode("...") payloads
  const b64CallRe = /\b(?:atob|decodeBase64|b64decode|Base64\.decode)\s*\(\s*["']([A-Za-z0-9+/=_-]{16,8000})["']\s*\)/gi;
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = b64CallRe.exec(rawText)) !== null && count < 20) {
    count += 1;
    try {
      const normalized = m[1].replace(/-/g, '+').replace(/_/g, '/');
      add(Buffer.from(normalized, 'base64').toString('utf8'));
    } catch {
      // ignore invalid base64
    }
  }

  // decodeURIComponent("...") / unescape("...") payloads
  const uriCallRe = /\b(?:decodeURIComponent|unescape)\s*\(\s*["']([^"']{16,4000})["']\s*\)/gi;
  count = 0;
  while ((m = uriCallRe.exec(rawText)) !== null && count < 20) {
    count += 1;
    try {
      add(decodeURIComponent(m[1]));
    } catch {
      // ignore malformed URI escapes
    }
  }

  return decoded;
}

function tryDecodeBase64Attribute(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 2000) return null;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/') || trimmed.includes('<')) return null;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) return null;
  try {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const out = Buffer.from(normalized, 'base64').toString('utf8').trim();
    if (/^https?:\/\/|^\/\/[a-z0-9.-]+\.[a-z]{2,}|<iframe|<video/i.test(out)) {
      return out;
    }
  } catch {
    // ignore
  }
  return null;
}

function unescapeScriptString(scriptText: string): string {
  return scriptText
    .replace(/\\u002F/gi, '/')
    .replace(/\\u003A/gi, ':')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003D/gi, '=')
    .replace(/\\u003F/gi, '?')
    .replace(/\\x2F/gi, '/')
    .replace(/\\x3A/gi, ':')
    .replace(/\\x26/gi, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#47;/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&');
}

function extractInlineMediaUrls(scriptText: string, baseUrl: string): Array<{ url: string; isHls: boolean }> {
  const results: Array<{ url: string; isHls: boolean }> = [];
  const seen = new Set<string>();
  const blobs = [unescapeScriptString(scriptText), ...decodeObfuscatedPayloads(scriptText).map(unescapeScriptString)];

  const pushMatch = (raw: string) => {
    const candidate = resolveSafeUrl(raw, baseUrl);
    if (!candidate || seen.has(candidate)) return;
    if (/\/(ads?|preroll|bumper|pixel|vast|vpaid)\//i.test(candidate)) return;
    // Skip MPEG-DASH .mpd manifests here (not natively supported in <video>/hls.js)
    if (/\.mpd(\?|#|$)/i.test(candidate)) return;
    seen.add(candidate);
    results.push({ url: candidate, isHls: HLS_RE.test(candidate) });
  };

  for (const blob of blobs) {
    // Absolute http(s) media URLs
    const absRegex = /(https?:\/\/[^"'\s<>()\\]+?\.(?:m3u8|mp4|webm|m4v|mov|mkv)(?:\?[^"'\s<>()\\]*)?)/gi;
    let match: RegExpExecArray | null;
    while ((match = absRegex.exec(blob)) !== null && results.length < 40) {
      pushMatch(match[1]);
    }

    // Protocol-relative (//cdn.example/...) or quoted relative ("/hls/index.m3u8") media URLs
    const relRegex = /["']((?:\/\/|\/)[^"'\s<>()\\]+?\.(?:m3u8|mp4|webm|m4v|mov|mkv)(?:\?[^"'\s<>()\\]*)?)["']/gi;
    while ((match = relRegex.exec(blob)) !== null && results.length < 40) {
      pushMatch(match[1]);
    }
  }

  return results;
}

function extractInlineEmbedUrls(scriptText: string, baseUrl: string): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const blobs = [unescapeScriptString(scriptText), ...decodeObfuscatedPayloads(scriptText).map(unescapeScriptString)];

  const pushEmbed = (raw: string) => {
    const resolved = resolveSafeUrl(raw, baseUrl);
    if (!resolved) return;
    const normalized = toKnownEmbedUrl(resolved) ?? resolved;
    if (seen.has(normalized)) return;
    // Never turn regular webpages into iframe embeds from inline JS strings
    if (!isDedicatedEmbedUrl(normalized)) return;
    seen.add(normalized);
    results.push(normalized);
  };

  for (const blob of blobs) {
    // <iframe src="..."> inside JS/atob strings
    const iframeRe = /<iframe[^>]+(?:src|data-src)\s*=\s*["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = iframeRe.exec(blob)) !== null && results.length < 20) {
      pushEmbed(m[1]);
    }
    // Explicit embed/player/iframe keys in inline JS objects
    const keyRe = /["']?(?:embed_?url|iframe_?(?:url|src)|player_?url|video_?embed)["']?\s*[:=]\s*["']((?:https?:)?\/\/[^"'\s<>\\]+|\/(?:embed|player)[^"'\s<>\\]+)["']/gi;
    while ((m = keyRe.exec(blob)) !== null && results.length < 20) {
      pushEmbed(m[1]);
    }
    // Known video embed URLs anywhere inside script blobs
    const knownRe = /(https?:\/\/[^"'\s<>()\\]*(?:youtube\.com\/embed|youtube-nocookie\.com\/embed|player\.vimeo\.com\/video|dailymotion\.com\/embed|archive\.org\/embed|streamable\.com\/e\/|rumble\.com\/embed|ok\.ru\/videoembed|vk\.com\/video_ext)[^"'\s<>()\\]*)/gi;
    while ((m = knownRe.exec(blob)) !== null && results.length < 20) {
      pushEmbed(m[1]);
    }
  }

  return results;
}

function looksLikeVideoCardUrl(href: string, baseUrl: string): boolean {
  try {
    const target = new URL(href);
    const base = new URL(baseUrl);
    // Avoid matching root home link as a video card
    if (target.pathname === '/' && !target.search) return false;
    if (NON_VIDEO_PATH_RE.test(target.pathname)) return false;
    if (VIDEO_EXT_RE.test(href)) return true;
    if (toKnownEmbedUrl(href)) return true;
    if (VIDEO_PAGE_PATH_RE.test(`${target.pathname}${target.search}`)) return true;
    // Check query param containing numeric/id video slug on same host
    if (target.origin === base.origin && target.pathname.split('/').filter(Boolean).length >= 2) {
      return /\d{3,}|-[a-z0-9]{4,}$/i.test(target.pathname) && !IMAGE_EXT_RE.test(target.pathname);
    }
  } catch {
    return false;
  }
  return false;
}

function pickThumbnail($: cheerio.CheerioAPI, el: ReturnType<cheerio.CheerioAPI>, baseUrl: string): string {
  const img = el.is('img') ? el : el.find('img').first();
  if (img.length) {
    const srcsetBest = pickBestSrcsetCandidate(
      img.attr('data-srcset') || img.attr('srcset'),
      baseUrl
    );
    const raw =
      srcsetBest ||
      img.attr('data-original') ||
      img.attr('data-lazy-src') ||
      img.attr('data-ll-src') ||
      img.attr('data-cfsrc') ||
      img.attr('data-thumb') ||
      img.attr('data-poster') ||
      img.attr('data-src') ||
      img.attr('data-hi-res-src') ||
      img.attr('data-mediumthumb') ||
      img.attr('src');
    const resolved = resolveSafeUrl(raw, baseUrl);
    if (
      resolved &&
      !isLikelyTinyOrIcon(resolved, img.attr('width'), img.attr('height'), img.attr('alt')) &&
      !/(no[-_]?image|noimage|placeholder|default[-_]?thumb|missing[-_]?poster)/i.test(resolved)
    ) {
      return resolved;
    }
  }

  // Try lazy data-bg / data-background attributes (common in anime/WP themes)
  const bgAttr =
    el.attr('data-bg') ||
    el.attr('data-background') ||
    el.find('[data-bg], [data-background]').first().attr('data-bg') ||
    el.find('[data-background]').first().attr('data-background');
  if (bgAttr) {
    const resolvedBgAttr = resolveSafeUrl(bgAttr, baseUrl);
    if (resolvedBgAttr && !isLikelyTinyOrIcon(resolvedBgAttr)) return resolvedBgAttr;
  }

  // Try inline style background-image
  const styleAttr = el.attr('style') || el.find('[style*="background"]').first().attr('style') || '';
  const bgMatch = styleAttr.match(/background(?:-image)?\s*:\s*url\((['"]?)([^'")]+)\1\)/i);
  if (bgMatch?.[2]) {
    const resolvedBg = resolveSafeUrl(bgMatch[2], baseUrl);
    if (resolvedBg && !isLikelyTinyOrIcon(resolvedBg)) return resolvedBg;
  }

  // Try data-poster / data-thumb on element itself
  const dataThumb = resolveSafeUrl(
    el.attr('data-poster') || el.attr('data-thumb') || el.attr('data-thumbnail') || el.attr('data-image'),
    baseUrl
  );
  if (dataThumb) return dataThumb;

  return '';
}

function extractDurationFromContainer(containerText: string, nodeDuration?: string): string | undefined {
  if (nodeDuration) {
    const formatted = formatIsoDuration(nodeDuration);
    if (formatted) return formatted;
  }
  const m = containerText.match(DURATION_RE);
  return m ? m[1] : undefined;
}

export function extractFromHtml(html: string, baseUrl: string, status = 200): ExtractedPage {
  const $ = cheerio.load(html);
  const pageOrigin = (() => {
    try {
      return new URL(baseUrl).origin + '/';
    } catch {
      return baseUrl;
    }
  })();

  const rawTitle =
    cleanText($('meta[property="og:site_name"]').attr('content')) ||
    cleanText($('meta[property="og:title"]').attr('content')) ||
    cleanText($('title').first().text());

  const blockCheck = detectAccessBlock(html, status, rawTitle);
  if (blockCheck.blocked) {
    return {
      blocked: true,
      reason: blockCheck.reason,
      siteTitle: rawTitle || humanizeFromUrl(baseUrl),
      items: [],
      nextPageUrl: null,
      searchTemplate: null,
      episodes: [],
      seasons: [],
    };
  }

  let siteTitle = rawTitle || new URL(baseUrl).hostname.replace(/^www\./, '');
  if (siteTitle.length > 60) {
    const split = siteTitle.split(/\s[|–—-]\s/);
    siteTitle = cleanText(split[0]) || siteTitle.slice(0, 60);
  }

  const description =
    cleanText($('meta[property="og:description"]').attr('content')) ||
    cleanText($('meta[name="description"]').attr('content')) ||
    undefined;

  const iconHref =
    $('link[rel="apple-touch-icon"]').attr('href') ||
    $('link[rel="icon"]').attr('href') ||
    $('link[rel="shortcut icon"]').attr('href');
  const siteIcon = resolveSafeUrl(iconHref, baseUrl) ?? undefined;
  const ogImage = resolveSafeUrl($('meta[property="og:image"]').attr('content'), baseUrl) ?? '';

  const items: ExtractedItem[] = [];
  const seenKeys = new Set<string>();

  const cleanBaseUrl = baseUrl.replace(/#.*$/, '');
  const pushItem = (candidate: Omit<ExtractedItem, 'id'>) => {
    const primaryKey = (
      candidate.mediaUrl ||
      candidate.embedUrl ||
      candidate.pageUrl ||
      candidate.thumbnail
    ).replace(/#.*$/, '');
    if (!primaryKey || seenKeys.has(primaryKey)) return;
    if (candidate.pageUrl && candidate.kind === 'video') {
      const cleanPageUrl = candidate.pageUrl.replace(/#.*$/, '');
      if (cleanPageUrl !== cleanBaseUrl) {
        const pageKey = `page:${cleanPageUrl}`;
        if (seenKeys.has(pageKey)) return;
        seenKeys.add(pageKey);
      }
    }
    if (candidate.thumbnail && candidate.thumbnail.startsWith('http') && candidate.kind === 'photo') {
      const thumbKey = `thumb:${candidate.thumbnail.replace(/#.*$/, '')}`;
      if (seenKeys.has(thumbKey)) return;
      seenKeys.add(thumbKey);
    }
    seenKeys.add(primaryKey);
    items.push({
      id: makeItemId(primaryKey),
      referer: candidate.referer ?? pageOrigin,
      ...candidate,
    });
  };

  // 1. JSON-LD VideoObject / ItemList extraction (huge win for modern video sites!)
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      walkJsonLd(parsed, (obj) => {
        const typeVal = String(obj['@type'] ?? '').toLowerCase();
        if (
          typeVal.includes('videoobject') ||
          typeVal === 'movie' ||
          typeVal === 'tvepisode' ||
          typeVal === 'clip'
        ) {
          const contentUrl = resolveSafeUrl(
            typeof obj.contentUrl === 'string' ? obj.contentUrl : undefined,
            baseUrl
          );
          const embedUrl = resolveSafeUrl(
            typeof obj.embedUrl === 'string' ? obj.embedUrl : undefined,
            baseUrl
          );
          const pageUrl =
            resolveSafeUrl(typeof obj.url === 'string' ? obj.url : undefined, baseUrl) ?? baseUrl;
          const thumbRaw = Array.isArray(obj.thumbnailUrl) ? obj.thumbnailUrl[0] : obj.thumbnailUrl;
          const thumbnail =
            resolveSafeUrl(typeof thumbRaw === 'string' ? thumbRaw : undefined, baseUrl) ?? ogImage;
          const title = cleanText(typeof obj.name === 'string' ? obj.name : '') || siteTitle;
          const desc =
            cleanText(typeof obj.description === 'string' ? obj.description : '') || undefined;
          const duration = formatIsoDuration(
            typeof obj.duration === 'string' ? obj.duration : undefined
          );

          if (contentUrl) {
            const isHls = HLS_RE.test(contentUrl);
            pushItem({
              kind: 'video',
              title,
              thumbnail,
              mediaUrl: contentUrl,
              embedUrl: embedUrl ?? undefined,
              pageUrl,
              description: desc,
              duration,
              downloadable: !isHls && VIDEO_EXT_RE.test(contentUrl),
              isHls,
            });
          } else if (embedUrl) {
            pushItem({
              kind: 'video',
              title,
              thumbnail,
              mediaUrl: embedUrl,
              embedUrl,
              pageUrl,
              description: desc,
              duration,
              downloadable: false,
            });
          } else if (pageUrl && thumbnail) {
            const knownEmbed = toKnownEmbedUrl(pageUrl);
            pushItem({
              kind: 'video',
              title,
              thumbnail,
              mediaUrl: knownEmbed ?? pageUrl,
              embedUrl: knownEmbed ?? undefined,
              pageUrl,
              description: desc,
              duration,
              downloadable: false,
              needsResolve: !knownEmbed,
            });
          }
        }
      });
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  // 1b. Known video watch URL (YouTube, Vimeo, Dailymotion, Archive.org, Streamable, OK.ru, Rutube)
  const knownPageEmbed = toKnownEmbedUrl(baseUrl);
  if (knownPageEmbed) {
    pushItem({
      kind: 'video',
      title: cleanText($('meta[property="og:title"]').attr('content')) || siteTitle,
      thumbnail: ogImage,
      mediaUrl: knownPageEmbed,
      embedUrl: knownPageEmbed,
      pageUrl: baseUrl,
      description,
      downloadable: false,
      isHls: false,
    });
  }

  // 2. OpenGraph & Twitter player meta tags
  const ogVideo = resolveSafeUrl(
    $('meta[property="og:video:secure_url"]').attr('content') ||
      $('meta[property="og:video:url"]').attr('content') ||
      $('meta[property="og:video"]').attr('content') ||
      $('meta[name="twitter:player:stream"]').attr('content') ||
      $('meta[name="twitter:player"]').attr('content'),
    baseUrl
  );
  if (ogVideo) {
    const isDirect = VIDEO_EXT_RE.test(ogVideo) && !/\.mpd(\?|#|$)/i.test(ogVideo);
    const isHls = HLS_RE.test(ogVideo);
    const normalizedOgEmbed = isDirect
      ? undefined
      : toKnownEmbedUrl(ogVideo) ?? (isDedicatedEmbedUrl(ogVideo) ? ogVideo : undefined);
    pushItem({
      kind: 'video',
      title: cleanText($('meta[property="og:title"]').attr('content')) || siteTitle,
      thumbnail: ogImage,
      mediaUrl: isDirect ? ogVideo : normalizedOgEmbed ?? baseUrl,
      embedUrl: normalizedOgEmbed,
      pageUrl: baseUrl,
      description,
      downloadable: isDirect,
      isHls,
      needsResolve: !isDirect && !normalizedOgEmbed,
    });
  }

  // 3. Extract <video> elements
  $('video').each((_, el) => {
    const node = $(el);
    const poster =
      resolveSafeUrl(node.attr('poster') || node.attr('data-poster'), baseUrl) ?? ogImage;
    const sources: Array<{ src: string; type?: string }> = [];

    const directSrc = resolveSafeUrl(
      node.attr('src') || node.attr('data-src') || node.attr('data-video-src') || node.attr('data-hls'),
      baseUrl
    );
    if (directSrc) sources.push({ src: directSrc, type: node.attr('type') });

    node.find('source').each((__, srcEl) => {
      const s = resolveSafeUrl(
        $(srcEl).attr('src') || $(srcEl).attr('data-src'),
        baseUrl
      );
      if (s) sources.push({ src: s, type: $(srcEl).attr('type') });
    });

    if (!sources.length) return;
    const preferred =
      sources.find((s) => /\.mp4(\?|#|$)/i.test(s.src)) ||
      sources.find((s) => HLS_RE.test(s.src)) ||
      sources[0];

    const container = node.closest('article, figure, li, .card, .video, section, div');
    const title =
      cleanText(node.attr('title') || node.attr('aria-label')) ||
      cleanText(container.find('h1, h2, h3, h4, figcaption').first().text()) ||
      cleanText(node.closest('a').attr('title') || node.closest('a').text()) ||
      humanizeFromUrl(preferred.src);

    const isHls = HLS_RE.test(preferred.src) || Boolean(preferred.type?.toLowerCase().includes('mpegurl'));
    pushItem({
      kind: 'video',
      title,
      thumbnail: poster,
      mediaUrl: preferred.src,
      pageUrl: resolveSafeUrl(node.closest('a').attr('href'), baseUrl) ?? baseUrl,
      mimeType: preferred.type,
      downloadable: !isHls && VIDEO_EXT_RE.test(preferred.src),
      isHls,
    });
  });

  // 4. Extract data-* video attributes on cards/containers
  $('[data-video], [data-video-url], [data-mp4], [data-m3u8], [data-hls], [data-stream], [data-embed], [data-preview]').each(
    (_, el) => {
      const node = $(el);
      const rawUrl =
        node.attr('data-m3u8') ||
        node.attr('data-hls') ||
        node.attr('data-mp4') ||
        node.attr('data-video-url') ||
        node.attr('data-stream') ||
        node.attr('data-video') ||
        node.attr('data-embed') ||
        node.attr('data-preview');
      const mediaUrl = resolveSafeUrl(rawUrl, baseUrl);
      if (!mediaUrl) return;
      const isDirect = VIDEO_EXT_RE.test(mediaUrl) && !/\.mpd(\?|#|$)/i.test(mediaUrl);
      const isHls = HLS_RE.test(mediaUrl);
      const dedicatedEmbed = isDirect
        ? undefined
        : toKnownEmbedUrl(mediaUrl) ?? (isDedicatedEmbedUrl(mediaUrl) ? mediaUrl : undefined);
      const thumbnail = pickThumbnail($, node, baseUrl) || ogImage;
      const container = node.closest('article, figure, li, .card, .video, section, div');
      const title =
        cleanText(node.attr('title') || node.attr('data-title') || node.attr('aria-label')) ||
        cleanText(container.find('h1, h2, h3, h4, .title, figcaption').first().text()) ||
        humanizeFromUrl(mediaUrl);
      const pageUrl =
        resolveSafeUrl(node.attr('href') || node.find('a[href]').first().attr('href'), baseUrl) ??
        (!isDirect && !dedicatedEmbed ? mediaUrl : baseUrl);
      const duration = extractDurationFromContainer(
        cleanText(container.text()),
        node.attr('data-duration')
      );

      pushItem({
        kind: 'video',
        title,
        thumbnail,
        mediaUrl: isDirect ? mediaUrl : dedicatedEmbed ?? pageUrl,
        embedUrl: dedicatedEmbed,
        pageUrl,
        duration,
        downloadable: isDirect,
        isHls,
        needsResolve: !isDirect && !dedicatedEmbed,
      });
    }
  );

  // 5. Extract embedded video iframes
  $('iframe').each((_, el) => {
    const node = $(el);
    const rawSrc =
      node.attr('src') || node.attr('data-src') || node.attr('data-lazy-src');
    const embedUrl = resolveSafeUrl(rawSrc, baseUrl);
    if (!embedUrl || !KNOWN_EMBED_HOST_RE.test(embedUrl)) return;

    const container = node.closest('article, figure, li, section, div');
    const title =
      cleanText(node.attr('title') || node.attr('aria-label')) ||
      cleanText(container.find('h1, h2, h3, figcaption').first().text()) ||
      siteTitle;

    pushItem({
      kind: 'video',
      title,
      thumbnail: ogImage,
      mediaUrl: embedUrl,
      embedUrl,
      pageUrl: baseUrl,
      downloadable: false,
    });
  });

  // 6. Smart Video Link Cards: <a> elements with thumbnail pointing to direct video OR video watch pages!
  $('a[href]').each((_, el) => {
    const anchor = $(el);
    if (
      anchor.closest(
        'header, nav, footer, .site-logo, .navbar, .topbar, .menu, .nav, .dropdown, .submenu, .mega-menu, [role="banner"], [role="navigation"], [role="menu"], [class*="dropdown"], [class*="megamenu"], [class*="topnav"]'
      ).length
    ) {
      return;
    }
    const href = resolveSafeUrl(anchor.attr('href'), baseUrl);
    if (!href) return;

    const isDirectVideo = isDirectVideoUrl(href);
    const knownEmbed = toKnownEmbedUrl(href);
    const container = anchor.closest('article, figure, li, .card, .item, .video, .thumb, .post, .movie, section');
    const containerClass = `${anchor.attr('class') ?? ''} ${container.attr('class') ?? ''}`.toLowerCase();
    const containerText = cleanText(container.text() || anchor.text());
    const hasVideoCue =
      DURATION_RE.test(containerText) ||
      Boolean(anchor.attr('data-duration')) ||
      /\b(video|watch|player|episode|movie|clip|reel|short|trailer|play-icon|duration)\b/i.test(
        containerClass
      );

    if (!isDirectVideo && !knownEmbed && !looksLikeVideoCardUrl(href, baseUrl) && !hasVideoCue) {
      return;
    }

    const thumbnail = pickThumbnail($, anchor, baseUrl) || (container.length ? pickThumbnail($, container, baseUrl) : '');
    // Require a thumbnail for catalog/watch links so text-only site nav items never appear as empty video cards
    if (!isDirectVideo && !thumbnail) return;

    const title =
      cleanText(anchor.attr('title')) ||
      cleanText(anchor.find('img').first().attr('alt')) ||
      cleanText(anchor.find('h1, h2, h3, h4, .title, figcaption').first().text()) ||
      cleanText(container.find('h1, h2, h3, h4, .title, figcaption').first().text()) ||
      cleanText(anchor.text()).replace(DURATION_RE, '').trim().slice(0, 90) ||
      humanizeFromUrl(href);

    if (!title || title.length < 2) return;

    const isHls = HLS_RE.test(href);
    const duration = extractDurationFromContainer(
      `${cleanText(anchor.text())} ${containerText}`,
      anchor.attr('data-duration')
    );

    pushItem({
      kind: 'video',
      title,
      thumbnail,
      mediaUrl: isDirectVideo ? href : knownEmbed ?? href,
      embedUrl: knownEmbed ?? undefined,
      pageUrl: href,
      duration,
      downloadable: isDirectVideo && !isHls,
      isHls,
      needsResolve: !isDirectVideo && !knownEmbed,
    });
  });

  // 6b. __NEXT_DATA__, <script type="application/json">, and inline state JSON extraction
  extractStructuredScriptVideos($, baseUrl, ogImage, siteTitle, pushItem);

  // 7. Inline <script> fallback for direct MP4/HLS streams on single-video or JS-hydrated pages
  if (!items.some((i) => i.kind === 'video' && !i.needsResolve)) {
    $('script:not([src])').each((_, el) => {
      const content = $(el).html() || '';
      if (content.length > 250000) return;
      const found = extractInlineMediaUrls(content, baseUrl);
      for (const f of found) {
        pushItem({
          kind: 'video',
          title: siteTitle || humanizeFromUrl(f.url),
          thumbnail: ogImage,
          mediaUrl: f.url,
          pageUrl: baseUrl,
          downloadable: !f.isHls,
          isHls: f.isHls,
        });
      }
    });
  }

  // 8. Extract remaining <img> elements — on video/anime sites, linked thumbnail cards are classified as resolvable videos instead of photos!
  const lowerPageSample = `${siteTitle} ${description ?? ''} ${baseUrl}`.toLowerCase();
  const bodyDurationMatches = (cleanText($('body').text()).match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g) ?? []).length;
  const isVideoSite =
    items.some((i) => i.kind === 'video') ||
    bodyDurationMatches >= 2 ||
    /\b(videos?|movies?|watch|stream(ing)?|cinema|clips?|tubes?|reels?|episodes?|trailers?|shorts?|anime|aniworld|animeworld|hianime|gogoanime|cartoon|series|seasons?|dubbed|subbed|hindi|donghua|ova|toons?|flix|tv)\b/i.test(
      lowerPageSample
    );
  const baseOrigin = (() => {
    try {
      return new URL(baseUrl).origin;
    } catch {
      return '';
    }
  })();

  $('img').each((_, el) => {
    const img = $(el);
    // Skip site chrome logos / nav icons / dropdown menu items / avatars
    if (
      img.closest(
        'header, nav, footer, .site-logo, .navbar, .topbar, .menu, .nav, .dropdown, .submenu, .mega-menu, [role="banner"], [role="navigation"], [role="menu"], [class*="dropdown"], [class*="megamenu"], [class*="topnav"]'
      ).length
    ) {
      return;
    }
    const imgClass = `${img.attr('class') ?? ''} ${img.attr('id') ?? ''}`.toLowerCase();
    if (/\b(logo|brand|favicon|avatar|badge-icon)\b/.test(imgClass)) return;

    const srcsetBest = pickBestSrcsetCandidate(
      img.attr('data-srcset') || img.attr('srcset'),
      baseUrl
    );
    const rawCandidate =
      srcsetBest ||
      img.attr('data-original') ||
      img.attr('data-lazy-src') ||
      img.attr('data-ll-src') ||
      img.attr('data-cfsrc') ||
      img.attr('data-thumb') ||
      img.attr('data-poster') ||
      img.attr('data-src') ||
      img.attr('data-hi-res-src') ||
      img.attr('src');

    const imgUrl = resolveSafeUrl(rawCandidate, baseUrl);
    if (!imgUrl) return;

    const alt = cleanText(img.attr('alt'));
    const widthAttr = img.attr('width');
    const heightAttr = img.attr('height');
    if (isLikelyTinyOrIcon(imgUrl, widthAttr, heightAttr, alt)) return;

    const anchor = img.closest('a');
    const anchorHref = resolveSafeUrl(anchor.attr('href'), baseUrl);
    if (anchorHref && seenKeys.has(`page:${anchorHref.replace(/#.*$/, '')}`)) {
      return;
    }

    const cardContainer = img.closest('article, figure, li, .card, .item, .post, .thumb, div');
    const heading = cleanText(cardContainer.find('h1, h2, h3, h4, .title, figcaption').first().text());
    const duration = extractDurationFromContainer(cleanText(cardContainer.text()));
    const title =
      alt ||
      cleanText(img.attr('title')) ||
      cleanText(anchor.attr('title')) ||
      heading ||
      cleanText(anchor.text()).replace(DURATION_RE, '').trim().slice(0, 80) ||
      humanizeFromUrl(imgUrl);

    const isLinkedVideo = Boolean(anchorHref && isDirectVideoUrl(anchorHref));
    const isLinkedImage = Boolean(anchorHref && IMAGE_EXT_RE.test(anchorHref));
    const isLinkedSameSitePage = (() => {
      if (!anchorHref || isLinkedImage || isLinkedVideo) return false;
      try {
        const target = new URL(anchorHref);
        if (target.origin !== baseOrigin) return false;
        if (target.pathname === '/' && !target.search) return false;
        if (NON_VIDEO_PATH_RE.test(target.pathname)) return false;
        return true;
      } catch {
        return false;
      }
    })();

    const knownEmbed = anchorHref ? toKnownEmbedUrl(anchorHref) : null;
    const treatAsVideo =
      isLinkedVideo ||
      Boolean(knownEmbed) ||
      (isVideoSite && isLinkedSameSitePage) ||
      (Boolean(duration) && Boolean(anchorHref));

    const width = Number(widthAttr);
    const height = Number(heightAttr);

    pushItem({
      kind: treatAsVideo ? 'video' : 'photo',
      title,
      thumbnail: imgUrl,
      mediaUrl: isLinkedVideo
        ? anchorHref!
        : knownEmbed
          ? knownEmbed
          : isLinkedImage
            ? anchorHref!
            : treatAsVideo && anchorHref
              ? anchorHref
              : imgUrl,
      embedUrl: knownEmbed ?? undefined,
      pageUrl: anchorHref ?? baseUrl,
      duration,
      width: Number.isFinite(width) && width > 0 ? width : undefined,
      height: Number.isFinite(height) && height > 0 ? height : undefined,
      downloadable: !treatAsVideo || (isLinkedVideo && !HLS_RE.test(anchorHref ?? '')),
      isHls: isLinkedVideo ? HLS_RE.test(anchorHref ?? '') : false,
      needsResolve: treatAsVideo && !isLinkedVideo && !knownEmbed,
    });
  });

  if (!items.length && ogImage && !isLikelyTinyOrIcon(ogImage)) {
    pushItem({
      kind: 'photo',
      title: ogTitleFallback($, siteTitle),
      thumbnail: ogImage,
      mediaUrl: ogImage,
      pageUrl: baseUrl,
      description,
      downloadable: true,
    });
  }

  // 9. Detect pagination next-page link (supports standard, WP, and anime themes)
  let nextPageUrl: string | null =
    resolveSafeUrl($('link[rel="next"]').attr('href'), baseUrl) ??
    resolveSafeUrl($('a[rel="next"]').attr('href'), baseUrl) ??
    resolveSafeUrl($('a.next.page-numbers, a.nextpostslink, .pagination a.next').first().attr('href'), baseUrl);

  if (!nextPageUrl) {
    $('a[href]').each((_, el) => {
      if (nextPageUrl) return;
      const a = $(el);
      const label = cleanText(a.text()).toLowerCase();
      const aria = cleanText(a.attr('aria-label')).toLowerCase();
      const cls = (a.attr('class') ?? '').toLowerCase();
      if (
        label === 'next' ||
        label === 'next page' ||
        label === 'older' ||
        label === 'load more' ||
        label === 'more' ||
        label === '»' ||
        label === '›' ||
        aria.includes('next page') ||
        (/\bnext\b/.test(cls) && !cls.includes('prev'))
      ) {
        nextPageUrl = resolveSafeUrl(a.attr('href'), baseUrl);
      }
    });
  }

  // 10. Detect site's own search form/URL template
  let searchTemplate: ExtractedSearchTemplate | null = null;
  $('form').each((_, el) => {
    if (searchTemplate) return;
    const form = $(el);
    const searchInput = form
      .find(
        'input[type="search"], input[name="q"], input[name="s"], input[name="query"], input[name="search"], input[name="k"]'
      )
      .first();
    if (!searchInput.length) return;

    const paramName = searchInput.attr('name') || 'q';
    const rawAction = form.attr('action') || baseUrl;
    const actionUrl = resolveSafeUrl(rawAction, baseUrl);
    if (!actionUrl) return;

    const method = (form.attr('method') || 'GET').toUpperCase();
    if (method !== 'GET') return;

    const parsed = new URL(actionUrl);
    parsed.searchParams.set(paramName, '{query}');
    searchTemplate = {
      urlTemplate: parsed.toString().replace('%7Bquery%7D', '{query}'),
      method: 'GET',
      paramName,
    };
  });

  // 11. Detect all seasons & episode lists (JSON-LD, JS JSON, season containers, season links, SxxExx/1x2/1×2 patterns)
  const { episodes, seasons, seasonLinks } = extractSeasonsAndEpisodes($, baseUrl, ogImage);
  const year = extractReleaseYear($, rawTitle, description);
  const relatedItems = extractRelatedVideos($, baseUrl, ogImage);

  // If the same page has BOTH an iframe-only og:video card and a direct video/HLS stream, prefer direct playback first!
  const hasDirectSamePageVideo = items.some(
    (i) => i.kind === 'video' && !i.embedUrl && !i.needsResolve && i.mediaUrl
  );
  if (hasDirectSamePageVideo) {
    items.sort((a, b) => {
      const score = (x: ExtractedItem) => {
        if (x.kind === 'video' && !x.embedUrl && !x.needsResolve && x.mediaUrl && !x.isHls) return 3;
        if (x.kind === 'video' && !x.embedUrl && !x.needsResolve && x.mediaUrl) return 2;
        if (x.kind === 'video' && x.embedUrl) return 0;
        return 1;
      };
      return score(b) - score(a);
    });
  }

  const hasVideos = items.some((i) => i.kind === 'video') || episodes.length > 0;
  const emptyReason = hasVideos ? undefined : diagnoseEmptyVideoPage($);
  const episodesReason =
    episodes.length > 0 ? undefined : diagnoseMissingEpisodes($, Boolean(items.some((i) => i.kind === 'video')));

  return {
    blocked: false,
    emptyReason,
    siteTitle,
    siteIcon,
    description,
    year,
    items: items.slice(0, 120),
    nextPageUrl,
    searchTemplate,
    episodes,
    seasons,
    seasonLinks: seasonLinks.length ? seasonLinks : undefined,
    relatedItems: relatedItems.length ? relatedItems : undefined,
    episodesReason,
  };
}

function diagnoseEmptyVideoPage($: cheerio.CheerioAPI): string {
  const bodyText = cleanText($('body').clone().find('script, style, noscript').remove().end().text());
  const noscriptText = cleanText($('noscript').text()).toLowerCase();
  const scriptSrcCount = $('script[src]').length;
  const hasSpaRoot = Boolean(
    $('#__next, #__nuxt, #root, #app, [data-reactroot], app-root').length
  );
  if (
    /enable javascript|requires? javascript|javascript is disabled|turn on javascript/.test(
      noscriptText
    ) ||
    (hasSpaRoot && bodyText.length < 220 && scriptSrcCount >= 1) ||
    (bodyText.length < 120 && scriptSrcCount >= 3)
  ) {
    return 'This page relies on JavaScript to load videos, so no direct video listings were found in its HTML.';
  }
  return 'No playable videos were found on this page.';
}

function diagnoseMissingEpisodes($: cheerio.CheerioAPI, hasVideo: boolean): string {
  const bodyText = cleanText($('body').clone().find('script, style, noscript').remove().end().text());
  const noscriptText = cleanText($('noscript').text()).toLowerCase();
  const scriptSrcCount = $('script[src]').length;
  const hasSpaRoot = Boolean(
    $('#__next, #__nuxt, #root, #app, [data-reactroot], app-root').length
  );
  if (
    /enable javascript|requires? javascript|javascript is disabled|turn on javascript/.test(
      noscriptText
    ) ||
    (hasSpaRoot && bodyText.length < 260 && scriptSrcCount >= 1)
  ) {
    return 'This page loads episode lists with JavaScript, so none were exposed in the page HTML.';
  }
  if (hasVideo) {
    return 'This appears to be a single video without a separate episode list.';
  }
  return 'No episode links or season data were found on this page.';
}

function extractReleaseYear(
  $: cheerio.CheerioAPI,
  rawTitle: string,
  description?: string
): string | undefined {
  // 1. Check meta release date tags
  const metaDate =
    $('meta[property="video:release_date"]').attr('content') ||
    $('meta[property="article:published_time"]').attr('content') ||
    $('meta[itemprop="datePublished"]').attr('content') ||
    $('meta[name="date"]').attr('content');
  if (metaDate) {
    const m = metaDate.match(/\b(19\d{2}|20[0-3]\d)\b/);
    if (m) return m[1];
  }
  // 2. Check JSON-LD datePublished / releaseDate / startDate
  let ldYear: string | undefined;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (ldYear) return;
    const raw = $(el).html();
    if (!raw) return;
    try {
      walkJsonLd(JSON.parse(raw), (obj) => {
        if (ldYear) return;
        const candidate = obj.datePublished ?? obj.releaseDate ?? obj.startDate ?? obj.uploadDate;
        if (typeof candidate === 'string') {
          const m = candidate.match(/\b(19\d{2}|20[0-3]\d)\b/);
          if (m) ldYear = m[1];
        }
      });
    } catch {
      // ignore malformed JSON-LD
    }
  });
  if (ldYear) return ldYear;
  // 3. Check title / explicit year element
  const yearElText = cleanText(
    $('[class*="year"], .release-year, span[itemprop="copyrightYear"], .date').first().text()
  );
  const elMatch = yearElText.match(/\b(19\d{2}|20[0-3]\d)\b/);
  if (elMatch) return elMatch[1];
  const titleMatch = `${rawTitle} ${description ?? ''}`.match(/\b(19[5-9]\d|20[0-3]\d)\b/);
  return titleMatch ? titleMatch[1] : undefined;
}

export function extractRelatedVideos(
  $: cheerio.CheerioAPI,
  baseUrl: string,
  fallbackThumb = ''
): ExtractedRelatedItem[] {
  const results: ExtractedRelatedItem[] = [];
  const seen = new Set<string>();
  const cleanBase = baseUrl.replace(/#.*$/, '');
  const pageOrigin = (() => {
    try {
      return new URL(baseUrl).origin + '/';
    } catch {
      return baseUrl;
    }
  })();

  const relatedContainers = $(
    [
      '[class*="related"]',
      '[id*="related"]',
      '[class*="recommend"]',
      '[id*="recommend"]',
      '[class*="similar"]',
      '[id*="similar"]',
      '[class*="more-like"]',
      '[class*="suggested"]',
      '[class*="up-next"]',
      '[class*="you-may-also"]',
      'aside',
    ].join(', ')
  );

  const scanAnchors = (scope: ReturnType<cheerio.CheerioAPI>) => {
    scope.find('a[href]').each((_, el) => {
      if (results.length >= 18) return;
      const a = $(el);
      if (a.closest('header, nav, footer, .menu, .navbar, [role="navigation"]').length) return;
      const href = resolveSafeUrl(a.attr('href'), baseUrl);
      if (!href) return;
      const cleanHref = href.replace(/#.*$/, '');
      if (cleanHref === cleanBase || seen.has(cleanHref)) return;

      const isDirect = isDirectVideoUrl(href);
      const knownEmbed = toKnownEmbedUrl(href);
      if (!isDirect && !knownEmbed && !looksLikeVideoCardUrl(href, baseUrl)) return;

      const container = a.closest('article, figure, li, .card, .item, .post, .movie, .video, div');
      const thumbnail =
        pickThumbnail($, a, baseUrl) ||
        (container.length ? pickThumbnail($, container, baseUrl) : '') ||
        '';
      // Require poster/thumbnail unless it's a direct video link so plain nav links never pollute "For you"
      if (!isDirect && !thumbnail) return;
      if (thumbnail && thumbnail === fallbackThumb && !a.find('img').length) return;

      const title =
        cleanText(a.attr('title')) ||
        cleanText(a.find('img').first().attr('alt')) ||
        cleanText(a.find('h1, h2, h3, h4, .title, figcaption').first().text()) ||
        cleanText(container.find('h1, h2, h3, h4, .title, figcaption').first().text()) ||
        cleanText(a.text()).replace(DURATION_RE, '').trim().slice(0, 90) ||
        humanizeFromUrl(href);
      if (!title || title.length < 2) return;

      const duration = extractDurationFromContainer(cleanText(container.text()));
      const isHls = HLS_RE.test(href);
      seen.add(cleanHref);
      results.push({
        id: makeItemId(`rel:${cleanHref}`),
        title,
        thumbnail,
        pageUrl: href,
        mediaUrl: isDirect ? href : knownEmbed ?? undefined,
        embedUrl: knownEmbed ?? undefined,
        duration,
        isHls,
        downloadable: isDirect && !isHls && /\.(mp4|webm)(\?|#|$)/i.test(href),
        needsResolve: !isDirect && !knownEmbed,
        referer: pageOrigin,
      });
    });
  };

  relatedContainers.each((_, el) => {
    if (results.length >= 18) return;
    scanAnchors($(el));
  });

  return results;
}

function extractInlineJsonBlob(source: string, markerRe: RegExp): unknown | null {
  const m = source.match(markerRe);
  if (!m || m.index === undefined) return null;
  const start = source.indexOf('{', m.index + m[0].length - 1);
  if (start < 0 || start > source.length - 2) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  const limit = Math.min(source.length, start + 220000);
  for (let i = start; i < limit; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractStructuredScriptVideos(
  $: cheerio.CheerioAPI,
  baseUrl: string,
  ogImage: string,
  siteTitle: string,
  pushItem: (candidate: Omit<ExtractedItem, 'id'>) => void
): void {
  const roots: unknown[] = [];

  // __NEXT_DATA__ and any embedded application/json blobs (excluding ld+json handled earlier)
  $('script#__NEXT_DATA__, script[type="application/json"]:not([type="application/ld+json"])').each(
    (_, el) => {
      const raw = $(el).html();
      if (!raw || raw.length > 350000) return;
      try {
        roots.push(JSON.parse(raw));
      } catch {
        // ignore malformed JSON
      }
    }
  );

  // Common inline JS state objects
  const stateMarkers = [
    /window\.__INITIAL_STATE__\s*=\s*\{/,
    /window\.__PRELOADED_STATE__\s*=\s*\{/,
    /window\.__NUXT__\s*=\s*\{/,
    /window\.__DATA__\s*=\s*\{/,
  ];
  $('script:not([src]):not([type="application/ld+json"]):not([type="application/json"])').each(
    (_, el) => {
      const raw = $(el).html() || '';
      if (raw.length > 300000) return;
      for (const re of stateMarkers) {
        const parsed = extractInlineJsonBlob(raw, re);
        if (parsed) roots.push(parsed);
      }
    }
  );

  if (!roots.length) return;

  let visited = 0;
  const maxNodes = 1800;

  const walk = (node: unknown, depth: number) => {
    if (!node || depth > 9 || visited >= maxNodes) return;
    visited += 1;

    if (Array.isArray(node)) {
      for (const entry of node) walk(entry, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;

    const obj = node as Record<string, unknown>;
    const pickStr = (...keys: string[]): string | undefined => {
      for (const k of keys) {
        const v = obj[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      return undefined;
    };

    const rawMedia = pickStr(
      'contentUrl',
      'videoUrl',
      'video_url',
      'streamUrl',
      'stream_url',
      'hlsUrl',
      'hls_url',
      'mp4',
      'm3u8',
      'file',
      'playbackUrl'
    );
    const rawEmbed = pickStr('embedUrl', 'embed_url', 'iframeUrl', 'iframe_url', 'playerUrl');
    const rawTitle = pickStr('title', 'name', 'headline');
    const rawThumb = pickStr(
      'thumbnail',
      'thumbnailUrl',
      'thumbnail_url',
      'poster',
      'poster_path',
      'cover',
      'image'
    );
    const rawPage = pickStr('pageUrl', 'url', 'link', 'permalink');
    const rawDur = pickStr('duration', 'runtime', 'length');
    const rawDesc = pickStr('description', 'synopsis', 'summary', 'overview');

    const mediaUrl = rawMedia ? resolveSafeUrl(rawMedia.replace(/\\\//g, '/'), baseUrl) : null;
    const embedUrl = rawEmbed ? resolveSafeUrl(rawEmbed.replace(/\\\//g, '/'), baseUrl) : null;
    const knownEmbed = embedUrl ? toKnownEmbedUrl(embedUrl) ?? embedUrl : null;
    const pageUrl = rawPage ? resolveSafeUrl(rawPage, baseUrl) : null;
    const thumbnail = (rawThumb ? resolveSafeUrl(rawThumb, baseUrl) : null) ?? ogImage;

    if (mediaUrl && (VIDEO_EXT_RE.test(mediaUrl) || HLS_RE.test(mediaUrl))) {
      const isHls = HLS_RE.test(mediaUrl);
      pushItem({
        kind: 'video',
        title: cleanText(rawTitle || '') || siteTitle || humanizeFromUrl(mediaUrl),
        thumbnail,
        mediaUrl,
        embedUrl: undefined,
        pageUrl: pageUrl ?? baseUrl,
        description: rawDesc ? cleanText(rawDesc).slice(0, 400) : undefined,
        duration: formatIsoDuration(rawDur) || (rawDur && DURATION_RE.test(rawDur) ? rawDur : undefined),
        downloadable: true,
        isHls,
      });
    } else if (knownEmbed && KNOWN_EMBED_HOST_RE.test(knownEmbed)) {
      pushItem({
        kind: 'video',
        title: cleanText(rawTitle || '') || siteTitle || humanizeFromUrl(knownEmbed),
        thumbnail,
        mediaUrl: knownEmbed,
        embedUrl: knownEmbed,
        pageUrl: pageUrl ?? baseUrl,
        description: rawDesc ? cleanText(rawDesc).slice(0, 400) : undefined,
        duration: formatIsoDuration(rawDur) || (rawDur && DURATION_RE.test(rawDur) ? rawDur : undefined),
        downloadable: false,
      });
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') walk(val, depth + 1);
    }
  };

  for (const root of roots) walk(root, 0);
}

function ogTitleFallback($: cheerio.CheerioAPI, siteTitle: string): string {
  return cleanText($('meta[property="og:title"]').attr('content')) || siteTitle;
}

function parseSeasonNumberFromText(text: string): { seasonNumber: number; label: string } | null {
  const normalized = cleanText(text);
  if (!normalized) return null;
  if (/\b(specials?|ova|extras?|bonus)\b/i.test(normalized) && !/\bseason\s*\d+/i.test(normalized)) {
    return { seasonNumber: 0, label: 'Specials' };
  }
  const m =
    normalized.match(/\bseason\s*[-–:]?\s*(\d{1,3})\b/i) ||
    normalized.match(/\bs(\d{1,2})\s*[.\-_]?\s*(?:e|ep|episode)\s*\d{1,4}\b/i) ||
    normalized.match(/\b(\d{1,2})\s*[x×]\s*\d{1,4}\b/i) ||
    normalized.match(/\b(?:part|book|vol(?:ume)?|chapter)\s*(\d{1,2})\b/i) ||
    normalized.match(/\/season[\/\-_](\d{1,3})(?:\/|$|\?|#)/i) ||
    normalized.match(/[?&]season=(\d{1,3})\b/i) ||
    normalized.match(/\bseason[-_]?(\d{1,3})\b/i);
  if (!m) return null;
  const num = Number.parseInt(m[1], 10);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return {
    seasonNumber: num,
    label: num === 0 ? 'Specials' : `Season ${num}`,
  };
}

function parseEpisodeMeta(
  text: string,
  href: string,
  rawSeason?: number,
  rawNum?: string
): { season: number; number?: number; title: string } {
  const cleaned = cleanText(text);
  const comboMatch =
    cleaned.match(/\bseason\s*[-–:]?\s*(\d{1,3})\s*[,:\-–]?\s*(?:episode|ep\.?|e)\s*(\d{1,4})\b/i) ||
    cleaned.match(/\bs(\d{1,2})\s*[.\-_]?\s*(?:e|ep|episode)\s*(\d{1,4})\b/i) ||
    cleaned.match(/\b(\d{1,2})\s*[x×]\s*(\d{1,4})\b/i) ||
    href.match(/\/season[\/\-_](\d{1,2})\/.*?(?:episode|ep)[\/\-_](\d{1,4})/i) ||
    href.match(/[?&]season=(\d{1,2}).*?[?&](?:ep|episode)=(\d{1,4})/i);

  let season = typeof rawSeason === 'number' && Number.isFinite(rawSeason) ? rawSeason : undefined;
  let epNum = rawNum ? Number.parseInt(rawNum, 10) : NaN;

  if (comboMatch) {
    if (season === undefined) season = Number.parseInt(comboMatch[1], 10);
    if (!Number.isFinite(epNum)) epNum = Number.parseInt(comboMatch[2], 10);
  }

  if (season === undefined) {
    const parsedFromHref = parseSeasonNumberFromText(href);
    const parsedFromText = parseSeasonNumberFromText(cleaned);
    season = parsedFromText?.seasonNumber ?? parsedFromHref?.seasonNumber ?? 1;
  }

  if (!Number.isFinite(epNum)) {
    const numMatch =
      cleaned.match(/(?:episode|ep\.?|e)\s*(\d{1,4})/i) ||
      href.match(/(?:episode|ep)[\/\-_](\d{1,4})/i) ||
      cleaned.match(/^(\d{1,4})$/);
    if (numMatch) epNum = Number.parseInt(numMatch[1], 10);
  }

  const number = Number.isFinite(epNum) ? epNum : undefined;
  const title =
    cleaned && !/^\d+$/.test(cleaned)
      ? cleaned.slice(0, 96)
      : number !== undefined
        ? `Episode ${number}`
        : humanizeFromUrl(href);

  return { season, number, title };
}

export function mergeSeasonGroups(groups: ExtractedSeason[]): {
  seasons: ExtractedSeason[];
  episodes: ExtractedEpisode[];
} {
  const bucketMap = new Map<number, { label: string; pageUrl?: string; episodes: ExtractedEpisode[]; seenUrls: Set<string> }>();

  for (const group of groups) {
    const sNum = Number.isFinite(group.seasonNumber) ? group.seasonNumber : 1;
    const existing = bucketMap.get(sNum) ?? {
      label: group.label || (sNum === 0 ? 'Specials' : `Season ${sNum}`),
      pageUrl: group.pageUrl,
      episodes: [],
      seenUrls: new Set<string>(),
    };
    if (!existing.pageUrl && group.pageUrl) existing.pageUrl = group.pageUrl;

    for (const ep of group.episodes) {
      const key = (ep.pageUrl || ep.mediaUrl || ep.id).replace(/#.*$/, '');
      if (!key || existing.seenUrls.has(key)) continue;
      existing.seenUrls.add(key);
      existing.episodes.push({
        ...ep,
        season: sNum,
        seasonNumber: sNum,
        episodeNumber: ep.episodeNumber ?? ep.number,
        seasonLabel: existing.label,
      });
    }
    bucketMap.set(sNum, existing);
  }

  const seasons: ExtractedSeason[] = Array.from(bucketMap.entries())
    .filter(([, value]) => value.episodes.length > 0)
    .sort(([a], [b]) => {
      if (a === 0) return 1;
      if (b === 0) return -1;
      return a - b;
    })
    .map(([seasonNumber, value]) => ({
      seasonNumber,
      label: value.label,
      pageUrl: value.pageUrl,
      episodes: value.episodes
        .sort((a, b) => (a.number ?? 9999) - (b.number ?? 9999))
        .slice(0, 120),
    }));

  const episodes = seasons.flatMap((s) => s.episodes).slice(0, 240);
  return { seasons, episodes };
}

export function extractSeasonsAndEpisodes(
  $: cheerio.CheerioAPI,
  baseUrl: string,
  fallbackThumb = ''
): {
  episodes: ExtractedEpisode[];
  seasons: ExtractedSeason[];
  seasonLinks: ExtractedSeasonLink[];
} {
  const seasonBuckets = new Map<number, { label: string; episodes: ExtractedEpisode[] }>();
  const seenEpKeys = new Set<string>();
  const seasonLinks: ExtractedSeasonLink[] = [];
  const seenSeasonUrls = new Set<string>();

  const pushEp = (
    href: string | null,
    rawTitle: string,
    options?: {
      rawSeason?: number;
      seasonLabel?: string;
      rawNum?: string;
      thumb?: string;
      mediaUrl?: string;
      embedUrl?: string;
      duration?: string;
    }
  ) => {
    if (!href) return;
    const normHref = href.replace(/#.*$/, '');
    if (seenEpKeys.has(normHref)) return;

    const meta = parseEpisodeMeta(rawTitle, href, options?.rawSeason, options?.rawNum);
    const sNum = meta.season;
    const label = options?.seasonLabel || (sNum === 0 ? 'Specials' : `Season ${sNum}`);
    const bucket = seasonBuckets.get(sNum) ?? { label, episodes: [] };
    if (bucket.episodes.length >= 120) return;

    seenEpKeys.add(normHref);
    bucket.episodes.push({
      id: makeItemId(`ep:s${sNum}:${normHref}`),
      number: meta.number,
      episodeNumber: meta.number,
      season: sNum,
      seasonNumber: sNum,
      seasonLabel: bucket.label,
      title: meta.title,
      pageUrl: href,
      mediaUrl: options?.mediaUrl,
      embedUrl: options?.embedUrl,
      thumbnail: options?.thumb || fallbackThumb || undefined,
      duration: options?.duration,
    });
    seasonBuckets.set(sNum, bucket);
  };

  const pushSeasonLink = (rawHref: string | undefined, labelText: string) => {
    const resolved = resolveSafeUrl(rawHref, baseUrl);
    if (!resolved) return;
    const norm = resolved.replace(/#.*$/, '');
    if (seenSeasonUrls.has(norm) || norm === baseUrl.replace(/#.*$/, '')) return;
    const parsed = parseSeasonNumberFromText(labelText) ?? parseSeasonNumberFromText(resolved);
    if (!parsed) return;
    seenSeasonUrls.add(norm);
    seasonLinks.push({
      seasonNumber: parsed.seasonNumber,
      label: parsed.label,
      url: resolved,
    });
  };

  // A. Structured JSON-LD TVSeries / containsSeason / TVSeason / episode extraction
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      walkJsonLd(parsed, (obj) => {
        const typeVal = String(obj['@type'] ?? '').toLowerCase();
        if (typeVal === 'tvseason') {
          const sNumRaw = obj.seasonNumber ?? obj.name;
          const sNumParsed =
            typeof sNumRaw === 'number'
              ? { seasonNumber: sNumRaw, label: sNumRaw === 0 ? 'Specials' : `Season ${sNumRaw}` }
              : parseSeasonNumberFromText(String(sNumRaw ?? ''));
          const sNum = sNumParsed?.seasonNumber ?? 1;
          const eps = Array.isArray(obj.episode) ? obj.episode : obj.episode ? [obj.episode] : [];
          for (const ep of eps) {
            if (!ep || typeof ep !== 'object') continue;
            const epObj = ep as Record<string, unknown>;
            const epUrl = resolveSafeUrl(typeof epObj.url === 'string' ? epObj.url : undefined, baseUrl);
            const epTitle = cleanText(typeof epObj.name === 'string' ? epObj.name : '');
            const epNum = epObj.episodeNumber !== undefined ? String(epObj.episodeNumber) : undefined;
            const contentUrl = resolveSafeUrl(
              typeof epObj.contentUrl === 'string' ? epObj.contentUrl : undefined,
              baseUrl
            );
            const thumbRaw = Array.isArray(epObj.image) ? epObj.image[0] : epObj.image;
            const thumb = resolveSafeUrl(typeof thumbRaw === 'string' ? thumbRaw : undefined, baseUrl) ?? undefined;
            const duration = formatIsoDuration(typeof epObj.duration === 'string' ? epObj.duration : undefined);
            pushEp(epUrl ?? contentUrl, epTitle, {
              rawSeason: sNum,
              seasonLabel: sNumParsed?.label,
              rawNum: epNum,
              thumb,
              mediaUrl: contentUrl ?? undefined,
              duration,
            });
          }
        }
      });
    } catch {
      // ignore malformed JSON-LD
    }
  });

  // B. Explicit Season container blocks (WordPress streaming themes, anime sites, DooPlay, etc.)
  const seasonContainerSelectors = [
    '[data-season]',
    '.se-c',
    '.season-block',
    '.season-episodes',
    'section[class*="season"]',
    'div[id^="season-"]',
    'div[id^="season_"]',
  ].join(', ');

  $(seasonContainerSelectors).each((_, el) => {
    const container = $(el);
    // Avoid double-walking wrapper elements that contain multiple nested season containers
    if (container.find('[data-season], .se-c, .season-block').length > 0) return;

    const attrVal = container.attr('data-season') || container.attr('data-season-number');
    const headerText = cleanText(
      container.find('.se-t, .season-title, h2, h3, h4, summary, caption').first().text()
    );
    const idAttr = container.attr('id') || '';
    const seasonInfo =
      (attrVal && /^\d+$/.test(attrVal.trim())
        ? {
            seasonNumber: Number.parseInt(attrVal.trim(), 10),
            label: Number.parseInt(attrVal.trim(), 10) === 0 ? 'Specials' : `Season ${Number.parseInt(attrVal.trim(), 10)}`,
          }
        : null) ??
      parseSeasonNumberFromText(attrVal ?? '') ??
      parseSeasonNumberFromText(headerText) ??
      parseSeasonNumberFromText(idAttr);

    if (!seasonInfo) return;

    container.find('a[href]').each((__, aEl) => {
      const a = $(aEl);
      const href = resolveSafeUrl(a.attr('href'), baseUrl);
      if (!href) return;
      const text = cleanText(a.attr('title') || a.text());
      if (!text && !a.attr('data-number') && !a.attr('data-ep')) return;
      const thumb = pickThumbnail($, a, baseUrl) || undefined;
      const duration = extractDurationFromContainer(cleanText(a.closest('li, article, tr, div').text()));
      pushEp(href, text, {
        rawSeason: seasonInfo.seasonNumber,
        seasonLabel: seasonInfo.label,
        rawNum: a.attr('data-number') || a.attr('data-ep'),
        thumb,
        duration,
      });
    });
  });

  // A2. Embedded JSON state objects (__NEXT_DATA__, application/json, window.__INITIAL_STATE__, etc.)
  const jsonRoots: unknown[] = [];
  $('script#__NEXT_DATA__, script[type="application/json"]:not([type="application/ld+json"])').each(
    (_, el) => {
      const raw = $(el).html();
      if (!raw || raw.length > 350000) return;
      try {
        jsonRoots.push(JSON.parse(raw));
      } catch {
        // ignore
      }
    }
  );
  const epStateMarkers = [
    /window\.__INITIAL_STATE__\s*=\s*\{/,
    /window\.__PRELOADED_STATE__\s*=\s*\{/,
    /window\.__DATA__\s*=\s*\{/,
  ];
  $('script:not([src]):not([type="application/ld+json"]):not([type="application/json"])').each(
    (_, el) => {
      const raw = $(el).html() || '';
      if (raw.length > 300000) return;
      for (const re of epStateMarkers) {
        const parsed = extractInlineJsonBlob(raw, re);
        if (parsed) jsonRoots.push(parsed);
      }
    }
  );
  if (jsonRoots.length > 0) {
    let visits = 0;
    const walkJsonEps = (node: unknown, seasonHint?: number, depth = 0) => {
      if (!node || depth > 8 || visits > 1800) return;
      visits += 1;
      if (Array.isArray(node)) {
        for (const item of node) walkJsonEps(item, seasonHint, depth + 1);
        return;
      }
      if (typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      const ownSeasonRaw = obj.seasonNumber ?? obj.season_number ?? obj.season;
      const nextSeason =
        typeof ownSeasonRaw === 'number' && Number.isFinite(ownSeasonRaw) && ownSeasonRaw >= 0 && ownSeasonRaw <= 100
          ? ownSeasonRaw
          : typeof ownSeasonRaw === 'string'
            ? parseSeasonNumberFromText(ownSeasonRaw)?.seasonNumber ?? seasonHint
            : seasonHint;

      if (Array.isArray(obj.episodes)) {
        for (const ep of obj.episodes) {
          if (!ep || typeof ep !== 'object') continue;
          const epObj = ep as Record<string, unknown>;
          const rawUrl =
            typeof epObj.pageUrl === 'string'
              ? epObj.pageUrl
              : typeof epObj.url === 'string'
                ? epObj.url
                : typeof epObj.link === 'string'
                  ? epObj.link
                  : undefined;
          const rawMedia =
            typeof epObj.mediaUrl === 'string'
              ? epObj.mediaUrl
              : typeof epObj.videoUrl === 'string'
                ? epObj.videoUrl
                : typeof epObj.contentUrl === 'string'
                  ? epObj.contentUrl
                  : typeof epObj.streamUrl === 'string'
                    ? epObj.streamUrl
                    : undefined;
          const rawEmbed =
            typeof epObj.embedUrl === 'string' ? epObj.embedUrl : undefined;
          const targetHref = resolveSafeUrl(rawUrl ?? rawMedia ?? rawEmbed, baseUrl);
          if (!targetHref) continue;
          const title = cleanText(
            String(epObj.title ?? epObj.name ?? epObj.episodeTitle ?? '')
          );
          const epNumVal = epObj.episodeNumber ?? epObj.episode_number ?? epObj.number ?? epObj.ep;
          const rawNum =
            epNumVal !== undefined && epNumVal !== null && /^\d{1,4}$/.test(String(epNumVal))
              ? String(epNumVal)
              : undefined;
          const thumbRaw = epObj.thumbnail ?? epObj.still_path ?? epObj.image ?? epObj.poster;
          const thumb =
            typeof thumbRaw === 'string'
              ? resolveSafeUrl(thumbRaw, baseUrl) ?? undefined
              : undefined;
          const mediaUrl = rawMedia ? resolveSafeUrl(rawMedia, baseUrl) ?? undefined : undefined;
          const embedUrl = rawEmbed ? resolveSafeUrl(rawEmbed, baseUrl) ?? undefined : undefined;
          const sFromEp =
            typeof epObj.seasonNumber === 'number'
              ? epObj.seasonNumber
              : typeof epObj.season === 'number'
                ? epObj.season
                : nextSeason;
          pushEp(targetHref, title, {
            rawSeason: sFromEp,
            rawNum,
            thumb,
            mediaUrl,
            embedUrl,
          });
        }
      }

      for (const val of Object.values(obj)) {
        if (val && typeof val === 'object') walkJsonEps(val, nextSeason, depth + 1);
      }
    };
    for (const root of jsonRoots) walkJsonEps(root, undefined, 0);
  }

  // C. Season switcher links / tabs / <select> options (allows server to fetch linked season pages!)
  $('select[name*="season" i] option, select[id*="season" i] option, select[class*="season" i] option').each(
    (_, el) => {
      const opt = $(el);
      const val = opt.attr('value') || opt.attr('data-url');
      if (val && (val.startsWith('http') || val.startsWith('/') || val.includes('season'))) {
        pushSeasonLink(val, cleanText(opt.text()));
      }
    }
  );
  $('.seasons a[href], .season-tabs a[href], .season-list a[href], [role="tab"][href], [class*="season-nav"] a[href], a[href*="/season-"], a[href*="/season/"], a[href*="?season="]').each(
    (_, el) => {
      const a = $(el);
      const label = cleanText(a.attr('title') || a.text());
      // Ignore individual episode links that happen to contain /season-1/episode-2
      const href = a.attr('href') || '';
      if (/episode[\/\-_]\d|ep[\/\-_]\d/i.test(href)) return;
      pushSeasonLink(href, label);
    }
  );

  // D. Dedicated episode list containers (common on AnimeWorld / WordPress anime themes)
  $('.episodes a[href], .episodelist a[href], .episode-list a[href], [class*="episode-list"] a[href], [class*="episodelist"] a[href], ul.ep-list a[href]').each(
    (_, el) => {
      const a = $(el);
      const href = resolveSafeUrl(a.attr('href'), baseUrl);
      if (!href) return;
      const text = cleanText(a.attr('title') || a.text());
      const thumb = pickThumbnail($, a, baseUrl) || undefined;
      const duration = extractDurationFromContainer(cleanText(a.closest('li, article, div').text()));
      const rawSeasonAttr = a.attr('data-season') || a.closest('[data-season]').attr('data-season');
      const rawSeason = rawSeasonAttr && /^\d+$/.test(rawSeasonAttr) ? Number.parseInt(rawSeasonAttr, 10) : undefined;
      pushEp(href, text, {
        rawSeason,
        rawNum: a.attr('data-number') || a.attr('data-ep'),
        thumb,
        duration,
      });
    }
  );

  // E. General page-wide episode links (1x2, 1×2, S02E05, Season 2 Episode 5, Episode 3, etc.)
  $('a[href]').each((_, el) => {
    const a = $(el);
    const text = cleanText(a.attr('title') || a.text());
    const href = resolveSafeUrl(a.attr('href'), baseUrl);
    if (!href) return;
    const isEpLink =
      /(?:episode|ep\.?)\s*\d{1,4}\b/i.test(text) ||
      /\bs\d{1,2}\s*[.\-_]?\s*(?:e|ep)\s*\d{1,4}\b/i.test(text) ||
      /\b\d{1,2}\s*[x×]\s*\d{1,4}\b/i.test(text) ||
      /\/(?:episode|ep)[\/\-_]\d{1,4}/i.test(href);
    if (!isEpLink) return;
    const thumb = pickThumbnail($, a, baseUrl) || undefined;
    const duration = extractDurationFromContainer(cleanText(a.closest('li, article, div').text()));
    pushEp(href, text, { thumb, duration });
  });

  const merged = mergeSeasonGroups(
    Array.from(seasonBuckets.entries()).map(([seasonNumber, data]) => ({
      seasonNumber,
      label: data.label,
      episodes: data.episodes,
    }))
  );

  seasonLinks.sort((a, b) => {
    if (a.seasonNumber === 0) return 1;
    if (b.seasonNumber === 0) return -1;
    return a.seasonNumber - b.seasonNumber;
  });

  return {
    episodes: merged.episodes,
    seasons: merged.seasons,
    seasonLinks: seasonLinks.slice(0, 12),
  };
}

/**
 * Extracts playable video stream(s) (direct MP4, HLS .m3u8, WebVTT subtitles, or embed iframe)
 * from an individual watch page.
 */
export function resolveVideoFromHtml(html: string, baseUrl: string, status = 200): ResolvedVideo {
  const knownEmbed = toKnownEmbedUrl(baseUrl);
  if (knownEmbed) {
    const $meta = cheerio.load(html);
    const metaTitle =
      cleanText($meta('meta[property="og:title"]').attr('content')) ||
      cleanText($meta('title').first().text()) ||
      undefined;
    const metaThumb =
      resolveSafeUrl($meta('meta[property="og:image"]').attr('content'), baseUrl) ?? undefined;
    const metaDesc =
      cleanText($meta('meta[property="og:description"]').attr('content')) ||
      cleanText($meta('meta[name="description"]').attr('content')) ||
      undefined;
    const metaYear = extractReleaseYear($meta, metaTitle || '', metaDesc);
    return {
      ok: true,
      embedUrl: knownEmbed,
      downloadable: false,
      title: metaTitle,
      thumbnail: metaThumb,
      description: metaDesc,
      year: metaYear,
      referer: baseUrl,
      candidates: [{ embedUrl: knownEmbed, downloadable: false, label: 'Embedded player' }],
    };
  }

  const $ = cheerio.load(html);
  const rawTitle =
    cleanText($('meta[property="og:title"]').attr('content')) || cleanText($('title').first().text());
  const blockCheck = detectAccessBlock(html, status, rawTitle);
  if (blockCheck.blocked) {
    return { ok: false, blocked: true, reason: blockCheck.reason };
  }

  const pageOrigin = (() => {
    try {
      return new URL(baseUrl).origin + '/';
    } catch {
      return baseUrl;
    }
  })();

  const thumbnail = resolveSafeUrl($('meta[property="og:image"]').attr('content'), baseUrl) ?? undefined;
  const description =
    cleanText($('meta[property="og:description"]').attr('content')) ||
    cleanText($('meta[name="description"]').attr('content')) ||
    undefined;

  const subtitles: Array<{ label: string; lang: string; src: string }> = [];
  $('track[kind="subtitles"], track[kind="captions"]').each((_, el) => {
    const t = $(el);
    const src = resolveSafeUrl(t.attr('src'), baseUrl);
    if (!src) return;
    subtitles.push({
      label: cleanText(t.attr('label')) || cleanText(t.attr('srclang')) || 'Subtitles',
      lang: (t.attr('srclang') || 'en').toLowerCase(),
      src,
    });
  });

  const candidates: Array<{
    mediaUrl?: string;
    embedUrl?: string;
    isHls?: boolean;
    downloadable?: boolean;
    label?: string;
  }> = [];
  const seen = new Set<string>();

  const addCandidate = (c: {
    mediaUrl?: string;
    embedUrl?: string;
    isHls?: boolean;
    downloadable?: boolean;
    label?: string;
  }) => {
    const key = c.mediaUrl || c.embedUrl;
    if (!key || seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };

  // 1. Direct <video> & <source>
  $('video').each((_, el) => {
    const v = $(el);
    const direct = resolveSafeUrl(v.attr('src') || v.attr('data-src'), baseUrl);
    if (direct) {
      const isHls = HLS_RE.test(direct);
      addCandidate({ mediaUrl: direct, isHls, downloadable: true, label: isHls ? 'HLS stream' : 'Direct video' });
    }
    v.find('source').each((__, sEl) => {
      const src = resolveSafeUrl($(sEl).attr('src') || $(sEl).attr('data-src'), baseUrl);
      if (!src) return;
      const srcType = ($(sEl).attr('type') || '').toLowerCase();
      const isHls = HLS_RE.test(src) || srcType.includes('mpegurl');
      addCandidate({
        mediaUrl: src,
        isHls,
        downloadable: true,
        label: $(sEl).attr('label') || $(sEl).attr('res') || (isHls ? 'HLS stream' : 'Direct video'),
      });
    });
  });

  // 2. JSON-LD contentUrl / embedUrl
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      walkJsonLd(parsed, (obj) => {
        const typeVal = String(obj['@type'] ?? '').toLowerCase();
        if (!typeVal.includes('videoobject') && typeVal !== 'movie' && typeVal !== 'tvepisode') return;
        const cUrl = resolveSafeUrl(typeof obj.contentUrl === 'string' ? obj.contentUrl : undefined, baseUrl);
        if (cUrl && !/\.mpd(\?|#|$)/i.test(cUrl)) {
          const isHls = HLS_RE.test(cUrl);
          addCandidate({ mediaUrl: cUrl, isHls, downloadable: true, label: isHls ? 'HLS stream' : 'Direct video' });
        }
        const eUrl = resolveSafeUrl(typeof obj.embedUrl === 'string' ? obj.embedUrl : undefined, baseUrl);
        if (eUrl) {
          addCandidate({ embedUrl: toKnownEmbedUrl(eUrl) ?? eUrl, downloadable: false, label: 'Embedded player' });
        }
      });
    } catch {
      // ignore
    }
  });

  // 3. Inline <script> direct .mp4 / .m3u8 URLs, obfuscated atob()/URI payloads, AND embed/player URLs
  $('script:not([src])').each((_, el) => {
    const content = $(el).html() || '';
    if (content.length > 1200000) return;
    const found = extractInlineMediaUrls(content, baseUrl);
    for (const f of found) {
      addCandidate({
        mediaUrl: f.url,
        isHls: f.isHls,
        downloadable: true,
        label: f.isHls ? 'HLS stream' : 'Direct video',
      });
    }
    const foundEmbeds = extractInlineEmbedUrls(content, baseUrl);
    for (const eUrl of foundEmbeds) {
      addCandidate({
        embedUrl: eUrl,
        downloadable: false,
        label: KNOWN_EMBED_HOST_RE.test(eUrl) ? 'Embedded player' : 'Server player',
      });
    }
  });

  // 4. Structured JS/SSR JSON blobs (__NEXT_DATA__, application/json, window.__INITIAL_STATE__, etc.)
  extractStructuredScriptVideos($, baseUrl, thumbnail ?? '', rawTitle || '', (item) => {
    if (item.kind !== 'video') return;
    if (item.mediaUrl && (VIDEO_EXT_RE.test(item.mediaUrl) || HLS_RE.test(item.mediaUrl)) && !/\.mpd(\?|#|$)/i.test(item.mediaUrl)) {
      const isHls = Boolean(item.isHls || HLS_RE.test(item.mediaUrl));
      addCandidate({
        mediaUrl: item.mediaUrl,
        isHls,
        downloadable: true,
        label: isHls ? 'HLS stream' : 'Direct video',
      });
    } else if (item.embedUrl) {
      addCandidate({ embedUrl: toKnownEmbedUrl(item.embedUrl) ?? item.embedUrl, downloadable: false, label: 'Embedded player' });
    }
  });

  // 4b. <link rel="preload" as="video">
  $('link[rel="preload"][as="video"], link[rel="prefetch"][as="video"]').each((_, el) => {
    const href = resolveSafeUrl($(el).attr('href'), baseUrl);
    if (!href) return;
    const isHls = HLS_RE.test(href);
    addCandidate({
      mediaUrl: href,
      isHls,
      downloadable: true,
      label: isHls ? 'HLS stream' : 'Direct video',
    });
  });

  // 5. OpenGraph / Twitter video meta tags
  const metaVideo = resolveSafeUrl(
    $('meta[property="og:video:secure_url"]').attr('content') ||
      $('meta[property="og:video:url"]').attr('content') ||
      $('meta[property="og:video"]').attr('content') ||
      $('meta[name="twitter:player:stream"]').attr('content'),
    baseUrl
  );
  if (metaVideo) {
    const isDirect = VIDEO_EXT_RE.test(metaVideo) && !/\.mpd(\?|#|$)/i.test(metaVideo);
    const isHls = HLS_RE.test(metaVideo);
    if (isDirect) {
      addCandidate({ mediaUrl: metaVideo, isHls, downloadable: true, label: isHls ? 'HLS stream' : 'Direct video' });
    } else {
      addCandidate({ embedUrl: toKnownEmbedUrl(metaVideo) ?? metaVideo, downloadable: false, label: 'Embedded player' });
    }
  }

  // 6. Embedded iframes (skip same-page/homepage URLs and non-player iframes)
  $('iframe').each((_, el) => {
    const frame = $(el);
    const raw =
      frame.attr('src') ||
      frame.attr('data-src') ||
      frame.attr('data-lazy-src') ||
      frame.attr('data-litespeed-src') ||
      frame.attr('data-original') ||
      frame.attr('data-embed');
    const embedUrl = resolveSafeUrl(raw, baseUrl);
    if (!embedUrl) return;
    if (embedUrl === baseUrl) return;
    try {
      const parsed = new URL(embedUrl);
      if ((parsed.pathname === '/' || parsed.pathname === '') && !parsed.search) return;
    } catch {
      return;
    }
    if (!isLikelyVideoIframe(embedUrl, frame.attr('width'), frame.attr('height'))) return;
    const normalized = toKnownEmbedUrl(embedUrl) ?? embedUrl;
    addCandidate({
      embedUrl: normalized,
      downloadable: false,
      label: KNOWN_EMBED_HOST_RE.test(normalized) ? 'Embedded player' : 'External player',
    });
  });

  // 7. Player server-switcher buttons / data-* stream containers (including base64-encoded values)
  $(
    '[data-embed], [data-iframe], [data-player], [data-video-url], [data-video], [data-server-url], [data-server], [data-hls], [data-m3u8], [data-mp4], [data-stream], [data-file], [data-url], [data-link], [data-play], .player-option[data-src], .server[data-src], .server-item[data-src], .btn-play[data-src]'
  ).each((_, el) => {
    const node = $(el);
    const rawCandidates = [
      node.attr('data-embed'),
      node.attr('data-iframe'),
      node.attr('data-player'),
      node.attr('data-video-url'),
      node.attr('data-video'),
      node.attr('data-server-url'),
      node.attr('data-hls'),
      node.attr('data-m3u8'),
      node.attr('data-mp4'),
      node.attr('data-stream'),
      node.attr('data-file'),
      node.attr('data-play'),
      node.attr('data-url'),
      node.attr('data-link'),
      node.attr('data-src'),
    ];
    for (const raw of rawCandidates) {
      if (!raw) continue;
      const decoded = tryDecodeBase64Attribute(raw);
      if (decoded) {
        for (const f of extractInlineMediaUrls(decoded, baseUrl)) {
          addCandidate({
            mediaUrl: f.url,
            isHls: f.isHls,
            downloadable: true,
            label: cleanText(node.text()) || (f.isHls ? 'HLS stream' : 'Direct video'),
          });
        }
        for (const eUrl of extractInlineEmbedUrls(decoded, baseUrl)) {
          addCandidate({ embedUrl: eUrl, downloadable: false, label: cleanText(node.text()) || 'Server player' });
        }
      }
      const targetUrl = resolveSafeUrl(decoded ?? raw, baseUrl);
      if (!targetUrl || /\/(ads?|preroll|pixel)\//i.test(targetUrl)) continue;
      if (VIDEO_EXT_RE.test(targetUrl) && !/\.mpd(\?|#|$)/i.test(targetUrl)) {
        const isHls = HLS_RE.test(targetUrl);
        addCandidate({
          mediaUrl: targetUrl,
          isHls,
          downloadable: true,
          label: cleanText(node.text()) || (isHls ? 'HLS stream' : 'Direct video'),
        });
      } else if (!SKIP_IFRAME_RE.test(targetUrl) && isDedicatedEmbedUrl(targetUrl)) {
        addCandidate({
          embedUrl: toKnownEmbedUrl(targetUrl) ?? targetUrl,
          downloadable: false,
          label: cleanText(node.text()) || 'Server player',
        });
      }
    }
  });

  // 7b. Direct <a href="...mp4|.webm|.m4v|.mov|.mkv|.ogv|.m3u8"> video links AND known embed/video host links
  $('a[href]').each((_, el) => {
    const a = $(el);
    const href = resolveSafeUrl(a.attr('href'), baseUrl);
    if (!href) return;
    if (isDirectVideoUrl(href)) {
      const isHls = HLS_RE.test(href);
      addCandidate({
        mediaUrl: href,
        isHls,
        downloadable: true,
        label: cleanText(a.text()) || (isHls ? 'HLS stream' : 'Direct video'),
      });
      return;
    }
    const knownLinkEmbed = toKnownEmbedUrl(href);
    if (knownLinkEmbed && !SKIP_IFRAME_RE.test(knownLinkEmbed)) {
      addCandidate({
        embedUrl: knownLinkEmbed,
        downloadable: false,
        label: cleanText(a.text()) || 'Embedded player',
      });
    }
  });

  // Extract seasons, episodes, linked season pages, related videos, and year
  const { episodes, seasons, seasonLinks } = extractSeasonsAndEpisodes($, baseUrl, thumbnail ?? '');
  const year = extractReleaseYear($, rawTitle, description);
  const relatedItems = extractRelatedVideos($, baseUrl, thumbnail ?? '');
  const episodesReason =
    episodes.length > 0 ? undefined : diagnoseMissingEpisodes($, candidates.length > 0);

  if (!candidates.length) {
    if (episodes.length > 0) {
      return {
        ok: false,
        episodes,
        seasons: seasons.length ? seasons : undefined,
        seasonLinks: seasonLinks.length ? seasonLinks : undefined,
        relatedItems: relatedItems.length ? relatedItems : undefined,
        year,
        thumbnail,
        title: rawTitle || undefined,
        description,
        reason: 'This page lists episodes. Select an episode below to start playing.',
      };
    }
    return {
      ok: false,
      relatedItems: relatedItems.length ? relatedItems : undefined,
      year,
      episodesReason,
      reason: 'No playable video stream was found on this page. It may load only after interactive verification or DRM.',
    };
  }

  // Prefer direct MP4/WebM first, then HLS .m3u8, then known embed host, then other likely video iframe (.mpd last)
  candidates.sort((a, b) => {
    const score = (c: (typeof candidates)[number]) => {
      if (c.mediaUrl && /\.mpd(\?|#|$)/i.test(c.mediaUrl)) return 0;
      if (c.mediaUrl && !c.isHls) return 4;
      if (c.mediaUrl && c.isHls) return 3;
      if (c.embedUrl && KNOWN_EMBED_HOST_RE.test(c.embedUrl)) return 2;
      return 1;
    };
    return score(b) - score(a);
  });

  const best = candidates[0];
  return {
    ok: true,
    mediaUrl: best.mediaUrl,
    embedUrl: best.embedUrl,
    isHls: best.isHls,
    downloadable: best.downloadable,
    thumbnail,
    title: rawTitle || undefined,
    description,
    year,
    referer: pageOrigin,
    subtitles,
    episodes: episodes.length ? episodes : undefined,
    seasons: seasons.length ? seasons : undefined,
    seasonLinks: seasonLinks.length ? seasonLinks : undefined,
    relatedItems: relatedItems.length ? relatedItems : undefined,
    episodesReason,
    candidates,
  };
}
