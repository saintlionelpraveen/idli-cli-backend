import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Stateful pagination helper for tables and card grids.
 */
export function usePagination(items = [], defaultPageSize = 5, resetDeps = []) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  // Reset to page 1 when upstream filters/search change
  useEffect(() => {
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, resetDeps);

  // Clamp current page if items shrink after deletions or updates
  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const safePage = Math.min(Math.max(1, page), totalPages);
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, safePage, pageSize]);

  return {
    page: safePage,
    setPage,
    pageSize,
    setPageSize: (nextSize) => {
      setPageSize(Number(nextSize) || defaultPageSize);
      setPage(1);
    },
    totalItems,
    totalPages,
    pageItems,
  };
}

function buildPageNumbers(current, total) {
  if (total <= 5) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push('ellipsis-left');
  for (let p = left; p <= right; p += 1) pages.push(p);
  if (right < total - 1) pages.push('ellipsis-right');
  pages.push(total);
  return pages;
}

/**
 * Unified pagination footer for tables (embedded) and card grids (standalone).
 */
export function Pagination({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [5, 10, 20],
  variant = 'embedded', // 'embedded' | 'standalone'
  compact = false,
}) {
  if (totalItems === 0) return null;

  const startIdx = (page - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, page * pageSize);
  const pageTokens = buildPageNumbers(page, totalPages);

  const shellCls =
    variant === 'standalone'
      ? 'idli-card px-4 py-3 flex flex-wrap items-center justify-between gap-3'
      : 'px-4 py-2.5 bg-slate-50/75 border-t border-[#EEF0F4] flex flex-wrap items-center justify-between gap-3';

  return (
    <div className={shellCls}>
      <div className="flex items-center gap-3 text-[12px] text-slate-500">
        <span className="tabular-nums">
          Showing <span className="font-semibold text-slate-800">{startIdx}</span>–
          <span className="font-semibold text-slate-800">{endIdx}</span> of{' '}
          <span className="font-semibold text-slate-800">{totalItems}</span>
        </span>

        {onPageSizeChange && !compact && (
          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-500">
            <span className="hidden sm:inline">Rows:</span>
            <select
              aria-label="Items per page"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="px-2 py-1 rounded-lg border border-[#E4E7EC] bg-white text-[11.5px] font-medium text-slate-700 shadow-xs focus:outline-none focus:border-[#E040C0] transition-colors"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} / page
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E4E7EC] bg-white hover:bg-slate-50 text-[12px] font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.04)] disabled:opacity-40 disabled:pointer-events-none transition-all duration-150"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          {!compact && <span className="hidden sm:inline">Prev</span>}
        </button>

        <div className="flex items-center gap-1">
          {pageTokens.map((tok) =>
            typeof tok === 'string' ? (
              <span key={tok} className="px-1.5 text-[12px] text-slate-400 select-none">
                …
              </span>
            ) : (
              <button
                key={tok}
                type="button"
                onClick={() => onPageChange(tok)}
                aria-current={tok === page ? 'page' : undefined}
                className={`min-w-[28px] h-7 px-2 rounded-lg text-[12px] font-medium tabular-nums transition-all duration-150 ${
                  tok === page
                    ? 'bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] font-semibold shadow-[0_2px_6px_-1px_rgba(224,64,192,0.25)]'
                    : 'border border-transparent text-slate-600 hover:bg-white hover:border-[#E4E7EC] hover:text-slate-900'
                }`}
              >
                {tok}
              </button>
            )
          )}
        </div>

        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E4E7EC] bg-white hover:bg-slate-50 text-[12px] font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.04)] disabled:opacity-40 disabled:pointer-events-none transition-all duration-150"
        >
          {!compact && <span className="hidden sm:inline">Next</span>}
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
