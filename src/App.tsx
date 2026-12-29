import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CachedFeed,
  DownloadEntry,
  EpisodeItem,
  ExtractResponse,
  MediaItem,
  MediaSource,
  NavTab,
  VegaSettings,
  WatchProgress,
} from './types';
import { STARTER_ITEMS, STARTER_SOURCE, STARTER_SOURCE_ID } from './data/starterSource';
import {
  clearAllVegaData,
  clearCachedFeeds,
  DEFAULT_SETTINGS,
  loadDownloads,
  loadFeedCache,
  loadSelectedSourceId,
  loadSettings,
  loadSources,
  loadWatchlist,
  loadWatchProgress,
  saveDownloads,
  saveFeedCache,
  saveSelectedSourceId,
  saveSettings,
  saveSources,
  saveWatchlist,
  saveWatchProgress,
} from './utils/storage';
import { resolveMediaSrc, sanitizeDownloadFilename } from './utils/url';
import { isLikelySeriesItem } from './utils/seasons';
import { clearServerCache } from './utils/streamCache';
import { BottomNav } from './components/BottomNav';
import { HomeView } from './components/HomeView';
import { SearchView } from './components/SearchView';
import { LibraryView } from './components/LibraryView';
import { DownloadsView } from './components/DownloadsView';
import { SettingsView } from './components/SettingsView';
import { AddSourceModal } from './components/AddSourceModal';
import { InfoModal } from './components/InfoModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { PhotoViewerModal } from './components/PhotoViewerModal';

