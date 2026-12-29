import { useMemo, useState } from 'react';
import { Info, Loader2, Search, X } from 'lucide-react';
import type { MediaItem, MediaSource, SearchTemplate, VegaSettings, WatchProgress } from '../types';
import { MediaCard } from './MediaCard';
import { SourceAvatar } from './SourceAvatar';

interface SearchViewProps {
  sources: MediaSource[];
  selectedSource: MediaSource | null;
  loadedItems: MediaItem[];
  searchTemplate: SearchTemplate | null;
  settings: VegaSettings;
  progressMap: Record<string, WatchProgress>;
  onSelectSource: (sourceId: string) => void;
  onOpenItem: (item: MediaItem) => void;
  onOpenInfo: (item: MediaItem) => void;
}

export function SearchView({
  sources,
  selectedSource,
  loadedItems,
  searchTemplate,
  settings,
  progressMap,
  onSelectSource,
  onOpenItem,
  onOpenInfo,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [remoteResults, setRemoteResults] = useState<MediaItem[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const hasSiteSearch = Boolean(searchTemplate?.urlTemplate && !selectedSource?.isStarter);

  const localMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return loadedItems;
    return loadedItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.description?.toLowerCase().includes(q) ?? false)
    );
  }, [loadedItems, query]);

  const displayedItems = remoteResults !== null && submittedQuery === query.trim() ? remoteResults : localMatches;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || !selectedSource) return;
    setSubmittedQuery(trimmed);

    if (!hasSiteSearch || !searchTemplate) {
      setRemoteResults(null);
      setNotice(
        `${selectedSource.name} does not expose its own search form. Showing matching titles already loaded from this source.`
      );
      return;
    }

    setSearching(true);
    setNotice(null);
    try {
      const res = await fetch('/api/search-site', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceUrl: selectedSource.url,
          query: trimmed,
          searchTemplate,
        }),
      });
      const data = await res.json();
      if (!data.ok || !data.supported) {
        setRemoteResults(null);
        setNotice(
          data.reason ||
            `${selectedSource.name} search is unavailable. Filtering loaded titles instead.`
        );
        return;
      }

      const mapped: MediaItem[] = (data.items ?? []).map((item: Omit<MediaItem, 'sourceId' | 'sourceName' | 'extractedAt'>) => ({
        ...item,
        sourceId: selectedSource.id,
        sourceName: selectedSource.name,
        extractedAt: Date.now(),
      }));
      setRemoteResults(mapped);
      setNotice(`Showing results from ${selectedSource.name} only.`);
    } catch {
      setRemoteResults(null);
      setNotice('Could not reach site search. Filtering loaded titles instead.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <header className="space-y-0.5">
        <h1 className="text-[22px] font-bold tracking-tight text-[#F5F5F7]">Search</h1>
        <p className="text-xs sm:text-sm text-[#8E909C]">
          {selectedSource
            ? `Searching inside ${selectedSource.name} only.`
            : 'Add a source to search its titles and media.'}
        </p>
      </header>

      {/* Source chips */}
      {sources.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
          {sources.map((source) => {
            const active = source.id === selectedSource?.id;
            return (
              <button
                key={source.id}
                type="button"
                onClick={() => {
                  onSelectSource(source.id);
                  setRemoteResults(null);
                  setNotice(null);
                }}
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
      )}

      {/* Search bar */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="relative flex-1">
          <label htmlFor="vega-source-search" className="sr-only">
            Search inside selected source
          </label>
          <Search className="w-4 h-4 text-[#8E909C] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="vega-source-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value.trim()) {
                setRemoteResults(null);
                setNotice(null);
              }
            }}
            placeholder={
              selectedSource
                ? `Search ${selectedSource.name}...`
                : 'Search titles...'
            }
            className="w-full h-11 pl-11 pr-10 rounded-full bg-[#131419] border border-white/[0.1] text-[#F5F5F7] placeholder:text-[#787985] text-[15px] focus:border-[#7AB8FF] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setSubmittedQuery('');
                setRemoteResults(null);
                setNotice(null);
              }}
              aria-label="Clear search"
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#9B9CA6] hover:text-white absolute right-1 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={searching || !selectedSource}
          className="h-11 px-5 rounded-full bg-white text-[#09090B] text-sm font-semibold hover:bg-neutral-200 disabled:opacity-50 shrink-0 cursor-pointer active:scale-95"
        >
          {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Go'}
        </button>
      </form>

      {/* Honest fallback / source-scope notice */}
      {(notice || (!hasSiteSearch && selectedSource)) && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl bg-[#141418] border border-white/[0.08] px-4 py-3 text-xs text-[#C7C8D2] leading-relaxed"
        >
          <Info className="w-4 h-4 text-[#7AB8FF] shrink-0 mt-0.5" />
          <span>
            {notice ||
              `${selectedSource?.name} does not expose a search form. Typing filters the loaded titles only.`}
          </span>
        </div>
      )}

      {/* Results */}
      {searching ? (
        <div className="py-12 flex flex-col items-center gap-2 text-[#9B9CA6] text-sm">
          <Loader2 className="w-5 h-5 animate-spin text-[#7AB8FF]" />
          <span>Searching {selectedSource?.name}...</span>
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="rounded-3xl bg-[#141418] border border-white/[0.08] p-8 text-center space-y-1.5">
          <h2 className="text-base font-semibold text-[#F5F5F7]">No matches found</h2>
          <p className="text-sm text-[#9B9CA6]">
            {query.trim()
              ? `No titles matched "${query.trim()}" inside ${selectedSource?.name ?? 'this source'}.`
              : 'No titles are loaded yet for this source.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="text-xs text-[#9B9CA6] tabular-nums">
            {displayedItems.length} {displayedItems.length === 1 ? 'result' : 'results'}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {displayedItems.map((item) => {
              const prog = progressMap[item.id];
              const ratio = prog && prog.duration > 0 ? prog.position / prog.duration : undefined;
              return (
                <MediaCard
                  key={item.id}
                  item={item}
                  variant="poster"
                  density={settings.cardDensity}
                  progressRatio={ratio}
                  onOpen={onOpenItem}
                  onOpenInfo={onOpenInfo}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
