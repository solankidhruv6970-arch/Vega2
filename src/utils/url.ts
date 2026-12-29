const URL_LIKE_RE = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/[^\s]*)?$/i;

export function looksLikeUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }
  return URL_LIKE_RE.test(trimmed);
}

export function normalizeUrlInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (!looksLikeUrl(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Generates a friendly display label for a source without exposing its full URL.
 */
export function friendlySourceName(rawUrlOrTitle: string): string {
  const trimmed = rawUrlOrTitle.trim();
  if (!trimmed) return 'Saved Source';
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.includes('://')) {
    return trimmed.slice(0, 48);
  }
  try {
    const u = new URL(trimmed);
    const bare = u.hostname.replace(/^www\./i, '').split('.')[0] || 'Source';
    return bare
      .split(/[-_]/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  } catch {
    return 'Saved Source';
  }
}

/**
 * Builds a proxied URL for external http(s) assets so CORS and Range requests work reliably.
 * Local relative paths pass through untouched.
 */
export function resolveMediaSrc(
  url: string | undefined | null,
  download = false,
  filename?: string,
  referer?: string
): string {
  if (!url) return '';
  if (url.startsWith('/') || url.startsWith('blob:') || url.startsWith('data:')) {
    return url;
  }
  if (!/^https?:\/\//i.test(url)) return '';
  const params = new URLSearchParams({ url });
  if (referer && /^https?:\/\//i.test(referer)) {
    params.set('ref', referer);
  }
  if (download) {
    params.set('download', '1');
    if (filename) params.set('filename', filename);
  }
  return `/api/proxy?${params.toString()}`;
}

export function sanitizeDownloadFilename(title: string, mediaUrl: string, kind: 'photo' | 'video'): string {
  let ext = kind === 'video' ? 'mp4' : 'jpg';
  try {
    const pathname = new URL(mediaUrl, 'http://localhost').pathname;
    const match = pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (match) {
      const detected = match[1].toLowerCase();
      ext = detected === 'm3u8' ? 'ts' : detected;
    }
  } catch {
    // keep default
  }
  const stem = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `${stem || 'vega_item'}.${ext}`;
}

export function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'V';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

const COLOR_SEEDS = [
  '#2E4C6D',
  '#3A4D66',
  '#4A3F6B',
  '#2D5659',
  '#5A4251',
  '#3D5245',
];

export function pickColorSeed(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COLOR_SEEDS[Math.abs(hash) % COLOR_SEEDS.length];
}

const CLIENT_EMBED_URL_RE =
  /(youtube\.com\/embed|youtube-nocookie\.com\/embed|player\.vimeo\.com|dailymotion\.com\/embed|archive\.org\/embed|player\.twitch\.tv|streamable\.com\/e\/|rumble\.com\/embed|ok\.ru\/videoembed|vk\.com\/video_ext|blogger\.com\/video|streamtape|dood|mixdrop|filemoon|vidcloud|megacloud|mp4upload|vidhide|streamwish|vidsrc|abyss|short\.icu|kwik|rubystream|lulu|voe\.|vidoza|upstream|sbembed|vidplay|rabbitstream|vidlink|vidbinge|vidfast|multiembed|autoembed|2embed|smashy|superembed|moviesapi|embtaku|megaplay|rapid-cloud|dokicloud|mcloud|vizcloud|playhide|moonplayer|streamhub|sendvid|sibnet|mail\.ru\/video\/embed|fembed|yourupload|gcloud|dropload|goodstream|wolfstream|mycloud|\/embed\/|\/embed-|\/embed\?|\/player\/|\/player\?|\/frame\/|\/e\/[a-z0-9_-]{4,}|\/v\/[a-z0-9_-]{4,})/i;

const CLIENT_SKIP_EMBED_RE =
  /(doubleclick|googlesyndication|googletagmanager|google-analytics|facebook\.com\/plugins|twitter\.com\/widgets|platform\.twitter|instagram\.com\/embed|disqus\.com|recaptcha|hcaptcha|turnstile|challenges\.cloudflare|adservice|adserver|popads|exoclick|juicyads|trafficjunky|about:blank|javascript:)/i;

/**
 * Returns true only when a URL looks like a dedicated video player embed endpoint
 * rather than a regular website page (e.g. /watch/, /movie/, /tv/, /video/, /ep/).
 */
export function isLikelyRealEmbedUrl(url: string | undefined | null): url is string {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  if (CLIENT_SKIP_EMBED_RE.test(url)) return false;
  return CLIENT_EMBED_URL_RE.test(url);
}

