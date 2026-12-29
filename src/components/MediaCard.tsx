import { useState } from 'react';
import { Film, Image as ImageIcon, MoreVertical, Play } from 'lucide-react';
import type { CardDensity, MediaItem } from '../types';
import { resolveMediaSrc } from '../utils/url';

interface MediaCardProps {
  item: MediaItem;
  density?: CardDensity;
  variant?: 'poster' | 'landscape';
  progressRatio?: number;
  onOpen: (item: MediaItem) => void;
  onOpenInfo: (item: MediaItem) => void;
}

export function MediaCard({
  item,
  density = 'comfortable',
  variant,
  progressRatio,
  onOpen,
  onOpenInfo,
}: MediaCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const thumbSrc = resolveMediaSrc(item.thumbnail, false, undefined, item.referer);
  const showFallback = !thumbSrc || imgFailed;

  const resolvedVariant = variant ?? (item.kind === 'video' ? 'poster' : 'landscape');
  const aspectClass = resolvedVariant === 'poster' ? 'aspect-[2/3]' : 'aspect-[16/10]';
  const seasonCount = item.seasons?.length ?? 0;
  const episodeCount = item.episodes?.length ?? 0;
  const metaLabel =
    item.kind === 'video'
      ? seasonCount > 1
        ? `${seasonCount} Seasons`
        : episodeCount > 0
          ? `${episodeCount} ${episodeCount === 1 ? 'Episode' : 'Episodes'}`
          : item.duration
            ? item.duration
            : 'Video'
      : 'Photo';

  return (
    <article className="group flex flex-col min-w-0">
      <div
        className={`relative ${aspectClass} w-full rounded-2xl bg-[#131419] overflow-hidden border border-white/[0.06] transition-all duration-200 ease-out group-hover:border-white/[0.18]`}
      >
        <button
          type="button"
          onClick={() => onOpen(item)}
          aria-label={`Open ${item.kind}: ${item.title}`}
          className="absolute inset-0 w-full h-full cursor-pointer text-left active:scale-[0.98] transition-transform duration-150"
        >
          {showFallback ? (
            <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#1C1F2B] via-[#131419] to-[#0B0C10] text-[#9B9CA6] gap-2 p-4">
              {item.kind === 'video' ? (
                <Film className="w-7 h-7 opacity-70" />
              ) : (
                <ImageIcon className="w-7 h-7 opacity-70" />
              )}
              <span className="text-xs text-center line-clamp-2 opacity-85">{item.title}</span>
            </div>
          ) : (
            <img
              src={thumbSrc}
              alt={item.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
            />
          )}

          {/* Measured bottom scrim for crisp timestamp legibility */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent pointer-events-none" />

          {/* Subtle center play circle on hover / focus */}
          {item.kind === 'video' && (
            <span className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-150 pointer-events-none">
              <span className="w-11 h-11 rounded-full bg-white/95 text-[#09090B] flex items-center justify-center shadow-xl">
                <Play className="w-5 h-5 ml-0.5 fill-current" />
              </span>
            </span>
          )}

          {/* Bottom unboxed video cue */}
          {item.kind === 'video' && (
            <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between pointer-events-none text-[11px] font-medium text-white/95 drop-shadow">
              <span className="inline-flex items-center gap-1 opacity-90">
                <Play className="w-2.5 h-2.5 fill-current text-[#7AB8FF]" />
                <span>{seasonCount > 0 || episodeCount > 0 ? 'Series' : 'Video'}</span>
              </span>
              <span className="tabular-nums opacity-95">
                {seasonCount > 1 ? `${seasonCount}S` : episodeCount > 0 ? `${episodeCount} Ep` : item.duration ?? ''}
              </span>
            </div>
          )}

          {/* Saved playback progress bar */}
          {typeof progressRatio === 'number' && progressRatio > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/20">
              <div
                className="h-full bg-[#7AB8FF]"
                style={{ width: `${Math.min(100, Math.max(5, progressRatio * 100))}%` }}
              />
            </div>
          )}
        </button>
      </div>

      {/* Unboxed streaming title row below poster */}
      <div
        className={`flex items-start justify-between gap-1 ${
          density === 'compact' ? 'pt-1.5 px-0.5' : 'pt-2 px-0.5'
        }`}
      >
        <button
          type="button"
          onClick={() => onOpen(item)}
          className="text-left min-w-0 flex-1 cursor-pointer py-0.5"
        >
          <h3 className="text-[13px] sm:text-[14px] font-medium leading-snug text-[#F5F5F7] line-clamp-1">
            {item.title}
          </h3>
          <div className="text-[11px] text-[#8E909C] mt-0.5 truncate tabular-nums">
            {metaLabel}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onOpenInfo(item)}
          aria-label={`Details for ${item.title}`}
          className="w-9 h-9 -mr-2 -mt-0.5 rounded-xl flex items-center justify-center text-[#8E909C] hover:text-[#F5F5F7] hover:bg-white/[0.06] shrink-0 transition-colors cursor-pointer"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
      </div>
    </article>
  );
}
