import { useEffect } from 'react';

let activeLocks = 0;

function applyScrollLockState(): void {
  if (typeof document === 'undefined') return;
  if (activeLocks > 0) {
    document.body.style.overflow = 'hidden';
  } else {
    document.body.style.overflow = '';
    document.documentElement.style.overflowY = '';
  }
}

export function acquireBodyScrollLock(): () => void {
  activeLocks += 1;
  applyScrollLockState();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLocks = Math.max(0, activeLocks - 1);
    applyScrollLockState();
  };
}

/**
 * Reference-counted scroll lock so overlapping modals (e.g. Series page + Video player
 * switching to Mini player) can never leave document.body stuck at overflow: hidden.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    return acquireBodyScrollLock();
  }, [locked]);
}
