import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FastForward,
  Film,
  Info,
  Loader2,
  Lock,
  Maximize,
  MessageSquareText,
  Minimize,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Scan,
  Settings,
  Share2,
  SkipForward,
  Sun,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AudioTrackFile,
  DownloadEntry,
  EpisodeItem,
  MediaItem,
  RelatedVideoItem,
  SeasonGroup,
  SubtitleTrack,
  VegaSettings,
} from '../types';
import { formatDuration } from '../utils/format';
import { resolveMediaSrc } from '../utils/url';
import {
  buildAudioLanguageOptions,
  loadCustomAudioTracksForKey,
  normalizeLangCode,
  saveCustomAudioTracksForKey,
  shouldShowAudioMenu,
  type SelectableAudioOption,
} from '../utils/audioTracks';
import {
  buildForYouItems,
  buildSeasonGroups,
  formatEpisodeBoxLabel,
  type ForYouCard,
} from '../utils/seasons';
import {
  getCachedStream,
  resolveStreamWithCache,
  type CachedResolvedStream,
} from '../utils/streamCache';
import { useBodyScrollLock } from '../utils/scrollLock';
import {
  adjustBrightness,
  adjustVolume,
  clamp,
  clampSubtitleDelay,
  computeSeekTarget,
  cycleFitMode,
  formatVideoError,
  getCueTextAtTime,
  getDownloadStatus,
  getFitModeLabel,
  toPercentLabel,
  type VideoFitMode,
} from '../utils/playerGestures';

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type WebkitContainer = HTMLDivElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};
type WebkitVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
};

interface StreamCandidate {
  mediaUrl?: string;
  embedUrl?: string;
  isHls?: boolean;
  downloadable?: boolean;
  label?: string;
}

interface QualityOption {
  label: string;
  index: number;
}

interface AudioTrackOption {
  label: string;
  index: number;
  lang?: string;
}

export interface VideoPlayerModalProps {
  item: MediaItem;
  parentItem?: MediaItem | null;
  episodeQueue?: EpisodeItem[];
  sourceItems?: MediaItem[];
  inWatchlist?: boolean;
  initialTime?: number;
  settings: VegaSettings;
  onClose: () => void;
  onProgress: (item: MediaItem, position: number, duration: number) => void;
  onDownload?: (item: MediaItem) => void;
  activeDownload?: DownloadEntry | null;
  downloads?: DownloadEntry[];
  onSaveDownload?: (id: string) => void;
  onToggleWatchlist?: (item: MediaItem) => void;
  onSelectEpisode?: (episode: EpisodeItem, parent: MediaItem, queue: EpisodeItem[]) => void;
  onSelectRelated?: (item: MediaItem) => void;
  onNextEpisode?: () => void;
  nextEpisodeLabel?: string;
}

type PlayerSizeMode = 'normal' | 'fullscreen' | 'mini';

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function isLandscapeViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth > window.innerHeight;
}

