import type { Response as ExpressResponse } from 'express';
import { readBodyWithLimit, safeFetch } from './urlGuard.ts';
import { resolveSafeUrl } from './extractor.ts';
import { getOriginSafe } from './proxyHelpers.ts';

const MAX_HLS_SEGMENTS = 1200;
const MAX_HLS_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB cap

export interface ParsedHlsPlaylist {
  isMaster: boolean;
  variantUrls: Array<{ url: string; bandwidth: number }>;
  initSegmentUrl: string | null;
  segmentUrls: string[];
  encryptedMethod: string | null;
}

export function parseHlsPlaylistForDownload(
  playlistText: string,
  playlistUrl: string
): ParsedHlsPlaylist {
  const lines = playlistText.split(/\r?\n/);
  let isMaster = false;
  let pendingBandwidth = 0;
  let initSegmentUrl: string | null = null;
  let encryptedMethod: string | null = null;
  const variantUrls: Array<{ url: string; bandwidth: number }> = [];
  const segmentUrls: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-KEY:')) {
      const m = line.match(/METHOD=([^,\s]+)/i);
      const method = (m?.[1] || '').toUpperCase();
      if (method && method !== 'NONE') {
        encryptedMethod = method;
      }
      continue;
    }

    if (line.startsWith('#EXT-X-MAP:')) {
      const uriMatch = line.match(/URI="([^"]+)"/i);
      if (uriMatch?.[1]) {
        const resolved = resolveSafeUrl(uriMatch[1], playlistUrl);
        if (resolved) initSegmentUrl = resolved;
      }
      continue;
    }

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      isMaster = true;
      const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
      pendingBandwidth = bwMatch ? Number(bwMatch[1]) : 0;
      continue;
    }

    if (line.startsWith('#')) continue;

    const abs = resolveSafeUrl(line, playlistUrl);
    if (!abs) continue;

    if (isMaster) {
      variantUrls.push({ url: abs, bandwidth: pendingBandwidth });
      pendingBandwidth = 0;
    } else {
      segmentUrls.push(abs);
    }
  }

  // Pick highest bandwidth variant first
  variantUrls.sort((a, b) => b.bandwidth - a.bandwidth);

  return {
    isMaster,
    variantUrls,
    initSegmentUrl,
    segmentUrls,
    encryptedMethod,
  };
}

function buildHeaders(referer: string | null): Record<string, string> {
  const headers: Record<string, string> = { Accept: '*/*' };
  if (referer) {
    headers.Referer = referer;
    const origin = getOriginSafe(referer);
    if (origin) headers.Origin = origin;
  }
  return headers;
}

async function fetchWithHeaderFallback(
  url: string,
  referer: string | null,
  timeoutMs: number
): Promise<{ response: Response; finalUrl: string }> {
  const attempts: Array<Record<string, string>> = [];
  if (referer) {
    attempts.push(buildHeaders(referer));
    attempts.push({ Accept: '*/*', Referer: referer });
  }
  attempts.push({ Accept: '*/*' });

  let lastRes!: Response;
  let lastUrl = url;
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = await safeFetch(url, { timeoutMs, headers: attempts[i] });
    lastRes = attempt.response;
    lastUrl = attempt.finalUrl;
    if (
      i < attempts.length - 1 &&
      (lastRes.status === 400 || lastRes.status === 401 || lastRes.status === 403)
    ) {
      await lastRes.body?.cancel().catch(() => {});
      continue;
    }
    break;
  }
  return { response: lastRes, finalUrl: lastUrl };
}

function sanitizeAttachmentName(name: string, ext: string): string {
  const withoutExt = name.replace(/\.[a-z0-9]{2,5}$/i, '');
  const stem =
    withoutExt
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 72) || 'vega_video';
  return `${stem}.${ext}`;
}

/**
 * Streams an unencrypted HLS (.m3u8) playlist directly as a single downloadable file (.ts or .mp4 for fMP4).
 * Strictly rejects encrypted / DRM-protected streams with HTTP 422.
 */
export async function streamHlsDownload(
  res: ExpressResponse,
  playlistUrl: string,
  referer: string | null,
  requestedFilename: string,
  initialPlaylistText?: string
): Promise<void> {
  let currentUrl = playlistUrl;
  let text = initialPlaylistText;

  if (!text) {
    const { response, finalUrl } = await fetchWithHeaderFallback(currentUrl, referer, 15000);
    if (!response.ok) {
      res.status(response.status).send(`Could not download playlist (HTTP ${response.status}).`);
      return;
    }
    currentUrl = finalUrl;
    text = await readBodyWithLimit(response, 2 * 1024 * 1024);
  }

  let parsed = parseHlsPlaylistForDownload(text, currentUrl);

  // Follow master playlist to highest-quality media playlist (max 2 hops)
  let hops = 0;
  while (parsed.isMaster && parsed.variantUrls.length > 0 && hops < 2) {
    hops += 1;
    const chosen = parsed.variantUrls[0];
    const { response, finalUrl } = await fetchWithHeaderFallback(chosen.url, referer, 15000);
    if (!response.ok) {
      res.status(response.status).send(`Could not load video quality playlist (HTTP ${response.status}).`);
      return;
    }
    currentUrl = finalUrl;
    const subText = await readBodyWithLimit(response, 2 * 1024 * 1024);
    parsed = parseHlsPlaylistForDownload(subText, currentUrl);
  }

  if (parsed.encryptedMethod) {
    res
      .status(422)
      .send('Encrypted or DRM-protected HLS streams cannot be downloaded.');
    return;
  }

  if (parsed.segmentUrls.length === 0) {
    res.status(422).send('This stream playlist does not contain downloadable video segments.');
    return;
  }

  const queue: string[] = [];
  if (parsed.initSegmentUrl) queue.push(parsed.initSegmentUrl);
  for (const segUrl of parsed.segmentUrls.slice(0, MAX_HLS_SEGMENTS)) {
    queue.push(segUrl);
  }

  const isFmp4 = Boolean(parsed.initSegmentUrl);
  const ext = isFmp4 ? 'mp4' : 'ts';
  const mime = isFmp4 ? 'video/mp4' : 'video/mp2t';
  const safeName = sanitizeAttachmentName(requestedFilename || 'vega_video', ext);

  let closed = false;
  res.on('close', () => {
    if (!res.writableEnded) closed = true;
  });

  res.status(200);
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.flushHeaders?.();

  let totalBytes = 0;
  for (const segUrl of queue) {
    if (closed || res.destroyed || res.writableEnded) break;
    if (totalBytes >= MAX_HLS_BYTES) break;

    const { response } = await fetchWithHeaderFallback(segUrl, referer ?? `${new URL(currentUrl).origin}/`, 20000);
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      break;
    }

    const reader = response.body.getReader();
    try {
      while (!closed && !res.destroyed && !res.writableEnded) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_HLS_BYTES) {
          await reader.cancel().catch(() => {});
          break;
        }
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
    } finally {
      reader.cancel().catch(() => {});
    }
  }

  if (!res.writableEnded) {
    res.end();
  }
}
