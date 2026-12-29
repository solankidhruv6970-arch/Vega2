import { useState } from 'react';
import { Check, Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import type { MediaSource, VegaSettings } from '../types';
import { clearServerCache } from '../utils/streamCache';
import { SourceAvatar } from './SourceAvatar';

interface SettingsViewProps {
  sources: MediaSource[];
  settings: VegaSettings;
  onUpdateSettings: (patch: Partial<VegaSettings>) => void;
  onAddSource: () => void;
  onRenameSource: (id: string, name: string) => void;
  onDeleteSource: (id: string) => void;
  onClearCache: () => void;
  onClearAllData: () => void;
}

export function SettingsView({
  sources,
  settings,
  onUpdateSettings,
  onAddSource,
  onRenameSource,
  onDeleteSource,
  onClearCache,
  onClearAllData,
}: SettingsViewProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const flash = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 2600);
  };

  return (
    <div className="space-y-4 sm:space-y-6 max-w-3xl pt-[max(0.75rem,env(safe-area-inset-top))]">
      <header className="space-y-0.5">
        <h1 className="text-[22px] font-bold tracking-tight text-[#F5F5F7]">Settings</h1>
        <p className="text-xs sm:text-sm text-[#8E909C]">
          Manage saved sources, appearance, playback, subtitles, and local data.
        </p>
      </header>

      {feedback && (
        <div
          role="status"
          className="rounded-2xl bg-[#7AB8FF]/15 border border-[#7AB8FF]/30 px-4 py-2.5 text-xs text-[#9DCBFF]"
        >
          {feedback}
        </div>
      )}

      {/* Sources manager (NEVER displays site URLs) */}
      <section className="rounded-3xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#F5F5F7]">Sources</h2>
            <p className="text-xs text-[#9B9CA6] mt-0.5">
              Rename or remove your saved sources. Site addresses remain hidden across Vega.
            </p>
          </div>
          <button
            type="button"
            onClick={onAddSource}
            className="h-9 px-3.5 rounded-xl bg-white text-[#0A0A0C] text-xs font-semibold flex items-center gap-1.5 hover:bg-neutral-200 shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </div>

        <div className="divide-y divide-white/[0.06]">
          {sources.map((source) => {
            const isEditing = editingId === source.id;
            return (
              <div
                key={source.id}
                className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <SourceAvatar
                    name={source.name}
                    iconUrl={source.iconUrl}
                    colorSeed={source.colorSeed}
                    size="md"
                  />
                  {isEditing ? (
                    <input
                      type="text"
                      aria-label="New source name"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      autoFocus
                      className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#0E0E12] border border-[#7AB8FF] text-sm text-[#F5F5F7] focus:outline-none"
                    />
                  ) : (
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#F5F5F7] truncate">
                        {source.name}
                      </div>
                      <div className="text-xs text-[#9B9CA6]">
                        {source.isStarter ? 'Built-in archive' : 'Saved source'}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const trimmed = draftName.trim();
                          if (trimmed) {
                            onRenameSource(source.id, trimmed);
                            flash('Source renamed.');
                          }
                          setEditingId(null);
                        }}
                        aria-label="Save source name"
                        className="w-9 h-9 rounded-xl bg-white text-[#0A0A0C] flex items-center justify-center cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                        className="w-9 h-9 rounded-xl bg-white/[0.06] text-[#9B9CA6] hover:text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(source.id);
                          setDraftName(source.name);
                        }}
                        aria-label={`Rename ${source.name}`}
                        className="w-9 h-9 rounded-xl text-[#9B9CA6] hover:text-white hover:bg-white/[0.06] flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteSource(source.id);
                          flash(`Removed ${source.name}.`);
                        }}
                        aria-label={`Delete ${source.name}`}
                        className="w-9 h-9 rounded-xl text-[#9B9CA6] hover:text-red-300 hover:bg-red-500/12 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {sources.length === 0 && (
            <p className="py-3 text-sm text-[#9B9CA6]">No saved sources.</p>
          )}
        </div>
      </section>

      {/* Appearance */}
      <section className="rounded-3xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#F5F5F7]">Appearance</h2>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-[#F5F5F7]">Grid columns</div>
            <div className="text-xs text-[#9B9CA6]">Choose how many cards appear per row</div>
          </div>
          <select
            aria-label="Grid columns"
            value={settings.gridColumns}
            onChange={(e) => {
              const v = e.target.value;
              onUpdateSettings({
                gridColumns: v === 'auto' ? 'auto' : (Number(v) as 2 | 3 | 4),
              });
            }}
            className="h-9 px-3 rounded-xl bg-[#0E0E12] border border-white/[0.1] text-sm text-[#F5F5F7] cursor-pointer"
          >
            <option value="auto">Auto</option>
            <option value={2}>2 columns</option>
            <option value={3}>3 columns</option>
            <option value={4}>4 columns</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-[#F5F5F7]">Card spacing</div>
            <div className="text-xs text-[#9B9CA6]">Adjust title padding below thumbnails</div>
          </div>
          <div className="inline-flex rounded-xl bg-[#0E0E12] border border-white/[0.08] p-1 gap-1">
            {(['comfortable', 'compact'] as const).map((density) => (
              <button
                key={density}
                type="button"
                onClick={() => onUpdateSettings({ cardDensity: density })}
                className={`h-7 px-3 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                  settings.cardDensity === density
                    ? 'bg-[#7AB8FF]/18 text-[#9DCBFF]'
                    : 'text-[#9B9CA6] hover:text-white'
                }`}
              >
                {density}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Player */}
      <section className="rounded-3xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#F5F5F7]">Player</h2>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-[#F5F5F7]">Default playback speed</div>
            <div className="text-xs text-[#9B9CA6]">Applied when opening direct videos</div>
          </div>
          <select
            aria-label="Default playback speed"
            value={settings.defaultSpeed}
            onChange={(e) => onUpdateSettings({ defaultSpeed: Number(e.target.value) })}
            className="h-9 px-3 rounded-xl bg-[#0E0E12] border border-white/[0.1] text-sm text-[#F5F5F7] tabular-nums cursor-pointer"
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-[#F5F5F7]">Skip interval</div>
            <div className="text-xs text-[#9B9CA6]">Seconds jumped by skip buttons and double-tap</div>
          </div>
          <select
            aria-label="Skip interval"
            value={settings.skipSeconds}
            onChange={(e) =>
              onUpdateSettings({ skipSeconds: Number(e.target.value) as 5 | 10 | 15 | 30 })
            }
            className="h-9 px-3 rounded-xl bg-[#0E0E12] border border-white/[0.1] text-sm text-[#F5F5F7] tabular-nums cursor-pointer"
          >
            {[5, 10, 15, 30].map((sec) => (
              <option key={sec} value={sec}>
                {sec}s
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center justify-between gap-4 cursor-pointer">
          <div>
            <div className="text-sm text-[#F5F5F7]">Auto-rotate player</div>
            <div className="text-xs text-[#9B9CA6]">Adapt smoothly when device orientation changes</div>
          </div>
          <input
            type="checkbox"
            checked={settings.autoRotate}
            onChange={(e) => onUpdateSettings({ autoRotate: e.target.checked })}
            className="w-5 h-5 accent-[#7AB8FF] cursor-pointer"
          />
        </label>
      </section>

      {/* Subtitles */}
      <section className="rounded-3xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#F5F5F7]">Subtitles</h2>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-[#F5F5F7]">Caption size</div>
            <div className="text-xs text-[#9B9CA6]">Text scale when subtitles are available</div>
          </div>
          <select
            aria-label="Caption size"
            value={settings.subtitleSize}
            onChange={(e) =>
              onUpdateSettings({
                subtitleSize: e.target.value as 'small' | 'medium' | 'large',
              })
            }
            className="h-9 px-3 rounded-xl bg-[#0E0E12] border border-white/[0.1] text-sm text-[#F5F5F7] cursor-pointer"
          >
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-[#F5F5F7]">Background style</div>
            <div className="text-xs text-[#9B9CA6]">Contrast backing behind caption lines</div>
          </div>
          <select
            aria-label="Subtitle background style"
            value={settings.subtitleBackground}
            onChange={(e) =>
              onUpdateSettings({
                subtitleBackground: e.target.value as 'none' | 'subtle' | 'solid',
              })
            }
            className="h-9 px-3 rounded-xl bg-[#0E0E12] border border-white/[0.1] text-sm text-[#F5F5F7] cursor-pointer"
          >
            <option value="none">None</option>
            <option value="subtle">Subtle</option>
            <option value="solid">Solid</option>
          </select>
        </div>
      </section>

      {/* Clear data */}
      <section className="rounded-3xl bg-[#141418] border border-white/[0.08] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[#F5F5F7]">Storage &amp; data</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={async () => {
              onClearCache();
              await clearServerCache().catch(() => {});
              flash('Cached feeds cleared.');
            }}
            className="h-10 px-4 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-sm font-medium text-[#F5F5F7] cursor-pointer"
          >
            Clear cached feeds
          </button>

          {!confirmClearAll ? (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              className="h-10 px-4 rounded-2xl bg-red-500/12 hover:bg-red-500/20 border border-red-500/25 text-sm font-medium text-red-200 cursor-pointer"
            >
              Clear all data
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClearAllData();
                  setConfirmClearAll(false);
                  flash('All local data cleared.');
                }}
                className="h-10 px-4 rounded-2xl bg-red-500 text-white text-sm font-semibold cursor-pointer"
              >
                Confirm clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="h-10 px-3 rounded-2xl bg-white/[0.07] text-sm text-[#D1D2DB] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>

      {/* About */}
      <section className="rounded-3xl bg-[#141418] border border-white/[0.08] p-5 space-y-2.5">
        <div className="flex items-center gap-2 text-[#F5F5F7]">
          <ShieldCheck className="w-4 h-4 text-[#7AB8FF]" />
          <h2 className="text-base font-semibold">About Vega</h2>
        </div>
        <p className="text-sm text-[#B2B4BF] leading-relaxed">
          Vega is a personal media viewer that turns websites you choose into a clean native grid of photos, videos, and titles. All sources, watch history, cache, and preferences stay strictly on your device with no ads and no analytics.
        </p>
        <p className="text-xs text-[#9B9CA6] leading-relaxed">
          Vega does not bypass logins, paywalls, DRM, or access restrictions. When a site blocks access or requires sign-in, Vega displays a clear notice instead.
        </p>
      </section>
    </div>
  );
}
