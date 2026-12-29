export const ALLOWED_PROXY_TYPES = [
  'image/',
  'video/',
  'audio/',
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'text/vtt',
  'application/octet-stream',
  'binary/octet-stream',
  'application/dash+xml',
];

const EXT_MIME_MAP: Array<[RegExp, string]> = [
  [/\.(mp4|m4v)(\?|#|$)/i, 'video/mp4'],
  [/\.webm(\?|#|$)/i, 'video/webm'],
  [/\.mkv(\?|#|$)/i, 'video/x-matroska'],
  [/\.mov(\?|#|$)/i, 'video/quicktime'],
  [/\.ogv(\?|#|$)/i, 'video/ogg'],
  [/\.m3u8(\?|#|$)/i, 'application/vnd.apple.mpegurl'],
  [/\.ts(\?|#|$)/i, 'video/mp2t'],
  [/\.m4s(\?|#|$)/i, 'video/iso.segment'],
  [/\.mpd(\?|#|$)/i, 'application/dash+xml'],
  [/\.mp3(\?|#|$)/i, 'audio/mpeg'],
  [/\.aac(\?|#|$)/i, 'audio/aac'],
  [/\.vtt(\?|#|$)/i, 'text/vtt; charset=utf-8'],
  [/\.jpe?g(\?|#|$)/i, 'image/jpeg'],
  [/\.png(\?|#|$)/i, 'image/png'],
  [/\.webp(\?|#|$)/i, 'image/webp'],
  [/\.gif(\?|#|$)/i, 'image/gif'],
  [/\.avif(\?|#|$)/i, 'image/avif'],
];

export function inferMediaContentType(rawContentType: string | null | undefined, urlStr: string): string {
  const cleaned = (rawContentType || '').split(';')[0].trim().toLowerCase();
  const isGeneric =
    !cleaned ||
    cleaned === 'application/octet-stream' ||
    cleaned === 'binary/octet-stream' ||
    cleaned === 'text/plain';

  if (isGeneric) {
    for (const [pattern, mime] of EXT_MIME_MAP) {
      if (pattern.test(urlStr)) return mime;
    }
  }
  return cleaned || 'application/octet-stream';
}

export function isHtmlHeadBytes(head: Uint8Array): boolean {
  if (!head || head.byteLength === 0) return false;
  const sample = Buffer.from(head.subarray(0, Math.min(head.byteLength, 256)))
    .toString('utf-8')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  return (
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    sample.startsWith('<?xml') && sample.includes('<html')
  );
}

export function detectBinaryMediaMime(head: Uint8Array): string | null {
  if (!head || head.byteLength < 4) return null;
  // MPEG-TS sync byte 0x47 (at byte 0 and optionally repeated at 188)
  if (head[0] === 0x47 && (head.byteLength < 189 || head[188] === 0x47)) {
    return 'video/mp2t';
  }
  // WebM / Matroska EBML header: 1A 45 DF A3
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return 'video/webm';
  }
  // Ogg container
  if (head[0] === 0x4f && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53) {
    return 'video/ogg';
  }
  // MP4 / fMP4 box signatures at offset 4
  if (head.byteLength >= 8) {
    const box = Buffer.from(head.subarray(4, 8)).toString('ascii');
    if (box === 'ftyp' || box === 'styp' || box === 'moof' || box === 'moov' || box === 'sidx') {
      return 'video/mp4';
    }
  }
  // WebVTT subtitle file
  const headText = Buffer.from(head.subarray(0, Math.min(head.byteLength, 32)))
    .toString('utf-8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (headText.startsWith('WEBVTT')) {
    return 'text/vtt; charset=utf-8';
  }
  // ID3v2 / ADTS AAC / MP3 audio
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
    return 'audio/mpeg';
  }
  if (head[0] === 0xff && (head[1] & 0xf0) === 0xf0) {
    return 'audio/aac';
  }
  return null;
}

export function isAllowedProxyContentType(
  contentType: string,
  urlStr: string,
  isSegmentHint = false
): boolean {
  const lower = contentType.split(';')[0].trim().toLowerCase();
  if (lower === 'text/html' || lower === 'application/xhtml+xml') return false;
  if (ALLOWED_PROXY_TYPES.some((prefix) => lower.startsWith(prefix))) return true;
  if (
    lower.startsWith('text/plain') &&
    (isSegmentHint || /\.(m3u8|vtt|ts|m4s|mp4|webm|m4v|mov|mkv|ogv|aac|mp3)(\?|#|$)/i.test(urlStr))
  ) {
    return true;
  }
  if (
    isSegmentHint &&
    (lower === 'text/javascript' ||
      lower === 'application/javascript' ||
      lower === 'text/css' ||
      lower === 'application/octet-stream' ||
      lower === 'binary/octet-stream' ||
      !lower)
  ) {
    return true;
  }
  if (/\.m3u8(\?|#|$)/i.test(urlStr) && lower.includes('mpegurl')) {
    return true;
  }
  return false;
}

export function parseRangeHeader(rawRange: unknown): string | null {
  if (typeof rawRange !== 'string') return null;
  const trimmed = rawRange.trim();
  if (!/^bytes=\d*-\d*$/i.test(trimmed)) return null;
  if (trimmed.toLowerCase() === 'bytes=-') return null;
  return trimmed;
}

export function getOriginSafe(rawUrl: string | undefined): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export function isHlsUrlOrType(contentType: string, urlStr: string): boolean {
  return contentType.toLowerCase().includes('mpegurl') || /\.m3u8(\?|#|$)/i.test(urlStr);
}

export function formatUpstreamErrorMessage(status: number): string {
  if (status === 401) return 'This video requires signing in. Vega does not bypass logins.';
  if (status === 402) return 'This video is behind a paywall. Vega does not bypass paywalls.';
  if (status === 403) return 'The video server denied access (403). It may block external playback or expired its token.';
  if (status === 404) return 'This video file was not found (404). It may have been removed or moved.';
  if (status === 410) return 'This video link has expired (410).';
  if (status === 416) return 'Requested video range is unavailable (416).';
  if (status === 429) return 'The video server is rate-limiting requests (429). Try again shortly.';
  if (status >= 500) return `The video server returned an error (${status}). Try again shortly.`;
  return `Media could not be loaded (server returned ${status}).`;
}
