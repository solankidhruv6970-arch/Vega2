import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MediaItem } from '../types';
import { resolveMediaSrc } from '../utils/url';

interface PhotoViewerModalProps {
  photos: MediaItem[];
  initialIndex: number;
  watchlistIds: Set<string>;
  onClose: () => void;
  onToggleWatchlist: (item: MediaItem) => void;
  onDownload?: (item: MediaItem) => void;
}

export function PhotoViewerModal({
  photos,
  initialIndex,
  watchlistIds,
  onClose,
  onToggleWatchlist,
  onDownload,
}: PhotoViewerModalProps) {
  const [index, setIndex] = useState(Math.max(0, Math.min(photos.length - 1, initialIndex)));
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pinchDistRef = useRef<number | null>(null);
  const startZoomRef = useRef(1);

  const current = photos[index];

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, [index]);

  const goPrev = () => setIndex((i) => Math.max(0, i - 1));
  const goNext = () => setIndex((i) => Math.min(photos.length - 1, i + 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))));
      else if (e.key === '-') setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photos.length, onClose]);

  if (!current) return null;
  const isSaved = watchlistIds.has(current.id);
  const src = resolveMediaSrc(current.mediaUrl || current.thumbnail);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchDistRef.current = Math.hypot(dx, dy);
      startZoomRef.current = zoom;
      return;
    }
    if (e.touches.length === 1) {
      dragStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        panX: pan.x,
        panY: pan.y,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const nextZoom = Math.max(1, Math.min(4, startZoomRef.current * (dist / pinchDistRef.current)));
      setZoom(nextZoom);
      return;
    }
    if (e.touches.length === 1 && dragStartRef.current && zoom > 1) {
      setPan({
        x: dragStartRef.current.panX + (e.touches[0].clientX - dragStartRef.current.x),
        y: dragStartRef.current.panY + (e.touches[0].clientY - dragStartRef.current.y),
      });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) pinchDistRef.current = null;
    if (dragStartRef.current && zoom === 1 && e.changedTouches.length === 1) {
      const dx = e.changedTouches[0].clientX - dragStartRef.current.x;
      if (dx < -60 && index < photos.length - 1) goNext();
      else if (dx > 60 && index > 0) goPrev();
    }
    dragStartRef.current = null;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Photo viewer: ${current.title}`}
      className="fixed inset-0 z-50 bg-black flex flex-col select-none"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-3.5 bg-black/75 backdrop-blur-md border-b border-white/[0.06] z-20">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-white truncate">{current.title}</h2>
            <p className="text-xs text-[#9B9CA6] tabular-nums">
              {current.sourceName} · {index + 1} / {photos.length}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onToggleWatchlist(current)}
            aria-label={isSaved ? 'Remove from watchlist' : 'Save to watchlist'}
            className={`w-10 h-10 rounded-full flex items-center justify-center cursor-pointer ${
              isSaved ? 'bg-[#7AB8FF]/20 text-[#9DCBFF]' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            {isSaved ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
          </button>
          {current.downloadable && onDownload && (
            <button
              type="button"
              onClick={() => onDownload(current)}
              aria-label="Download photo"
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
            >
              <Download className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Stage */}
      <div
        className="relative flex-1 flex items-center justify-center overflow-hidden touch-none"
        onWheel={(e) => {
          const delta = e.deltaY < 0 ? 0.25 : -0.25;
          setZoom((z) => Math.max(1, Math.min(4, Number((z + delta).toFixed(2)))));
        }}
        onDoubleClick={() => {
          if (zoom > 1) {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          } else {
            setZoom(2);
          }
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <img
          src={src}
          alt={current.title}
          referrerPolicy="no-referrer"
          draggable={false}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
          }}
          className="max-w-full max-h-full object-contain transition-transform duration-150 ease-out"
        />

        {index > 0 && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous photo"
            className="hidden sm:flex absolute left-4 w-11 h-11 rounded-full bg-black/60 hover:bg-black/85 border border-white/[0.12] text-white items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {index < photos.length - 1 && (
          <button
            type="button"
            onClick={goNext}
            aria-label="Next photo"
            className="hidden sm:flex absolute right-4 w-11 h-11 rounded-full bg-black/60 hover:bg-black/85 border border-white/[0.12] text-white items-center justify-center cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom toolbar */}
      <div className="flex items-center justify-center gap-2 px-4 py-3.5 bg-black/75 backdrop-blur-md border-t border-white/[0.06] z-20">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))))}
          disabled={zoom <= 1}
          aria-label="Zoom out"
          className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white flex items-center justify-center cursor-pointer"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <span className="text-xs font-medium text-[#E2E4EC] w-12 text-center tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
          disabled={zoom >= 4}
          aria-label="Zoom in"
          className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white flex items-center justify-center cursor-pointer"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <div className="w-px h-6 bg-white/15 mx-1" />
        <button
          type="button"
          onClick={() => setRotation((r) => (r + 90) % 360)}
          aria-label="Rotate photo 90 degrees"
          className="h-10 px-3.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCw className="w-4 h-4" />
          <span>Rotate</span>
        </button>
      </div>
    </div>
  );
}
