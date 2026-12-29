import { useEffect, useState } from 'react';
import { ArrowLeft, Film, Globe, Loader2, Play, Search, ShieldAlert, X } from 'lucide-react';
import type { BrowsePreview, BrowseVideoItem, DiscoverResult, MediaItem, MediaSource } from '../types';
import { friendlySourceName, looksLikeUrl, normalizeUrlInput, pickColorSeed, resolveMediaSrc } from '../utils/url';
import { SourceAvatar } from './SourceAvatar';

interface AddSourceModalProps {
  open: boolean;
  onClose: () => void;
  onSaveSource: (source: MediaSource, initialCacheHint?: { siteTitle?: string; siteIcon?: string }) => void;
  onPlayVideo?: (item: MediaItem) => void;
}

export function AddSourceModal({ open, onClose, onSaveSource, onPlayVideo }: AddSourceModalProps) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'input' | 'results' | 'browser'>('input');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<DiscoverResult[]>([]);
  const [preview, setPreview] = useState<BrowsePreview | null>(null);
  const [customTitle, setCustomTitle] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setMode('input');
      setBusy(false);
      setError(null);
      setResults([]);
      setPreview(null);
      setCustomTitle('');
    }
  }, [open]);

  if (!open) return null;

  const commitSource = (url: string, title?: string, iconUrl?: string) => {
    const cleanName = (title || friendlySourceName(url)).trim() || 'Saved Source';
    const newSource: MediaSource = {
      id: `src-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName.slice(0, 48),
      url,
      iconUrl,
      colorSeed: pickColorSeed(cleanName),
      addedAt: Date.now(),
    };
    onSaveSource(newSource, { siteTitle: cleanName, siteIcon: iconUrl });
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      setError('Enter a site name or paste a web link.');
      return;
    }

    setError(null);

    if (looksLikeUrl(trimmed)) {
      const normalized = normalizeUrlInput(trimmed);
      if (!normalized) {
        setError('That link does not appear valid. Try pasting a full web address.');
        return;
      }
      if (/\.(mp4|webm|m4v|mov|mkv|ogv|m3u8)(\?|#|$)/i.test(normalized)) {
        commitSource(normalized, friendlySourceName(normalized));
        return;
      }
      setBusy(true);
      try {
        const res = await fetch(`/api/browse?url=${encodeURIComponent(normalized)}`);
        const data = await res.json();
        if (!data.ok || !data.preview) {
          commitSource(normalized, friendlySourceName(normalized));
          return;
        }
        if (data.preview.blocked) {
          setError(data.preview.reason || 'This site cannot be loaded by Vega.');
          return;
        }
        commitSource(data.preview.url, data.preview.title, data.preview.iconUrl);
      } catch {
        commitSource(normalized, friendlySourceName(normalized));
      } finally {
        setBusy(false);
      }
      return;
    }

    // Search by name inside the in-app browser
    setBusy(true);
    setMode('results');
    try {
      const res = await fetch(`/api/discover?q=${encodeURIComponent(trimmed)}`);
      const data = await res.json();
      if (!data.ok) {
        setResults([]);
        setError(data.reason || 'Search could not finish. Try pasting a direct link.');
      } else {
        setResults(data.results || []);
        if (!data.results?.length) {
          setError('No sites matched that search. Try different words or paste a link directly.');
        }
      }
    } catch {
      setResults([]);
      setError('Could not search right now. Check your connection or paste a link directly.');
    } finally {
      setBusy(false);
    }
  };

  const openInAppBrowser = async (item: DiscoverResult) => {
    setError(null);
    setBusy(true);
    setMode('browser');
    setPreview({
      title: item.title,
      url: item.url,
      description: item.snippet,
      photoCount: 0,
      videoCount: 0,
      sampleThumbnails: [],
    });
    setCustomTitle(friendlySourceName(item.title));

    try {
      const res = await fetch(`/api/browse?url=${encodeURIComponent(item.url)}`);
      const data = await res.json();
      if (data.ok && data.preview) {
        setPreview(data.preview);
        setCustomTitle(data.preview.title || friendlySourceName(item.title));
      } else {
        setError(data.reason || 'Preview could not load. You can still go back and pick another site.');
      }
    } catch {
      setError('Could not load site preview. Check your internet connection.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-source-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[90dvh] flex flex-col rounded-t-[28px] sm:rounded-[28px] bg-[#131419] border border-white/[0.1] shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-white/25" />
        </div>
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2 min-w-0">
            {mode !== 'input' && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode(mode === 'browser' ? 'results' : 'input');
                }}
                aria-label="Go back"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[#9B9CA6] hover:text-white hover:bg-white/[0.08] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 id="add-source-title" className="text-[17px] font-semibold text-[#F5F5F7] truncate">
              {mode === 'browser'
                ? 'In-app browser'
                : mode === 'results'
                  ? 'Find a site'
                  : 'Add source'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add source"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#9B9CA6] hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {mode === 'input' && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="vega-source-input" className="sr-only">
                  Search or paste a link
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-[#9B9CA6] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="vega-source-input"
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Search or paste a link"
                    autoFocus
                    className="w-full h-12 pl-11 pr-4 rounded-2xl bg-[#0E0E12] border border-white/[0.1] text-[#F5F5F7] placeholder:text-[#787985] text-[15px] focus:border-[#7AB8FF] focus:outline-none"
                  />
                </div>
                <p className="mt-2.5 text-xs text-[#9B9CA6] leading-relaxed">
                  Paste a direct MP4, WebM, or HLS link, an Internet Archive page, or type a site name to browse.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl bg-red-500/10 border border-red-500/25 px-3.5 py-3 text-xs text-red-200 leading-relaxed"
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-12 rounded-2xl bg-white text-[#0A0A0C] font-semibold text-sm flex items-center justify-center gap-2 hover:bg-neutral-200 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{looksLikeUrl(query) ? 'Checking site...' : 'Searching...'}</span>
                  </>
                ) : (
                  <span>Save</span>
                )}
              </button>
            </form>
          )}

          {mode === 'results' && (
            <div className="space-y-3">
              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <label htmlFor="vega-search-again" className="sr-only">
                  Search sites
                </label>
                <input
                  id="vega-search-again"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search or paste a link"
                  className="flex-1 h-11 px-4 rounded-2xl bg-[#0E0E12] border border-white/[0.1] text-[#F5F5F7] placeholder:text-[#787985] text-sm focus:border-[#7AB8FF] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="h-11 px-4 rounded-2xl bg-white text-[#0A0A0C] text-sm font-semibold hover:bg-neutral-200 shrink-0 cursor-pointer"
                >
                  Go
                </button>
              </form>

              {busy && (
                <div className="py-10 flex flex-col items-center gap-2 text-[#9B9CA6] text-sm">
                  <Loader2 className="w-5 h-5 animate-spin text-[#7AB8FF]" />
                  <span>Searching sites...</span>
                </div>
              )}

              {!busy && error && (
                <div className="rounded-2xl bg-white/[0.04] border border-white/[0.08] p-4 text-sm text-[#C7C8D2]">
                  {error}
                </div>
              )}

              {!busy && results.length > 0 && (
                <div className="space-y-2">
                  {results.map((item) => (
                    <button
                      key={item.url}
                      type="button"
                      onClick={() => openInAppBrowser(item)}
                      className="w-full text-left rounded-2xl bg-[#0E0E12] hover:bg-[#191920] border border-white/[0.07] p-3.5 transition-colors cursor-pointer space-y-1"
                    >
                      <div className="text-sm font-medium text-[#F5F5F7] line-clamp-1">
                        {item.title}
                      </div>
                      <div className="text-xs text-[#7AB8FF] truncate">{item.url}</div>
                      {item.snippet && (
                        <p className="text-xs text-[#9B9CA6] line-clamp-2 leading-relaxed">
                          {item.snippet}
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {mode === 'browser' && preview && (
            <div className="space-y-4">
              {/* Address bar (ONLY place site URL is shown in the app) */}
              <div className="flex items-center gap-2 rounded-2xl bg-[#0E0E12] border border-white/[0.1] px-3 py-2.5 text-xs text-[#C7C8D2]">
                <Globe className="w-4 h-4 text-[#7AB8FF] shrink-0" />
                <span className="truncate font-mono">{preview.url}</span>
              </div>

              {busy ? (
                <div className="py-10 flex flex-col items-center gap-2 text-[#9B9CA6] text-sm">
                  <Loader2 className="w-5 h-5 animate-spin text-[#7AB8FF]" />
                  <span>Loading site preview...</span>
                </div>
              ) : preview.blocked ? (
                <div className="rounded-2xl bg-red-500/10 border border-red-500/25 p-4 text-sm text-red-200 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                  <span>{preview.reason || 'This site cannot be loaded by Vega.'}</span>
                </div>
              ) : (
                <div className="rounded-2xl bg-[#0E0E12] border border-white/[0.08] p-4 space-y-4">
                  <div className="flex items-center gap-3">
                    <SourceAvatar
                      name={customTitle || preview.title}
                      iconUrl={preview.iconUrl}
                      colorSeed={pickColorSeed(preview.title)}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1">
                      <label htmlFor="vega-source-custom-title" className="sr-only">
                        Source name
                      </label>
                      <input
                        id="vega-source-custom-title"
                        type="text"
                        value={customTitle}
                        onChange={(e) => setCustomTitle(e.target.value)}
                        className="w-full bg-transparent text-[#F5F5F7] font-semibold text-[15px] border-b border-transparent focus:border-[#7AB8FF] focus:outline-none pb-0.5"
                      />
                      <div className="text-xs text-[#9B9CA6] mt-1 tabular-nums">
                        {preview.videoCount} {preview.videoCount === 1 ? 'video' : 'videos'} found
                      </div>
                    </div>
                  </div>

                  {preview.description && (
                    <p className="text-xs text-[#B2B4BF] leading-relaxed line-clamp-2">
                      {preview.description}
                    </p>
                  )}

                  {Array.isArray(preview.videos) && preview.videos.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      {preview.videos.map((vid: BrowseVideoItem) => (
                        <button
                          key={vid.id}
                          type="button"
                          onClick={() => {
                            if (!onPlayVideo) return;
                            const mediaItem: MediaItem = {
                              id: vid.id,
                              sourceId: `browse-${preview.url}`,
                              sourceName: customTitle || preview.title || friendlySourceName(preview.url),
                              kind: 'video',
                              title: vid.title,
                              thumbnail: vid.thumbnail,
                              mediaUrl: vid.mediaUrl,
                              embedUrl: vid.embedUrl,
                              pageUrl: vid.pageUrl,
                              duration: vid.duration,
                              isHls: vid.isHls,
                              downloadable: vid.downloadable,
                              needsResolve: vid.needsResolve,
                              extractedAt: Date.now(),
                            };
                            onClose();
                            onPlayVideo(mediaItem);
                          }}
                          className="group text-left rounded-xl overflow-hidden bg-[#14151B] border border-white/[0.08] hover:border-[#3DDC97]/60 transition-colors cursor-pointer"
                        >
                          <div className="relative aspect-video bg-[#1A1C24] overflow-hidden">
                            {vid.thumbnail ? (
                              <img
                                src={resolveMediaSrc(vid.thumbnail)}
                                alt={vid.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#5F6670]">
                                <Film className="w-5 h-5" />
                              </div>
                            )}
                            <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity">
                              <span className="w-8 h-8 rounded-full bg-[#3DDC97] text-[#08110C] flex items-center justify-center">
                                <Play className="w-4 h-4 ml-0.5 fill-current" />
                              </span>
                            </span>
                            {vid.duration && (
                              <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-white tabular-nums">
                                {vid.duration}
                              </span>
                            )}
                          </div>
                          <div className="p-2">
                            <p className="text-xs font-medium text-[#F5F5F7] line-clamp-2 leading-snug">
                              {vid.title}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] px-3 py-4 text-center text-xs text-[#9B9CA6]">
                      No playable videos were detected on this page.
                    </div>
                  )}

                  {error && (
                    <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                      {error}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => commitSource(preview.url, customTitle || preview.title, preview.iconUrl)}
                    className="w-full h-12 rounded-2xl bg-white text-[#0A0A0C] font-semibold text-sm hover:bg-neutral-200 transition-colors cursor-pointer"
                  >
                    Save this site
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
