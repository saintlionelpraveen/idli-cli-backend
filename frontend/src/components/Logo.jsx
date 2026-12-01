import React from 'react';

export function IdliLogo({ collapsed = false, size = 'md' }) {
  if (collapsed) {
    return (
      <div className="flex items-center justify-center select-none" title="iDLiSTACK">
        <svg viewBox="0 0 32 32" className="w-7 h-7" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="3" y="4" width="26" height="24" rx="8" fill="#FCE5F4" stroke="#E040C0" strokeWidth="1.5" />
          <path
            d="M11 12.5C11 10.6 12.7 9.5 16 9.5C19.3 9.5 21 10.6 21 12.5V19.5C21 21.2 19.3 22.5 16 22.5C12.7 22.5 11 21.2 11 19.5V18.2C11 16.5 12.7 15.4 16 15.4H21"
            stroke="#E040C0"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="15.8" cy="18.9" r="1.4" fill="#E040C0" />
        </svg>
      </div>
    );
  }

  const textSize = size === 'lg' ? 'text-[22px]' : 'text-[17px]';
  return (
    <div className={`inline-flex items-center select-none tracking-[-0.04em] font-black leading-none text-slate-950 ${textSize}`}>
      <span>iDLiST</span>
      <span className="text-[#E040C0] mx-[0.5px]">a</span>
      <span>CK</span>
    </div>
  );
}
