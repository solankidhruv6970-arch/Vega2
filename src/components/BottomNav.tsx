import { Home, Search, Library, Download, Settings } from 'lucide-react';
import type { NavTab } from '../types';

interface BottomNavProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  downloadActiveCount?: number;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; Icon: typeof Home }> = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'search', label: 'Search', Icon: Search },
  { id: 'library', label: 'Library', Icon: Library },
  { id: 'downloads', label: 'Downloads', Icon: Download },
  { id: 'settings', label: 'Settings', Icon: Settings },
];

export function BottomNav({ activeTab, onSelect, downloadActiveCount = 0 }: BottomNavProps) {
  return (
    <div className="fixed bottom-0 sm:bottom-4 left-0 right-0 z-40 sm:px-4 pointer-events-none flex justify-center">
      <nav
        aria-label="Primary navigation"
        className="pointer-events-auto w-full sm:max-w-[460px] bg-[#0D0E13]/94 sm:bg-[#131419]/92 backdrop-blur-xl border-t sm:border border-white/[0.08] sm:border-white/[0.1] sm:rounded-[24px] sm:shadow-[0_12px_36px_rgba(0,0,0,0.65)] px-1.5 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] sm:pb-1.5 grid grid-cols-5 gap-0.5 sm:gap-1"
      >
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelect(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center min-h-[46px] rounded-2xl px-1 py-1 transition-all duration-150 cursor-pointer whitespace-nowrap active:scale-95 ${
                isActive
                  ? 'text-[#7AB8FF] sm:bg-[#7AB8FF]/16 sm:text-[#9DCBFF]'
                  : 'text-[#8E909C] hover:text-[#F5F5F7]'
              }`}
            >
              <span className="relative flex items-center justify-center">
                <Icon className="w-[20px] h-[20px]" strokeWidth={isActive ? 2.3 : 1.75} />
                {id === 'downloads' && downloadActiveCount > 0 && (
                  <span
                    aria-label={`${downloadActiveCount} active downloads`}
                    className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-0.5 rounded-full bg-[#7AB8FF] text-[#09090B] text-[9px] font-bold flex items-center justify-center tabular-nums"
                  >
                    {downloadActiveCount}
                  </span>
                )}
              </span>
              <span
                className={`text-[10px] leading-tight mt-1 tracking-tight ${
                  isActive ? 'font-semibold' : 'font-medium'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
