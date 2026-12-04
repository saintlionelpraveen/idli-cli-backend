import React from 'react';
import siteSkylineImg from '../assets/site-skyline.jpg';

/**
 * Fixed, native-resolution architectural skyline backdrop rendered across every view
 * behind interactive surfaces with crisp contrast and zero layout interference.
 */
export function SiteBackground() {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 overflow-hidden bg-[#FAF9FC]"
    >
      <div
        className="absolute inset-x-0 bottom-0 h-[348px] opacity-[0.32]"
        style={{
          backgroundImage: `url(${siteSkylineImg})`,
          backgroundRepeat: 'repeat-x',
          backgroundPosition: 'bottom center',
          backgroundSize: '580px 348px',
          mixBlendMode: 'multiply',
        }}
      />
    </div>
  );
}
