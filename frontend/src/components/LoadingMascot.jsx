import React from 'react';
import loadingMascotImg from '../assets/loading-mascot.png';

/**
 * Unified transparent-PNG loading mascot centered in view whenever loading is active
 * (initial session bootstrap, uncached lazy route chunk loading, or drawer telemetry waits).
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
      className="flex flex-col items-center justify-center gap-3 select-none idli-fade-up text-center"
    >
      <img
        src={loadingMascotImg}
        alt={label}
        className={`object-contain doodle-walking-body drop-shadow-xs ${
          compact ? 'w-20 h-24' : 'w-28 h-32 sm:w-32 sm:h-36'
        }`}
      />
      <span className="text-[12.5px] font-medium tracking-wide text-slate-600">
        {label}
      </span>
    </div>
  );

  if (fullScreen) {
    return (
      <div className="fixed inset-0 z-20 flex items-center justify-center p-6">
        {content}
      </div>
    );
  }

  if (compact) {
    return (
      <div className="min-h-[260px] w-full flex items-center justify-center p-6">
        {content}
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-140px)] w-full flex items-center justify-center p-6">
      {content}
    </div>
  );
}
