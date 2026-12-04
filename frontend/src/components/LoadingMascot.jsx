import React from 'react';
import loadingMascotImg from '../assets/loading-mascot.jpg';

/**
 * Unified loading visual rendered across initial boot, tab switches,
 * lazy-loaded route suspense fallbacks, and drawer inspection waits.
 */
export function LoadingMascot({
  label = 'Loading...',
  fullScreen = false,
  compact = false,
}) {
  const content = (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="flex flex-col items-center justify-center gap-3 select-none idli-fade-up"
    >
      <img
        src={loadingMascotImg}
        alt={label}
        className={`object-contain mix-blend-multiply doodle-walking-body drop-shadow-xs ${
          compact ? 'w-20 h-28' : 'w-32 h-44 sm:w-36 sm:h-48'
        }`}
      />
      <span className="text-[12.5px] font-medium tracking-wide text-slate-600">
        {label}
      </span>
    </div>
  );

  if (fullScreen) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 relative z-10">
        {content}
      </div>
    );
  }

  return (
    <div className="min-h-[360px] flex items-center justify-center p-8">
      {content}
    </div>
  );
}