function buildStarterFeed(): CachedFeed {
  return {
    items: STARTER_ITEMS,
    nextPageUrl: null,
    searchTemplate: null,
    fetchedAt: Date.now(),
    siteTitle: STARTER_SOURCE.name,
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [sources, setSources] = useState<MediaSource[]>(() => {
    const saved = loadSources();
    return saved && saved.length > 0 ? saved : [STARTER_SOURCE];
  });
  const [selectedSourceId, setSelectedSourceId] = useState<string>(() => {
    const savedId = loadSelectedSourceId();
    const savedSources = loadSources();
    const list = savedSources && savedSources.length > 0 ? savedSources : [STARTER_SOURCE];
    if (savedId && list.some((s) => s.id === savedId)) return savedId;
    return list[0]?.id ?? '';
  });
  const [feedCache, setFeedCache] = useState<Record<string, CachedFeed>>(() => {
    const cached = loadFeedCache();
    return {
      ...cached,
      [STARTER_SOURCE_ID]: buildStarterFeed(),
    };
  });
  const [watchlist, setWatchlist] = useState<MediaItem[]>(() => loadWatchlist());
  const [progressMap, setProgressMap] = useState<Record<string, WatchProgress>>(() =>
    loadWatchProgress()
  );
  const [downloads, setDownloads] = useState<DownloadEntry[]>(() => loadDownloads());
  const [settings, setSettings] = useState<VegaSettings>(() => loadSettings());
  const [localFiles, setLocalFiles] = useState<MediaItem[]>([]);

  const [loadingSource, setLoadingSource] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  // Overlays & modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [infoItem, setInfoItem] = useState<MediaItem | null>(null);
  const [playingVideo, setPlayingVideo] = useState<{
    item: MediaItem;
    startTime: number;
    episodeQueue?: { parent: MediaItem; episodes: EpisodeItem[]; index: number };
  } | null>(null);
  const [photoViewer, setPhotoViewer] = useState<{ photos: MediaItem[]; index: number } | null>(
    null
  );
  const [toast, setToast] = useState<string | null>(null);

  // Download buffers and abort controllers (in memory only)
  const downloadChunksRef = useRef<Map<string, Uint8Array[]>>(new Map());
  const downloadBlobsRef = useRef<Map<string, Blob>>(new Map());
  const downloadControllersRef = useRef<Map<string, AbortController>>(new Map());

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2600);
  }, []);

  // Persist state locally
  useEffect(() => saveSources(sources), [sources]);
  useEffect(() => {
    if (selectedSourceId) saveSelectedSourceId(selectedSourceId);
  }, [selectedSourceId]);
  useEffect(() => saveFeedCache(feedCache), [feedCache]);
  useEffect(() => saveWatchlist(watchlist), [watchlist]);
  useEffect(() => saveWatchProgress(progressMap), [progressMap]);
  useEffect(() => saveDownloads(downloads), [downloads]);
  useEffect(() => saveSettings(settings), [settings]);

  // Network connectivity detection
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Cleanup local object URLs on unmount
  useEffect(() => {
    return () => {
      localFiles.forEach((item) => {
        if (item.mediaUrl.startsWith('blob:')) URL.revokeObjectURL(item.mediaUrl);
      });
    };
  }, []);

  // Hardware/browser Back button support for overlays
  useEffect(() => {
    const onPopState = () => {
      if (playingVideo) {
        setPlayingVideo(null);
      } else if (photoViewer) {
        setPhotoViewer(null);
      } else if (infoItem) {
        setInfoItem(null);
      } else if (addModalOpen) {
        setAddModalOpen(false);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [playingVideo, photoViewer, infoItem, addModalOpen]);

  const pushOverlayHistory = () => {
    try {
      window.history.pushState({ vegaOverlay: true }, '');
    } catch {
      // ignore
    }
  };

  const selectedSource = useMemo(
    () => sources.find((s) => s.id === selectedSourceId) ?? sources[0] ?? null,
    [sources, selectedSourceId]
  );

  const activeFeed = selectedSource ? feedCache[selectedSource.id] : undefined;
  const activeItems = useMemo(() => activeFeed?.items ?? [], [activeFeed]);
  const watchlistIds = useMemo(() => new Set(watchlist.map((i) => i.id)), [watchlist]);

  const continueWatching = useMemo(() => {
    return Object.values(progressMap)
      .filter((p) => p.position > 0.5 && (p.duration === 0 || p.position < p.duration - 0.5))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [progressMap]);

  const feedCacheRef = useRef(feedCache);
  feedCacheRef.current = feedCache;
  const playingVideoRef = useRef(playingVideo);
  playingVideoRef.current = playingVideo;

  const AUTO_REFRESH_STALE_MS = 3 * 60 * 1000;
  const AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

  // Fetch & extract a source page (supports silent background update checks)
  const fetchSourceFeed = useCallback(
    async (source: MediaSource, pageUrl?: string, append = false, silent = false) => {
      if (source.isStarter) {
        setFeedCache((prev) => ({ ...prev, [source.id]: buildStarterFeed() }));
        setSourceError(null);
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!silent) {
          setSourceError(
            feedCacheRef.current[source.id]?.items.length
              ? null
              : 'No internet connection. Connect to load this source.'
          );
        }
        return;
      }

      if (!silent) {
        if (append) setLoadingMore(true);
        else setLoadingSource(true);
        setSourceError(null);
      }

      try {
        const res = await fetch('/api/extract', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: pageUrl ?? source.url }),
        });
        const data = (await res.json()) as ExtractResponse;
        if (!data.ok) {
          if (!silent) {
            if (!append) {
              setSourceError(
                data.reason || 'Could not extract photos or videos from this source.'
              );
            } else {
              showToast(data.reason || 'Could not load the next page.');
            }
          }
          return;
        }

        const mapped: MediaItem[] = data.items.map((item) => ({
          ...item,
          year: data.year,
          sourceId: source.id,
          sourceName: source.name,
          extractedAt: Date.now(),
        }));

        const prevItems = feedCacheRef.current[source.id]?.items ?? [];
        const prevKeys = new Set(prevItems.map((i) => i.pageUrl || i.mediaUrl));
        const newVideoCount = mapped.filter(
          (m) => m.kind === 'video' && !prevKeys.has(m.pageUrl || m.mediaUrl)
        ).length;

        setFeedCache((prev) => {
          const existing = append ? prev[source.id]?.items ?? [] : [];
          const seen = new Set(existing.map((i) => i.mediaUrl));
          const merged = append ? [...existing, ...mapped.filter((m) => !seen.has(m.mediaUrl))] : mapped;
          return {
            ...prev,
            [source.id]: {
              items: merged,
              nextPageUrl: data.nextPageUrl,
              searchTemplate: data.searchTemplate ?? prev[source.id]?.searchTemplate ?? null,
              fetchedAt: Date.now(),
              siteTitle: data.siteTitle,
              siteIcon: data.siteIcon,
              emptyReason: data.emptyReason,
            },
          };
        });

        // Notify only when updated videos actually arrive (or user manually tapped Refresh)
        if (!append && prevItems.length > 0) {
          if (newVideoCount > 0) {
            showToast(
              `Updated: ${newVideoCount} new ${newVideoCount === 1 ? 'video' : 'videos'}`
            );
          } else if (!silent) {
            showToast('Up to date');
          }
        }

        // Update source icon/search template silently without changing user's custom name
        setSources((prev) =>
          prev.map((s) =>
            s.id === source.id
              ? {
                  ...s,
                  iconUrl: s.iconUrl || data.siteIcon,
                  searchTemplate: data.searchTemplate ?? s.searchTemplate ?? null,
                  lastFetchedAt: Date.now(),
                }
              : s
          )
        );
      } catch {
        if (!silent && !append) {
          setSourceError(
            'Could not reach this source. Check your internet connection and tap Retry.'
          );
        }
      } finally {
        if (!silent) {
          setLoadingSource(false);
          setLoadingMore(false);
        }
      }
    },
    [showToast]
  );

  // Load selected source on switch, and silently refresh in background if stale
  useEffect(() => {
    if (!selectedSource || selectedSource.isStarter) {
      setSourceError(null);
      return;
    }
    const cached = feedCacheRef.current[selectedSource.id];
    if (!cached) {
      fetchSourceFeed(selectedSource);
    } else {
      setSourceError(null);
      if (Date.now() - cached.fetchedAt > AUTO_REFRESH_STALE_MS) {
        fetchSourceFeed(selectedSource, undefined, false, true);
      }
    }
  }, [selectedSource?.id]);

  // Keep saved websites up-to-date automatically on tab return and periodic polling
  useEffect(() => {
    if (!selectedSource || selectedSource.isStarter) return;
    const maybeSync = () => {
      if (document.visibilityState !== 'visible' || playingVideoRef.current) return;
      const cached = feedCacheRef.current[selectedSource.id];
      if (!cached || Date.now() - cached.fetchedAt > AUTO_REFRESH_STALE_MS) {
        fetchSourceFeed(selectedSource, undefined, false, true);
      }
    };
    const intervalId = window.setInterval(maybeSync, AUTO_REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', maybeSync);
    window.addEventListener('focus', maybeSync);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', maybeSync);
      window.removeEventListener('focus', maybeSync);
    };
  }, [selectedSource, fetchSourceFeed]);

  // Handlers
  const handleSaveSource = (source: MediaSource) => {
    setSources((prev) => [...prev, source]);
    setSelectedSourceId(source.id);
    setActiveTab('home');
    fetchSourceFeed(source);
    showToast(`Added ${source.name}`);
  };

  const handleRenameSource = (id: string, name: string) => {
    setSources((prev) => prev.map((s) => (s.id === id ? { ...s, name } : s)));
    setFeedCache((prev) => {
      const feed = prev[id];
      if (!feed) return prev;
      return {
        ...prev,
        [id]: {
          ...feed,
          items: feed.items.map((item) => ({ ...item, sourceName: name })),
        },
      };
    });
  };

  const handleDeleteSource = (id: string) => {
    setSources((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (selectedSourceId === id) {
        setSelectedSourceId(next[0]?.id ?? '');
      }
      return next;
    });
    setFeedCache((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  };

  const handleOpenItem = (item: MediaItem, startTime?: number, forcePlay = false) => {
    pushOverlayHistory();
    if (item.kind === 'video') {
      // Open native Series/Details page first when tapping a series card (unless Play was explicitly pressed)
      if (!forcePlay && startTime === undefined && isLikelySeriesItem(item)) {
        setInfoItem(item);
        return;
      }
      const savedPos = startTime ?? progressMap[item.id]?.position ?? 0;
      const dur = progressMap[item.id]?.duration ?? item.durationSeconds ?? 0;
      const resumeAt = dur > 0 && savedPos >= dur - 0.5 ? 0 : savedPos;
      setPlayingVideo({ item, startTime: resumeAt });
    } else {
      const photoPool =
        item.isLocalFile
          ? localFiles.filter((f) => f.kind === 'photo')
          : activeItems.filter((i) => i.kind === 'photo');
      const idx = photoPool.findIndex((p) => p.id === item.id);
      if (idx >= 0) {
        setPhotoViewer({ photos: photoPool, index: idx });
      } else {
        setPhotoViewer({ photos: [item], index: 0 });
      }
    }
  };

  const handlePlayEpisode = (
    episode: EpisodeItem,
    parent: MediaItem,
    queue?: EpisodeItem[]
  ) => {
    const epNum = episode.episodeNumber ?? episode.number;
    const epItem: MediaItem = {
      ...parent,
      id: episode.id,
      title: episode.seasonLabel
        ? `${episode.seasonLabel} · ${epNum ? `Ep ${epNum}: ` : ''}${episode.title}`
        : episode.title,
      thumbnail: episode.thumbnail || parent.thumbnail,
      mediaUrl: episode.mediaUrl || episode.embedUrl || episode.pageUrl || parent.mediaUrl,
      embedUrl: episode.embedUrl,
      pageUrl: episode.pageUrl,
      duration: episode.duration,
      downloadable: Boolean(
        episode.mediaUrl &&
          !episode.embedUrl &&
          /\.(mp4|webm)(\?|#|$)/i.test(episode.mediaUrl)
      ),
      isHls: Boolean(episode.mediaUrl && /\.m3u8(\?|#|$)/i.test(episode.mediaUrl)),
      needsResolve: !episode.mediaUrl && !episode.embedUrl,
      audioTracks: episode.audioTracks ?? parent.audioTracks,
      episodes: undefined,
      seasons: undefined,
    };
    const resolvedQueue = queue?.length
      ? queue
      : parent.seasons?.length
        ? parent.seasons.flatMap((s) => s.episodes)
        : parent.episodes ?? [];
    const idx = resolvedQueue.findIndex((e) => e.id === episode.id);
    pushOverlayHistory();
    setPlayingVideo({
      item: epItem,
      startTime: 0,
      episodeQueue:
        idx >= 0 ? { parent, episodes: resolvedQueue, index: idx } : undefined,
    });
  };

  const handleToggleWatchlist = (item: MediaItem) => {
    setWatchlist((prev) => {
      const exists = prev.some((x) => x.id === item.id);
      if (exists) {
        showToast('Removed from watchlist');
        return prev.filter((x) => x.id !== item.id);
      }
      showToast('Saved to watchlist');
      return [item, ...prev];
    });
  };

  const handleSaveProgress = useCallback((item: MediaItem, position: number, duration: number) => {
    setProgressMap((prev) => ({
      ...prev,
      [item.id]: {
        itemId: item.id,
        sourceId: item.sourceId,
        position,
        duration,
        updatedAt: Date.now(),
        item,
      },
    }));
  }, []);

  const handleRemoveProgress = (itemId: string) => {
    setProgressMap((prev) => {
      const copy = { ...prev };
      delete copy[itemId];
      return copy;
    });
  };

  // Real streaming downloads with HTTP Range Pause / Resume support
  const runDownload = useCallback(
    async (entry: DownloadEntry, resumeFrom = 0) => {
      const controller = new AbortController();
      downloadControllersRef.current.set(entry.id, controller);

      setDownloads((prev) =>
        prev.map((d) =>
          d.id === entry.id ? { ...d, status: 'downloading', error: undefined, updatedAt: Date.now() } : d
        )
      );

      const url = resolveMediaSrc(entry.url, true, entry.filename, entry.referer);
      const headers: Record<string, string> = {};
      if (resumeFrom > 0) {
        headers.Range = `bytes=${resumeFrom}-`;
      }

      try {
        const res = await fetch(url, { headers, signal: controller.signal });
        if (!res.ok && res.status !== 206) {
          throw new Error('This file is no longer openly downloadable.');
        }
        const respType = (res.headers.get('content-type') || '').toLowerCase();
        if (respType.includes('text/html')) {
          throw new Error('This link returned a web page instead of a downloadable video file.');
        }

        const isPartial = res.status === 206;
        if (!isPartial) {
          downloadChunksRef.current.set(entry.id, []);
          resumeFrom = 0;
        }

        const contentLengthHeader = res.headers.get('content-length');
        const contentRangeHeader = res.headers.get('content-range');
        let totalBytes = 0;
        if (contentRangeHeader) {
          const match = contentRangeHeader.match(/\/(\d+)$/);
          if (match) totalBytes = Number(match[1]);
        } else if (contentLengthHeader) {
          totalBytes = resumeFrom + Number(contentLengthHeader);
        }

        const chunks = downloadChunksRef.current.get(entry.id) ?? [];
        downloadChunksRef.current.set(entry.id, chunks);
        let received = resumeFrom;

        if (!res.body) {
          throw new Error('Empty response body.');
        }

        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.byteLength;
          const snapshotReceived = received;
          const snapshotTotal = totalBytes || snapshotReceived;
          setDownloads((prev) =>
            prev.map((d) =>
              d.id === entry.id
                ? {
                    ...d,
                    receivedBytes: snapshotReceived,
                    totalBytes: snapshotTotal,
                    updatedAt: Date.now(),
                  }
                : d
            )
          );
        }

        const mime = (res.headers.get('content-type') || entry.mimeType || 'application/octet-stream').split(';')[0];
        const blobParts: BlobPart[] = chunks.map((chunk) => new Uint8Array(chunk));
        const blob = new Blob(blobParts, { type: mime });
        downloadBlobsRef.current.set(entry.id, blob);

        setDownloads((prev) =>
          prev.map((d) =>
            d.id === entry.id
              ? {
                  ...d,
                  status: 'completed',
                  receivedBytes: blob.size,
                  totalBytes: blob.size,
                  mimeType: mime,
                  updatedAt: Date.now(),
                }
              : d
          )
        );
        showToast(`Saved ${entry.title}`);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          setDownloads((prev) =>
            prev.map((d) => (d.id === entry.id ? { ...d, status: 'paused', updatedAt: Date.now() } : d))
          );
        } else {
          setDownloads((prev) =>
            prev.map((d) =>
              d.id === entry.id
                ? {
                    ...d,
                    status: 'error',
                    error: (err as Error)?.message || 'Download failed.',
                    updatedAt: Date.now(),
                  }
                : d
            )
          );
        }
      } finally {
        downloadControllersRef.current.delete(entry.id);
      }
    },
    [showToast]
  );

  const triggerDirectDownload = (url: string, filename: string, referer?: string) => {
    const href = resolveMediaSrc(url, true, filename, referer);
    if (!href) return;
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const verifyDownloadInBackground = (entry: DownloadEntry) => {
    const isHls = /\.m3u8(\?|#|$)/i.test(entry.url);
    if (!/^https?:\/\//i.test(entry.url)) return;
    const checkUrl = resolveMediaSrc(entry.url, true, entry.filename, entry.referer);
    if (!checkUrl) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    fetch(checkUrl, {
      method: 'GET',
      headers: isHls ? undefined : { Range: 'bytes=0-0' },
      signal: controller.signal,
    })
      .then(async (res) => {
        window.clearTimeout(timer);
        if (!res.ok && res.status !== 206) {
          const msg = (await res.text().catch(() => '')).trim() || `Download failed (${res.status}).`;
          setDownloads((prev) =>
            prev.map((d) =>
              d.id === entry.id
                ? { ...d, status: 'error', error: msg.slice(0, 140), updatedAt: Date.now() }
                : d
            )
          );
          showToast(msg.slice(0, 90));
          return;
        }
        if (isHls) {
          controller.abort();
          return;
        }
        const rangeHeader = res.headers.get('content-range');
        const lenHeader = res.headers.get('content-length');
        let totalBytes = 0;
        if (rangeHeader) {
          const m = rangeHeader.match(/\/(\d+)$/);
          if (m) totalBytes = Number(m[1]);
        } else if (lenHeader && Number(lenHeader) > 1) {
          totalBytes = Number(lenHeader);
        }
        controller.abort();
        if (totalBytes > 0) {
          setDownloads((prev) =>
            prev.map((d) =>
              d.id === entry.id
                ? { ...d, status: 'completed', totalBytes, receivedBytes: totalBytes, updatedAt: Date.now() }
                : d
            )
          );
        }
      })
      .catch(() => {
        window.clearTimeout(timer);
      });
  };

  const handleStartDownload = (item: MediaItem) => {
    const isHls = Boolean(item.isHls || /\.m3u8(\?|#|$)/i.test(item.mediaUrl));
    if (item.embedUrl && !isHls) {
      showToast('Embedded players cannot be downloaded directly.');
      return;
    }
    if (!item.downloadable && !isHls) {
      showToast('This stream cannot be downloaded directly.');
      return;
    }
    const filename = sanitizeDownloadFilename(item.title, item.mediaUrl, item.kind);
    const existing = downloads.find((d) => d.itemId === item.id);
    if (existing) {
      if (existing.status === 'completed') {
        triggerDirectDownload(existing.url, existing.filename, existing.referer);
        showToast(`Downloading ${existing.title}`);
        return;
      }
      if (existing.status === 'paused' || existing.status === 'error') {
        triggerDirectDownload(existing.url, existing.filename, existing.referer);
        setDownloads((prev) =>
          prev.map((d) =>
            d.id === existing.id ? { ...d, status: 'completed', error: undefined, updatedAt: Date.now() } : d
          )
        );
        verifyDownloadInBackground(existing);
        showToast(`Downloading ${existing.title}`);
      }
      return;
    }
    const entry: DownloadEntry = {
      id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      itemId: item.id,
      title: item.title,
      kind: item.kind,
      thumbnail: item.thumbnail,
      sourceName: item.sourceName,
      url: item.mediaUrl,
      referer: item.referer,
      filename,
      mimeType: isHls ? 'video/mp2t' : item.mimeType,
      status: 'completed',
      receivedBytes: 0,
      totalBytes: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    // Fire native browser download synchronously inside the tap gesture so mobile/iframe browsers never block it
    triggerDirectDownload(entry.url, entry.filename, entry.referer);
    setDownloads((prev) => [entry, ...prev]);
    verifyDownloadInBackground(entry);
    showToast(`Downloading ${item.title}`);
  };

  const handlePauseDownload = (id: string) => {
    const controller = downloadControllersRef.current.get(id);
    if (controller) controller.abort();
  };

  const handleResumeDownload = (id: string) => {
    const entry = downloads.find((d) => d.id === id);
    if (!entry) return;
    const isHls = /\.m3u8(\?|#|$)/i.test(entry.url);
    if (isHls || entry.status === 'error') {
      triggerDirectDownload(entry.url, entry.filename, entry.referer);
      setDownloads((prev) =>
        prev.map((d) =>
          d.id === entry.id ? { ...d, status: 'completed', error: undefined, updatedAt: Date.now() } : d
        )
      );
      verifyDownloadInBackground(entry);
      showToast(`Downloading ${entry.title}`);
      return;
    }
    runDownload(entry, entry.receivedBytes);
  };

  const handleSaveDownloadToDevice = (id: string) => {
    const entry = downloads.find((d) => d.id === id);
    const blob = downloadBlobsRef.current.get(id);
    if (!entry || !blob) return;
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = entry.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
  };

  const handleDeleteDownload = (id: string) => {
    handlePauseDownload(id);
    downloadChunksRef.current.delete(id);
    downloadBlobsRef.current.delete(id);
    setDownloads((prev) => prev.filter((d) => d.id !== id));
  };

  // Local device files picker
  const handleAddLocalFiles = (fileList: FileList) => {
    const added: MediaItem[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i];
      const isVideo = file.type.startsWith('video/');
      const isImage = file.type.startsWith('image/');
      if (!isVideo && !isImage) continue;
      const objUrl = URL.createObjectURL(file);
      added.push({
        id: `local-${Date.now()}-${i}-${file.name}`,
        sourceId: 'local-files',
        sourceName: 'Local Files',
        kind: isVideo ? 'video' : 'photo',
        title: file.name.replace(/\.[^/.]+$/, ''),
        thumbnail: isImage ? objUrl : '',
        mediaUrl: objUrl,
        mimeType: file.type,
        isLocalFile: true,
        downloadable: false,
        extractedAt: Date.now(),
      });
    }
    if (added.length) {
      setLocalFiles((prev) => [...added, ...prev]);
      showToast(`Added ${added.length} local ${added.length === 1 ? 'file' : 'files'}`);
    }
  };

  const handleRemoveLocalFile = (id: string) => {
    setLocalFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.mediaUrl.startsWith('blob:')) URL.revokeObjectURL(target.mediaUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  const handleClearCache = () => {
    clearCachedFeeds();
    clearServerCache().catch(() => {});
    setFeedCache({ [STARTER_SOURCE_ID]: buildStarterFeed() });
  };

  const handleClearAllData = () => {
    downloadControllersRef.current.forEach((c) => c.abort());
    downloadChunksRef.current.clear();
    downloadBlobsRef.current.clear();
    clearServerCache().catch(() => {});
    clearAllVegaData();
    setSources([STARTER_SOURCE]);
    setSelectedSourceId(STARTER_SOURCE_ID);
    setFeedCache({ [STARTER_SOURCE_ID]: buildStarterFeed() });
    setWatchlist([]);
    setProgressMap({});
    setDownloads([]);
    setSettings(DEFAULT_SETTINGS);
  };

  const activeDownloadCount = downloads.filter((d) => d.status === 'downloading').length;

  // Subtitle CSS styling variables for native <track> cues
  const cueFontSize =
    settings.subtitleSize === 'small'
      ? '0.9rem'
      : settings.subtitleSize === 'large'
        ? '1.35rem'
        : '1.1rem';
  const cueBg =
    settings.subtitleBackground === 'none'
      ? 'transparent'
      : settings.subtitleBackground === 'solid'
        ? 'rgba(0, 0, 0, 0.92)'
        : 'rgba(0, 0, 0, 0.58)';

  return (
    <div className="min-h-dvh bg-[#09090B] text-[#F5F5F7]">
      <style>{`video::cue { font-size: ${cueFontSize}; background: ${cueBg}; color: #ffffff; }`}</style>

      <main className="mx-auto w-full max-w-7xl px-3.5 sm:px-6 lg:px-8 pt-0 sm:pt-3 pb-[calc(5.25rem+env(safe-area-inset-bottom))] sm:pb-28">
        {activeTab === 'home' && (
          <HomeView
            sources={sources}
            selectedSource={selectedSource}
            items={activeItems}
            continueWatching={continueWatching}
            watchlistIds={watchlistIds}
            loading={loadingSource}
            loadingMore={loadingMore}
            error={sourceError}
            isOffline={isOffline}
            nextPageUrl={activeFeed?.nextPageUrl ?? null}
            emptyReason={activeFeed?.emptyReason}
            fetchedAt={activeFeed?.fetchedAt}
            settings={settings}
            progressMap={progressMap}
            onSelectSource={(id) => setSelectedSourceId(id)}
            onAddSource={() => {
              pushOverlayHistory();
              setAddModalOpen(true);
            }}
            onOpenSearch={() => setActiveTab('search')}
            onRefresh={() => selectedSource && fetchSourceFeed(selectedSource)}
            onLoadMore={() => {
              if (selectedSource && activeFeed?.nextPageUrl) {
                fetchSourceFeed(selectedSource, activeFeed.nextPageUrl, true);
              }
            }}
            onOpenItem={(item, startTime, forcePlay) => handleOpenItem(item, startTime, forcePlay)}
            onOpenInfo={(item) => {
              pushOverlayHistory();
              setInfoItem(item);
            }}
            onToggleWatchlist={handleToggleWatchlist}
          />
        )}

        {activeTab === 'search' && (
          <SearchView
            sources={sources}
            selectedSource={selectedSource}
            loadedItems={activeItems}
            searchTemplate={activeFeed?.searchTemplate ?? selectedSource?.searchTemplate ?? null}
            settings={settings}
            progressMap={progressMap}
            onSelectSource={(id) => setSelectedSourceId(id)}
            onOpenItem={(item) => handleOpenItem(item)}
            onOpenInfo={(item) => {
              pushOverlayHistory();
              setInfoItem(item);
            }}
          />
        )}

        {activeTab === 'library' && (
          <LibraryView
            continueWatching={continueWatching}
            watchlist={watchlist}
            localFiles={localFiles}
            settings={settings}
            progressMap={progressMap}
            onOpenItem={(item, startTime) => handleOpenItem(item, startTime)}
            onOpenInfo={(item) => {
              pushOverlayHistory();
              setInfoItem(item);
            }}
            onAddLocalFiles={handleAddLocalFiles}
            onRemoveLocalFile={handleRemoveLocalFile}
            onRemoveProgress={handleRemoveProgress}
          />
        )}

        {activeTab === 'downloads' && (
          <DownloadsView
            downloads={downloads}
            onPause={handlePauseDownload}
            onResume={handleResumeDownload}
            onSaveToDevice={handleSaveDownloadToDevice}
            onDelete={handleDeleteDownload}
            hasBlob={(id) => downloadBlobsRef.current.has(id)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            sources={sources}
            settings={settings}
            onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            onAddSource={() => {
              pushOverlayHistory();
              setAddModalOpen(true);
            }}
            onRenameSource={handleRenameSource}
            onDeleteSource={handleDeleteSource}
            onClearCache={handleClearCache}
            onClearAllData={handleClearAllData}
          />
        )}
      </main>

      {/* Floating rounded bottom navigation bar */}
      <BottomNav
        activeTab={activeTab}
        onSelect={setActiveTab}
        downloadActiveCount={activeDownloadCount}
      />

      {/* Non-intrusive toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-2xl bg-[#1F2028]/95 border border-white/[0.12] text-xs font-medium text-[#F5F5F7] shadow-xl whitespace-nowrap"
        >
          {toast}
        </div>
      )}

      {/* Modals & full-screen viewers */}
      <AddSourceModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onSaveSource={handleSaveSource}
        onPlayVideo={(item) => handleOpenItem(item, undefined, true)}
      />

      <InfoModal
        item={infoItem}
        inWatchlist={infoItem ? watchlistIds.has(infoItem.id) : false}
        activeEpisodeId={playingVideo?.item.id}
        progressMap={progressMap}
        onClose={() => setInfoItem(null)}
        onPlay={(item) => handleOpenItem(item, undefined, true)}
        onToggleWatchlist={handleToggleWatchlist}
        onDownload={handleStartDownload}
        onPlayEpisode={handlePlayEpisode}
      />

      {playingVideo && (() => {
        const q = playingVideo.episodeQueue;
        const activeDl =
          downloads.find((d) => d.itemId === playingVideo.item.id) ?? null;
        const watchlistTarget = q?.parent ?? playingVideo.item;
        const sameSourceVideos = activeItems.filter((i) => i.kind === 'video');
        return (
          <VideoPlayerModal
            item={playingVideo.item}
            parentItem={q?.parent ?? null}
            episodeQueue={q?.episodes}
            sourceItems={sameSourceVideos}
            inWatchlist={watchlistIds.has(watchlistTarget.id)}
            initialTime={playingVideo.startTime}
            settings={settings}
            onClose={() => setPlayingVideo(null)}
            onProgress={handleSaveProgress}
            onDownload={handleStartDownload}
            activeDownload={activeDl}
            downloads={downloads}
            onSaveDownload={handleSaveDownloadToDevice}
            onToggleWatchlist={handleToggleWatchlist}
            onSelectEpisode={(ep, parent, queue) => handlePlayEpisode(ep, parent, queue)}
            onSelectRelated={(nextItem) => {
              const savedPos = progressMap[nextItem.id]?.position ?? 0;
              const dur = progressMap[nextItem.id]?.duration ?? nextItem.durationSeconds ?? 0;
              const resumeAt = dur > 0 && savedPos >= dur - 0.5 ? 0 : savedPos;
              setPlayingVideo({ item: nextItem, startTime: resumeAt });
            }}
          />
        );
      })()}

      {photoViewer && (
        <PhotoViewerModal
          photos={photoViewer.photos}
          initialIndex={photoViewer.index}
          watchlistIds={watchlistIds}
          onClose={() => setPhotoViewer(null)}
          onToggleWatchlist={handleToggleWatchlist}
          onDownload={handleStartDownload}
        />
      )}
    </div>
  );
}
