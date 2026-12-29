import { Download, Film, Image as ImageIcon, Pause, Play, Trash2 } from 'lucide-react';
import type { DownloadEntry } from '../types';
import { formatBytes } from '../utils/format';
import { resolveMediaSrc } from '../utils/url';

interface DownloadsViewProps {
  downloads: DownloadEntry[];
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onSaveToDevice: (id: string) => void;
  onDelete: (id: string) => void;
  hasBlob: (id: string) => boolean;
}

export function DownloadsView({
  downloads,
  onPause,
  onResume,
  onSaveToDevice,
  onDelete,
  hasBlob,
}: DownloadsViewProps) {
  return (
    <div className="space-y-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <header className="space-y-0.5">
        <h1 className="text-[22px] font-bold tracking-tight text-[#F5F5F7]">Downloads</h1>
        <p className="text-xs sm:text-sm text-[#8E909C]">
          Direct videos and unencrypted streams appear here. Tap Save again if your phone did not start saving.
        </p>
      </header>

      {downloads.length === 0 ? (
        <div className="rounded-3xl bg-[#131419] border border-white/[0.08] p-9 text-center space-y-2">
          <Download className="w-8 h-8 text-[#8E909C] mx-auto mb-1 opacity-70" />
          <h2 className="text-base font-semibold text-[#F5F5F7]">No downloads yet</h2>
          <p className="text-sm text-[#9B9CA6] max-w-sm mx-auto">
            Open a photo or video and tap Download to save it directly to your phone.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {downloads.map((entry) => {
            const hasKnownSize = entry.totalBytes > 0;
            const pct = hasKnownSize
              ? Math.min(100, Math.round((entry.receivedBytes / entry.totalBytes) * 100))
              : entry.status === 'completed'
                ? 100
                : 0;
            const statusText =
              entry.status === 'completed'
                ? hasKnownSize
                  ? 'Ready'
                  : 'Started'
                : entry.status === 'paused'
                  ? 'Paused'
                  : entry.status === 'error'
                    ? 'Failed'
                    : 'Downloading';
            const saveLabel = hasKnownSize ? 'Save' : 'Save again';

            return (
              <div
                key={entry.id}
                className="rounded-2xl bg-[#131419] border border-white/[0.08] p-3 sm:p-4 flex items-center gap-3 sm:gap-4"
              >
                <div className="w-20 h-20 sm:w-28 sm:h-auto sm:aspect-[16/10] rounded-xl bg-[#0D0E13] overflow-hidden shrink-0 flex items-center justify-center">
                  {entry.thumbnail ? (
                    <img
                      src={resolveMediaSrc(entry.thumbnail)}
                      alt={entry.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : entry.kind === 'video' ? (
                    <Film className="w-5 h-5 text-[#8E909C]" />
                  ) : (
                    <ImageIcon className="w-5 h-5 text-[#8E909C]" />
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-[13px] sm:text-sm font-semibold text-[#F5F5F7] truncate">
                        {entry.title}
                      </h2>
                      <p className="text-[11px] sm:text-xs text-[#8E909C] mt-0.5 tabular-nums truncate">
                        {statusText}
                        {hasKnownSize
                          ? ` · ${formatBytes(entry.totalBytes)}`
                          : entry.receivedBytes > 0
                            ? ` · ${formatBytes(entry.receivedBytes)}`
                            : entry.status === 'completed'
                              ? ' · Saved to browser'
                              : ''}
                      </p>
                    </div>
                    {(hasKnownSize || entry.status === 'downloading') && (
                      <span className="text-[11px] sm:text-xs font-medium text-[#3DDC97] tabular-nums shrink-0">
                        {pct}%
                      </span>
                    )}
                  </div>

                  <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-150 ${
                        entry.status === 'error'
                          ? 'bg-red-400'
                          : entry.status === 'paused'
                            ? 'bg-amber-300'
                            : 'bg-[#3DDC97]'
                      }`}
                      style={{ width: `${entry.status === 'completed' ? 100 : pct}%` }}
                    />
                  </div>

                  {entry.error && (
                    <p className="text-xs text-red-300 truncate">{entry.error}</p>
                  )}

                  <div className="flex items-center gap-2 pt-0.5 sm:hidden">
                    {entry.status === 'downloading' && (
                      <button
                        type="button"
                        onClick={() => onPause(entry.id)}
                        aria-label={`Pause download ${entry.title}`}
                        className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[#F5F5F7] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                      >
                        <Pause className="w-3 h-3" />
                        <span>Pause</span>
                      </button>
                    )}

                    {(entry.status === 'paused' || entry.status === 'error') && (
                      <button
                        type="button"
                        onClick={() => onResume(entry.id)}
                        aria-label={`Retry download ${entry.title}`}
                        className="h-8 px-3 rounded-full bg-white text-[#09090B] hover:bg-neutral-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>{entry.status === 'error' ? 'Retry' : 'Resume'}</span>
                      </button>
                    )}

                    {entry.status === 'completed' && (
                      <a
                        href={resolveMediaSrc(entry.url, true, entry.filename, entry.referer)}
                        download={entry.filename}
                        rel="noopener"
                        onClick={() => {
                          if (hasBlob(entry.id)) onSaveToDevice(entry.id);
                        }}
                        className="h-8 px-3 rounded-full bg-[#3DDC97] text-[#08110C] hover:bg-[#32c686] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>{saveLabel}</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => onDelete(entry.id)}
                      aria-label={`Delete download ${entry.title}`}
                      className="ml-auto w-8 h-8 rounded-full bg-white/[0.05] hover:bg-red-500/15 text-[#9B9CA6] hover:text-red-300 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="hidden sm:flex items-center gap-2 shrink-0">
                  {entry.status === 'downloading' && (
                    <button
                      type="button"
                      onClick={() => onPause(entry.id)}
                      aria-label={`Pause download ${entry.title}`}
                      className="h-9 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[#F5F5F7] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </button>
                  )}

                  {(entry.status === 'paused' || entry.status === 'error') && (
                    <button
                      type="button"
                      onClick={() => onResume(entry.id)}
                      aria-label={`Retry download ${entry.title}`}
                      className="h-9 px-3 rounded-full bg-white text-[#09090B] hover:bg-neutral-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{entry.status === 'error' ? 'Retry' : 'Resume'}</span>
                    </button>
                  )}

                  {entry.status === 'completed' && (
                    <a
                      href={resolveMediaSrc(entry.url, true, entry.filename, entry.referer)}
                      download={entry.filename}
                      rel="noopener"
                      onClick={() => {
                        if (hasBlob(entry.id)) onSaveToDevice(entry.id);
                      }}
                      className="h-9 px-3 rounded-full bg-[#3DDC97] text-[#08110C] hover:bg-[#32c686] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{saveLabel}</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => onDelete(entry.id)}
                    aria-label={`Delete download ${entry.title}`}
                    className="w-9 h-9 rounded-full bg-white/[0.05] hover:bg-red-500/15 text-[#9B9CA6] hover:text-red-300 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
