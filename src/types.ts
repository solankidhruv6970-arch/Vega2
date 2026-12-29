export type NavTab = 'home' | 'search' | 'library' | 'downloads' | 'settings';

export type MediaKind = 'photo' | 'video';

export interface SubtitleTrack {
  label: string;
  lang: string;
  src: string;
}

export interface AudioTrackFile {
  id: string;
  label: string;
  lang: string;
  src: string;
  isLocalFile?: boolean;
}

export interface EpisodeItem {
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
  audioTracks?: AudioTrackFile[];
}

export interface SeasonGroup {
  seasonNumber: number;
  label: string;
  pageUrl?: string;
  episodes: EpisodeItem[];
}

export interface RelatedVideoItem {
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

export interface MediaItem {
  id: string;
  sourceId: string;
  sourceName: string;
  kind: MediaKind;
  title: string;
  thumbnail: string;
  mediaUrl: string;
  embedUrl?: string;
  pageUrl?: string;
  description?: string;
  year?: string;
  duration?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  mimeType?: string;
  isLocalSample?: boolean;
  isLocalFile?: boolean;
  downloadable: boolean;
  isHls?: boolean;
  needsResolve?: boolean;
  referer?: string;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrackFile[];
  episodes?: EpisodeItem[];
  seasons?: SeasonGroup[];
  relatedItems?: RelatedVideoItem[];
  episodesReason?: string;
  extractedAt: number;
}

export interface SearchTemplate {
  urlTemplate: string;
  method?: 'GET' | 'POST';
  paramName?: string;
}

export interface MediaSource {
  id: string;
  name: string;
  url: string;
  iconUrl?: string;
  colorSeed: string;
  isStarter?: boolean;
  searchTemplate?: SearchTemplate | null;
  addedAt: number;
  lastFetchedAt?: number;
}

export interface CachedFeed {
  items: MediaItem[];
  nextPageUrl: string | null;
  searchTemplate: SearchTemplate | null;
  fetchedAt: number;
  siteTitle?: string;
  siteIcon?: string;
  emptyReason?: string;
}

export interface WatchProgress {
  itemId: string;
  sourceId: string;
  position: number;
  duration: number;
  updatedAt: number;
  item: MediaItem;
}

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'error';

export interface DownloadEntry {
  id: string;
  itemId: string;
  title: string;
  kind: MediaKind;
  thumbnail: string;
  sourceName: string;
  url: string;
  referer?: string;
  filename: string;
  mimeType?: string;
  status: DownloadStatus;
  receivedBytes: number;
  totalBytes: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export type CardDensity = 'comfortable' | 'compact';

export interface VegaSettings {
  gridColumns: 'auto' | 2 | 3 | 4;
  cardDensity: CardDensity;
  defaultSpeed: number;
  skipSeconds: 5 | 10 | 15 | 30;
  autoRotate: boolean;
  autoPlayNext: boolean;
  subtitleSize: 'small' | 'medium' | 'large';
  subtitleBackground: 'none' | 'subtle' | 'solid';
  defaultSubtitleLang: string;
  showCachedNotice: boolean;
}

export interface DiscoverResult {
  title: string;
  url: string;
  snippet: string;
}

export interface BrowseVideoItem {
  id: string;
  title: string;
  thumbnail: string;
  pageUrl: string;
  mediaUrl: string;
  embedUrl?: string;
  duration?: string;
  isHls?: boolean;
  downloadable: boolean;
  needsResolve?: boolean;
}

export interface BrowsePreview {
  title: string;
  url: string;
  iconUrl?: string;
  description?: string;
  photoCount: number;
  videoCount: number;
  sampleThumbnails: string[];
  videos?: BrowseVideoItem[];
  blocked?: boolean;
  reason?: string;
}

export interface ExtractResponse {
  ok: boolean;
  blocked?: boolean;
  reason?: string;
  siteTitle?: string;
  siteIcon?: string;
  description?: string;
  items: Array<{
    id: string;
    kind: MediaKind;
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
  }>;
  nextPageUrl: string | null;
  searchTemplate: SearchTemplate | null;
  emptyReason?: string;
  year?: string;
  episodes?: EpisodeItem[];
  seasons?: SeasonGroup[];
  relatedItems?: RelatedVideoItem[];
  episodesReason?: string;
}
