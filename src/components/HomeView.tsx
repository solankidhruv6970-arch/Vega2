import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  Info,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  WifiOff,
} from 'lucide-react';
import type { MediaItem, MediaSource, VegaSettings, WatchProgress } from '../types';
import { formatDuration, formatRelativeTime } from '../utils/format';
import { resolveMediaSrc } from '../utils/url';
import { buildSeasonGroups } from '../utils/seasons';
import { MediaCard } from './MediaCard';
import { SourceAvatar } from './SourceAvatar';

interface HomeViewProps {
  sources: MediaSource[];
  selectedSource: MediaSource | null;
  items: MediaItem[];
  continueWatching?: WatchProgress[];
  watchlistIds?: Set<string>;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  isOffline: boolean;
  nextPageUrl: string | null;
  emptyReason?: string;
  fetchedAt?: number;
  settings: VegaSettings;
  progressMap: Record<string, WatchProgress>;
  onSelectSource: (sourceId: string) => void;
  onAddSource: () => void;
  onOpenSearch?: () => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onOpenItem: (item: MediaItem, startTime?: number, forcePlay?: boolean) => void;
  onOpenInfo: (item: MediaItem) => void;
  onToggleWatchlist?: (item: MediaItem) => void;
}

export function HomeView({
  sources,
  selectedSource,
  items,
  continueWatching = [],
  watchlistIds,
  loading,
  loadingMore,
  error,
  isOffline,
  nextPageUrl,
  emptyReason,
  fetchedAt,
  settings,
  progressMap,
  onSelectSource,
  onAddSource,
  onOpenSearch,
  onRefresh,
  onLoadMore,
  onOpenItem,
  onOpenInfo,
  onToggleWatchlist,
}: HomeViewProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroImgFailed, setHeroImgFailed] = useState<Record<string, boolean>>({});
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  // Reset hero spotlight when source changes
  useEffect(() => {
    setHeroIndex(0);
    setHeroImgFailed({});
  }, [selectedSource?.id]);

  // Close source dropdown on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [dropdownOpen]);

  // Home shows videos only (movies, series, clips)
  const videoItems = useMemo(() => items.filter((item) => item.kind === 'video'), [items]);
  const featuredPool = useMemo(() => videoItems.slice(0, 5), [videoItems]);
  const safeHeroIndex = featuredPool.length > 0 ? heroIndex % featuredPool.length : 0;
  const heroItem = featuredPool[safeHeroIndex];
  const heroInWatchlist = Boolean(heroItem && watchlistIds?.has(heroItem.id));

  const heroSeasonCount = useMemo(() => {
    if (!heroItem) return 0;
    return buildSeasonGroups(heroItem.seasons, heroItem.episodes).length;
  }, [heroItem]);

  // Gentle auto-advance spotlight banner (respects prefers-reduced-motion)
  useEffect(() => {
    if (featuredPool.length <= 1 || loading) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const timer = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % featuredPool.length);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [featuredPool.length, loading]);

  // Infinite scroll pagination trigger for videos
  useEffect(() => {
    if (!nextPageUrl || loading || loadingMore) return;
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          onLoadMore();
        }
      },
      { rootMargin: '320px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [nextPageUrl, loading, loadingMore, onLoadMore]);

  const gridClass =
    settings.gridColumns === 2
      ? 'grid-cols-2'
      : settings.gridColumns === 3
        ? 'grid-cols-2 sm:grid-cols-3'
        : settings.gridColumns === 4
          ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
          : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5';

  const handleHeroPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    touchStartXRef.current = e.clientX;
  };

  const handleHeroPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (touchStartXRef.current === null || featuredPool.length <= 1) return;
    const dx = e.clientX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(dx) < 42) return;
    if (dx < 0) {
      setHeroIndex((prev) => (prev + 1) % featuredPool.length);
    } else {
      setHeroIndex((prev) => (prev - 1 + featuredPool.length) % featuredPool.length);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Compact sticky streaming top bar (keeps combined sticky chrome <= 15% mobile height) */}
      <header className="sticky top-0 z-30 -mx-3.5 sm:mx-0 px-3.5 sm:px-0 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2.5 bg-[#09090B]/90 backdrop-blur-xl flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold tracking-tight text-[#F5F5F7] whitespace-nowrap shrink-0">
          Vega
        </h1>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Search current source"
              className="w-10 h-10 rounded-full bg-[#131419] border border-white/[0.08] text-[#D2D4DE] hover:text-white hover:bg-[#1C1D24] flex items-center justify-center transition-colors cursor-pointer active:scale-95"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          )}
          {selectedSource && !selectedSource.isStarter && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh source"
              className="w-10 h-10 rounded-full bg-[#131419] border border-white/[0.08] text-[#D2D4DE] hover:text-white hover:bg-[#1C1D24] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 active:scale-95"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={onAddSource}
            aria-label="Add source"
            className="h-10 px-4 rounded-full bg-white text-[#09090B] text-sm font-semibold flex items-center gap-1.5 hover:bg-neutral-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer active:scale-95"
          >
            <Plus className="w-4 h-4" strokeWidth={2.5} />
            <span>Add</span>
          </button>
        </div>
      </header>

      {/* Source selector row (zero URLs shown) */}
      {sources.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {sources.length > 3 && (
              <div ref={dropdownRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setDropdownOpen((o) => !o)}
                  aria-expanded={dropdownOpen}
                  aria-label="Choose saved source"
                  className="h-9 px-3 rounded-full bg-[#131419] border border-white/[0.08] hover:bg-[#1C1D24] flex items-center gap-2 text-xs font-medium text-[#F5F5F7] whitespace-nowrap cursor-pointer"
                >
                  {selectedSource && (
                    <SourceAvatar
                      name={selectedSource.name}
                      iconUrl={selectedSource.iconUrl}
                      colorSeed={selectedSource.colorSeed}
                    />
                  )}
                  <span className="max-w-[120px] truncate">{selectedSource?.name ?? 'Sources'}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#8E909C]" />
                </button>
                {dropdownOpen && (
                  <div
                    role="menu"
                    className="absolute top-11 left-0 z-30 min-w-[220px] max-w-[290px] rounded-2xl bg-[#181920] border border-white/[0.1] shadow-2xl p-1.5 space-y-0.5 vega-fade-in"
                  >
                    {sources.map((source) => {
                      const active = source.id === selectedSource?.id;
                      return (
                        <button
                          key={source.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onSelectSource(source.id);
                            setDropdownOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#7AB8FF]/16 text-[#9DCBFF] font-medium'
                              : 'text-[#E5E6EC] hover:bg-white/[0.06]'
                          }`}
                        >
                          <SourceAvatar
                            name={source.name}
                            iconUrl={source.iconUrl}
                            colorSeed={source.colorSeed}
                          />
                          <span className="truncate">{source.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 flex-1">
              {sources.map((source) => {
                const active = source.id === selectedSource?.id;
                return (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => onSelectSource(source.id)}
                    className={`h-9 px-3 rounded-full border text-xs font-medium flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer active:scale-95 ${
                      active
                        ? 'bg-[#7AB8FF]/18 border-[#7AB8FF]/40 text-[#9DCBFF]'
                        : 'bg-[#131419] border-white/[0.07] text-[#A8AAB6] hover:text-[#F5F5F7]'
                    }`}
                  >
                    <SourceAvatar
                      name={source.name}
                      iconUrl={source.iconUrl}
                      colorSeed={source.colorSeed}
                    />
                    <span>{source.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {settings.showCachedNotice && fetchedAt && selectedSource && !selectedSource.isStarter && (
              <span className="hidden md:inline text-xs text-[#8E909C] tabular-nums whitespace-nowrap shrink-0">
                Updated {formatRelativeTime(fetchedAt)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Offline notice */}
      {isOffline && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 px-4 py-3 text-xs text-amber-200"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>No internet connection. Showing saved titles cached on your device.</span>
        </div>
      )}

      {/* Full Loading Skeleton (Hero + Continue Watching + Poster Grid) */}
      {loading && videoItems.length === 0 && (
        <div className="space-y-6" aria-busy="true" aria-label="Loading videos">
          <div className="-mx-3.5 sm:mx-0 w-[calc(100%+1.75rem)] sm:w-full h-[380px] sm:h-[420px] lg:h-[460px] sm:rounded-[28px] vega-skeleton flex flex-col justify-end p-5 sm:p-8 gap-3">
            <div className="h-3.5 w-32 rounded-full bg-white/[0.08]" />
            <div className="h-8 w-3/4 max-w-md rounded-xl bg-white/[0.1]" />
            <div className="h-4 w-2/3 max-w-lg rounded-lg bg-white/[0.07]" />
            <div className="flex items-center gap-2.5 pt-2">
              <div className="h-11 w-28 rounded-full bg-white/[0.14]" />
              <div className="h-11 w-11 rounded-full bg-white/[0.08]" />
              <div className="h-11 w-11 rounded-full bg-white/[0.08]" />
            </div>
          </div>

          <div className="space-y-3">
            <div className="h-4 w-28 rounded-lg bg-white/[0.08]" />
            <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
              {Array.from({ length: 10 }).map((_, idx) => (
                <div key={idx} className="space-y-2">
                  <div className="aspect-[2/3] rounded-2xl vega-skeleton" />
                  <div className="h-3.5 rounded-lg bg-white/[0.08] w-4/5" />
                  <div className="h-2.5 rounded-lg bg-white/[0.05] w-1/3" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Error state */}
      {!loading && error && (
        <div
          role="alert"
          className="rounded-3xl bg-[#131419] border border-white/[0.08] p-8 text-center space-y-3 vega-fade-in"
        >
          <h2 className="text-base font-semibold text-[#F5F5F7]">Could not load this source</h2>
          <p className="text-sm text-[#9B9CA6] max-w-md mx-auto leading-relaxed">{error}</p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onRefresh}
              className="h-11 px-6 rounded-full bg-white text-[#09090B] text-sm font-semibold hover:bg-neutral-200 transition-colors cursor-pointer active:scale-95"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* No sources empty state */}
      {!loading && !error && sources.length === 0 && (
        <div className="rounded-3xl bg-[#131419] border border-white/[0.08] p-10 text-center space-y-4 vega-fade-in">
          <h2 className="text-lg font-semibold text-[#F5F5F7]">No sources saved yet</h2>
          <p className="text-sm text-[#9B9CA6] max-w-sm mx-auto leading-relaxed">
            Add any public website to stream its movies, series, and videos right inside Vega.
          </p>
          <button
            type="button"
            onClick={onAddSource}
            className="h-11 px-6 rounded-full bg-white text-[#09090B] text-sm font-semibold inline-flex items-center gap-2 hover:bg-neutral-200 cursor-pointer active:scale-95"
          >
            <Plus className="w-4 h-4" />
            <span>Add source</span>
          </button>
        </div>
      )}

      {/* Empty videos state */}
      {!loading && !error && sources.length > 0 && videoItems.length === 0 && (
        <div className="rounded-3xl bg-[#131419] border border-white/[0.08] p-9 text-center space-y-3 vega-fade-in">
          <h2 className="text-base font-semibold text-[#F5F5F7]">No videos found yet</h2>
          <p className="text-sm text-[#9B9CA6] max-w-sm mx-auto leading-relaxed">
            {emptyReason ||
              'This page did not expose playable video listings. Try refreshing or adding a different public page.'}
          </p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={onRefresh}
              className="h-11 px-6 rounded-full bg-white text-[#09090B] text-sm font-semibold hover:bg-neutral-200 cursor-pointer active:scale-95"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Large Featured Streaming Hero Banner with smooth crossfade */}
      {heroItem && !loading && !error && (
        <section
          aria-label="Featured video"
          onPointerDown={handleHeroPointerDown}
          onPointerUp={handleHeroPointerUp}
          className="relative -mx-3.5 sm:mx-0 w-[calc(100%+1.75rem)] sm:w-full h-[380px] sm:h-[420px] lg:h-[470px] sm:rounded-[28px] overflow-hidden bg-[#131419] touch-pan-y select-none"
        >
          {/* Crossfading backdrop layers */}
          {featuredPool.map((fp, idx) => {
            const active = idx === safeHeroIndex;
            const fpSrc = resolveMediaSrc(fp.thumbnail, false, undefined, fp.referer);
            const failed = heroImgFailed[fp.id];
            return (
              <div
                key={fp.id}
                aria-hidden={!active}
                className={`absolute inset-0 transition-opacity duration-500 ease-out ${
                  active ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              >
                {fpSrc && !failed ? (
                  <img
                    src={fpSrc}
                    alt={fp.title}
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed((prev) => ({ ...prev, [fp.id]: true }))}
                    className={`w-full h-full object-cover transition-transform duration-[6000ms] ease-out ${
                      active ? 'scale-[1.03]' : 'scale-100'
                    }`}
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-[#1C2438] via-[#12141B] to-[#09090B]" />
                )}
              </div>
            );
          })}

          {/* Multi-layered cinema scrim melting into near-black canvas */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/55 to-black/25 pointer-events-none" />
          <div className="hidden sm:block absolute inset-0 bg-gradient-to-r from-[#09090B]/88 via-[#09090B]/35 to-transparent pointer-events-none" />

          {/* Bottom-aligned Hero Content */}
          <div className="absolute inset-x-0 bottom-0 p-5 sm:p-8 lg:p-10 flex flex-col gap-2.5 max-w-2xl z-10">
            <div className="flex items-center gap-2 text-xs text-[#C8CBD6]">
              <span>{heroItem.sourceName}</span>
              <span aria-hidden="true">·</span>
              <span>{heroSeasonCount > 0 ? `${heroSeasonCount} ${heroSeasonCount === 1 ? 'Season' : 'Seasons'}` : 'Video'}</span>
              {heroItem.duration && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{heroItem.duration}</span>
                </>
              )}
            </div>

            <h2 className="text-[28px] sm:text-4xl lg:text-5xl font-bold text-white leading-[1.08] tracking-tight text-balance">
              {heroItem.title}
            </h2>

            {heroItem.description && (
              <p className="text-[13px] sm:text-[15px] text-[#D7D9E2] line-clamp-2 leading-relaxed max-w-xl">
                {heroItem.description}
              </p>
            )}

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => onOpenItem(heroItem, undefined, true)}
                className="h-11 sm:h-12 px-6 sm:px-7 rounded-full bg-white text-[#09090B] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-neutral-200 transition-colors cursor-pointer active:scale-95 whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Play</span>
              </button>

              {heroSeasonCount > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenInfo(heroItem)}
                  className="h-11 sm:h-12 px-5 rounded-full bg-white/[0.14] border border-white/[0.16] text-white text-sm font-semibold hover:bg-white/[0.22] transition-colors cursor-pointer active:scale-95 backdrop-blur-md whitespace-nowrap"
                >
                  Episodes
                </button>
              )}

              {onToggleWatchlist && (
                <button
                  type="button"
                  onClick={() => onToggleWatchlist(heroItem)}
                  aria-label={heroInWatchlist ? 'Remove from watchlist' : 'Add to watchlist'}
                  className={`h-11 w-11 sm:h-12 sm:w-12 rounded-full border flex items-center justify-center transition-colors cursor-pointer active:scale-95 backdrop-blur-md shrink-0 ${
                    heroInWatchlist
                      ? 'bg-[#7AB8FF]/25 border-[#7AB8FF]/50 text-[#9DCBFF]'
                      : 'bg-white/[0.12] border-white/[0.14] text-white hover:bg-white/[0.2]'
                  }`}
                >
                  {heroInWatchlist ? (
                    <BookmarkCheck className="w-[18px] h-[18px]" />
                  ) : (
                    <Bookmark className="w-[18px] h-[18px]" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => onOpenInfo(heroItem)}
                aria-label={`Details for ${heroItem.title}`}
                className="h-11 w-11 sm:h-12 sm:w-12 rounded-full bg-white/[0.12] border border-white/[0.14] text-white hover:bg-white/[0.2] flex items-center justify-center transition-colors cursor-pointer active:scale-95 backdrop-blur-md shrink-0"
              >
                <Info className="w-[18px] h-[18px]" />
              </button>
            </div>
          </div>

          {/* Spotlight carousel indicators — top-right on mobile to avoid colliding with action buttons */}
          {featuredPool.length > 1 && (
            <div className="absolute top-4 right-5 sm:top-auto sm:bottom-11 sm:right-8 z-10 flex items-center gap-1.5">
              {featuredPool.map((fp, idx) => {
                const active = idx === safeHeroIndex;
                return (
                  <button
                    key={fp.id}
                    type="button"
                    onClick={() => setHeroIndex(idx)}
                    aria-label={`Feature ${fp.title}`}
                    className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                      active ? 'w-6 bg-white' : 'w-1.5 bg-white/40 hover:bg-white/70'
                    }`}
                  />
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Continue Watching horizontal shelf */}
      {continueWatching.length > 0 && !loading && (
        <section className="space-y-3 pt-1">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] sm:text-lg font-semibold text-[#F5F5F7] tracking-tight">
              Continue watching
            </h2>
            <span className="text-xs text-[#8E909C] tabular-nums">
              {continueWatching.length}
            </span>
          </div>
          <div className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar snap-x snap-mandatory pb-1 -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
            {continueWatching.slice(0, 12).map((entry) => {
              const ratio = entry.duration > 0 ? entry.position / entry.duration : 0;
              const src = resolveMediaSrc(
                entry.item.thumbnail,
                false,
                undefined,
                entry.item.referer
              );
              return (
                <button
                  key={entry.itemId}
                  type="button"
                  onClick={() => onOpenItem(entry.item, entry.position, true)}
                  className="snap-start shrink-0 w-[228px] sm:w-[264px] text-left group cursor-pointer active:scale-[0.98] transition-transform"
                >
                  <div className="relative aspect-[16/9] rounded-2xl overflow-hidden bg-[#131419] border border-white/[0.06]">
                    {src && (
                      <img
                        src={src}
                        alt={entry.item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                    <span className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-150">
                      <span className="w-11 h-11 rounded-full bg-white text-[#09090B] flex items-center justify-center shadow-xl">
                        <Play className="w-4 h-4 ml-0.5 fill-current" />
                      </span>
                    </span>
                    <span className="absolute bottom-2.5 left-3 text-[11px] font-medium text-white/95 tabular-nums">
                      {formatDuration(entry.position)} / {formatDuration(entry.duration)}
                    </span>
                    <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/20">
                      <div
                        className="h-full bg-[#7AB8FF]"
                        style={{ width: `${Math.min(100, Math.max(4, ratio * 100))}%` }}
                      />
                    </div>
                  </div>
                  <div className="text-[13px] font-medium text-[#F5F5F7] mt-2 line-clamp-1 px-0.5">
                    {entry.item.title}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Clean Streaming Poster Grid (videos only) */}
      {videoItems.length > 0 && !loading && (
        <section className="space-y-3 pt-1">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] sm:text-lg font-semibold text-[#F5F5F7] tracking-tight">
              Movies &amp; series
            </h2>
            <span className="text-xs text-[#8E909C] tabular-nums">
              {videoItems.length} {videoItems.length === 1 ? 'title' : 'titles'}
              {selectedSource && !selectedSource.isStarter && fetchedAt
                ? ` · Updated ${formatRelativeTime(fetchedAt)}`
                : ''}
            </span>
          </div>
          <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
            {videoItems.map((item) => {
              const prog = progressMap[item.id];
              const ratio = prog && prog.duration > 0 ? prog.position / prog.duration : undefined;
              return (
                <MediaCard
                  key={item.id}
                  item={item}
                  variant="poster"
                  density={settings.cardDensity}
                  progressRatio={ratio}
                  onOpen={(selected) => onOpenItem(selected)}
                  onOpenInfo={onOpenInfo}
                />
              );
            })}
          </div>
        </section>
      )}

      {/* Infinite Scroll Pagination */}
      {nextPageUrl && (
        <div ref={sentinelRef} className="pt-2 pb-1 flex justify-center">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="h-11 px-6 rounded-full bg-[#131419] border border-white/[0.1] text-sm font-medium text-[#F5F5F7] hover:bg-[#1C1D24] flex items-center gap-2 cursor-pointer disabled:opacity-60 transition-colors active:scale-95"
          >
            {loadingMore ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-[#7AB8FF]" />
                <span>Loading more...</span>
              </>
            ) : (
              <span>Load more</span>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
