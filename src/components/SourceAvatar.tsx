import { useState } from 'react';
import { getInitials, resolveMediaSrc } from '../utils/url';

interface SourceAvatarProps {
  name: string;
  iconUrl?: string;
  colorSeed: string;
  size?: 'sm' | 'md' | 'lg';
}

export function SourceAvatar({ name, iconUrl, colorSeed, size = 'sm' }: SourceAvatarProps) {
  const [failed, setFailed] = useState(false);
  const src = iconUrl && !failed ? resolveMediaSrc(iconUrl) : '';

  const sizeClass =
    size === 'lg'
      ? 'w-11 h-11 text-sm rounded-2xl'
      : size === 'md'
        ? 'w-8 h-8 text-xs rounded-xl'
        : 'w-5 h-5 text-[10px] rounded-md';

  if (src) {
    return (
      <img
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} object-cover shrink-0 bg-[#1E1E24]`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: colorSeed }}
      className={`${sizeClass} inline-flex items-center justify-center font-semibold text-white/95 shrink-0 select-none`}
    >
      {getInitials(name)}
    </span>
  );
}
