import React from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

/**
 * Accessible non-blocking toast queue anchored cleanly within any mobile/desktop viewport.
 */
export function ToastHost({ toasts = [], onDismiss }) {
  if (!toasts.length) return null;

  const stack = (
    <div
      aria-live="polite"
      aria-relevant="additions text"
      className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[min(360px,calc(100vw-2rem))] pointer-events-none"
    >
      {toasts.map((t) => {
        const isErr = t.type === 'err';
        return (
          <div
            key={t.id}
            role={isErr ? 'alert' : 'status'}
            className={`pointer-events-auto idli-fade-up rounded-xl border px-3.5 py-2.5 shadow-lg backdrop-blur-md flex items-center justify-between gap-2.5 text-[12.5px] ${
              isErr
                ? 'bg-rose-50/95 border-rose-200 text-rose-800'
                : 'bg-white/95 border-[#E8D8E4] text-slate-800'
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0 font-medium">
              {isErr ? (
                <AlertTriangle aria-hidden="true" className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <CheckCircle2 aria-hidden="true" className="w-4 h-4 text-emerald-600 shrink-0" />
              )}
              <span className="truncate">{t.text}</span>
            </span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss message"
              className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-black/5 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
            >
              <X aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(stack, document.body) : stack;
}
