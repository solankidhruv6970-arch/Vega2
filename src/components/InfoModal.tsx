import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Download,
  Film,
  Image as ImageIcon,
  Play,
  X,
} from 'lucide-react';
import type { EpisodeItem, MediaItem, SeasonGroup, WatchProgress } from '../types';
import { resolveMediaSrc } from '../utils/url';
import { buildSeasonGroups } from '../utils/seasons';
import { prefetchStream } from '../utils/streamCache';
import { useBodyScrollLock } from '../utils/scrollLock';

interface InfoModalProps {
  item: MediaItem | null;
  inWatchlist: boolean;
  activeEpisodeId?: string;
  progressMap?: Record<string, WatchProgress>;
  onClose: () => void;
  onPlay: (item: MediaItem) => void;
  onToggleWatchlist: (item: MediaItem) => void;
  onDownload: (item: MediaItem) => void;
  onPlayEpisode: (episode: EpisodeItem, parent: MediaItem, queue?: EpisodeItem[]) => void;
}

export function InfoModal({
  item,
  inWatchlist,
  activeEpisodeId,
  progressMap,
  onClose,
  onPlay,
  onToggleWatchlist,
  onDownload,
  onPlayEpisode,
}: InfoModalProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailDescription, setDetailDescription] = useState<string | undefined>();
  const [seasons, setSeasons] = useState<SeasonGroup[]>([]);
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(1);
  const [scrolled, setScrolled] = useState(false);

  // Sync item metadata, fetch full series seasons/episodes, and pre-resolve stream URL for fast playback start
  useEffect(() => {
    setImgFailed(false);
    setScrolled(false);
    setDetailDescription(item?.description);

    const initialGroups = buildSeasonGroups(item?.seasons, item?.episodes);
    setSeasons(initialGroups);
    if (initialGroups.length > 0) {
      setSelectedSeasonNum(initialGroups[0].seasonNumber);
      // Pre-resolve the first episode so Play starts immediately
      const firstEp = initialGroups[0].episodes[0];
      if (firstEp && !firstEp.mediaUrl && !firstEp.embedUrl && firstEp.pageUrl) {
        prefetchStream(firstEp.pageUrl);
      }
    } else if (item && item.kind === 'video' && !item.isLocalSample && !item.isLocalFile && !item.embedUrl) {
      // Pre-resolve movie / single-video page URL immediately on details open
      prefetchStream(item.pageUrl || item.mediaUrl);
    }

    if (!item || item.isLocalSample || item.isLocalFile || !item.pageUrl) {
      setLoadingDetails(false);
      return;
    }

    // Fetch full info & all seasons/episodes when missing or when page may have additional seasons
    let cancelled = false;
    setLoadingDetails(true);
    fetch(`/api/info?url=${encodeURIComponent(item.pageUrl)}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled || !data.ok) return;
        if (data.description && !item.description) {
          setDetailDescription(data.description);
        }
        const fetchedGroups = buildSeasonGroups(data.seasons, data.episodes);
        if (fetchedGroups.length > 0) {
          setSeasons(fetchedGroups);
          setSelectedSeasonNum((prev) =>
            fetchedGroups.some((g) => g.seasonNumber === prev)
              ? prev
              : fetchedGroups[0].seasonNumber
          );
          const firstEp = fetchedGroups[0].episodes[0];
          if (firstEp && !firstEp.mediaUrl && !firstEp.embedUrl && firstEp.pageUrl) {
            prefetchStream(firstEp.pageUrl);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDetails(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item]);

  // Lock page scroll via reference-counted lock so overlapping modals never freeze Home scrolling
  useBodyScrollLock(Boolean(item));
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [item, onClose]);

  const activeSeason = useMemo(() => {
    if (!seasons.length) return null;
    return seasons.find((s) => s.seasonNumber === selectedSeasonNum) ?? seasons[0];
  }, [seasons, selectedSeasonNum]);

  const totalEpisodes = useMemo(
    () => seasons.reduce((sum, s) => sum + s.episodes.length, 0),
    [seasons]
  );

  const allEpisodes = useMemo(
    () => seasons.flatMap((s) => s.episodes),
    [seasons]
  );

  if (!item) return null;

  const posterSrc = resolveMediaSrc(item.thumbnail || item.mediaUrl, false, undefined, item.referer);
  const currentEpIndex = activeEpisodeId
    ? allEpisodes.findIndex((ep) => ep.id === activeEpisodeId)
    : -1;
  const nextEpisode =
    currentEpIndex >= 0 && currentEpIndex + 1 < allEpisodes.length
      ? allEpisodes[currentEpIndex + 1]
      : undefined;
  const firstEpisode = activeSeason?.episodes[0] ?? seasons[0]?.episodes[0];
  const isDirectDownloadable =
    item.downloadable &&
    !item.isLocalFile &&
    !seasons.length &&
    (item.kind === 'photo' || /\.(mp4|webm)(\?|#|$)/i.test(item.mediaUrl));

  const handlePrimaryPlay = () => {
    if (firstEpisode) {
      onClose();
      onPlayEpisode(firstEpisode, item, allEpisodes);
      return;
    }
    onClose();
    onPlay(item);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-stretch sm:items-center justify-center bg-[#09090B] sm:bg-black/82 sm:backdrop-blur-md sm:p-5 vega-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="info-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Full-viewport mobile page (above bottom nav z-40), spacious centered modal on desktop */}
      <div className="relative w-full h-full sm:h-auto sm:max-w-4xl sm:max-h-[92dvh] flex flex-col bg-[#09090B] sm:bg-[#111217] sm:rounded-[28px] sm:border border-white/[0.1] sm:shadow-2xl overflow-hidden">
        {/* Sticky floating top bar with Back / Close button */}
        <header
          className={`absolute top-0 left-0 right-0 z-20 flex items-center justify-between gap-3 px-3.5 sm:px-5 pt-[max(0.6rem,env(safe-area-inset-top))] pb-2.5 transition-colors duration-200 ${
            scrolled ? 'bg-[#09090B]/92 backdrop-blur-xl border-b border-white/[0.06]' : 'bg-gradient-to-b from-black/70 to-transparent'
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/75 border border-white/[0.12] backdrop-blur-md text-white flex items-center justify-center cursor-pointer active:scale-95 shrink-0"
          >
            <ArrowLeft className="w-5 h-5 sm:hidden" />
            <X className="hidden sm:block w-5 h-5" />
          </button>

          <h2
            className={`text-sm font-semibold text-white truncate transition-opacity duration-200 flex-1 text-center ${
              scrolled ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {item.title}
          </h2>

          <div className="w-11 shrink-0" aria-hidden="true" />
        </header>

        {/* Scrollable Series/Details content — generous safe-area bottom padding guarantees nothing is clipped */}
        <div
          className="flex-1 overflow-y-auto overscroll-contain pb-[max(3.5rem,calc(2.5rem+env(safe-area-inset-bottom)))]"
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 120)}
        >
          {/* Cinematic Hero Backdrop */}
          <div className="relative aspect-[16/10] sm:aspect-[21/9] w-full bg-[#131419] shrink-0">
            {posterSrc && !imgFailed ? (
              <img
                src={posterSrc}
                alt={item.title}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[#9B9CA6] bg-gradient-to-br from-[#1C2438] via-[#12141B] to-[#09090B]">
                {item.kind === 'video' ? <Film className="w-12 h-12 opacity-60" /> : <ImageIcon className="w-12 h-12 opacity-60" />}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] sm:from-[#111217] via-[#09090B]/45 sm:via-[#111217]/40 to-black/25 pointer-events-none" />

            <div className="absolute inset-x-0 bottom-0 px-4 sm:px-7 pb-3 sm:pb-5 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#C7C8D2]">
                <span>{item.sourceName}</span>
                <span aria-hidden="true">·</span>
                <span>{seasons.length > 0 ? 'Series' : item.kind === 'video' ? 'Movie / Video' : 'Photo'}</span>
                {seasons.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {seasons.length} {seasons.length === 1 ? 'Season' : 'Seasons'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {totalEpisodes} {totalEpisodes === 1 ? 'Episode' : 'Episodes'}
                    </span>
                  </>
                )}
                {!seasons.length && item.duration && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{item.duration}</span>
                  </>
                )}
              </div>

              <h1
                id="info-modal-title"
                className="text-2xl sm:text-3xl font-bold text-[#F5F5F7] leading-tight tracking-tight text-balance"
              >
                {item.title}
              </h1>
            </div>
          </div>

          <div className="px-4 sm:px-7 pt-3 space-y-6">
            {/* Primary Action Row */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handlePrimaryPlay}
                className="flex-1 h-12 px-6 rounded-full bg-white text-[#09090B] text-sm font-semibold flex items-center justify-center gap-2 hover:bg-neutral-200 transition-colors cursor-pointer active:scale-[0.98] whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>
                  {firstEpisode
                    ? `Play ${activeSeason?.label === 'Specials' ? 'Special' : `S${activeSeason?.seasonNumber ?? 1}`} · Ep ${firstEpisode.number ?? 1}`
                    : item.kind === 'video'
                      ? 'Play'
                      : 'View full screen'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onToggleWatchlist(item)}
                aria-label={inWatchlist ? 'Remove from watchlist' : 'Save to watchlist'}
                className={`h-12 min-w-[48px] px-3.5 sm:px-5 rounded-full border text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-95 whitespace-nowrap shrink-0 ${
                  inWatchlist
                    ? 'bg-[#7AB8FF]/18 border-[#7AB8FF]/40 text-[#9DCBFF]'
                    : 'bg-white/[0.07] border-white/[0.1] text-[#F5F5F7] hover:bg-white/[0.14]'
                }`}
              >
                {inWatchlist ? (
                  <>
                    <BookmarkCheck className="w-4 h-4" />
                    <span className="hidden sm:inline">Saved</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="w-4 h-4" />
                    <span className="hidden sm:inline">Watchlist</span>
                  </>
                )}
              </button>

              {isDirectDownloadable && (
                <button
                  type="button"
                  onClick={() => onDownload(item)}
                  aria-label="Download"
                  className="h-12 min-w-[48px] px-3.5 sm:px-5 rounded-full bg-white/[0.07] border border-white/[0.1] text-[#F5F5F7] text-sm font-medium flex items-center justify-center gap-2 hover:bg-white/[0.14] transition-colors cursor-pointer active:scale-95 whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span className="hidden sm:inline">Download</span>
                </button>
              )}
            </div>

            {/* Synopsis */}
            <div className="space-y-1.5">
              {loadingDetails && !detailDescription ? (
                <div className="space-y-2 py-1" aria-busy="true">
                  <div className="h-3.5 rounded-lg bg-white/[0.08] w-full" />
                  <div className="h-3.5 rounded-lg bg-white/[0.06] w-5/6" />
                </div>
              ) : (
                <p className="text-[14px] sm:text-[15px] text-[#D1D2DB] leading-relaxed max-w-3xl">
                  {detailDescription ||
                    (item.kind === 'video'
                      ? 'Ready to stream immediately inside Vega.'
                      : 'Tap view full screen to zoom, rotate, or swipe through photos.')}
                </p>
              )}
              {!item.downloadable && item.kind === 'video' && !seasons.length && (
                <p className="text-xs text-[#8E909C] pt-1">
                  No direct MP4, WebM, or HLS file is attached to this item.
                </p>
              )}
            </div>

            {/* Loading skeleton for Seasons & Episodes while fetching /api/info */}
            {loadingDetails && seasons.length === 0 && (
              <div className="space-y-3 pt-2 border-t border-white/[0.08]" aria-busy="true" aria-label="Loading episodes">
                <div className="flex gap-2">
                  <div className="h-10 w-24 rounded-full vega-skeleton" />
                  <div className="h-10 w-24 rounded-full vega-skeleton" />
                </div>
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-[74px] rounded-2xl vega-skeleton" />
                ))}
              </div>
            )}

            {/* Clearly Visible Season Tabs + Scrollable Episode List */}
            {seasons.length > 0 && activeSeason && (
              <section
                aria-label="Seasons and episodes"
                className="space-y-4 pt-3 border-t border-white/[0.08]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-[#F5F5F7]">
                    Episodes
                  </h2>
                  <div className="flex items-center gap-2">
                    {nextEpisode && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onPlayEpisode(nextEpisode, item, allEpisodes);
                        }}
                        className="h-8 px-3 rounded-full bg-[#7AB8FF]/20 border border-[#7AB8FF]/45 text-[#9DCBFF] text-xs font-semibold hover:bg-[#7AB8FF]/30 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Next episode
                      </button>
                    )}
                    <span className="text-xs text-[#8E909C] tabular-nums">
                      {activeSeason.episodes.length}{' '}
                      {activeSeason.episodes.length === 1 ? 'episode' : 'episodes'}
                    </span>
                  </div>
                </div>

                {/* Wrapping Season buttons — every season stays visible, never hidden or clipped */}
                <div
                  role="tablist"
                  aria-label="Seasons"
                  className="flex flex-wrap items-center gap-2 pb-1"
                >
                  {seasons.map((season) => {
                    const active = season.seasonNumber === activeSeason.seasonNumber;
                    return (
                      <button
                        key={season.seasonNumber}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setSelectedSeasonNum(season.seasonNumber);
                          const ep1 = season.episodes[0];
                          if (ep1 && !ep1.mediaUrl && !ep1.embedUrl && ep1.pageUrl) {
                            prefetchStream(ep1.pageUrl);
                          }
                        }}
                        className={`h-10 px-4 rounded-full text-[13px] font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-95 ${
                          active
                            ? 'bg-white text-[#09090B] shadow-md'
                            : 'bg-[#171921] text-[#B4B6C4] hover:text-white hover:bg-[#222530] border border-white/[0.08]'
                        }`}
                      >
                        {season.label}
                        <span
                          className={`ml-1.5 text-[11px] font-normal tabular-nums ${
                            active ? 'text-[#09090B]/65' : 'text-[#8E909C]'
                          }`}
                        >
                          {season.episodes.length}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Vertical episode list — scrolls smoothly with the page, nothing cut off */}
                <div
                  role="tabpanel"
                  aria-label={activeSeason.label}
                  className="space-y-2.5"
                >
                  {activeSeason.episodes.map((ep, idx) => {
                    const epThumb = resolveMediaSrc(
                      ep.thumbnail || item.thumbnail,
                      false,
                      undefined,
                      item.referer
                    );
                    const isPlayingEp = Boolean(activeEpisodeId && ep.id === activeEpisodeId);
                    const prog = progressMap?.[ep.id];
                    const ratio = prog && prog.duration > 0 ? prog.position / prog.duration : 0;
                    const epNum = ep.episodeNumber ?? ep.number ?? idx + 1;
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        aria-current={isPlayingEp ? 'true' : undefined}
                        onClick={() => {
                          onClose();
                          onPlayEpisode(ep, item, allEpisodes);
                        }}
                        onMouseEnter={() => {
                          if (!ep.mediaUrl && !ep.embedUrl && ep.pageUrl) {
                            prefetchStream(ep.pageUrl);
                          }
                        }}
                        className={`w-full group flex items-center gap-3.5 rounded-2xl border p-2.5 text-left transition-colors cursor-pointer active:scale-[0.99] ${
                          isPlayingEp
                            ? 'bg-[#7AB8FF]/14 border-[#7AB8FF]/50'
                            : 'bg-[#131419] hover:bg-[#1B1D26] border-white/[0.07]'
                        }`}
                      >
                        {/* Episode Thumbnail */}
                        <div className="relative w-[108px] sm:w-[132px] aspect-[16/9] rounded-xl bg-[#0C0D11] overflow-hidden shrink-0">
                          {epThumb ? (
                            <img
                              src={epThumb}
                              alt={ep.title}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[#8E909C] text-xs font-semibold tabular-nums">
                              Ep {epNum}
                            </div>
                          )}
                          <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                            <span
                              className={`w-8 h-8 rounded-full backdrop-blur-sm flex items-center justify-center transition-colors ${
                                isPlayingEp
                                  ? 'bg-[#7AB8FF] text-[#09090B]'
                                  : 'bg-black/60 text-white group-hover:bg-white group-hover:text-[#09090B]'
                              }`}
                            >
                              <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />
                            </span>
                          </div>
                          {ratio > 0 && (
                            <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/25">
                              <div
                                className="h-full bg-[#7AB8FF]"
                                style={{ width: `${Math.min(100, Math.max(5, ratio * 100))}%` }}
                              />
                            </div>
                          )}
                        </div>

                        {/* Episode Meta */}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 text-[11px] font-medium tabular-nums">
                            <span className={isPlayingEp ? 'text-[#9DCBFF]' : 'text-[#8E909C]'}>
                              Episode {epNum}
                              {ep.duration ? ` · ${ep.duration}` : ''}
                            </span>
                            {isPlayingEp && (
                              <span className="text-[#9DCBFF] font-semibold">Playing</span>
                            )}
                          </div>
                          <div className="text-[14px] font-medium text-[#F5F5F7] line-clamp-2 leading-snug break-words">
                            {ep.title}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
