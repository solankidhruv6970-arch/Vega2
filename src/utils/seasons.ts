import type { EpisodeItem, MediaItem, SeasonGroup } from '../types';

const SERIES_PATH_RE =
  /(\/series\/|\/shows?\/|\/anime\/|\/seasons?\/|\/cartoon\/|\/donghua\/|\/bangumi\/|\/tv\/|\/titles?\/|\/drama\/|\/k-?drama\/|\/seasons?\b)/i;
const SINGLE_EP_PATH_RE = /(\/episode[\/\-_]\d|\/ep[\/\-_]\d|[?&](ep|episode)=\d|\bs\d{1,2}e\d{1,3}\b)/i;

/**
 * Normalizes seasons and episodes so UI always gets clean sorted SeasonGroup[].
 * Falls back to a single "Season 1" tab whenever episodes exist without season metadata.
 */
export function buildSeasonGroups(
  seasons?: SeasonGroup[] | null,
  episodes?: EpisodeItem[] | null
): SeasonGroup[] {
  if (Array.isArray(seasons) && seasons.length > 0) {
    const cleaned = seasons
      .filter((s) => Array.isArray(s.episodes) && s.episodes.length > 0)
      .map((s) => ({
        ...s,
        label: s.label || (s.seasonNumber === 0 ? 'Specials' : `Season ${s.seasonNumber}`),
        episodes: [...s.episodes]
          .map((ep, idx) => ({
            ...ep,
            season: ep.seasonNumber ?? ep.season ?? s.seasonNumber,
            seasonNumber: ep.seasonNumber ?? ep.season ?? s.seasonNumber,
            number: ep.episodeNumber ?? ep.number ?? idx + 1,
            episodeNumber: ep.episodeNumber ?? ep.number ?? idx + 1,
            seasonLabel: ep.seasonLabel || s.label || (s.seasonNumber === 0 ? 'Specials' : `Season ${s.seasonNumber}`),
          }))
          .sort((a, b) => (a.episodeNumber ?? a.number ?? 9999) - (b.episodeNumber ?? b.number ?? 9999)),
      }))
      .sort((a, b) => {
        if (a.seasonNumber === 0) return 1;
        if (b.seasonNumber === 0) return -1;
        return a.seasonNumber - b.seasonNumber;
      });
    if (cleaned.length > 0) return cleaned;
  }

  if (!Array.isArray(episodes) || episodes.length === 0) return [];

  const buckets = new Map<number, { label: string; episodes: EpisodeItem[] }>();
  for (const ep of episodes) {
    const sNumRaw = ep.seasonNumber ?? ep.season;
    const sNum = typeof sNumRaw === 'number' && Number.isFinite(sNumRaw) ? sNumRaw : 1;
    const label = ep.seasonLabel || (sNum === 0 ? 'Specials' : `Season ${sNum}`);
    const bucket = buckets.get(sNum) ?? { label, episodes: [] };
    const epNum = ep.episodeNumber ?? ep.number;
    bucket.episodes.push({
      ...ep,
      season: sNum,
      seasonNumber: sNum,
      number: epNum,
      episodeNumber: epNum,
      seasonLabel: label,
    });
    buckets.set(sNum, bucket);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => {
      if (a === 0) return 1;
      if (b === 0) return -1;
      return a - b;
    })
    .map(([seasonNumber, data]) => ({
      seasonNumber,
      label: data.label,
      episodes: data.episodes.sort(
        (a, b) => (a.episodeNumber ?? a.number ?? 9999) - (b.episodeNumber ?? b.number ?? 9999)
      ),
    }));
}

/**
 * Returns true if a catalog card looks like a multi-episode series page that should
 * open the native Series/Details page with Season tabs first.
 */
export function isLikelySeriesItem(item: MediaItem): boolean {
  if (item.kind !== 'video') return false;
  if (item.seasons && item.seasons.length > 0) return true;
  if (item.episodes && item.episodes.length > 0) return true;
  if (item.isLocalSample || item.isLocalFile) return false;

  const url = item.pageUrl || item.mediaUrl || '';
  if (/\.(mp4|webm|m4v|mov|m3u8)(\?|#|$)/i.test(item.mediaUrl)) return false;
  if (SINGLE_EP_PATH_RE.test(url)) return false;
  if (SERIES_PATH_RE.test(url)) return true;
  if (/\b(season\s*\d+|complete\s+series|all\s+episodes)\b/i.test(item.title)) return true;
  return false;
}

/**
 * Formats an episode number as a padded 2-digit box label (e.g. 1 -> "01", 12 -> "12").
 */
export function formatEpisodeBoxLabel(num: number | undefined, fallbackIndex: number): string {
  const n = typeof num === 'number' && Number.isFinite(num) && num > 0 ? Math.floor(num) : fallbackIndex + 1;
  return String(n).padStart(2, '0');
}

export interface ForYouCard {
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
  originItem?: MediaItem;
}

/**
 * Builds the "For you" 3-column poster list:
 * 1. First uses related videos from the current video's page.
 * 2. If none, falls back to other videos from the same saved website.
 * Excludes the current video (and its parent series) and removes duplicates.
 */
export function buildForYouItems(
  currentIds: string[],
  currentUrls: string[],
  related?: ForYouCard[] | null,
  sourceVideos?: MediaItem[] | null,
  limit = 12
): ForYouCard[] {
  const norm = (u: string | undefined) => (u ? u.trim().replace(/#.*$/, '').toLowerCase() : '');
  const excludeIds = new Set(currentIds.filter(Boolean));
  const excludeUrls = new Set(currentUrls.map(norm).filter(Boolean));
  const seenKeys = new Set<string>();
  const out: ForYouCard[] = [];

  const pushCard = (card: ForYouCard) => {
    if (out.length >= limit) return;
    if (excludeIds.has(card.id)) return;
    const urlKey = norm(card.pageUrl || card.mediaUrl || card.embedUrl);
    if (urlKey && excludeUrls.has(urlKey)) return;
    const dedupeKey = urlKey || `id:${card.id}` || `title:${card.title.trim().toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    out.push(card);
  };

  if (Array.isArray(related) && related.length > 0) {
    for (const r of related) {
      if (!r || !r.title) continue;
      pushCard(r);
    }
  }

  if (out.length === 0 && Array.isArray(sourceVideos)) {
    for (const v of sourceVideos) {
      if (!v || v.kind !== 'video') continue;
      pushCard({
        id: v.id,
        title: v.title,
        thumbnail: v.thumbnail,
        pageUrl: v.pageUrl || v.mediaUrl,
        mediaUrl: v.mediaUrl,
        embedUrl: v.embedUrl,
        duration: v.duration,
        year: v.year,
        isHls: v.isHls,
        downloadable: v.downloadable,
        needsResolve: v.needsResolve,
        referer: v.referer,
        originItem: v,
      });
    }
  }

  return out;
}

