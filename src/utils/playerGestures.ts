export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function adjustBrightness(current: number, deltaY: number, spanPx = 220): number {
  const step = -deltaY / Math.max(60, spanPx);
  return clamp(current + step, 0.2, 1);
}

export function adjustVolume(current: number, deltaY: number, spanPx = 220): number {
  const step = -deltaY / Math.max(60, spanPx);
  return clamp(current + step, 0, 1);
}

export function computeSeekTarget(
  startSeconds: number,
  deltaX: number,
  duration: number,
  widthPx: number
): number {
  if (duration <= 0) return Math.max(0, startSeconds);
  const ratio = deltaX / Math.max(120, widthPx);
  // Full screen width swipe maps up to 90 seconds (or full duration if shorter)
  const scale = Math.min(duration, 90);
  return clamp(startSeconds + ratio * scale, 0, duration);
}

export function toPercentLabel(val: number): string {
  return `${Math.round(clamp(val, 0, 1) * 100)}%`;
}

export interface DownloadStatus {
  canDownload: boolean;
  reason: string | null;
}

export function getDownloadStatus(
  candidate:
    | {
        mediaUrl?: string;
        embedUrl?: string;
        isHls?: boolean;
        downloadable?: boolean;
      }
    | undefined,
  isEmbed: boolean
): DownloadStatus {
  if (isEmbed || candidate?.embedUrl) {
    return {
      canDownload: false,
      reason: 'Embedded players cannot be downloaded directly.',
    };
  }
  const url = candidate?.mediaUrl?.trim() || '';
  if (!url) {
    return {
      canDownload: false,
      reason: 'No direct video file available yet.',
    };
  }
  if (url.startsWith('blob:')) {
    return {
      canDownload: false,
      reason: 'Already saved locally on this device.',
    };
  }
  if (candidate?.isHls || /\.m3u8(\?|#|$)/i.test(url)) {
    return {
      canDownload: true,
      reason: null,
    };
  }
  if (candidate?.downloadable === false) {
    return {
      canDownload: false,
      reason: 'This site does not offer a direct download.',
    };
  }
  if (/\.(mp4|webm|m4v|mov|mkv|ogv)(\?|#|$)/i.test(url) || /^https?:\/\//i.test(url)) {
    return { canDownload: true, reason: null };
  }
  return {
    canDownload: false,
    reason: 'Download is only available for direct video files or unencrypted HLS streams.',
  };
}

export type VideoFitMode = 'contain' | 'cover' | 'fill';

export function cycleFitMode(current: VideoFitMode): VideoFitMode {
  if (current === 'contain') return 'cover';
  if (current === 'cover') return 'fill';
  return 'contain';
}

export function getFitModeLabel(mode: VideoFitMode): string {
  if (mode === 'cover') return 'Crop';
  if (mode === 'fill') return 'Stretch';
  return 'Fit';
}

export function clampSubtitleDelay(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  return Math.round(clamp(seconds, -5, 5) * 2) / 2;
}

export function getCueTextAtTime(
  cues: ReadonlyArray<{ startTime: number; endTime: number; text: string }>,
  currentTimeSec: number,
  delaySec = 0
): string {
  const adjustedTime = currentTimeSec - delaySec;
  const active: string[] = [];
  for (const cue of cues) {
    if (adjustedTime >= cue.startTime && adjustedTime <= cue.endTime) {
      const cleaned = cue.text.replace(/<[^>]+>/g, '').trim();
      if (cleaned) active.push(cleaned);
    }
  }
  return active.join('\n');
}

export function formatVideoError(
  mediaErrorCode?: number,
  fallback?: string,
  nativeMessage?: string
): string {
  const detail = nativeMessage?.trim();
  const suffix = detail ? ` (${detail})` : '';
  switch (mediaErrorCode) {
    case 1:
      return `Video loading was cancelled [Error 1]${suffix}. Tap Retry to load it again.`;
    case 2:
      return `Network error while loading this video [Error 2]${suffix}. Check your connection and tap Retry.`;
    case 3:
      return `This video could not be decoded [Error 3]${suffix}. The file format or codec may be damaged or unsupported.`;
    case 4:
      return `This video format or source could not be played [Error 4]${suffix}. Make sure it is a direct MP4, WebM, or unencrypted HLS file.`;
    default:
      if (detail && !fallback) return `Playback error: ${detail}`;
      return fallback
        ? detail && !fallback.includes(detail)
          ? `${fallback}${suffix}`
          : fallback
        : 'This video could not be loaded. Tap Retry to try again.';
  }
}


