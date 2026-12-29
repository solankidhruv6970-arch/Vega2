import type { AudioTrackFile } from '../types';

export const CUSTOM_AUDIO_TRACKS_STORAGE_KEY = 'vega_custom_audio_tracks_v1';

export type SelectableAudioOption =
  | {
      id: string;
      kind: 'hls';
      hlsIndex: number;
      label: string;
      lang: string;
    }
  | {
      id: string;
      kind: 'original';
      label: string;
      lang: string;
    }
  | {
      id: string;
      kind: 'file-audio' | 'file-video';
      trackId: string;
      label: string;
      lang: string;
      src: string;
      isLocalFile?: boolean;
    };

const AUDIO_FILE_EXT_RE = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)(\?|#|$)/i;

export function isSeparateAudioFileUrl(url: string, mimeType?: string): boolean {
  if (mimeType && /^audio\//i.test(mimeType)) return true;
  if (/^data:audio\//i.test(url)) return true;
  return AUDIO_FILE_EXT_RE.test(url.trim());
}

export function normalizeLangCode(label: string, explicitLang?: string): string {
  const cleaned = (explicitLang || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (cleaned) return cleaned.slice(0, 12);
  const fromLabel = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return (fromLabel || 'und').slice(0, 12);
}

/**
 * Builds the unified audio language list for the player.
 * Per app rules, returns an empty array when fewer than 2 languages exist
 * so the Audio language menu stays hidden for single-language videos.
 */
export function buildAudioLanguageOptions(params: {
  hlsTracks: ReadonlyArray<{ index: number; label: string; lang?: string }>;
  customTracks: ReadonlyArray<AudioTrackFile>;
  originalLabel?: string;
}): SelectableAudioOption[] {
  const { hlsTracks, customTracks, originalLabel = 'Original' } = params;

  if (customTracks.length > 0) {
    const list: SelectableAudioOption[] = [
      {
        id: 'original',
        kind: 'original',
        label: originalLabel,
        lang: 'orig',
      },
      ...customTracks.map((t) => ({
        id: t.id,
        kind: (isSeparateAudioFileUrl(t.src) ? 'file-audio' : 'file-video') as 'file-audio' | 'file-video',
        trackId: t.id,
        label: t.label.trim() || t.lang || 'Alternate',
        lang: normalizeLangCode(t.label, t.lang),
        src: t.src,
        isLocalFile: t.isLocalFile,
      })),
    ];
    return list.length >= 2 ? list : [];
  }

  if (hlsTracks.length >= 2) {
    return hlsTracks.map((t) => ({
      id: `hls-${t.index}`,
      kind: 'hls',
      hlsIndex: t.index,
      label: t.label.trim() || t.lang || `Audio ${t.index + 1}`,
      lang: normalizeLangCode(t.label, t.lang),
    }));
  }

  return [];
}

export function shouldShowAudioMenu(options: ReadonlyArray<SelectableAudioOption>): boolean {
  return options.length >= 2;
}

export function loadCustomAudioTracksMap(): Record<string, AudioTrackFile[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CUSTOM_AUDIO_TRACKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, AudioTrackFile[]>;
  } catch {
    return {};
  }
}

export function loadCustomAudioTracksForKey(key: string): AudioTrackFile[] {
  if (!key) return [];
  const map = loadCustomAudioTracksMap();
  const list = map[key];
  return Array.isArray(list) ? list : [];
}

/**
 * Persists URL-based custom audio language tracks for an episode/video ID
 * without touching any existing saved sources, watchlist, or progress data.
 * Local blob: files are session-only and omitted from localStorage.
 */
export function saveCustomAudioTracksForKey(key: string, tracks: ReadonlyArray<AudioTrackFile>): void {
  if (typeof window === 'undefined' || !key) return;
  try {
    const map = loadCustomAudioTracksMap();
    const persistable = tracks.filter(
      (t) => t.src && !t.isLocalFile && !t.src.startsWith('blob:')
    );
    if (persistable.length > 0) {
      map[key] = persistable;
    } else {
      delete map[key];
    }
    window.localStorage.setItem(CUSTOM_AUDIO_TRACKS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors gracefully
  }
}