const DIRECT_VIDEO_FILE_RE = /\.(mp4|webm|m4v|mov|mkv|ogv|m3u8)(\?|#|$)/i;
const OFFICIAL_EMBED_RE =
  /^https:\/\/(www\.youtube-nocookie\.com\/embed\/|www\.youtube\.com\/embed\/|player\.vimeo\.com\/video\/|www\.dailymotion\.com\/embed\/|streamable\.com\/e\/|rumble\.com\/embed\/|ok\.ru\/videoembed\/|rutube\.ru\/play\/embed\/|archive\.org\/embed\/)/i;
const isOfficialEmbedUrl = (url?: string | null): boolean =>
  Boolean(url && OFFICIAL_EMBED_RE.test(url));
const NO_DIRECT_FILE_MSG =
  'This page does not provide a direct MP4, WebM, HLS file, or official embed player. Open the original page to watch it there.';

function buildCandidatesFromCache(cached: CachedResolvedStream | null): StreamCandidate[] | null {
  if (!cached || !cached.ok) return null;
  const list: StreamCandidate[] = (
    Array.isArray(cached.candidates) && cached.candidates.length
      ? [...cached.candidates]
      : [
          {
            mediaUrl: cached.mediaUrl,
            embedUrl: cached.embedUrl,
            isHls: cached.isHls,
            downloadable: cached.downloadable,
          },
        ]
  ).filter((c) =>
    Boolean(
      (c.mediaUrl && !c.embedUrl && DIRECT_VIDEO_FILE_RE.test(c.mediaUrl)) ||
        isOfficialEmbedUrl(c.embedUrl)
    )
  );
  if (
    cached.mediaUrl &&
    DIRECT_VIDEO_FILE_RE.test(cached.mediaUrl) &&
    !list.some((c) => c.mediaUrl === cached.mediaUrl)
  ) {
    list.unshift({
      mediaUrl: cached.mediaUrl,
      isHls: cached.isHls,
      downloadable: cached.downloadable,
      label: cached.isHls ? 'HLS stream' : 'Direct video',
    });
  } else if (
    isOfficialEmbedUrl(cached.embedUrl) &&
    !list.some((c) => c.embedUrl === cached.embedUrl)
  ) {
    list.unshift({
      embedUrl: cached.embedUrl,
      downloadable: false,
      label: /youtube/i.test(cached.embedUrl || '') ? 'YouTube player' : 'Vimeo player',
    });
  }
  return list.length > 0 ? list : null;
}

function PosterImage({ src, alt, referer }: { src: string; alt: string; referer?: string }) {
  const [failed, setFailed] = useState(false);
  const resolved = src ? resolveMediaSrc(src, false, undefined, referer) : '';

  if (!resolved || failed) {
    return (
      <div className="w-full h-full bg-[#171A1E] flex flex-col items-center justify-center gap-1.5 text-[#5F6670]">
        <Film className="w-5 h-5" />
      </div>
    );
  }
  return (
    <img
      src={resolved}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function VideoPlayerModal({
  item,
  parentItem = null,
  episodeQueue,
  sourceItems = [],
  inWatchlist = false,
  initialTime = 0,
  settings,
  onClose,
  onProgress,
  onDownload,
  activeDownload = null,
  downloads = [],
  onSaveDownload,
  onToggleWatchlist,
  onSelectEpisode,
  onSelectRelated,
}: VideoPlayerModalProps) {
  const playerBoxRef = useRef<HTMLDivElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const externalAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekAfterAudioSwitchRef = useRef<{ time: number; resume: boolean } | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const downloadNoticeTimerRef = useRef<number | null>(null);
  const resolveAbortRef = useRef<AbortController | null>(null);
  const hlsRecoveryRef = useRef<{ network: number; media: number }>({ network: 0, media: 0 });
  const initialTimeAppliedKeyRef = useRef<string>('');
  const savedTimeRef = useRef<number>(initialTime);
  const speedRef = useRef<number>(settings.defaultSpeed || 1);
  const mutedRef = useRef<boolean>(false);
  const userExitedAutoFsRef = useRef<boolean>(false);
  const manualFsRef = useRef<boolean>(false);
  const switchingToCssFallbackRef = useRef<boolean>(false);
  const lastProgressSavedSecRef = useRef<number>(-1);
  const prevItemIdRef = useRef<string>(item.id);
  const tryFallbackOrErrorRef = useRef<(msg: string) => void>(() => {});
  const dragSeekRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    startBrightness: number;
    startVolume: number;
    width: number;
    height: number;
    side: 'left' | 'right';
    mode: 'pending' | 'seek' | 'brightness' | 'volume' | 'hold2x';
  } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const gestureHudTimerRef = useRef<number | null>(null);
  const doubleTapTimerRef = useRef<number | null>(null);
  const unlockHintTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);
  const pendingSingleTapRef = useRef<number | null>(null);

  const itemHasOfficialEmbed = isOfficialEmbedUrl(item.embedUrl);
  const itemHasDirectMedia =
    Boolean(item.mediaUrl) &&
    item.mediaUrl !== item.embedUrl &&
    (item.isLocalSample || item.isLocalFile || DIRECT_VIDEO_FILE_RE.test(item.mediaUrl));
  const shouldResolveItem = Boolean(
    !itemHasDirectMedia &&
      !itemHasOfficialEmbed &&
      !item.isLocalSample &&
      !item.isLocalFile &&
      (item.pageUrl || item.mediaUrl) &&
      !(item.pageUrl || item.mediaUrl).startsWith('local://')
  );

  // Hydrate initial state synchronously from streamCache when available
  const initialCached =
    shouldResolveItem
      ? getCachedStream(item.pageUrl || item.mediaUrl)
      : null;
  const initialCands = buildCandidatesFromCache(initialCached);

  const [resolving, setResolving] = useState<boolean>(
    Boolean(shouldResolveItem && !initialCands)
  );
  const [candidates, setCandidates] = useState<StreamCandidate[]>(() => {
    if (itemHasDirectMedia) {
      return [
        {
          mediaUrl: item.mediaUrl,
          isHls: Boolean(item.isHls || /\.m3u8(\?|#|$)/i.test(item.mediaUrl)),
          downloadable: true,
          label: item.isHls ? 'HLS stream' : 'Direct video',
        },
      ];
    }
    if (itemHasOfficialEmbed && item.embedUrl) {
      return [
        {
          embedUrl: item.embedUrl,
          downloadable: false,
          label: /youtube/i.test(item.embedUrl) ? 'YouTube player' : 'Vimeo player',
        },
      ];
    }
    if (initialCands) return initialCands;
    return [];
  });
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [resolvedReferer, setResolvedReferer] = useState<string | undefined>(
    initialCached?.referer || item.referer
  );
  const [subtitles, setSubtitles] = useState<SubtitleTrack[]>(
    initialCached?.subtitles?.length ? initialCached.subtitles : item.subtitles ?? []
  );
  const [resolvedYear, setResolvedYear] = useState<string | undefined>(
    item.year || parentItem?.year || initialCached?.year
  );
  const [resolvedRelated, setResolvedRelated] = useState<RelatedVideoItem[]>(
    item.relatedItems?.length
      ? item.relatedItems
      : parentItem?.relatedItems?.length
        ? parentItem.relatedItems
        : initialCached?.relatedItems ?? []
  );
  const [episodesReason, setEpisodesReason] = useState<string | undefined>(
    item.episodesReason || parentItem?.episodesReason || initialCached?.episodesReason
  );
  const [localSeasons, setLocalSeasons] = useState<SeasonGroup[]>(() =>
    buildSeasonGroups(
      parentItem?.seasons?.length
        ? parentItem.seasons
        : item.seasons?.length
          ? item.seasons
          : initialCached?.seasons,
      episodeQueue?.length
        ? episodeQueue
        : parentItem?.episodes?.length
          ? parentItem.episodes
          : item.episodes?.length
            ? item.episodes
            : initialCached?.episodes
    )
  );
  const [activeTitle, setActiveTitle] = useState<string>(item.title);
  const [activePageUrl, setActivePageUrl] = useState<string>(item.pageUrl || item.mediaUrl);
  const [activeEpisodeId, setActiveEpisodeId] = useState<string>(item.id);
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(() => {
    const groups = buildSeasonGroups(
      parentItem?.seasons?.length ? parentItem.seasons : item.seasons,
      episodeQueue?.length
        ? episodeQueue
        : parentItem?.episodes?.length
          ? parentItem.episodes
          : item.episodes
    );
    const matching = groups.find((g) => g.episodes.some((ep) => ep.id === item.id));
    return matching?.seasonNumber ?? groups[0]?.seasonNumber ?? 1;
  });

  const [triedResolveOnError, setTriedResolveOnError] = useState(false);
  const [useProxyFallback, setUseProxyFallback] = useState(false);
  const [useDirectFallback, setUseDirectFallback] = useState(false);
  const [resolvingStage, setResolvingStage] = useState(0);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [autoplayBlockedMuted, setAutoplayBlockedMuted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(initialTime);
  const [duration, setDuration] = useState(item.durationSeconds ?? 0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [brightness, setBrightness] = useState(1);
  const [speed, setSpeed] = useState(settings.defaultSpeed || 1);
  const [fitMode, setFitMode] = useState<VideoFitMode>('contain');
  const [locked, setLocked] = useState(false);
  const [unlockHintVisible, setUnlockHintVisible] = useState(false);
  const [holdSpeedActive, setHoldSpeedActive] = useState(false);
  const [gestureHud, setGestureHud] = useState<{ kind: 'brightness' | 'volume'; value: number } | null>(null);
  const [doubleTapIndicator, setDoubleTapIndicator] = useState<{ side: 'left' | 'right'; label: string } | null>(null);
  const [subDelay, setSubDelay] = useState(0);
  const [subSize, setSubSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [subBg, setSubBg] = useState(true);
  const [showInfoPanel, setShowInfoPanel] = useState(false);
  const [episodesExpanded, setEpisodesExpanded] = useState(false);
  const [langDrawerSection, setLangDrawerSection] = useState<'none' | 'style' | 'delay'>('none');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [sizeMode, setSizeMode] = useState<PlayerSizeMode>(() =>
    isLandscapeViewport() ? 'fullscreen' : 'normal'
  );
  const [cssRotated, setCssRotated] = useState(false);
  const [miniPos, setMiniPos] = useState<{ x: number; y: number } | null>(null);
  const miniDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showVolumeSlider, setShowVolumeSlider] = useState(false);
  const [hlsQualities, setHlsQualities] = useState<QualityOption[]>([]);
  const [selectedHlsQuality, setSelectedHlsQuality] = useState<number>(-1);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<AudioTrackOption[]>([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(-1);
  const [customAudioTracks, setCustomAudioTracks] = useState<AudioTrackFile[]>(() => {
    const stored = loadCustomAudioTracksForKey(item.id);
    const seeded = item.audioTracks ?? [];
    const seen = new Set(seeded.map((t) => t.id));
    return [...seeded, ...stored.filter((t) => !seen.has(t.id))];
  });
  const [activeAudioId, setActiveAudioId] = useState<string>('original');
  const [activeOverrideVideoUrl, setActiveOverrideVideoUrl] = useState<string | null>(null);
  const [showAddAudioForm, setShowAddAudioForm] = useState(false);
  const [newAudioLabel, setNewAudioLabel] = useState('');
  const [newAudioUrl, setNewAudioUrl] = useState('');
  const [newAudioError, setNewAudioError] = useState<string | null>(null);
  const [activeSubLang, setActiveSubLang] = useState<string>(
    item.subtitles?.length ? settings.defaultSubtitleLang || item.subtitles[0].lang : 'off'
  );
  const [activeCueText, setActiveCueText] = useState<string>('');
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(
    !itemHasDirectMedia && !itemHasOfficialEmbed && !shouldResolveItem && !initialCands
      ? NO_DIRECT_FILE_MSG
      : null
  );
  const [buffering, setBuffering] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  const prevDownloadStatusRef = useRef<DownloadEntry['status'] | null>(null);

  const activeCandidate = candidates[candidateIndex];
  // Use Vega's own player for direct/HLS media, and ONLY official YouTube/Vimeo embed players.
  const isEmbed = Boolean(!activeOverrideVideoUrl && isOfficialEmbedUrl(activeCandidate?.embedUrl));
  const rawPlaybackUrl = isEmbed ? '' : activeOverrideVideoUrl || activeCandidate?.mediaUrl || '';
  const isMixedContentHttp =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    /^http:\/\//i.test(rawPlaybackUrl);
  const isCandidateHls = Boolean(activeCandidate?.isHls && !activeOverrideVideoUrl) || /\.m3u8(\?|#|$)/i.test(rawPlaybackUrl);
  const isKnownCorsOpenHost =
    /^https:\/\/(commondatastorage\.googleapis\.com|www\.w3schools\.com|samplelib\.com|upload\.wikimedia\.org|archive\.org|test-streams\.mux\.dev)\//i.test(
      rawPlaybackUrl
    );
  const needsCrossOriginProxy =
    !item.isLocalSample &&
    !item.isLocalFile &&
    /^https?:\/\//i.test(rawPlaybackUrl) &&
    !isKnownCorsOpenHost &&
    isCandidateHls;
  const canTryDirect =
    !item.isLocalSample &&
    !item.isLocalFile &&
    /^https?:\/\//i.test(rawPlaybackUrl) &&
    !isMixedContentHttp &&
    !needsCrossOriginProxy;
  const canFallbackDirectFromProxy =
    !item.isLocalSample &&
    !item.isLocalFile &&
    /^https?:\/\//i.test(rawPlaybackUrl) &&
    !isMixedContentHttp &&
    needsCrossOriginProxy;
  const isUsingProxy =
    !item.isLocalSample &&
    !item.isLocalFile &&
    /^https?:\/\//i.test(rawPlaybackUrl) &&
    (isMixedContentHttp ||
      (needsCrossOriginProxy && !useDirectFallback) ||
      useProxyFallback);
  const playbackUrl = isUsingProxy
    ? resolveMediaSrc(rawPlaybackUrl, false, undefined, resolvedReferer)
    : rawPlaybackUrl;

  const audioOptions: SelectableAudioOption[] = useMemo(
    () => buildAudioLanguageOptions({ hlsTracks: hlsAudioTracks, customTracks: customAudioTracks }),
    [hlsAudioTracks, customAudioTracks]
  );
  const showAudioSection = shouldShowAudioMenu(audioOptions);
  const selectedAudioOption = useMemo(
    () =>
      showAudioSection
        ? audioOptions.find((opt) =>
            opt.kind === 'hls' ? opt.hlsIndex === selectedAudioTrack : opt.id === activeAudioId
          ) ?? audioOptions[0]
        : null,
    [showAudioSection, audioOptions, selectedAudioTrack, activeAudioId]
  );
  const activeExternalAudioSrc = useMemo(() => {
    if (!selectedAudioOption || selectedAudioOption.kind !== 'file-audio') return '';
    return resolveMediaSrc(selectedAudioOption.src, false, undefined, resolvedReferer);
  }, [selectedAudioOption, resolvedReferer]);

  const isMini = sizeMode === 'mini';
  const isFullscreen = sizeMode === 'fullscreen';

  // Sync in-place whenever `item` changes (episode switch or "For you" tap — NEVER remounts <VideoPlayerModal>!)
  useEffect(() => {
    if (prevItemIdRef.current === item.id) return;
    prevItemIdRef.current = item.id;

    if (resolveAbortRef.current) {
      resolveAbortRef.current.abort();
      resolveAbortRef.current = null;
    }

    const nextHasOfficialEmbed = isOfficialEmbedUrl(item.embedUrl);
    const nextHasDirect =
      Boolean(item.mediaUrl) &&
      item.mediaUrl !== item.embedUrl &&
      (item.isLocalSample || item.isLocalFile || DIRECT_VIDEO_FILE_RE.test(item.mediaUrl));
    const nextNeedsResolve = Boolean(
      !nextHasDirect &&
        !nextHasOfficialEmbed &&
        !item.isLocalSample &&
        !item.isLocalFile &&
        (item.pageUrl || item.mediaUrl) &&
        !(item.pageUrl || item.mediaUrl).startsWith('local://')
    );
    const cached =
      nextNeedsResolve
        ? getCachedStream(item.pageUrl || item.mediaUrl)
        : null;
    const cachedCands = buildCandidatesFromCache(cached);

    setActiveTitle(item.title);
    setActivePageUrl(item.pageUrl || item.mediaUrl);
    setActiveEpisodeId(item.id);
    setActiveAudioId('original');
    setActiveOverrideVideoUrl(null);
    setShowAddAudioForm(false);
    setNewAudioError(null);
    {
      const stored = loadCustomAudioTracksForKey(item.id);
      const seeded = item.audioTracks ?? [];
      const seen = new Set(seeded.map((t) => t.id));
      setCustomAudioTracks([...seeded, ...stored.filter((t) => !seen.has(t.id))]);
    }
    setCandidateIndex(0);
    setUseProxyFallback(false);
    setUseDirectFallback(false);
    setTriedResolveOnError(false);
    setError(!nextHasDirect && !nextHasOfficialEmbed && !nextNeedsResolve && !cachedCands ? NO_DIRECT_FILE_MSG : null);
    setAutoplayBlocked(false);
    setAutoplayBlockedMuted(false);
    setCurrentTime(initialTime);
    savedTimeRef.current = initialTime;
    setDuration(item.durationSeconds ?? 0);
    setBufferedEnd(0);
    setHlsQualities([]);
    setSelectedHlsQuality(-1);
    setHlsAudioTracks([]);
    setSelectedAudioTrack(-1);
    setActiveCueText('');
    setShowSpeedMenu(false);
    setShowLangMenu(false);
    setShowQualityMenu(false);
    setLangDrawerSection('none');
    initialTimeAppliedKeyRef.current = '';
    lastProgressSavedSecRef.current = -1;

    setResolvedReferer(cached?.referer || item.referer);
    setSubtitles(cached?.subtitles?.length ? cached.subtitles : item.subtitles ?? []);
    setActiveSubLang(
      (cached?.subtitles?.length ? cached.subtitles : item.subtitles)?.length
        ? settings.defaultSubtitleLang ||
            (cached?.subtitles?.length ? cached.subtitles : item.subtitles)![0].lang
        : 'off'
    );
    setResolvedYear(item.year || parentItem?.year || cached?.year);
    setResolvedRelated(
      item.relatedItems?.length
        ? item.relatedItems
        : parentItem?.relatedItems?.length
          ? parentItem.relatedItems
          : cached?.relatedItems ?? []
    );
    setEpisodesReason(item.episodesReason || parentItem?.episodesReason || cached?.episodesReason);

    const nextGroups = buildSeasonGroups(
      parentItem?.seasons?.length
        ? parentItem.seasons
        : item.seasons?.length
          ? item.seasons
          : cached?.seasons,
      episodeQueue?.length
        ? episodeQueue
        : parentItem?.episodes?.length
          ? parentItem.episodes
          : item.episodes?.length
            ? item.episodes
            : cached?.episodes
    );
    if (nextGroups.length > 0 || !parentItem) {
      setLocalSeasons(nextGroups);
      const matchingSeason = nextGroups.find((g) => g.episodes.some((e) => e.id === item.id));
      setSelectedSeasonNum(matchingSeason?.seasonNumber ?? nextGroups[0]?.seasonNumber ?? 1);
    }

    if (nextHasDirect) {
      setCandidates([
        {
          mediaUrl: item.mediaUrl,
          isHls: Boolean(item.isHls || /\.m3u8(\?|#|$)/i.test(item.mediaUrl)),
          downloadable: true,
          label: item.isHls ? 'HLS stream' : 'Direct video',
        },
      ]);
      setResolving(false);
    } else if (nextHasOfficialEmbed && item.embedUrl) {
      setCandidates([
        {
          embedUrl: item.embedUrl,
          downloadable: false,
          label: /youtube/i.test(item.embedUrl) ? 'YouTube player' : 'Vimeo player',
        },
      ]);
      setResolving(false);
    } else if (cachedCands) {
      setCandidates(cachedCands);
      setResolving(false);
    } else if (nextNeedsResolve) {
      setCandidates([]);
      setResolving(true);
    } else {
      setCandidates([]);
      setResolving(false);
    }
  }, [item, parentItem, episodeQueue, initialTime, settings.defaultSubtitleLang]);

  const showDownloadNotice = useCallback((message: string) => {
    setDownloadNotice(message);
    if (downloadNoticeTimerRef.current) {
      window.clearTimeout(downloadNoticeTimerRef.current);
    }
    downloadNoticeTimerRef.current = window.setTimeout(() => {
      setDownloadNotice(null);
    }, 3600);
  }, []);

  const handleShare = useCallback(async () => {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: activeTitle, url: activePageUrl });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        showDownloadNotice('Could not share this link.');
      }
      return;
    }

    try {
      await navigator.clipboard.writeText(activePageUrl);
      showDownloadNotice('Link copied.');
    } catch {
      showDownloadNotice('Could not share this link.');
    }
  }, [activePageUrl, activeTitle, showDownloadNotice]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  // Ref-counted body scroll lock: locked when normal or fullscreen, released in mini mode
  useBodyScrollLock(!isMini);

  useEffect(() => {
    return () => {
      if (downloadNoticeTimerRef.current) window.clearTimeout(downloadNoticeTimerRef.current);
      if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    };
  }, []);

  const resolveWatchPage = useCallback(
    async (pageUrl: string, forceRefresh = false, autoAttempt = 0) => {
      if (resolveAbortRef.current) resolveAbortRef.current.abort();
      const controller = new AbortController();
      resolveAbortRef.current = controller;
      const timer = window.setTimeout(() => controller.abort(), 60000);

      setResolving(true);
      setResolvingStage(autoAttempt > 0 ? 3 : 0);
      setError(null);
      setBuffering(false);
      setAutoplayBlocked(false);

      try {
        const data = await resolveStreamWithCache(pageUrl, {
          forceRefresh: forceRefresh || autoAttempt > 0,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        setActivePageUrl(pageUrl);
        if (data.year) setResolvedYear(data.year);
        if (Array.isArray(data.relatedItems) && data.relatedItems.length > 0) {
          setResolvedRelated(data.relatedItems);
        }
        if (data.episodesReason) {
          setEpisodesReason(data.episodesReason);
        }
        const groups = buildSeasonGroups(data.seasons, data.episodes);
        if (groups.length > 0) {
          setLocalSeasons(groups);
          const match = groups.find((g) => g.episodes.some((ep) => ep.pageUrl === pageUrl));
          setSelectedSeasonNum(match?.seasonNumber ?? groups[0].seasonNumber);
          setEpisodesReason(undefined);
        }
        if (!data.ok) {
          // If not explicitly blocked/DRM, automatically run 1 extra deep search before showing Retry
          const isExplicitlyBlocked = /blocked|protected|drm|login|paywall|captcha|verification|episodes\.|no direct mp4|does not provide a direct|does not load website players|open the original page/i.test(
            data.reason || ''
          );
          if (autoAttempt < 1 && !isExplicitlyBlocked && resolveAbortRef.current === controller) {
            window.clearTimeout(timer);
            return await resolveWatchPage(pageUrl, true, autoAttempt + 1);
          }
          setError(data.reason || 'Could not find a playable video stream on this page.');
          return;
        }

        const list = buildCandidatesFromCache(data) ?? [];
        if (list.length === 0) {
          setCandidates([]);
          setError(data.reason || NO_DIRECT_FILE_MSG);
          return;
        }
        setCandidates(list);
        setCandidateIndex(0);
        if (data.referer) setResolvedReferer(data.referer);
        if (Array.isArray(data.subtitles) && data.subtitles.length) {
          setSubtitles(data.subtitles);
          setActiveSubLang(settings.defaultSubtitleLang || data.subtitles[0].lang);
        }
      } catch (err) {
        if (resolveAbortRef.current !== controller) return;
        // Automatically retry once on transient timeout/network error before showing Retry button
        if (autoAttempt < 1) {
          window.clearTimeout(timer);
          return await resolveWatchPage(pageUrl, true, autoAttempt + 1);
        }
        if ((err as Error)?.name === 'AbortError') {
          setError('Deep search timed out after trying backup sources. Check your connection and tap Retry.');
        } else {
          setError('Could not resolve this video after multiple checks. Tap Retry to search again.');
        }
      } finally {
        window.clearTimeout(timer);
        if (resolveAbortRef.current === controller) {
          resolveAbortRef.current = null;
          setResolving(false);
        }
      }
    },
    [settings.defaultSubtitleLang]
  );

  // Advance friendly deep-search progress label while resolving
  useEffect(() => {
    if (!resolving) {
      setResolvingStage(0);
      return;
    }
    const id = window.setInterval(() => {
      setResolvingStage((s) => (s < 3 ? s + 1 : 3));
    }, 3500);
    return () => window.clearInterval(id);
  }, [resolving]);

  // Trigger watch-page resolution only when current item lacks a direct MP4/WebM/HLS file
  useEffect(() => {
    const hasDirect =
      Boolean(item.mediaUrl) &&
      item.mediaUrl !== item.embedUrl &&
      (item.isLocalSample || item.isLocalFile || DIRECT_VIDEO_FILE_RE.test(item.mediaUrl));
    if (hasDirect || isOfficialEmbedUrl(item.embedUrl) || item.isLocalSample || item.isLocalFile) return;
    const targetUrl = item.pageUrl || item.mediaUrl;
    if (!targetUrl || targetUrl.startsWith('local://')) {
      setError(NO_DIRECT_FILE_MSG);
      setResolving(false);
      return;
    }
    if (!buildCandidatesFromCache(getCachedStream(targetUrl))) {
      resolveWatchPage(targetUrl);
    }
    return () => {
      if (resolveAbortRef.current) {
        resolveAbortRef.current.abort();
      }
    };
  }, [item.id, item.needsResolve, item.pageUrl, item.mediaUrl, item.embedUrl, item.isLocalSample, item.isLocalFile, resolveWatchPage]);

  const tryFallbackOrError = useCallback(
    (message: string) => {
      setBuffering(false);
      // Direct failed -> try server proxy (handles CORS / Referer hotlink protection / mixed content)
      if (canTryDirect && !useProxyFallback) {
        setUseProxyFallback(true);
        setError(null);
        return;
      }
      // Proxy failed (e.g. CDN blocks datacenter IP) -> try direct URL from user's own device
      if (canFallbackDirectFromProxy && !useDirectFallback) {
        setUseDirectFallback(true);
        setError(null);
        return;
      }
      if (candidateIndex + 1 < candidates.length) {
        setUseProxyFallback(false);
        setUseDirectFallback(false);
        setCandidateIndex((prev) => prev + 1);
        setError(null);
        return;
      }
      if (
        !triedResolveOnError &&
        !item.isLocalSample &&
        !item.isLocalFile &&
        activePageUrl &&
        activePageUrl !== rawPlaybackUrl &&
        !activePageUrl.startsWith('local://')
      ) {
        setTriedResolveOnError(true);
        setUseProxyFallback(false);
        setUseDirectFallback(false);
        resolveWatchPage(activePageUrl, true);
        return;
      }
      setError(message);
    },
    [
      canTryDirect,
      useProxyFallback,
      canFallbackDirectFromProxy,
      useDirectFallback,
      candidateIndex,
      candidates.length,
      triedResolveOnError,
      item.isLocalSample,
      item.isLocalFile,
      activePageUrl,
      rawPlaybackUrl,
      resolveWatchPage,
    ]
  );

  useEffect(() => {
    tryFallbackOrErrorRef.current = tryFallbackOrError;
  }, [tryFallbackOrError]);

  const anyMenuOpen = showSpeedMenu || showLangMenu || showQualityMenu || showSettingsMenu;

  const resetHideTimer = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    if (playing && !anyMenuOpen && !showVolumeSlider && !isMini && !isEmbed) {
      controlsTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 3000);
    }
  }, [playing, anyMenuOpen, showVolumeSlider, isMini, isEmbed]);

  useEffect(() => {
    resetHideTimer();
    return () => {
      if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    };
  }, [playing, resetHideTimer]);

  // Replace stale "Downloading..." notice when download completes or fails
  const resolvedActiveDownload = useMemo(() => {
    if (activeDownload && activeDownload.itemId === item.id) return activeDownload;
    return downloads.find((d) => d.itemId === item.id) ?? null;
  }, [activeDownload, downloads, item.id]);

  useEffect(() => {
    const status = resolvedActiveDownload?.status ?? null;
    const prev = prevDownloadStatusRef.current;
    prevDownloadStatusRef.current = status;
    if (prev && prev !== status) {
      if (status === 'completed') showDownloadNotice('Saved video to your device.');
      else if (status === 'error') {
        showDownloadNotice(resolvedActiveDownload?.error || 'Download failed.');
      }
    }
  }, [resolvedActiveDownload?.status, resolvedActiveDownload?.error, showDownloadNotice]);

  // Initialize direct / HLS playback — never restarts on CSS fullscreen/mini/rotation change!
  useEffect(() => {
    if (resolving || isEmbed || !playbackUrl) return;
    const video = videoRef.current;
    if (!video) return;

    setError(null);
    setBuffering(true);
    setAutoplayBlocked(false);
    setHlsQualities([]);
    setSelectedHlsQuality(-1);
    setHlsAudioTracks([]);
    setSelectedAudioTrack(-1);
    hlsRecoveryRef.current = { network: 0, media: 0 };

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let cancelled = false;
    let autoplayAttempted = false;
    let wasAutoplayBlocked = false;

    const attemptAutoplay = () => {
      if (cancelled || autoplayAttempted) return;
      autoplayAttempted = true;
      const playPromise = video.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (!cancelled) {
              wasAutoplayBlocked = false;
              setAutoplayBlocked(false);
            }
          })
          .catch((err: unknown) => {
            if (cancelled) return;
            const name = (err as { name?: string })?.name;
            if (name === 'NotAllowedError') {
              if (!video.muted) {
                video.muted = true;
                mutedRef.current = true;
                setMuted(true);
                setAutoplayBlockedMuted(true);
                video
                  .play()
                  .then(() => {
                    if (!cancelled) {
                      wasAutoplayBlocked = false;
                      setAutoplayBlocked(false);
                      setControlsVisible(true);
                    }
                  })
                  .catch(() => {
                    if (!cancelled) {
                      wasAutoplayBlocked = true;
                      setAutoplayBlocked(true);
                      setAutoplayBlockedMuted(false);
                      setBuffering(false);
                      setControlsVisible(true);
                    }
                  });
                return;
              }
              wasAutoplayBlocked = true;
              setAutoplayBlocked(true);
              setBuffering(false);
              setControlsVisible(true);
            } else if (name === 'AbortError') {
              autoplayAttempted = false;
            } else {
              setBuffering(false);
            }
          });
      }
    };

    // Wait 12s before falling back to proxy so healthy slow/large direct videos are never aborted mid-buffer
    let fastProxyTimerId: number | null =
      canTryDirect && !useProxyFallback
        ? window.setTimeout(() => {
            if (!cancelled && video.readyState < 2 && video.paused && !wasAutoplayBlocked) {
              setUseProxyFallback(true);
            }
          }, 12000)
        : null;

    let loadTimeoutId: number | null = window.setTimeout(() => {
      if (video.readyState < 2 && video.paused && !wasAutoplayBlocked) {
        tryFallbackOrErrorRef.current(
          'Loading timed out after 45 seconds. Check the stream or tap Retry.'
        );
      }
    }, 45000);

    const clearLoadTimeout = () => {
      if (fastProxyTimerId !== null) {
        window.clearTimeout(fastProxyTimerId);
        fastProxyTimerId = null;
      }
      if (loadTimeoutId !== null) {
        window.clearTimeout(loadTimeoutId);
        loadTimeoutId = null;
      }
    };

    const isHlsStream = Boolean(activeCandidate?.isHls) || /\.m3u8(\?|#|$)/i.test(rawPlaybackUrl);
    if (isHlsStream && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startLevel: -1,
        abrEwmaDefaultEstimate: 1_200_000,
        capLevelToPlayerSize: true,
        maxBufferLength: 12,
        maxMaxBufferLength: 30,
        maxBufferSize: 45_000_000,
        startFragPrefetch: true,
        backBufferLength: 15,
        manifestLoadingTimeOut: 8000,
        manifestLoadingMaxRetry: 1,
        levelLoadingTimeOut: 10000,
        levelLoadingMaxRetry: 2,
        fragLoadingTimeOut: 15000,
        fragLoadingMaxRetry: 2,
      });
      hlsRef.current = hls;
      hls.loadSource(playbackUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        clearLoadTimeout();
        if (data.levels && data.levels.length > 1) {
          const opts: QualityOption[] = data.levels.map((lvl, idx) => ({
            index: idx,
            label: lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`,
          }));
          setHlsQualities(opts);
        }
        attemptAutoplay();
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_, data) => {
        if (data.audioTracks && data.audioTracks.length > 0) {
          setHlsAudioTracks(
            data.audioTracks.map((t, idx) => ({
              index: idx,
              label: t.name || t.lang || `Audio ${idx + 1}`,
              lang: t.lang || '',
            }))
          );
          setSelectedAudioTrack(hls.audioTrack);
        } else {
          setHlsAudioTracks([]);
        }
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        const code = data.response?.code ?? 0;
        const isHardHttpFailure =
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          (code === 401 || code === 403 || code === 404 || code === 410 || code === 415);
        const isManifestFailure =
          data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
          data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT ||
          data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR;
        if (!data.fatal && !(isManifestFailure && isHardHttpFailure)) return;
        const isCorsOrAuthBlock =
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          (code === 0 || isHardHttpFailure);
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          !isCorsOrAuthBlock &&
          hlsRecoveryRef.current.network < 1
        ) {
          hlsRecoveryRef.current.network += 1;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && hlsRecoveryRef.current.media < 2) {
          hlsRecoveryRef.current.media += 1;
          hls.recoverMediaError();
          return;
        }
        clearLoadTimeout();
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
        const detailParts = [
          data.details ? `${data.details}` : '',
          data.response?.code ? `HTTP ${data.response.code}` : '',
          data.response?.text ? data.response.text : '',
          data.error?.message ? data.error.message : '',
        ].filter(Boolean);
        const detailStr = detailParts.length ? ` [${detailParts.join(' · ')}]` : '';
        const reason =
          data.type === Hls.ErrorTypes.NETWORK_ERROR
            ? `Stream network error${detailStr}. Check the link or tap Retry.`
            : `Stream playback error${detailStr}. Make sure it is a direct, unencrypted HLS stream.`;
        tryFallbackOrErrorRef.current(reason);
      });
    } else if (isHlsStream && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = playbackUrl;
      video.load();
      attemptAutoplay();
    } else {
      video.src = playbackUrl;
      video.load();
      attemptAutoplay();
    }

    video.playbackRate = speedRef.current || 1;
    video.muted = Boolean(activeExternalAudioSrc) || mutedRef.current;

    const onReady = () => {
      clearLoadTimeout();
      if (video.paused && !autoplayAttempted) attemptAutoplay();
    };
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('error', clearLoadTimeout);

    return () => {
      cancelled = true;
      clearLoadTimeout();
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', clearLoadTimeout);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [item.id, resolving, isEmbed, playbackUrl, rawPlaybackUrl, activeCandidate?.isHls, retryNonce]);

  // Render subtitle cues cleanly above controls (never darkened by scrim or colliding with buttons)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || isMini || activeSubLang === 'off') {
      setActiveCueText('');
      return;
    }
    const syncTracksAndCue = () => {
      const tracks = video.textTracks;
      const nativeIosFs = Boolean((video as WebkitVideo).webkitDisplayingFullscreen);
      let nextText = '';
      for (let i = 0; i < tracks.length; i += 1) {
        const t = tracks[i];
        if (t.language !== activeSubLang) {
          t.mode = 'disabled';
          continue;
        }
        t.mode = nativeIosFs ? 'showing' : 'hidden';
        if (!nativeIosFs) {
          if (subDelay !== 0 && t.cues && t.cues.length > 0) {
            const allCues: Array<{ startTime: number; endTime: number; text: string }> = [];
            for (let j = 0; j < t.cues.length; j += 1) {
              const c = t.cues[j] as VTTCue;
              if (typeof c.text === 'string') {
                allCues.push({ startTime: c.startTime, endTime: c.endTime, text: c.text });
              }
            }
            nextText = getCueTextAtTime(allCues, video.currentTime, subDelay);
          } else if (t.activeCues && t.activeCues.length > 0) {
            const lines: string[] = [];
            for (let j = 0; j < t.activeCues.length; j += 1) {
              const cue = t.activeCues[j] as VTTCue;
              if (typeof cue.text === 'string' && cue.text.trim()) {
                lines.push(cue.text.replace(/<[^>]+>/g, '').trim());
              }
            }
            nextText = lines.join('\n');
          }
        }
      }
      setActiveCueText(nextText);
    };
    const tracks = video.textTracks;
    const listeners: Array<() => void> = [];
    for (let i = 0; i < tracks.length; i += 1) {
      const t = tracks[i];
      const handler = () => syncTracksAndCue();
      t.addEventListener('cuechange', handler);
      listeners.push(() => t.removeEventListener('cuechange', handler));
    }
    syncTracksAndCue();
    video.addEventListener('loadedmetadata', syncTracksAndCue);
    video.addEventListener('timeupdate', syncTracksAndCue);
    return () => {
      video.removeEventListener('loadedmetadata', syncTracksAndCue);
      video.removeEventListener('timeupdate', syncTracksAndCue);
      listeners.forEach((fn) => fn());
    };
  }, [activeSubLang, subtitles, isMini, playbackUrl, subDelay]);

  // Clean up gesture timers & reset stuck 2x speed on unmount / app backgrounding
  useEffect(() => {
    const resetHoldSpeed = () => {
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (dragSeekRef.current?.mode === 'hold2x') {
        dragSeekRef.current = null;
      }
      if (videoRef.current) videoRef.current.playbackRate = speedRef.current || 1;
      setHoldSpeedActive(false);
    };
    const onVisibility = () => {
      if (document.hidden) resetHoldSpeed();
    };
    window.addEventListener('blur', resetHoldSpeed);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', resetHoldSpeed);
      document.removeEventListener('visibilitychange', onVisibility);
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      if (gestureHudTimerRef.current) window.clearTimeout(gestureHudTimerRef.current);
      if (doubleTapTimerRef.current) window.clearTimeout(doubleTapTimerRef.current);
      if (unlockHintTimerRef.current) window.clearTimeout(unlockHintTimerRef.current);
      if (pendingSingleTapRef.current) window.clearTimeout(pendingSingleTapRef.current);
    };
  }, []);

  // Enter / exit fullscreen cleanly WITHOUT remounting <video> or <iframe>
  const exitFullscreen = useCallback(async (targetMode: PlayerSizeMode = 'normal') => {
    manualFsRef.current = false;
    userExitedAutoFsRef.current = isLandscapeViewport();
    setLocked(false);
    setCssRotated(false);
    setShowSpeedMenu(false);
    setShowLangMenu(false);
    setShowQualityMenu(false);
    setShowSettingsMenu(false);
    setShowVolumeSlider(false);
    setSizeMode(targetMode);
    const doc = document as WebkitDocument;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      try {
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      } catch {
        // ignore
      }
    }
    try {
      const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
      orientation?.unlock?.();
    } catch {
      // ignore
    }
    resetHideTimer();
  }, [resetHideTimer]);

  const enterFullscreen = useCallback(async () => {
    manualFsRef.current = true;
    userExitedAutoFsRef.current = false;
    setSizeMode('fullscreen');
    const el = playerBoxRef.current as WebkitContainer | null;
    const video = videoRef.current as WebkitVideo | null;
    const doc = document as WebkitDocument;
    let lockedLandscape = false;
    let enteredNative = false;

    if (el) {
      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
          enteredNative = true;
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
          enteredNative = true;
        }
      } catch {
        // Fall back to CSS fullscreen
      }
    }

    if (enteredNative) {
      try {
        const orientation = screen.orientation as ScreenOrientation & {
          lock?: (mode: string) => Promise<void>;
        };
        if (orientation?.lock) {
          await orientation.lock('landscape');
          if (!isLandscapeViewport()) {
            // Give mobile hardware a moment to rotate; if still portrait, fall back to CSS rotate(90deg)
            await new Promise((r) => window.setTimeout(r, 220));
          }
          lockedLandscape = isLandscapeViewport();
        }
      } catch {
        // Orientation lock rejected; fall back to CSS 90deg rotation below if still portrait
      }
    } else if (!isEmbed && video && typeof video.webkitEnterFullscreen === 'function') {
      try {
        video.webkitEnterFullscreen();
        return;
      } catch {
        // Fall through to CSS fallback
      }
    }

    const stillPortrait = !lockedLandscape && !isLandscapeViewport();
    if (enteredNative && stillPortrait) {
      // Exit native fullscreen so UA :fullscreen styles (transform: none !important) don't block CSS rotate(90deg)
      switchingToCssFallbackRef.current = true;
      try {
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      } catch {
        // ignore
      } finally {
        window.setTimeout(() => {
          switchingToCssFallbackRef.current = false;
        }, 120);
      }
    }

    setCssRotated(stillPortrait);
    resetHideTimer();
  }, [isEmbed, resetHideTimer]);

  // Auto-enter fullscreen when phone rotates to landscape; return to normal when turned portrait
  useEffect(() => {
    const mq =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(orientation: landscape)')
        : null;
    const handleOrientation = () => {
      const land = isLandscapeViewport() || Boolean(mq?.matches);
      if (land) {
        setCssRotated(false);
        if (sizeMode === 'normal' && !userExitedAutoFsRef.current) {
          setSizeMode('fullscreen');
        }
      } else {
        userExitedAutoFsRef.current = false;
        if (sizeMode === 'fullscreen' && !manualFsRef.current) {
          setSizeMode('normal');
          setCssRotated(false);
        } else if (sizeMode === 'fullscreen' && manualFsRef.current) {
          setCssRotated(true);
        }
      }
    };
    window.addEventListener('orientationchange', handleOrientation);
    window.addEventListener('resize', handleOrientation);
    mq?.addEventListener?.('change', handleOrientation);
    return () => {
      window.removeEventListener('orientationchange', handleOrientation);
      window.removeEventListener('resize', handleOrientation);
      mq?.removeEventListener?.('change', handleOrientation);
    };
  }, [sizeMode]);

  // Sync browser native fullscreenexit (Esc / OS back)
  useEffect(() => {
    const doc = document as WebkitDocument;
    const video = videoRef.current as WebkitVideo | null;
    const onFsChange = () => {
      if (switchingToCssFallbackRef.current) return;
      const active = Boolean(
        doc.fullscreenElement || doc.webkitFullscreenElement || video?.webkitDisplayingFullscreen
      );
      if (!active && manualFsRef.current && !cssRotated) {
        manualFsRef.current = false;
        setCssRotated(false);
        setSizeMode(isLandscapeViewport() ? 'fullscreen' : 'normal');
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    if (video) {
      video.addEventListener('webkitbeginfullscreen', onFsChange);
      video.addEventListener('webkitendfullscreen', onFsChange);
    }
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      if (video) {
        video.removeEventListener('webkitbeginfullscreen', onFsChange);
        video.removeEventListener('webkitendfullscreen', onFsChange);
      }
    };
  }, [isEmbed, playbackUrl, cssRotated]);

  // Back exits fullscreen FIRST before closing watch screen
  const handleBack = useCallback(() => {
    if (isFullscreen && !isLandscapeViewport()) {
      exitFullscreen();
      return;
    }
    if (isFullscreen && manualFsRef.current) {
      exitFullscreen();
      return;
    }
    if (isFullscreen && (document as WebkitDocument).fullscreenElement) {
      exitFullscreen();
      return;
    }
    onClose();
  }, [isFullscreen, exitFullscreen, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (anyMenuOpen || showVolumeSlider) {
          setShowSpeedMenu(false);
          setShowLangMenu(false);
          setShowQualityMenu(false);
          setShowSettingsMenu(false);
          setShowVolumeSlider(false);
          setLangDrawerSection('none');
          return;
        }
        handleBack();
        return;
      }
      if (isEmbed || resolving || locked) return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        skipBy(-10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        skipBy(10);
      } else if (e.key.toLowerCase() === 'f') {
        if (isFullscreen) exitFullscreen();
        else enterFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isEmbed, resolving, locked, anyMenuOpen, showVolumeSlider, isFullscreen, handleBack, enterFullscreen, exitFullscreen]);

  // Save playback progress cleanly on unmount
  useEffect(() => {
    return () => {
      const video = videoRef.current;
      if (video && video.duration > 0 && video.currentTime > 0.5) {
        onProgress(item, video.currentTime, video.duration);
      }
    };
  }, [item, onProgress]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video
        .play()
        .then(() => setAutoplayBlocked(false))
        .catch((err: unknown) => {
          const name = (err as { name?: string })?.name;
          if (name === 'NotAllowedError') {
            setAutoplayBlocked(true);
            return;
          }
          setError('Playback could not start. Tap Retry to reload.');
        });
    } else {
      video.pause();
    }
    resetHideTimer();
  }, [resetHideTimer]);

  const skipBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      const maxDur = video.duration || duration || 0;
      const target = clamp(video.currentTime + delta, 0, maxDur);
      video.currentTime = target;
      setCurrentTime(target);
      resetHideTimer();
    },
    [duration, resetHideTimer]
  );

  const handleSpeedChange = (nextSpeed: number) => {
    if (videoRef.current) videoRef.current.playbackRate = nextSpeed;
    setSpeed(nextSpeed);
    setShowSpeedMenu(false);
    resetHideTimer();
  };

  const handleSelectQuality = (opt: QualityOption | 'auto') => {
    const hls = hlsRef.current;
    if (hls && hlsQualities.length > 1) {
      const level = opt === 'auto' ? -1 : opt.index;
      hls.currentLevel = level;
      setSelectedHlsQuality(level);
    } else if (opt !== 'auto' && candidates[opt.index]) {
      setUseProxyFallback(false);
      setUseDirectFallback(false);
      setCandidateIndex(opt.index);
    }
    setShowQualityMenu(false);
    resetHideTimer();
  };

  const handleSelectAudioOption = (opt: SelectableAudioOption) => {
    const v = videoRef.current;
    const ext = externalAudioRef.current;
    if (opt.kind === 'hls') {
      if (hlsRef.current) {
        hlsRef.current.audioTrack = opt.hlsIndex;
        setSelectedAudioTrack(opt.hlsIndex);
      }
      setActiveOverrideVideoUrl(null);
      setActiveAudioId('original');
    } else if (opt.kind === 'original') {
      if (activeOverrideVideoUrl && v) {
        pendingSeekAfterAudioSwitchRef.current = { time: v.currentTime, resume: !v.paused };
      }
      setActiveOverrideVideoUrl(null);
      setActiveAudioId('original');
      if (ext) ext.pause();
      if (v) v.muted = mutedRef.current;
    } else if (opt.kind === 'file-audio') {
      if (activeOverrideVideoUrl && v) {
        pendingSeekAfterAudioSwitchRef.current = { time: v.currentTime, resume: !v.paused };
        setActiveOverrideVideoUrl(null);
      }
      setActiveAudioId(opt.id);
      if (v) v.muted = true;
    } else if (opt.kind === 'file-video') {
      if (v) {
        pendingSeekAfterAudioSwitchRef.current = { time: v.currentTime, resume: !v.paused };
      }
      if (ext) ext.pause();
      setActiveAudioId(opt.id);
      setActiveOverrideVideoUrl(opt.src);
    }
    setShowLangMenu(false);
    resetHideTimer();
  };

  const handleAddCustomAudioTrack = (labelRaw: string, srcRaw: string, isLocalFile = false) => {
    const label = labelRaw.trim();
    const src = srcRaw.trim();
    if (!label) {
      setNewAudioError('Enter a language name (for example: Hindi or English).');
      return;
    }
    if (!src || (!/^https?:\/\//i.test(src) && !src.startsWith('blob:') && !src.startsWith('/'))) {
      setNewAudioError('Enter a valid audio/video link or pick a local file.');
      return;
    }
    const newTrack: AudioTrackFile = {
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: label.slice(0, 32),
      lang: normalizeLangCode(label),
      src,
      isLocalFile,
    };
    const key = activeEpisodeId || item.id;
    setCustomAudioTracks((prev) => {
      const next = [...prev, newTrack];
      saveCustomAudioTracksForKey(key, next);
      return next;
    });
    setNewAudioLabel('');
    setNewAudioUrl('');
    setNewAudioError(null);
    setShowAddAudioForm(false);
    showDownloadNotice(`Added audio language: ${newTrack.label}`);
  };

  const handleRemoveCustomAudioTrack = (trackId: string) => {
    const key = activeEpisodeId || item.id;
    setCustomAudioTracks((prev) => {
      const removed = prev.find((t) => t.id === trackId);
      if (removed?.isLocalFile && removed.src.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(removed.src);
        } catch {
          // ignore
        }
      }
      const next = prev.filter((t) => t.id !== trackId);
      saveCustomAudioTracksForKey(key, next);
      return next;
    });
    if (activeAudioId === trackId) {
      setActiveAudioId('original');
      setActiveOverrideVideoUrl(null);
      if (videoRef.current) videoRef.current.muted = mutedRef.current;
    }
  };

  // Keep synced separate audio file locked to <video> state whenever activeExternalAudioSrc is selected
  useEffect(() => {
    const v = videoRef.current;
    const ext = externalAudioRef.current;
    if (!v || !ext) return;
    if (!activeExternalAudioSrc) {
      ext.pause();
      v.muted = mutedRef.current;
      return;
    }
    v.muted = true;
    ext.muted = mutedRef.current || volume === 0;
    ext.volume = volume;
    ext.playbackRate = holdSpeedActive ? 2 : speedRef.current || 1;
    try {
      ext.currentTime = v.currentTime;
    } catch {
      // wait for metadata
    }
    if (!v.paused) {
      ext.play().catch(() => {});
    }
  }, [activeExternalAudioSrc, volume, muted, speed, holdSpeedActive]);

  const handleVolumeChange = (raw: number) => {
    const next = clamp(raw, 0, 1);
    setVolume(next);
    if (videoRef.current) {
      videoRef.current.volume = next;
      videoRef.current.muted = Boolean(activeExternalAudioSrc) || next === 0;
    }
    if (externalAudioRef.current && activeExternalAudioSrc) {
      externalAudioRef.current.volume = next;
      externalAudioRef.current.muted = next === 0;
    }
    mutedRef.current = next === 0;
    setMuted(next === 0);
    if (next > 0) setAutoplayBlockedMuted(false);
    resetHideTimer();
  };

  const toggleMute = () => {
    const v = videoRef.current;
    const ext = externalAudioRef.current;
    if (muted || volume === 0) {
      const restore = volume > 0 ? volume : 1;
      if (v) {
        v.muted = Boolean(activeExternalAudioSrc);
        v.volume = restore;
      }
      if (ext && activeExternalAudioSrc) {
        ext.muted = false;
        ext.volume = restore;
      }
      mutedRef.current = false;
      setMuted(false);
      setVolume(restore);
      setAutoplayBlockedMuted(false);
    } else {
      if (v) v.muted = true;
      if (ext && activeExternalAudioSrc) ext.muted = true;
      mutedRef.current = true;
      setMuted(true);
    }
    resetHideTimer();
  };

  const closeAllMenus = () => {
    setShowSpeedMenu(false);
    setShowLangMenu(false);
    setShowQualityMenu(false);
    setShowSettingsMenu(false);
    setShowVolumeSlider(false);
    setLangDrawerSection('none');
  };

  const showGestureHudTemporarily = (kind: 'brightness' | 'volume', value: number) => {
    setGestureHud({ kind, value });
    if (gestureHudTimerRef.current) window.clearTimeout(gestureHudTimerRef.current);
    gestureHudTimerRef.current = window.setTimeout(() => setGestureHud(null), 900);
  };

  const triggerDoubleTapSeek = (side: 'left' | 'right') => {
    const delta = side === 'left' ? -10 : 10;
    skipBy(delta);
    setDoubleTapIndicator({ side, label: side === 'left' ? '-10s' : '+10s' });
    if (doubleTapTimerRef.current) window.clearTimeout(doubleTapTimerRef.current);
    doubleTapTimerRef.current = window.setTimeout(() => setDoubleTapIndicator(null), 650);
  };

  // Rich touch gestures strictly inside player stage (works in BOTH portrait & fullscreen!):
  // hold-2x (320ms), double-tap +/-10s, horizontal seek, vertical brightness (left) / volume (right)
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMini || isEmbed || resolving || error) return;
    if ((e.target as HTMLElement).closest('button, input, select, [data-player-control]')) return;
    if (locked) {
      setUnlockHintVisible(true);
      if (unlockHintTimerRef.current) window.clearTimeout(unlockHintTimerRef.current);
      unlockHintTimerRef.current = window.setTimeout(() => setUnlockHintVisible(false), 2600);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const effW = cssRotated ? rect.height : rect.width;
    const effH = cssRotated ? rect.width : rect.height;
    const localX = cssRotated ? e.clientY - rect.top : e.clientX - rect.left;
    const side: 'left' | 'right' = localX < effW / 2 ? 'left' : 'right';

    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore if browser denies capture
    }

    dragSeekRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: videoRef.current?.currentTime ?? currentTime,
      startBrightness: brightness,
      startVolume: muted ? 0 : volume,
      width: Math.max(120, effW),
      height: Math.max(120, effH),
      side,
      mode: 'pending',
    };

    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      const drag = dragSeekRef.current;
      if (drag && drag.mode === 'pending' && videoRef.current && !videoRef.current.paused) {
        drag.mode = 'hold2x';
        videoRef.current.playbackRate = 2;
        setHoldSpeedActive(true);
        if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
        setControlsVisible(false);
      }
    }, 320);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragSeekRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rawDx = e.clientX - drag.startX;
    const rawDy = e.clientY - drag.startY;
    const dx = cssRotated ? rawDy : rawDx;
    const dy = cssRotated ? -rawDx : rawDy;

    if (drag.mode === 'hold2x') return;

    if (drag.mode === 'pending') {
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) {
        if (holdTimerRef.current) {
          window.clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        drag.mode = 'seek';
      } else if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
        if (holdTimerRef.current) {
          window.clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        drag.mode = drag.side === 'left' ? 'brightness' : 'volume';
      } else if (Math.hypot(dx, dy) > 12 && holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    }

    if (drag.mode === 'seek' && duration > 0) {
      setSeekPreview(computeSeekTarget(drag.startTime, dx, duration, drag.width));
    } else if (drag.mode === 'brightness') {
      const next = adjustBrightness(drag.startBrightness, dy, Math.max(120, drag.height * 0.65));
      setBrightness(next);
      showGestureHudTemporarily('brightness', next);
    } else if (drag.mode === 'volume') {
      const next = adjustVolume(drag.startVolume, dy, Math.max(120, drag.height * 0.65));
      setVolume(next);
      if (videoRef.current) {
        videoRef.current.volume = next;
        videoRef.current.muted = next === 0;
      }
      mutedRef.current = next === 0;
      setMuted(next === 0);
      showGestureHudTemporarily('volume', next);
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const drag = dragSeekRef.current;
    dragSeekRef.current = null;
    if (!drag || drag.pointerId !== e.pointerId) return;

    if (drag.mode === 'hold2x') {
      if (videoRef.current) videoRef.current.playbackRate = speedRef.current || 1;
      setHoldSpeedActive(false);
      return;
    }
    if (drag.mode === 'seek' && seekPreview !== null) {
      if (videoRef.current) videoRef.current.currentTime = seekPreview;
      if (externalAudioRef.current && activeExternalAudioSrc) {
        externalAudioRef.current.currentTime = seekPreview;
      }
      setCurrentTime(seekPreview);
      setSeekPreview(null);
      resetHideTimer();
      return;
    }
    if (drag.mode === 'brightness' || drag.mode === 'volume') {
      return;
    }

    setSeekPreview(null);
    // Double-tap left/right to skip -10s / +10s
    const now = Date.now();
    if (lastTapRef.current && now - lastTapRef.current.time < 270 && lastTapRef.current.side === drag.side) {
      if (pendingSingleTapRef.current) {
        window.clearTimeout(pendingSingleTapRef.current);
        pendingSingleTapRef.current = null;
      }
      lastTapRef.current = null;
      triggerDoubleTapSeek(drag.side);
      return;
    }
    lastTapRef.current = { time: now, side: drag.side };
    if (pendingSingleTapRef.current) window.clearTimeout(pendingSingleTapRef.current);
    pendingSingleTapRef.current = window.setTimeout(() => {
      pendingSingleTapRef.current = null;
      if (anyMenuOpen || showVolumeSlider) {
        closeAllMenus();
        return;
      }
      setControlsVisible((v) => {
        const next = !v;
        if (next && playing && !isMini && !isEmbed) {
          if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
          controlsTimerRef.current = window.setTimeout(() => setControlsVisible(false), 3000);
        }
        return next;
      });
    }, 240);
  };

  // Draggable mini player handlers
  const handleMiniPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMini || (e.target as HTMLElement).closest('button')) return;
    const rect = playerBoxRef.current?.getBoundingClientRect();
    if (!rect) return;
    miniDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      moved: false,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const handleMiniPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) drag.moved = true;
    const el = playerBoxRef.current;
    const w = el?.offsetWidth ?? 224;
    const h = el?.offsetHeight ?? 126;
    setMiniPos({
      x: clamp(drag.origX + dx, 8, Math.max(8, window.innerWidth - w - 8)),
      y: clamp(drag.origY + dy, 8, Math.max(8, window.innerHeight - h - 8)),
    });
  };
  const handleMiniPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    miniDragRef.current = null;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (!drag.moved) {
      setSizeMode(isLandscapeViewport() ? 'fullscreen' : 'normal');
      resetHideTimer();
    }
  };

  // Derive real Language & Quality options (ONLY shown when source genuinely provides them!)
  const realQualityOptions: QualityOption[] = useMemo(() => {
    if (hlsQualities.length > 1) return hlsQualities;
    const labeledDirect = candidates
      .map((c, index) => ({ c, index }))
      .filter(({ c }) => Boolean(c.mediaUrl && c.label && /\d{3,4}p|4k|hd|sd/i.test(c.label)));
    return labeledDirect.length > 1
      ? labeledDirect.map(({ c, index }) => ({ label: c.label!, index }))
      : [];
  }, [hlsQualities, candidates]);

  const hasLanguageOptions = showAudioSection || subtitles.length > 0;

  // Seasons, Episodes & Next Episode derivation
  const currentSeasonGroup = useMemo(
    () =>
      localSeasons.find((s) => s.seasonNumber === selectedSeasonNum) ?? localSeasons[0] ?? null,
    [localSeasons, selectedSeasonNum]
  );
  const allEpisodesFlat = useMemo(
    () => localSeasons.flatMap((s) => s.episodes),
    [localSeasons]
  );
  const rawActiveEpIdx = allEpisodesFlat.findIndex(
    (e) => e.id === activeEpisodeId || (activePageUrl && e.pageUrl === activePageUrl)
  );
  const activeEpIdx = rawActiveEpIdx >= 0 ? rawActiveEpIdx : allEpisodesFlat.length > 0 ? 0 : -1;
  const currentEpisodeObj = activeEpIdx >= 0 ? allEpisodesFlat[activeEpIdx] : null;
  const nextEpisodeObj =
    activeEpIdx >= 0 && activeEpIdx + 1 < allEpisodesFlat.length
      ? allEpisodesFlat[activeEpIdx + 1]
      : null;

  const displayShowTitle = parentItem?.title || activeTitle;
  const metadataParts = useMemo(() => {
    const parts: string[] = [];
    if (resolvedYear) parts.push(resolvedYear);
    parts.push(localSeasons.length > 0 ? 'Series' : 'Video');
    if (localSeasons.length > 0) {
      parts.push(`${localSeasons.length} ${localSeasons.length === 1 ? 'Season' : 'Seasons'}`);
    }
    return parts.join(' · ');
  }, [resolvedYear, localSeasons.length]);

  // "For you" 3-column list: related videos first, else other videos from same saved site
  const forYouItems = useMemo(
    () =>
      buildForYouItems(
        [item.id, parentItem?.id ?? '', activeEpisodeId],
        [item.pageUrl ?? '', item.mediaUrl ?? '', parentItem?.pageUrl ?? '', activePageUrl],
        resolvedRelated,
        sourceItems,
        12
      ),
    [item.id, item.pageUrl, item.mediaUrl, parentItem?.id, parentItem?.pageUrl, activeEpisodeId, activePageUrl, resolvedRelated, sourceItems]
  );

  const handleEpisodeTap = (ep: EpisodeItem) => {
    const hostParent = parentItem ?? {
      ...item,
      seasons: localSeasons,
      episodes: allEpisodesFlat,
    };
    const matchSeason = localSeasons.find((s) => s.episodes.some((e) => e.id === ep.id));
    if (matchSeason) setSelectedSeasonNum(matchSeason.seasonNumber);
    if (onSelectEpisode) {
      onSelectEpisode(ep, hostParent, allEpisodesFlat);
    } else {
      setActiveEpisodeId(ep.id);
      setActiveTitle(
        ep.seasonLabel
          ? `${ep.seasonLabel} · ${ep.episodeNumber ?? ep.number ? `Ep ${ep.episodeNumber ?? ep.number}: ` : ''}${ep.title}`
          : ep.title
      );
      setActivePageUrl(ep.pageUrl);
      if (ep.mediaUrl && (DIRECT_VIDEO_FILE_RE.test(ep.mediaUrl) || ep.mediaUrl.startsWith('/'))) {
        setCandidates([{ mediaUrl: ep.mediaUrl, isHls: /\.m3u8(\?|#|$)/i.test(ep.mediaUrl), downloadable: true }]);
        setCandidateIndex(0);
        setResolving(false);
        setError(null);
      } else if (ep.pageUrl && !ep.pageUrl.startsWith('local://')) {
        resolveWatchPage(ep.pageUrl);
      } else {
        setCandidates([]);
        setResolving(false);
        setError(NO_DIRECT_FILE_MSG);
      }
      setActiveAudioId('original');
      setActiveOverrideVideoUrl(null);
      const stored = loadCustomAudioTracksForKey(ep.id);
      const seeded = ep.audioTracks ?? [];
      const seen = new Set(seeded.map((t) => t.id));
      setCustomAudioTracks([...seeded, ...stored.filter((t) => !seen.has(t.id))]);
    }
    scrollAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleForYouTap = (card: ForYouCard) => {
    const nextMedia: MediaItem = card.originItem ?? {
      id: card.id,
      sourceId: item.sourceId,
      sourceName: item.sourceName,
      kind: 'video',
      title: card.title,
      thumbnail: card.thumbnail,
      mediaUrl: card.mediaUrl || card.pageUrl,
      pageUrl: card.pageUrl,
      duration: card.duration,
      year: card.year,
      isHls: card.isHls,
      downloadable: Boolean(card.downloadable),
      needsResolve: Boolean(card.needsResolve ?? !card.mediaUrl),
      referer: card.referer ?? resolvedReferer,
      extractedAt: Date.now(),
    };
    scrollAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    if (onSelectRelated) {
      onSelectRelated(nextMedia);
    } else {
      setActiveTitle(nextMedia.title);
      setActivePageUrl(nextMedia.pageUrl || nextMedia.mediaUrl);
      setActiveEpisodeId(nextMedia.id);
      if (nextMedia.mediaUrl && (nextMedia.isLocalSample || nextMedia.isLocalFile || DIRECT_VIDEO_FILE_RE.test(nextMedia.mediaUrl))) {
        setCandidates([{ mediaUrl: nextMedia.mediaUrl, isHls: nextMedia.isHls, downloadable: true }]);
        setCandidateIndex(0);
        setResolving(false);
        setError(null);
      } else if ((nextMedia.pageUrl || nextMedia.mediaUrl) && !(nextMedia.pageUrl || nextMedia.mediaUrl).startsWith('local://')) {
        resolveWatchPage(nextMedia.pageUrl || nextMedia.mediaUrl);
      } else {
        setCandidates([]);
        setResolving(false);
        setError(NO_DIRECT_FILE_MSG);
      }
      setActiveAudioId('original');
      setActiveOverrideVideoUrl(null);
    }
  };

  const handleRetry = () => {
    setError(null);
    setAutoplayBlocked(false);
    setAutoplayBlockedMuted(false);
    setUseProxyFallback(false);
    setUseDirectFallback(false);
    if (item.isLocalSample || item.isLocalFile || activeCandidate?.mediaUrl) {
      setRetryNonce((n) => n + 1);
      return;
    }
    if (activePageUrl && !activePageUrl.startsWith('local://')) {
      resolveWatchPage(activePageUrl, true);
    } else {
      setRetryNonce((n) => n + 1);
    }
  };

  const displayedTime = seekPreview !== null ? seekPreview : currentTime;
  const progressPercent = duration > 0 ? clamp((displayedTime / duration) * 100, 0, 100) : 0;
  const bufferedPercent = duration > 0 ? clamp((bufferedEnd / duration) * 100, 0, 100) : 0;
  const downloadStatus = getDownloadStatus(activeCandidate, isEmbed);
  const showOverlay = !isMini && !isEmbed && !locked && (resolving || controlsVisible || !playing || Boolean(error));
  const watchlistTarget = parentItem ?? item;

  // Player container CSS changes ONLY — never remounts <video> or <iframe>!
  const playerWrapperClass = isMini
    ? `fixed z-[125] w-[224px] aspect-video flex flex-col rounded-2xl bg-black border border-white/[0.16] shadow-[0_18px_50px_rgba(0,0,0,0.85)] overflow-hidden touch-none select-none cursor-grab active:cursor-grabbing ${
        miniPos ? '' : 'right-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))]'
      }`
    : isFullscreen
      ? cssRotated
        ? 'fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90 origin-center z-[130] bg-black flex flex-col overflow-hidden select-none touch-none'
        : 'fixed inset-0 w-[100dvw] h-[100dvh] z-[130] bg-black flex flex-col overflow-hidden select-none touch-none'
      : 'relative w-full aspect-video max-h-[75dvh] shrink-0 bg-black overflow-hidden select-none flex flex-col';

  const playerWrapperStyle: React.CSSProperties | undefined =
    isMini && miniPos
      ? { left: `${miniPos.x}px`, top: `${miniPos.y}px` }
      : isFullscreen && cssRotated
        ? { width: '100dvh', height: '100dvw' }
        : undefined;

  return (
    <div
      role="dialog"
      aria-modal={!isMini}
      aria-label={`Watching ${displayShowTitle}`}
      className={
        isMini
          ? 'fixed inset-0 pointer-events-none z-[120]'
          : 'fixed inset-0 z-[120] bg-[#09090B] text-[#F5F5F7] flex flex-col h-[100dvh] w-full overflow-hidden'
      }
    >
      {/* Embed top bar placed strictly OUTSIDE the iframe (normal portrait mode) */}
      {!isMini && !isFullscreen && isEmbed && (
        <div className="shrink-0 h-12 px-3 bg-[#09090B] border-b border-white/[0.08] flex items-center justify-between gap-2 pt-[env(safe-area-inset-top)]">
          <button
            type="button"
            onClick={handleBack}
            aria-label="Back"
            className="h-9 px-2.5 rounded-xl text-[#F5F5F7] hover:bg-white/[0.08] flex items-center gap-1.5 text-sm font-medium cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            {candidates.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setUseProxyFallback(false);
                  setUseDirectFallback(false);
                  setCandidateIndex((i) => (i + 1) % candidates.length);
                }}
                className="h-8 px-2.5 rounded-lg bg-[#14171B] border border-white/[0.12] text-xs font-medium text-[#F5F5F7] hover:bg-[#1E2329] cursor-pointer whitespace-nowrap"
              >
                Switch source
              </button>
            )}
            <button
              type="button"
              onClick={() => setSizeMode('mini')}
              aria-label="Mini player"
              title="Mini player"
              className="w-8 h-8 rounded-lg bg-[#14171B] border border-white/[0.12] text-[#F5F5F7] hover:bg-[#1E2329] flex items-center justify-center cursor-pointer"
            >
              <PictureInPicture2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={enterFullscreen}
              aria-label="Fullscreen"
              title="Fullscreen"
              className="w-8 h-8 rounded-lg bg-[#14171B] border border-white/[0.12] text-[#F5F5F7] hover:bg-[#1E2329] flex items-center justify-center cursor-pointer"
            >
              <Maximize className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Persistent Player Container — ONLY CSS changes between normal / mini / fullscreen */}
      <div
        ref={playerBoxRef}
        style={playerWrapperStyle}
        className={`${playerWrapperClass} ${isMini ? 'pointer-events-auto' : ''}`}
        onMouseMove={() => {
          if (!isMini && !isEmbed && !locked) resetHideTimer();
        }}
        onPointerDown={isMini ? handleMiniPointerDown : undefined}
        onPointerMove={isMini ? handleMiniPointerMove : undefined}
        onPointerUp={isMini ? handleMiniPointerUp : undefined}
        onPointerCancel={isMini ? handleMiniPointerUp : undefined}
      >
        {/* Embed fullscreen header: strictly OUTSIDE iframe */}
        {isFullscreen && isEmbed && (
          <div className="shrink-0 h-11 px-3 bg-black/95 border-b border-white/[0.1] flex items-center justify-between gap-2">
            <h2 className="text-xs font-medium text-white truncate">{activeTitle}</h2>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  exitFullscreen('mini');
                }}
                aria-label="Mini player"
                title="Mini player"
                className="h-8 w-8 rounded-lg bg-[#191C21] border border-white/[0.14] text-white flex items-center justify-center cursor-pointer"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => exitFullscreen()}
                aria-label="Exit fullscreen"
                className="h-8 px-3 rounded-lg bg-[#191C21] border border-white/[0.14] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Minimize className="w-3.5 h-3.5" />
                <span>Exit fullscreen</span>
              </button>
            </div>
          </div>
        )}

        {/* Video / iframe stage — touch-none & contextmenu guard ensure smooth mobile swipe & hold-2x */}
        <div
          className={`relative flex-1 w-full min-h-0 bg-black overflow-hidden flex items-center justify-center ${
            !isMini && !isEmbed ? 'touch-none select-none' : ''
          }`}
          style={!isMini && !isEmbed ? { WebkitTouchCallout: 'none', WebkitUserSelect: 'none' } : undefined}
          onContextMenu={!isMini && !isEmbed ? (e) => e.preventDefault() : undefined}
          onPointerDown={!isMini && !isEmbed ? handleStagePointerDown : undefined}
          onPointerMove={!isMini && !isEmbed ? handleStagePointerMove : undefined}
          onPointerUp={!isMini && !isEmbed ? handleStagePointerUp : undefined}
          onPointerCancel={!isMini && !isEmbed ? handleStagePointerUp : undefined}
        >
          {resolving ? (
            <div className="flex flex-col items-center gap-2.5 text-[#D8DCE3] px-4 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-[#3DDC97]" />
              <span className="text-xs font-medium">
                {resolvingStage === 0
                  ? 'Checking for direct MP4, WebM, or HLS file...'
                  : resolvingStage === 1
                    ? 'Inspecting open media links...'
                    : 'Still checking, please wait...'}
              </span>
            </div>
          ) : isEmbed && activeCandidate?.embedUrl ? (
            <iframe
              key={activeCandidate.embedUrl}
              src={activeCandidate.embedUrl}
              title={activeTitle}
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
              className="absolute inset-0 w-full h-full border-0 bg-black"
            />
          ) : playbackUrl ? (
            <video
              ref={videoRef}
              poster={resolveMediaSrc(item.thumbnail || parentItem?.thumbnail || '', false, undefined, resolvedReferer)}
              playsInline
              preload="auto"
              crossOrigin={isUsingProxy ? 'anonymous' : undefined}
              className={`absolute inset-0 w-full h-full ${
                fitMode === 'fill'
                  ? 'object-fill'
                  : fitMode === 'cover'
                    ? 'object-cover'
                    : 'object-contain'
              }`}
              style={brightness < 0.99 ? { filter: `brightness(${brightness})` } : undefined}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (Number.isFinite(v.duration)) setDuration(v.duration);
                if (!holdSpeedActive) v.playbackRate = speedRef.current || 1;
                const pendingSwitch = pendingSeekAfterAudioSwitchRef.current;
                if (pendingSwitch) {
                  pendingSeekAfterAudioSwitchRef.current = null;
                  if (pendingSwitch.time > 0 && pendingSwitch.time < v.duration - 0.5) {
                    v.currentTime = pendingSwitch.time;
                    setCurrentTime(pendingSwitch.time);
                  }
                  if (pendingSwitch.resume) {
                    v.play().catch(() => {});
                  }
                } else {
                  const sessionKey = `${item.id}:${playbackUrl}`;
                  if (initialTimeAppliedKeyRef.current !== sessionKey) {
                    initialTimeAppliedKeyRef.current = sessionKey;
                    const resumeAt = savedTimeRef.current > 0 ? savedTimeRef.current : initialTime;
                    if (resumeAt > 0 && resumeAt < v.duration - 1) {
                      v.currentTime = resumeAt;
                      setCurrentTime(resumeAt);
                    }
                  }
                }
                setBuffering(false);
              }}
              onLoadedData={() => setBuffering(false)}
              onCanPlay={() => setBuffering(false)}
              onWaiting={() => setBuffering(true)}
              onPlaying={() => {
                setPlaying(true);
                setBuffering(false);
                setAutoplayBlocked(false);
                if (activeExternalAudioSrc && externalAudioRef.current) {
                  externalAudioRef.current.play().catch(() => {});
                }
              }}
              onPlay={() => {
                setPlaying(true);
                setAutoplayBlocked(false);
                if (activeExternalAudioSrc && externalAudioRef.current) {
                  externalAudioRef.current.play().catch(() => {});
                }
              }}
              onPause={() => {
                setPlaying(false);
                if (externalAudioRef.current) {
                  externalAudioRef.current.pause();
                }
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                savedTimeRef.current = v.currentTime;
                setCurrentTime(v.currentTime);
                if (activeExternalAudioSrc && externalAudioRef.current) {
                  const ext = externalAudioRef.current;
                  ext.playbackRate = v.playbackRate;
                  ext.volume = mutedRef.current ? 0 : volume;
                  ext.muted = mutedRef.current || volume === 0;
                  if (Math.abs(ext.currentTime - v.currentTime) > 0.25) {
                    ext.currentTime = v.currentTime;
                  }
                }
                if (v.buffered.length > 0) {
                  setBufferedEnd(v.buffered.end(v.buffered.length - 1));
                }
                if (v.duration > 0) {
                  const sec = Math.floor(v.currentTime);
                  if (sec % 2 === 0 && sec !== lastProgressSavedSecRef.current) {
                    lastProgressSavedSecRef.current = sec;
                    onProgress(item, v.currentTime, v.duration);
                  }
                }
              }}
              onEnded={() => {
                setPlaying(false);
                setBuffering(false);
                setControlsVisible(true);
                if (externalAudioRef.current) externalAudioRef.current.pause();
                if (duration > 0) onProgress(item, duration, duration);
              }}
              onError={(e) => {
                setBuffering(false);
                const mediaErr = e.currentTarget.error;
                tryFallbackOrErrorRef.current(
                  formatVideoError(mediaErr?.code, undefined, mediaErr?.message)
                );
              }}
            >
              {subtitles.map((track) => (
                <track
                  key={`${track.lang}-${track.src}`}
                  kind="subtitles"
                  label={track.label}
                  srcLang={track.lang}
                  src={resolveMediaSrc(track.src, false, undefined, resolvedReferer)}
                  default={false}
                />
              ))}
            </video>
          ) : null}
          {activeExternalAudioSrc && (
            <audio
              ref={externalAudioRef}
              src={activeExternalAudioSrc}
              preload="auto"
              className="hidden"
            />
          )}

          {/* Subtle spinner while buffering (direct/HLS only) */}
          {!resolving && !isEmbed && !error && buffering && playbackUrl && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <div className="w-10 h-10 rounded-full bg-black/60 flex items-center justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-[#3DDC97]" />
              </div>
            </div>
          )}

          {/* Autoplay muted prompt */}
          {!isMini && !resolving && !isEmbed && !error && autoplayBlockedMuted && muted && playing && (
            <button
              type="button"
              data-player-control
              onClick={() => {
                const v = videoRef.current;
                if (v) v.muted = false;
                mutedRef.current = false;
                setMuted(false);
                setAutoplayBlockedMuted(false);
                resetHideTimer();
              }}
              className="absolute top-3 right-3 z-30 h-8 px-3 rounded-full bg-[#3DDC97] text-[#08110C] text-xs font-semibold flex items-center gap-1.5 shadow-lg cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Tap to unmute</span>
            </button>
          )}

          {/* Big Play button if browser blocked even muted autoplay */}
          {!isMini && !resolving && !isEmbed && !error && autoplayBlocked && !playing && (
            <button
              type="button"
              data-player-control
              onClick={togglePlay}
              aria-label="Play video"
              className="absolute z-30 w-16 h-16 rounded-full bg-[#3DDC97] text-[#08110C] flex items-center justify-center shadow-2xl cursor-pointer"
            >
              <Play className="w-7 h-7 ml-1 fill-current" />
            </button>
          )}

          {/* Drag-seek timestamp pill */}
          {!isMini && seekPreview !== null && (
            <div className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-black/80 text-white text-xs font-semibold tabular-nums">
              {formatDuration(seekPreview)} / {formatDuration(duration)}
            </div>
          )}

          {/* Hold-to-2x speed pill (top-center, matching reference video 00:26) */}
          {!isMini && holdSpeedActive && (
            <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-30 h-8 px-3.5 rounded-full bg-black/80 border border-white/[0.16] backdrop-blur-md text-white text-xs font-bold flex items-center gap-1.5 shadow-xl">
              <span>2x</span>
              <FastForward className="w-3.5 h-3.5 text-[#3DDC97] fill-[#3DDC97]" />
            </div>
          )}

          {/* Double-tap +/-10s indicator */}
          {!isMini && doubleTapIndicator && (
            <div
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-30 w-16 h-16 rounded-full bg-black/55 backdrop-blur-sm text-white text-xs font-semibold flex flex-col items-center justify-center gap-0.5 ${
                doubleTapIndicator.side === 'left' ? 'left-[18%]' : 'right-[18%]'
              }`}
            >
              {doubleTapIndicator.side === 'left' ? (
                <RotateCcw className="w-5 h-5 text-white" />
              ) : (
                <RotateCw className="w-5 h-5 text-white" />
              )}
              <span>{doubleTapIndicator.label}</span>
            </div>
          )}

          {/* Vertical Brightness / Volume swipe HUD pill (clean white bar on dark pill, opposite side of thumb) */}
          {!isMini && gestureHud && (
            <div
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-30 rounded-full bg-black/72 backdrop-blur-md border border-white/[0.14] flex flex-col items-center shadow-xl ${
                isFullscreen ? 'w-11 py-3 gap-2.5' : 'w-10 py-2 gap-1.5'
              } ${gestureHud.kind === 'brightness' ? 'right-4' : 'left-4'}`}
            >
              {gestureHud.kind === 'brightness' ? (
                <Sun className="w-4 h-4 text-white" />
              ) : gestureHud.value === 0 ? (
                <VolumeX className="w-4 h-4 text-white/60" />
              ) : (
                <Volume2 className="w-4 h-4 text-white" />
              )}
              <div
                className={`w-1.5 rounded-full bg-white/25 overflow-hidden flex flex-col justify-end ${
                  isFullscreen ? 'h-24' : 'h-14'
                }`}
              >
                <div
                  className="w-full rounded-full bg-white transition-[height] duration-75"
                  style={{ height: toPercentLabel(gestureHud.value) }}
                />
              </div>
              <span className="text-[10px] font-semibold text-white tabular-nums">
                {Math.round(gestureHud.value * 100)}
              </span>
            </div>
          )}

          {/* Floating subtitles above controls (hidden in portrait while overlay is shown or when a side-drawer is open) */}
          {!isMini &&
            !isEmbed &&
            !error &&
            !(isFullscreen && anyMenuOpen) &&
            activeSubLang !== 'off' &&
            activeCueText && (
              <div
                className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-20 max-w-[90%] px-3 py-1 rounded-lg text-white text-center font-medium leading-snug whitespace-pre-line transition-opacity duration-75 ${
                  subBg ? 'bg-black/75' : 'drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]'
                } ${
                  isFullscreen
                    ? `${showOverlay ? 'bottom-24 opacity-100' : 'bottom-6 opacity-100'} ${
                        subSize === 'sm' ? 'text-xs' : subSize === 'lg' ? 'text-lg sm:text-xl' : 'text-sm sm:text-base'
                      }`
                    : `${showOverlay ? 'bottom-12 opacity-0' : 'bottom-3 opacity-100'} ${
                        subSize === 'sm' ? 'text-[11px]' : subSize === 'lg' ? 'text-sm' : 'text-xs'
                      }`
                }`}
              >
                {activeCueText}
              </div>
            )}

          {/* Mini player overlay */}
          {isMini && (
            <div className="absolute inset-0 z-30 flex flex-col justify-between p-1.5 bg-gradient-to-t from-black/70 via-transparent to-black/45 pointer-events-none">
              <div className="flex items-center justify-end gap-1 pointer-events-auto">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSizeMode('normal');
                    resetHideTimer();
                  }}
                  aria-label="Expand player"
                  className="w-6 h-6 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                >
                  <Maximize className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                  }}
                  aria-label="Close mini player"
                  className="w-6 h-6 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[10px] font-medium text-white truncate">{activeTitle}</span>
                {!isEmbed && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePlay();
                    }}
                    aria-label={playing ? 'Pause' : 'Play'}
                    className="pointer-events-auto w-6 h-6 rounded-full bg-[#3DDC97] text-[#08110C] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    {playing ? (
                      <Pause className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3 h-3 ml-0.5 fill-current" />
                    )}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Lock unlock button (fullscreen only — sleek pill on left-center, matching reference video 00:52) */}
          {!isMini && isFullscreen && locked && (
            <button
              type="button"
              data-player-control
              onClick={() => {
                setLocked(false);
                setUnlockHintVisible(false);
                resetHideTimer();
              }}
              className={`absolute top-1/2 -translate-y-1/2 left-6 z-40 h-10 px-4 rounded-full bg-black/65 backdrop-blur-md border border-white/[0.2] text-white text-xs font-medium flex items-center gap-2 cursor-pointer transition-opacity duration-200 ${
                unlockHintVisible ? 'opacity-100' : 'opacity-80'
              }`}
            >
              <Lock className="w-3.5 h-3.5 text-[#3DDC97]" />
              <span>Tap to Unlock</span>
            </button>
          )}

          {/* NORMAL PORTRAIT OVERLAY — sleek minimal controls matching reference video (00:14–00:23) */}
          {!isMini && !isFullscreen && !isEmbed && !error && (
            <div
              className={`pointer-events-none absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-150 ${
                showOverlay ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {/* Top scrim: Back (left) + Volume & Settings (right) — scrim stays pointer-events-none so swipe gestures work everywhere */}
              <div className="pointer-events-none bg-gradient-to-b from-black/72 via-black/25 to-transparent px-3 pt-2 pb-5 flex items-center justify-between">
                <button
                  type="button"
                  data-player-control
                  onClick={handleBack}
                  aria-label="Back"
                  className={`w-9 h-9 rounded-full text-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] ${
                    showOverlay ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div
                  data-player-control
                  className={`relative flex items-center gap-1 ${
                    showOverlay ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  {hasLanguageOptions && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowLangMenu((v) => !v);
                        setShowVolumeSlider(false);
                        setShowSettingsMenu(false);
                        setShowQualityMenu(false);
                        setShowSpeedMenu(false);
                        setLangDrawerSection('none');
                      }}
                      aria-label="Language"
                      title={showAudioSection ? 'Audio & Subtitles' : 'Subtitles'}
                      className="w-9 h-9 rounded-full text-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                    >
                      <MessageSquareText className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowVolumeSlider((v) => !v);
                      setShowSettingsMenu(false);
                      setShowLangMenu(false);
                      setShowQualityMenu(false);
                      setShowSpeedMenu(false);
                    }}
                    aria-label="Volume"
                    title="Volume"
                    className="w-9 h-9 rounded-full text-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowSettingsMenu(true);
                      setShowVolumeSlider(false);
                      setShowLangMenu(false);
                      setShowQualityMenu(false);
                      setShowSpeedMenu(false);
                    }}
                    aria-label="Player settings"
                    title="Settings"
                    className="w-9 h-9 rounded-full text-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                  {showVolumeSlider && (
                    <div
                      data-player-control
                      className="absolute right-0 top-10 z-40 px-3 py-2 rounded-xl bg-black/88 backdrop-blur-md border border-white/[0.14] flex items-center gap-2.5 shadow-2xl w-48"
                    >
                      <button
                        type="button"
                        onClick={toggleMute}
                        aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                        className="text-white shrink-0 cursor-pointer"
                      >
                        {muted || volume === 0 ? (
                          <VolumeX className="w-4 h-4 text-[#989DA6]" />
                        ) : (
                          <Volume2 className="w-4 h-4 text-[#3DDC97]" />
                        )}
                      </button>
                      <input
                        type="range"
                        aria-label="Volume level"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => handleVolumeChange(Number(e.target.value))}
                        className="flex-1 accent-[#3DDC97] cursor-pointer h-1.5"
                      />
                      <span className="text-[11px] font-semibold text-white tabular-nums w-8 text-right">
                        {Math.round((muted ? 0 : volume) * 100)}%
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Center play/pause — clean minimal white icon */}
              <div className="flex items-center justify-center pointer-events-none">
                <button
                  type="button"
                  data-player-control
                  onClick={togglePlay}
                  aria-label={playing ? 'Pause' : 'Play'}
                  className={`${
                    showOverlay ? 'pointer-events-auto' : 'pointer-events-none'
                  } w-12 h-12 rounded-full bg-black/35 text-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]`}
                >
                  {playing ? (
                    <Pause className="w-7 h-7 fill-current" />
                  ) : (
                    <Play className="w-7 h-7 ml-0.5 fill-current" />
                  )}
                </button>
              </div>

              {/* Bottom scrim: thin green seekbar + compact row (Play/Pause · Seekbar · time · Mini · Fullscreen) */}
              <div className="pointer-events-none bg-gradient-to-t from-black/82 via-black/35 to-transparent px-3 pt-5 pb-1.5">
                <div
                  data-player-control
                  className={`flex items-center gap-2 ${
                    showOverlay ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={playing ? 'Pause' : 'Play'}
                    className="w-7 h-7 text-white flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    {playing ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 ml-0.5 fill-current" />
                    )}
                  </button>
                  <div className="relative flex-1 h-6 flex items-center mx-0.5">
                    <div className="relative w-full h-[3px] rounded-full bg-white/30 overflow-visible">
                      <div
                        className="h-full bg-white/45 absolute left-0 top-0 rounded-full"
                        style={{ width: `${bufferedPercent}%` }}
                      />
                      <div
                        className="h-full bg-[#3DDC97] absolute left-0 top-0 rounded-full"
                        style={{ width: `${progressPercent}%` }}
                      />
                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow"
                        style={{ left: `${progressPercent}%` }}
                      />
                    </div>
                    <input
                      type="range"
                      aria-label="Seek video"
                      min={0}
                      max={duration || 100}
                      step={0.1}
                      value={displayedTime}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (videoRef.current) videoRef.current.currentTime = val;
                        if (externalAudioRef.current && activeExternalAudioSrc) {
                          externalAudioRef.current.currentTime = val;
                        }
                        setCurrentTime(val);
                        resetHideTimer();
                      }}
                      className="absolute inset-0 w-full opacity-0 cursor-pointer"
                    />
                  </div>
                  <span className="text-[11px] font-medium text-white tabular-nums shrink-0 drop-shadow">
                    {formatDuration(displayedTime)}/{formatDuration(duration)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      closeAllMenus();
                      setSizeMode('mini');
                    }}
                    aria-label="Mini player"
                    title="Mini player"
                    className="w-7 h-7 text-white flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={enterFullscreen}
                    aria-label="Fullscreen"
                    title="Fullscreen"
                    className="w-7 h-7 text-white flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
                  >
                    <Maximize className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* FULLSCREEN OVERLAY — closely matching reference video (00:28, 00:36–00:47) */}
          {!isMini && isFullscreen && !isEmbed && !error && !locked && (
            <div
              className={`pointer-events-none absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-150 ${
                showOverlay && !anyMenuOpen
                  ? 'opacity-100'
                  : 'opacity-0'
              }`}
            >
              {/* Top bar: Back + Title/Episode (left), Mini + Settings (right) */}
              <div className="pointer-events-none bg-gradient-to-b from-black/82 via-black/38 to-transparent px-4 pt-3 pb-7 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    data-player-control
                    onClick={handleBack}
                    aria-label="Back"
                    className={`w-9 h-9 text-white flex items-center justify-center shrink-0 cursor-pointer ${
                      showOverlay && !anyMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
                    }`}
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <h2 className="text-sm font-medium text-white truncate drop-shadow">
                    {currentEpisodeObj
                      ? `${displayShowTitle} · S${String(currentEpisodeObj.seasonNumber ?? 1).padStart(2, '0')} E${formatEpisodeBoxLabel(currentEpisodeObj.episodeNumber ?? currentEpisodeObj.number, activeEpIdx)}`
                      : activeTitle}
                  </h2>
                </div>
                <div
                  data-player-control
                  className={`flex items-center gap-1.5 shrink-0 ${
                    showOverlay && !anyMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      closeAllMenus();
                      exitFullscreen('mini');
                    }}
                    aria-label="Mini player"
                    title="Mini player"
                    className="w-9 h-9 text-white/90 hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowSettingsMenu(true);
                      setShowVolumeSlider(false);
                      setShowLangMenu(false);
                      setShowQualityMenu(false);
                      setShowSpeedMenu(false);
                    }}
                    aria-label="Player settings"
                    title="Settings"
                    className="w-9 h-9 text-white/90 hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Center controls: minimal transparent white icons (↺10 · Play/Pause · ↻10) — gaps pass touches to gestures */}
              <div className="pointer-events-none flex items-center justify-center gap-14">
                <button
                  type="button"
                  data-player-control
                  onClick={() => skipBy(-10)}
                  aria-label="Back 10 seconds"
                  className={`w-12 h-12 text-white flex items-center justify-center relative cursor-pointer active:scale-90 transition-transform drop-shadow-[0_2px_8px_rgba(0,0,0,0.7)] ${
                    showOverlay && !anyMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <RotateCcw className="w-8 h-8 stroke-[1.75]" />
                  <span className="absolute text-[9px] font-bold tabular-nums mt-0.5">10</span>
                </button>
                <button
                  type="button"
                  data-player-control
                  onClick={togglePlay}
                  aria-label={playing ? 'Pause' : 'Play'}
                  className={`w-14 h-14 text-white flex items-center justify-center cursor-pointer active:scale-90 transition-transform drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)] ${
                    showOverlay && !anyMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  {playing ? (
                    <Pause className="w-11 h-11 fill-current" />
                  ) : (
                    <Play className="w-11 h-11 ml-1 fill-current" />
                  )}
                </button>
                <button
                  type="button"
                  data-player-control
                  onClick={() => skipBy(10)}
                  aria-label="Forward 10 seconds"
                  className={`w-12 h-12 text-white flex items-center justify-center relative cursor-pointer active:scale-90 transition-transform drop-shadow-[0_2px_8px_rgba(0,0,0,0.7)] ${
                    showOverlay && !anyMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <RotateCw className="w-8 h-8 stroke-[1.75]" />
                  <span className="absolute text-[9px] font-bold tabular-nums mt-0.5">10</span>
                </button>
              </div>

              {/* Bottom scrim: Tap to Lock · thin seekbar · clean icon+label bottom row */}
              <div className="pointer-events-none bg-gradient-to-t from-black/88 via-black/50 to-transparent px-5 pt-6 pb-3 space-y-1.5">
                {/* Inline Tap to Lock on left above seekbar (matching reference video 00:28) */}
                <div className="flex items-center">
                  <button
                    type="button"
                    data-player-control
                    onClick={() => {
                      setLocked(true);
                      setUnlockHintVisible(true);
                      closeAllMenus();
                    }}
                    aria-label="Lock controls"
                    className={`h-7 text-xs font-medium text-white/90 hover:text-white flex items-center gap-1.5 cursor-pointer drop-shadow ${
                      showOverlay && !anyMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
                    }`}
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Tap to Lock</span>
                  </button>
                </div>

                {/* Thin sleek green seekbar with white dot thumb */}
                <div
                  data-player-control
                  className={`flex items-center gap-3 ${
                    showOverlay && !anyMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <span className="text-[11px] font-medium text-white tabular-nums shrink-0 drop-shadow">
                    {formatDuration(displayedTime)}
                  </span>
                  <div className="relative flex-1 h-7 flex items-center mx-1">
                    <div className="relative w-full h-[3px] rounded-full bg-white/30 overflow-visible">
                      <div
                        className="h-full bg-white/45 absolute left-0 top-0 rounded-full"
                        style={{ width: `${bufferedPercent}%` }}
                      />
                      <div
                        className="h-full bg-[#3DDC97] absolute left-0 top-0 rounded-full"
                        style={{ width: `${progressPercent}%` }}
                      />
                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow"
                        style={{ left: `${progressPercent}%` }}
                      />
                    </div>
                    <input
                      type="range"
                      aria-label="Seek video"
                      min={0}
                      max={duration || 100}
                      step={0.1}
                      value={displayedTime}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (videoRef.current) videoRef.current.currentTime = val;
                        if (externalAudioRef.current && activeExternalAudioSrc) {
                          externalAudioRef.current.currentTime = val;
                        }
                        setCurrentTime(val);
                        resetHideTimer();
                      }}
                      className="absolute inset-0 w-full opacity-0 cursor-pointer"
                    />
                  </div>
                  <span className="text-[11px] font-medium text-white/85 tabular-nums shrink-0 drop-shadow">
                    {formatDuration(duration)}
                  </span>
                </div>

                {/* Minimal transparent icon+label bottom control bar (matching reference video 00:28) */}
                <div
                  data-player-control
                  className={`flex items-center justify-between gap-3 pt-0.5 ${
                    showOverlay && !anyMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={playing ? 'Pause' : 'Play'}
                      className="h-8 text-white flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
                    >
                      {playing ? (
                        <Pause className="w-5 h-5 fill-current" />
                      ) : (
                        <Play className="w-5 h-5 ml-0.5 fill-current" />
                      )}
                    </button>
                    {nextEpisodeObj && (
                      <button
                        type="button"
                        onClick={() => handleEpisodeTap(nextEpisodeObj)}
                        aria-label="Next episode"
                        className="h-8 text-white hover:text-[#3DDC97] flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
                      >
                        <SkipForward className="w-5 h-5 fill-current" />
                      </button>
                    )}
                    <div className="relative flex items-center">
                      <button
                        type="button"
                        onClick={() => {
                          setShowVolumeSlider((v) => !v);
                          resetHideTimer();
                        }}
                        aria-label={muted || volume === 0 ? 'Unmute or adjust volume' : 'Volume'}
                        className="h-8 text-white/90 hover:text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        {muted || volume === 0 ? (
                          <VolumeX className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                        <span className="text-[11px] font-medium tabular-nums hidden sm:inline">
                          {Math.round((muted ? 0 : volume) * 100)}%
                        </span>
                      </button>
                      {showVolumeSlider && (
                        <div
                          data-player-control
                          className="absolute left-0 bottom-10 z-40 px-3 py-2 rounded-xl bg-black/88 backdrop-blur-md border border-white/[0.14] flex items-center gap-2.5 shadow-2xl w-48"
                        >
                          <button
                            type="button"
                            onClick={toggleMute}
                            aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                            className="text-white shrink-0 cursor-pointer"
                          >
                            {muted || volume === 0 ? (
                              <VolumeX className="w-4 h-4 text-[#989DA6]" />
                            ) : (
                              <Volume2 className="w-4 h-4 text-[#3DDC97]" />
                            )}
                          </button>
                          <input
                            type="range"
                            aria-label="Volume level"
                            min={0}
                            max={1}
                            step={0.05}
                            value={muted ? 0 : volume}
                            onChange={(e) => handleVolumeChange(Number(e.target.value))}
                            className="flex-1 accent-[#3DDC97] cursor-pointer h-1.5"
                          />
                          <span className="text-[11px] font-semibold text-white tabular-nums w-8 text-right">
                            {Math.round((muted ? 0 : volume) * 100)}%
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => setFitMode((f) => cycleFitMode(f))}
                      aria-label={`Fit mode: ${getFitModeLabel(fitMode)}`}
                      className="h-8 text-xs font-medium text-white hover:text-[#3DDC97] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Scan className="w-3.5 h-3.5" />
                      <span>{getFitModeLabel(fitMode)}</span>
                    </button>
                    {hasLanguageOptions && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowLangMenu((v) => !v);
                          setShowSettingsMenu(false);
                          setShowQualityMenu(false);
                          setShowSpeedMenu(false);
                          setShowVolumeSlider(false);
                          setLangDrawerSection('none');
                        }}
                        aria-label="Language"
                        className="h-8 text-xs font-medium text-white hover:text-[#3DDC97] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <MessageSquareText className="w-3.5 h-3.5" />
                        <span>Language</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowSpeedMenu((s) => !s);
                        setShowSettingsMenu(false);
                        setShowLangMenu(false);
                        setShowQualityMenu(false);
                        setShowVolumeSlider(false);
                      }}
                      aria-label="Speed"
                      className={`h-8 text-xs font-semibold tabular-nums cursor-pointer whitespace-nowrap ${
                        speed !== 1 ? 'text-[#3DDC97]' : 'text-white hover:text-[#3DDC97]'
                      }`}
                    >
                      {speed}x
                    </button>
                    {realQualityOptions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowQualityMenu((v) => !v);
                          setShowSettingsMenu(false);
                          setShowLangMenu(false);
                          setShowSpeedMenu(false);
                          setShowVolumeSlider(false);
                        }}
                        aria-label="Quality"
                        className="h-8 text-xs font-semibold text-white hover:text-[#3DDC97] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <span>
                          {selectedHlsQuality >= 0
                            ? realQualityOptions.find((q) => q.index === selectedHlsQuality)?.label || 'Auto'
                            : 'Auto'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => exitFullscreen()}
                      aria-label="Exit fullscreen"
                      className="h-8 text-white/90 hover:text-white flex items-center justify-center cursor-pointer"
                    >
                      <Minimize className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Fullscreen & Portrait slide-in drawer (matching reference video 00:41–00:49) */}
          {!isMini && !isEmbed && !error && !(isFullscreen && locked) && anyMenuOpen && (
            <div
              data-player-control
              className={
                isFullscreen
                  ? `absolute inset-y-0 right-0 z-40 ${
                      showLangMenu && showAudioSection && subtitles.length > 0
                        ? 'w-[360px] max-w-[88%]'
                        : showLangMenu || showSettingsMenu
                          ? 'w-[304px] max-w-[86%]'
                          : 'w-[215px] max-w-[65%]'
                    } bg-[#0D0F12]/94 backdrop-blur-xl border-l border-white/[0.1] p-3 flex flex-col justify-between gap-2 overflow-y-auto shadow-2xl`
                  : 'fixed inset-x-0 bottom-0 z-[140] max-h-[75dvh] rounded-t-2xl bg-[#0D0F12]/98 backdrop-blur-xl border-t border-white/[0.12] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col justify-between gap-3 overflow-y-auto shadow-2xl'
              }
            >
              <div className={isFullscreen && showSettingsMenu ? 'space-y-2' : 'space-y-3'}>
                <div className={`flex items-center justify-between gap-2 border-b border-white/[0.08] ${isFullscreen && showSettingsMenu ? 'pb-1.5' : 'pb-2'}`}>
                  <h3 className="text-sm font-semibold text-white">
                    {showSettingsMenu
                      ? 'Player settings'
                      : showLangMenu
                        ? showAudioSection && subtitles.length > 0
                          ? 'Audio & Subtitles'
                          : showAudioSection
                            ? 'Audio Language'
                            : 'Subtitles'
                        : showQualityMenu
                          ? 'Quality'
                          : 'Speed'}
                  </h3>
                  <button
                    type="button"
                    onClick={closeAllMenus}
                    aria-label="Close panel"
                    className="w-7 h-7 rounded-full bg-white/[0.08] text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {showSettingsMenu && (
                  <div className={isFullscreen ? 'space-y-2' : 'space-y-3.5'}>
                    {/* Volume slider */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#A0A6B1] font-medium flex items-center gap-1.5">
                          {muted || volume === 0 ? (
                            <VolumeX className="w-3.5 h-3.5" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5 text-[#3DDC97]" />
                          )}
                          Volume
                        </span>
                        <span className="text-white font-semibold tabular-nums">
                          {Math.round((muted ? 0 : volume) * 100)}%
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={toggleMute}
                          className="h-7 px-2.5 rounded-lg bg-[#171A20] border border-white/[0.08] text-[11px] font-medium text-white cursor-pointer shrink-0"
                        >
                          {muted || volume === 0 ? 'Unmute' : 'Mute'}
                        </button>
                        <input
                          type="range"
                          aria-label="Settings volume"
                          min={0}
                          max={1}
                          step={0.05}
                          value={muted ? 0 : volume}
                          onChange={(e) => handleVolumeChange(Number(e.target.value))}
                          className="flex-1 accent-[#3DDC97] cursor-pointer h-1.5"
                        />
                      </div>
                    </div>

                    {/* Brightness slider */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#A0A6B1] font-medium flex items-center gap-1.5">
                          <Sun className="w-3.5 h-3.5 text-[#3DDC97]" />
                          Brightness
                        </span>
                        <span className="text-white font-semibold tabular-nums">
                          {Math.round(brightness * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Settings brightness"
                        min={0.25}
                        max={1}
                        step={0.05}
                        value={brightness}
                        onChange={(e) => setBrightness(clamp(Number(e.target.value), 0.25, 1))}
                        className="w-full accent-[#3DDC97] cursor-pointer h-1.5"
                      />
                    </div>

                    {/* Screen fit */}
                    <div className="space-y-1">
                      <div className="text-xs text-[#A0A6B1] font-medium">Screen fit</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['contain', 'cover', 'fill'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setFitMode(mode)}
                            className={`h-7 rounded-lg text-xs font-medium cursor-pointer ${
                              fitMode === mode
                                ? 'bg-[#3DDC97]/20 border border-[#3DDC97]/55 text-[#3DDC97]'
                                : 'bg-[#171A20] border border-white/[0.08] text-white/85'
                            }`}
                          >
                            {getFitModeLabel(mode)}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Playback speed */}
                    <div className="space-y-1">
                      <div className="text-xs text-[#A0A6B1] font-medium">Playback speed</div>
                      <div className="grid grid-cols-6 gap-1">
                        {SPEED_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => handleSpeedChange(opt)}
                            className={`h-7 rounded-lg text-[11px] font-semibold tabular-nums cursor-pointer ${
                              speed === opt
                                ? 'bg-[#3DDC97]/20 border border-[#3DDC97]/55 text-[#3DDC97]'
                                : 'bg-[#171A20] border border-white/[0.08] text-white/85'
                            }`}
                          >
                            {opt}x
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Audio & Subtitles + Quality navigation */}
                    <div className="pt-1 border-t border-white/[0.08] space-y-0.5">
                      {hasLanguageOptions && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowSettingsMenu(false);
                            setShowLangMenu(true);
                            setLangDrawerSection('none');
                          }}
                          className="w-full h-8 px-2 rounded-lg flex items-center justify-between text-xs hover:bg-white/[0.06] text-white cursor-pointer"
                        >
                          <span className="flex items-center gap-2 font-medium">
                            <MessageSquareText className="w-3.5 h-3.5" />
                            {showAudioSection ? 'Audio & Subtitles' : 'Subtitles'}
                          </span>
                          <span className="flex items-center gap-1 text-[11px] text-[#989DA6]">
                            {showAudioSection
                              ? selectedAudioOption?.label || `${audioOptions.length} tracks`
                              : activeSubLang !== 'off'
                                ? activeSubLang.toUpperCase()
                                : 'Off'}
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setShowAddAudioForm((v) => !v)}
                        className="w-full h-8 px-2 rounded-lg flex items-center justify-between text-xs hover:bg-white/[0.06] text-white cursor-pointer"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <Plus className="w-3.5 h-3.5 text-[#3DDC97]" />
                          Add audio language
                        </span>
                        <span className="text-[11px] text-[#989DA6]">
                          {customAudioTracks.length > 0 ? `${customAudioTracks.length} added` : 'File or link'}
                        </span>
                      </button>

                      {showAddAudioForm && (
                        <div className="mt-1 p-2.5 rounded-xl bg-[#15181F] border border-white/[0.1] space-y-2">
                          <input
                            type="text"
                            value={newAudioLabel}
                            onChange={(e) => {
                              setNewAudioLabel(e.target.value);
                              if (newAudioError) setNewAudioError(null);
                            }}
                            placeholder="Language (e.g. Hindi, English)"
                            className="w-full h-8 px-2.5 rounded-lg bg-[#0D0F12] border border-white/[0.1] text-xs text-white placeholder:text-[#787F8C] focus:border-[#3DDC97] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={newAudioUrl}
                            onChange={(e) => {
                              setNewAudioUrl(e.target.value);
                              if (newAudioError) setNewAudioError(null);
                            }}
                            placeholder="Audio or video link (.mp3, .m4a, .mp4, .m3u8)"
                            className="w-full h-8 px-2.5 rounded-lg bg-[#0D0F12] border border-white/[0.1] text-xs text-white placeholder:text-[#787F8C] focus:border-[#3DDC97] focus:outline-none"
                          />
                          {newAudioError && (
                            <p className="text-[11px] text-red-300 leading-snug">{newAudioError}</p>
                          )}
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleAddCustomAudioTrack(newAudioLabel, newAudioUrl, false)}
                              className="flex-1 h-8 rounded-lg bg-[#3DDC97] text-[#08110C] text-xs font-semibold cursor-pointer"
                            >
                              Save
                            </button>
                            <label className="flex-1 h-8 rounded-lg bg-[#1D222B] border border-white/[0.12] text-xs font-medium text-white flex items-center justify-center cursor-pointer hover:bg-[#262C37]">
                              <span>Pick file</span>
                              <input
                                type="file"
                                accept="audio/*,video/*"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  const fallbackName = newAudioLabel.trim() || f.name.replace(/\.[^.]+$/, '');
                                  const objUrl = URL.createObjectURL(f);
                                  handleAddCustomAudioTrack(fallbackName, objUrl, true);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          if (realQualityOptions.length <= 1) return;
                          setShowSettingsMenu(false);
                          setShowQualityMenu(true);
                        }}
                        disabled={realQualityOptions.length <= 1}
                        className={`w-full h-8 px-2 rounded-lg flex items-center justify-between text-xs ${
                          realQualityOptions.length > 1
                            ? 'hover:bg-white/[0.06] text-white cursor-pointer'
                            : 'text-[#7F8693] cursor-default'
                        }`}
                      >
                        <span className="font-medium">Quality</span>
                        <span className="flex items-center gap-1 text-[11px] text-[#989DA6]">
                          {realQualityOptions.length > 1
                            ? selectedHlsQuality >= 0
                              ? realQualityOptions.find((q) => q.index === selectedHlsQuality)?.label || 'Auto'
                              : 'Auto'
                            : 'Original'}
                          {realQualityOptions.length > 1 && <ChevronRight className="w-3.5 h-3.5" />}
                        </span>
                      </button>
                    </div>

                    {/* Quick actions: Mini player & Download */}
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          closeAllMenus();
                          if (isFullscreen) exitFullscreen('mini');
                          else setSizeMode('mini');
                        }}
                        className="flex-1 h-8 rounded-lg bg-[#171A20] border border-white/[0.08] text-xs font-medium text-white flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <PictureInPicture2 className="w-3.5 h-3.5" />
                        <span>Mini player</span>
                      </button>
                      {downloadStatus.canDownload && onDownload && activeCandidate?.mediaUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            onDownload({
                              ...item,
                              title: activeTitle,
                              mediaUrl: activeCandidate.mediaUrl!,
                              isHls: Boolean(activeCandidate.isHls || /\.m3u8(\?|#|$)/i.test(activeCandidate.mediaUrl!)),
                              downloadable: true,
                              referer: resolvedReferer,
                            });
                            showDownloadNotice(`Downloading ${activeTitle}...`);
                            closeAllMenus();
                          }}
                          className="flex-1 h-8 rounded-lg bg-[#3DDC97] text-[#08110C] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {showLangMenu && (
                  <div
                    className={
                      showAudioSection && subtitles.length > 0
                        ? 'grid grid-cols-2 gap-4'
                        : 'space-y-3'
                    }
                  >
                    {showAudioSection && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-[#A0A6B1] mb-1">Audio</div>
                        <div className="space-y-0.5">
                          {audioOptions.map((opt) => {
                            const active =
                              opt.kind === 'hls'
                                ? selectedAudioTrack === opt.hlsIndex
                                : activeAudioId === opt.id;
                            return (
                              <div key={opt.id} className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleSelectAudioOption(opt)}
                                  className={`flex-1 text-left py-2 text-xs font-medium cursor-pointer flex items-center justify-between gap-2 ${
                                    active ? 'text-[#3DDC97]' : 'text-white/85 hover:text-white'
                                  }`}
                                >
                                  <span className="truncate">{opt.label}</span>
                                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                                </button>
                                {(opt.kind === 'file-audio' || opt.kind === 'file-video') && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveCustomAudioTrack(opt.trackId)}
                                    aria-label={`Remove ${opt.label}`}
                                    className="w-6 h-6 rounded-md text-[#989DA6] hover:text-red-300 flex items-center justify-center cursor-pointer shrink-0"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {subtitles.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-semibold text-[#A0A6B1]">Subtitle</span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={activeSubLang !== 'off'}
                            aria-label="Toggle subtitles"
                            onClick={() =>
                              setActiveSubLang((cur) => (cur === 'off' ? subtitles[0].lang : 'off'))
                            }
                            className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer ${
                              activeSubLang !== 'off' ? 'bg-[#3DDC97]' : 'bg-white/20'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                                activeSubLang !== 'off' ? 'left-[18px]' : 'left-0.5'
                              }`}
                            />
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => setActiveSubLang('off')}
                            className={`w-full text-left py-2 text-xs font-medium cursor-pointer flex items-center justify-between ${
                              activeSubLang === 'off'
                                ? 'text-[#3DDC97]'
                                : 'text-white/80 hover:text-white'
                            }`}
                          >
                            <span>Off</span>
                            {activeSubLang === 'off' && <Check className="w-3.5 h-3.5" />}
                          </button>
                          {subtitles.map((s) => (
                            <button
                              key={`sub-${s.lang}-${s.src}`}
                              type="button"
                              onClick={() => setActiveSubLang(s.lang)}
                              className={`w-full text-left py-2 text-xs font-medium cursor-pointer flex items-center justify-between gap-2 ${
                                activeSubLang === s.lang
                                  ? 'text-[#3DDC97]'
                                  : 'text-white/85 hover:text-white'
                              }`}
                            >
                              <span className="truncate">{s.label}</span>
                              {activeSubLang === s.lang && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {showLangMenu && subtitles.length > 0 && langDrawerSection === 'style' && (
                  <div className="pt-3 border-t border-white/[0.08] space-y-2">
                    <div className="flex items-center gap-1.5">
                      {(['sm', 'md', 'lg'] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setSubSize(sz)}
                          className={`flex-1 h-8 rounded-lg text-xs font-medium cursor-pointer ${
                            subSize === sz
                              ? 'bg-[#3DDC97]/20 border border-[#3DDC97]/50 text-[#3DDC97]'
                              : 'bg-[#171A20] border border-white/[0.08] text-white'
                          }`}
                        >
                          {sz === 'sm' ? 'Small' : sz === 'md' ? 'Medium' : 'Large'}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSubBg((b) => !b)}
                      className="w-full h-8 px-3 rounded-lg bg-[#171A20] border border-white/[0.08] text-xs text-white flex items-center justify-between cursor-pointer"
                    >
                      <span>Background box</span>
                      <span className={subBg ? 'text-[#3DDC97] font-semibold' : 'text-[#989DA6]'}>
                        {subBg ? 'On' : 'Off'}
                      </span>
                    </button>
                  </div>
                )}

                {showLangMenu && subtitles.length > 0 && langDrawerSection === 'delay' && (
                  <div className="pt-3 border-t border-white/[0.08] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#989DA6]">Subtitle delay</span>
                      <span className="text-xs font-semibold text-[#3DDC97] tabular-nums">
                        {subDelay > 0 ? `+${subDelay.toFixed(1)}s` : `${subDelay.toFixed(1)}s`}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSubDelay((d) => clampSubtitleDelay(d - 0.5))}
                        className="flex-1 h-8 rounded-lg bg-[#171A20] border border-white/[0.08] text-xs font-semibold text-white cursor-pointer"
                      >
                        -0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubDelay(0)}
                        className="px-2.5 h-8 rounded-lg bg-[#171A20] border border-white/[0.08] text-xs text-[#989DA6] cursor-pointer"
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubDelay((d) => clampSubtitleDelay(d + 0.5))}
                        className="flex-1 h-8 rounded-lg bg-[#171A20] border border-white/[0.08] text-xs font-semibold text-white cursor-pointer"
                      >
                        +0.5s
                      </button>
                    </div>
                  </div>
                )}

                {showQualityMenu && (
                  <div className="flex flex-col items-stretch gap-1 py-2">
                    {hlsQualities.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleSelectQuality('auto')}
                        className={`w-full py-2.5 rounded-lg text-sm font-semibold cursor-pointer text-center ${
                          selectedHlsQuality === -1
                            ? 'text-[#3DDC97] bg-[#3DDC97]/10'
                            : 'text-white/85 hover:text-white hover:bg-white/[0.05]'
                        }`}
                      >
                        Auto
                      </button>
                    )}
                    {realQualityOptions.map((q) => {
                      const active =
                        (hlsQualities.length > 1 ? selectedHlsQuality : candidateIndex) === q.index;
                      return (
                        <button
                          key={`q-${q.index}`}
                          type="button"
                          onClick={() => handleSelectQuality(q)}
                          className={`w-full py-2.5 rounded-lg text-sm font-semibold cursor-pointer text-center tabular-nums ${
                            active
                              ? 'text-[#3DDC97] bg-[#3DDC97]/10'
                              : 'text-white/85 hover:text-white hover:bg-white/[0.05]'
                          }`}
                        >
                          {q.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {showSpeedMenu && (
                  <div className="flex flex-col items-stretch gap-1 py-2">
                    {SPEED_OPTIONS.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => handleSpeedChange(opt)}
                        className={`w-full py-2.5 rounded-lg text-sm font-semibold tabular-nums cursor-pointer text-center ${
                          speed === opt
                            ? 'text-[#3DDC97] bg-[#3DDC97]/10'
                            : 'text-white/85 hover:text-white hover:bg-white/[0.05]'
                        }`}
                      >
                        {opt}x
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Footer bar inside Audio & Subtitles drawer: Style & Delay buttons (matching 00:41) */}
              {showLangMenu && subtitles.length > 0 && (
                <div className="pt-2.5 border-t border-white/[0.08] flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setLangDrawerSection((s) => (s === 'style' ? 'none' : 'style'))}
                    className={`text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                      langDrawerSection === 'style' ? 'text-[#3DDC97]' : 'text-white/85 hover:text-white'
                    }`}
                  >
                    <Palette className="w-3.5 h-3.5" />
                    <span>Style</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLangDrawerSection((s) => (s === 'delay' ? 'none' : 'delay'))}
                    className={`text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                      langDrawerSection === 'delay' ? 'text-[#3DDC97]' : 'text-white/85 hover:text-white'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Delay</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Error state inside player */}
          {!resolving && error && (
            <div
              data-player-control
              className="absolute inset-0 z-30 bg-black/88 flex flex-col items-center justify-center p-5 text-center gap-3"
            >
              <p className="text-xs sm:text-sm text-[#F5F5F7] max-w-sm leading-relaxed">{error}</p>
              <div className="flex items-center gap-2 flex-wrap justify-center">
                {candidates.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setUseProxyFallback(false);
                      setUseDirectFallback(false);
                      setCandidateIndex((i) => (i + 1) % candidates.length);
                    }}
                    className="h-9 px-4 rounded-xl bg-[#1C2128] border border-white/[0.14] text-white text-xs font-semibold cursor-pointer"
                  >
                    Switch source
                  </button>
                )}
                {(() => {
                  const originalUrl = activePageUrl || item.pageUrl || item.mediaUrl;
                  return /^https?:\/\//i.test(originalUrl || '') ? (
                    <a
                      href={originalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 px-4 rounded-xl bg-[#1C2128] border border-white/[0.14] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#252B34]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open original page</span>
                    </a>
                  ) : null;
                })()}
                <button
                  type="button"
                  onClick={handleRetry}
                  className="h-9 px-4 rounded-xl bg-[#3DDC97] text-[#08110C] text-xs font-semibold cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={handleBack}
                  className="h-9 px-4 rounded-xl bg-[#191C21] border border-white/[0.1] text-white text-xs font-medium cursor-pointer"
                >
                  Back
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* PORTRAIT SCROLL AREA — strictly separate flex sibling, zero overlays/gestures cover it! */}
      {!isMini && (
        <div
          ref={scrollAreaRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y bg-[#09090B] pb-[max(1.75rem,env(safe-area-inset-bottom))]"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <div className="px-4 pt-4 space-y-5 max-w-2xl mx-auto">
            {/* 1. Title + inline Info > & Metadata (year · type · season count) */}
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-[17px] font-bold text-[#F5F5F7] leading-snug">
                  {displayShowTitle}
                </h1>
                <button
                  type="button"
                  onClick={() => setShowInfoPanel((v) => !v)}
                  className="shrink-0 text-xs font-medium text-[#989DA6] hover:text-white flex items-center gap-0.5 cursor-pointer"
                >
                  <span>Info</span>
                  <ChevronRight className={`w-3.5 h-3.5 transition-transform ${showInfoPanel ? 'rotate-90 text-[#3DDC97]' : ''}`} />
                </button>
              </div>
              <p className="text-xs font-medium text-[#989DA6]">{metadataParts}</p>
              {showInfoPanel && (
                <div className="mt-2 p-3 rounded-xl bg-[#121417] border border-white/[0.08] text-xs text-[#C5CBD3] leading-relaxed space-y-1">
                  <p>{parentItem?.description || item.description || 'No additional description provided on this page.'}</p>
                  {item.sourceName && (
                    <p className="text-[11px] text-[#8E94A0]">Source: {item.sourceName}</p>
                  )}
                </div>
              )}
            </div>

            {/* 2. Action row: Download & Add to list (clean pills, zero ads/VIP) */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* Download button */}
              {resolvedActiveDownload?.status === 'downloading' ? (
                <div className="h-9 px-4 rounded-lg bg-[#3DDC97]/15 border border-[#3DDC97]/40 text-[#3DDC97] text-xs font-semibold flex items-center gap-1.5 tabular-nums">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    {resolvedActiveDownload.totalBytes > 0
                      ? `${Math.min(
                          99,
                          Math.round(
                            (resolvedActiveDownload.receivedBytes / resolvedActiveDownload.totalBytes) * 100
                          )
                        )}%`
                      : 'Downloading...'}
                  </span>
                </div>
              ) : resolvedActiveDownload?.status === 'completed' ? (
                <a
                  href={resolveMediaSrc(
                    resolvedActiveDownload.url,
                    true,
                    resolvedActiveDownload.filename,
                    resolvedActiveDownload.referer
                  )}
                  download={resolvedActiveDownload.filename}
                  rel="noopener"
                  onClick={() => {
                    onSaveDownload?.(resolvedActiveDownload.id);
                    showDownloadNotice('Downloading video to your device.');
                  }}
                  className="h-9 px-4 rounded-lg bg-[#3DDC97] text-[#08110C] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {resolvedActiveDownload.totalBytes > 0 ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{resolvedActiveDownload.totalBytes > 0 ? 'Saved' : 'Save again'}</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (downloadStatus.canDownload && onDownload && activeCandidate?.mediaUrl) {
                      onDownload({
                        ...item,
                        title: activeTitle,
                        mediaUrl: activeCandidate.mediaUrl,
                        isHls: Boolean(activeCandidate.isHls || /\.m3u8(\?|#|$)/i.test(activeCandidate.mediaUrl)),
                        downloadable: true,
                        referer: resolvedReferer,
                      });
                      showDownloadNotice(`Downloading ${activeTitle}...`);
                    } else {
                      showDownloadNotice(
                        downloadStatus.reason ||
                          'Download is only available for direct video files or unencrypted HLS streams.'
                      );
                    }
                  }}
                  className={`h-9 px-4 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                    downloadStatus.canDownload && onDownload
                      ? 'bg-[#3DDC97] text-[#08110C] hover:bg-[#32c686]'
                      : 'bg-[#171A20] border border-white/[0.08] text-[#989DA6]'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              )}

              {/* My list toggle */}
              {onToggleWatchlist && (
                <button
                  type="button"
                  onClick={() => onToggleWatchlist(watchlistTarget)}
                  className={`h-9 px-4 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                    inWatchlist
                      ? 'bg-[#3DDC97]/16 border-[#3DDC97]/45 text-[#3DDC97]'
                      : 'bg-[#171A20] border-white/[0.08] text-[#F5F5F7]'
                  }`}
                >
                  {inWatchlist ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Bookmark className="w-3.5 h-3.5" />
                  )}
                  <span>{inWatchlist ? 'In list' : 'Add to list'}</span>
                </button>
              )}
              {/^https?:\/\//i.test(activePageUrl) && (
                <button
                  type="button"
                  onClick={handleShare}
                  className="h-9 px-4 rounded-lg border border-white/[0.08] bg-[#171A20] text-[#F5F5F7] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share</span>
                </button>
              )}
            </div>

            {downloadNotice && (
              <div
                role="status"
                className="px-3 py-2 rounded-xl bg-[#14171B] border border-white/[0.08] text-xs text-[#D5DAE0]"
              >
                {downloadNotice}
              </div>
            )}

            {/* Direct-only playback notice when user tapped a legacy item without a direct file */}
            {!resolving && !playbackUrl && error && (
              <div className="px-3 py-2 rounded-xl bg-[#121417] border border-white/[0.08] text-[11px] text-[#989DA6] leading-snug">
                Vega plays direct MP4, WebM, and unencrypted HLS links in its own player and never loads website players or bypasses login, DRM, or ads.
              </div>
            )}

            {/* 3. Episodes section — inline [All] [01] [02]... row toggling full 6-col grid (matching reference video 00:14) */}
            <section aria-label="Episodes" className="space-y-2.5">
              {currentSeasonGroup && currentSeasonGroup.episodes.length > 0 ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-[#F5F5F7]">Episodes</h2>
                      <p className="text-xs text-[#3DDC97] truncate mt-0.5">
                        {currentEpisodeObj
                          ? `${formatEpisodeBoxLabel(currentEpisodeObj.episodeNumber ?? currentEpisodeObj.number, activeEpIdx)} · ${currentEpisodeObj.title}`
                          : activeTitle}
                      </p>
                    </div>
                    {localSeasons.length > 0 && (
                      <div className="relative shrink-0">
                        <select
                          aria-label="Select season"
                          value={currentSeasonGroup?.seasonNumber ?? selectedSeasonNum}
                          onChange={(e) => setSelectedSeasonNum(Number(e.target.value))}
                          className="h-8 pl-3 pr-7 rounded-lg bg-[#171A20] border border-white/[0.08] text-xs font-medium text-[#F5F5F7] appearance-none cursor-pointer focus:border-[#3DDC97]"
                        >
                          {localSeasons.map((s) => (
                            <option key={s.seasonNumber} value={s.seasonNumber} className="bg-[#171A20]">
                              {s.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#989DA6]" />
                      </div>
                    )}
                  </div>
                  <div
                    className={
                      episodesExpanded
                        ? 'grid grid-cols-6 gap-2'
                        : 'flex items-center gap-2 overflow-x-auto pb-1'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => setEpisodesExpanded((e) => !e)}
                      aria-expanded={episodesExpanded}
                      className={`${
                        episodesExpanded ? 'w-full' : 'w-11 shrink-0'
                      } h-11 rounded-lg text-xs font-semibold transition-all cursor-pointer active:scale-95 ${
                        episodesExpanded
                          ? 'bg-[#173026] border border-[#3DDC97]/60 text-[#3DDC97]'
                          : 'bg-[#171A20] border border-white/[0.08] text-[#D5DAE0] hover:bg-[#1E2329]'
                      }`}
                    >
                      All
                    </button>
                    {currentSeasonGroup.episodes.map((ep, idx) => {
                      const isCurrent = currentEpisodeObj
                        ? ep.id === currentEpisodeObj.id
                        : ep.id === activeEpisodeId ||
                          (Boolean(activePageUrl) && ep.pageUrl === activePageUrl);
                      return (
                        <button
                          key={ep.id}
                          type="button"
                          onClick={() => handleEpisodeTap(ep)}
                          title={ep.title}
                          aria-current={isCurrent ? 'true' : undefined}
                          aria-label={`Episode ${formatEpisodeBoxLabel(ep.episodeNumber ?? ep.number, idx)}: ${ep.title}`}
                          className={`${
                            episodesExpanded ? 'w-full' : 'w-11 shrink-0'
                          } h-11 rounded-lg text-xs font-semibold tabular-nums transition-all cursor-pointer active:scale-95 ${
                            isCurrent
                              ? 'bg-[#173026] border border-[#3DDC97] text-[#3DDC97]'
                              : 'bg-[#171A20] border border-white/[0.08] text-[#F5F5F7] hover:bg-[#1E2329]'
                          }`}
                        >
                          {formatEpisodeBoxLabel(ep.episodeNumber ?? ep.number, idx)}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="rounded-xl bg-[#121417] border border-white/[0.08] px-3.5 py-3 space-y-0.5">
                  <h2 className="text-xs font-semibold text-[#F5F5F7]">Episodes not found</h2>
                  <p className="text-[11px] text-[#989DA6] leading-relaxed">
                    {episodesReason ||
                      (resolving
                        ? 'Checking this page for seasons and episodes…'
                        : 'This video does not list separate episodes on its page.')}
                  </p>
                </div>
              )}
            </section>

            {/* 4. "For you" 3-column poster grid */}
            {forYouItems.length > 0 && (
              <section aria-label="For you" className="space-y-3 pt-3 border-t border-white/[0.07]">
                <h2 className="text-sm font-semibold text-[#F5F5F7]">For you</h2>
                <div className="grid grid-cols-3 gap-2.5 items-start">
                  {forYouItems.map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => handleForYouTap(card)}
                      className="flex flex-col items-stretch justify-start text-left gap-1.5 group cursor-pointer min-w-0 w-full"
                    >
                      <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#14171B] border border-white/[0.06]">
                        <PosterImage
                          src={card.thumbnail}
                          alt={card.title}
                          referer={card.referer ?? resolvedReferer}
                        />
                        {card.duration && (
                          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-white tabular-nums">
                            {card.duration}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-medium text-[#E5E8EC] line-clamp-2 leading-snug group-hover:text-[#3DDC97] transition-colors">
                        {card.title}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
