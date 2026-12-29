import { useRef, useState } from 'react';
import { FolderOpen, Trash2 } from 'lucide-react';
import type { MediaItem, VegaSettings, WatchProgress } from '../types';
import { formatDuration } from '../utils/format';
import { MediaCard } from './MediaCard';

interface LibraryViewProps {
  continueWatching: WatchProgress[];
  watchlist: MediaItem[];
  localFiles: MediaItem[];
  settings: VegaSettings;
  progressMap: Record<string, WatchProgress>;
  onOpenItem: (item: MediaItem, startTime?: number) => void;
  onOpenInfo: (item: MediaItem) => void;
  onAddLocalFiles: (files: FileList) => void;
  onRemoveLocalFile: (id: string) => void;
  onRemoveProgress: (itemId: string) => void;
}

type LibraryTab = 'continue' | 'watchlist' | 'local';

export function LibraryView({
  continueWatching,
  watchlist,
  localFiles,
  settings,
  progressMap,
  onOpenItem,
  onOpenInfo,
  onAddLocalFiles,
  onRemoveLocalFile,
  onRemoveProgress,
}: LibraryViewProps) {
  const [tab, setTab] = useState<LibraryTab>('continue');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="space-y-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-[22px] font-bold tracking-tight text-[#F5F5F7]">Library</h1>
        {tab === 'local' && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  onAddLocalFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-10 px-4 rounded-full bg-white text-[#09090B] text-sm font-semibold flex items-center gap-1.5 hover:bg-neutral-200 cursor-pointer active:scale-95"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Open files</span>
            </button>
          </>
        )}
      </header>

      {/* Clean scrollable underline tabs for phone ergonomics */}
      <div
        role="tablist"
        aria-label="Library sections"
        className="flex items-center gap-5 border-b border-white/[0.06] overflow-x-auto no-scrollbar -mx-3.5 px-3.5 sm:mx-0 sm:px-0"
      >
        {(
          [
            { id: 'continue', label: 'Continue watching', count: continueWatching.length },
            { id: 'watchlist', label: 'Watchlist', count: watchlist.length },
            { id: 'local', label: 'Local files', count: localFiles.length },
          ] as Array<{ id: LibraryTab; label: string; count: number }>
        ).map((entry) => {
          const active = tab === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(entry.id)}
              className={`relative pb-2.5 pt-1 text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active ? 'text-white' : 'text-[#8E909C] hover:text-[#E5E6EC]'
              }`}
            >
              {entry.label}
              {entry.count > 0 && (
                <span className="ml-1.5 text-[11px] font-normal text-[#8E909C] tabular-nums">
                  {entry.count}
                </span>
              )}
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#7AB8FF]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Continue watching */}
      {tab === 'continue' && (
        <>
          {continueWatching.length === 0 ? (
            <div className="rounded-3xl bg-[#141418] border border-white/[0.08] p-10 text-center space-y-2">
              <h2 className="text-base font-semibold text-[#F5F5F7]">Nothing in progress yet</h2>
              <p className="text-sm text-[#9B9CA6] max-w-sm mx-auto">
                Videos you start watching will appear here so you can pick up where you left off.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
              {continueWatching.map((entry) => {
                const ratio = entry.duration > 0 ? entry.position / entry.duration : 0;
                return (
                  <div key={entry.itemId} className="space-y-1.5">
                    <MediaCard
                      item={entry.item}
                      variant="landscape"
                      density={settings.cardDensity}
                      progressRatio={ratio}
                      onOpen={(item) => onOpenItem(item, entry.position)}
                      onOpenInfo={onOpenInfo}
                    />
                    <div className="flex items-center justify-between px-1 text-xs text-[#9B9CA6] tabular-nums">
                      <span>
                        {formatDuration(entry.position)} / {formatDuration(entry.duration)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveProgress(entry.itemId)}
                        aria-label={`Remove ${entry.item.title} from continue watching`}
                        className="text-[#9B9CA6] hover:text-red-300 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Watchlist */}
      {tab === 'watchlist' && (
        <>
          {watchlist.length === 0 ? (
            <div className="rounded-3xl bg-[#141418] border border-white/[0.08] p-10 text-center space-y-2">
              <h2 className="text-base font-semibold text-[#F5F5F7]">Your watchlist is empty</h2>
              <p className="text-sm text-[#9B9CA6] max-w-sm mx-auto">
                Tap Watchlist on any photo or video details sheet to keep it here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
              {watchlist.map((item) => {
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
          )}
        </>
      )}

      {/* Local files */}
      {tab === 'local' && (
        <>
          {localFiles.length === 0 ? (
            <div className="rounded-3xl bg-[#141418] border border-white/[0.08] p-10 text-center space-y-4">
              <h2 className="text-base font-semibold text-[#F5F5F7]">No local files added</h2>
              <p className="text-sm text-[#9B9CA6] max-w-sm mx-auto">
                Select photos or videos from your device to view them in Vega. Files stay strictly on your device.
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-11 px-5 rounded-2xl bg-white text-[#0A0A0C] text-sm font-semibold inline-flex items-center gap-2 hover:bg-neutral-200 cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
                <span>Choose files</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
              {localFiles.map((item) => (
                <div key={item.id} className="space-y-1.5">
                  <MediaCard
                    item={item}
                    variant="poster"
                    density={settings.cardDensity}
                    onOpen={onOpenItem}
                    onOpenInfo={onOpenInfo}
                  />
                  <div className="flex justify-end px-1">
                    <button
                      type="button"
                      onClick={() => onRemoveLocalFile(item.id)}
                      aria-label={`Remove ${item.title}`}
                      className="inline-flex items-center gap-1 text-xs text-[#9B9CA6] hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
