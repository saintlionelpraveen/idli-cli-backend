import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

function getPageNumbers(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push('ellipsis-left');
  for (let p = start; p <= end; p += 1) pages.push(p);
  if (end < total - 1) pages.push('ellipsis-right');
  pages.push(total);
  return pages;
}

export function paginateItems(items, page, pageSize) {
  const list = Array.isArray(items) ? items : [];
  const size = Math.max(1, Number(pageSize) || 10);
  const totalItems = list.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / size));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const startIndex = (safePage - 1) * size;
  const endIndex = Math.min(startIndex + size, totalItems);
  return {
    page: safePage,
    pageSize: size,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
    items: list.slice(startIndex, endIndex),
  };
}

export function usePagination(items, initialPageSize = 6, resetDeps = []) {
  const pageSize = Math.max(1, Number(initialPageSize) || 6);
  const [page, setPage] = useState(1);

  const resetKey = JSON.stringify(resetDeps);
  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const slice = useMemo(
    () => paginateItems(items, page, pageSize),
    [items, page, pageSize],
  );

  useEffect(() => {
    if (page !== slice.page) {
      setPage(slice.page);
    }
  }, [page, slice.page]);

  return {
    page: slice.page,
    setPage,
    pageSize: slice.pageSize,
    totalItems: slice.totalItems,
    totalPages: slice.totalPages,
    startIndex: slice.startIndex,
    endIndex: slice.endIndex,
    pageItems: slice.items,
  };
}

/**
 * Shared accessible pagination footer for tables and card grids.
 */
export function Pagination({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  variant = 'embedded', // 'embedded' | 'standalone'
  compact = false,
}) {
  if (!totalItems && totalPages <= 1) return null;

  const safePage = Math.min(Math.max(1, page || 1), Math.max(1, totalPages || 1));
  const from = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const to = Math.min(safePage * pageSize, totalItems);
  const numbers = getPageNumbers(safePage, Math.max(1, totalPages || 1));

  const wrapperClass =
    variant === 'standalone'
      ? 'idli-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-3'
      : 'px-4 py-3 border-t border-[#F1F2F6] bg-[#FCFCFE]/90 flex flex-wrap items-center justify-between gap-3 rounded-b-xl';

  return (
    <div className={wrapperClass}>
      <div className="flex flex-wrap items-center gap-3 text-[12px] text-slate-600">
        <span>
          Showing <span className="font-semibold text-slate-800">{from}&ndash;{to}</span> of{' '}
          <span className="font-semibold text-slate-800">{totalItems}</span>
        </span>
      </div>

      <nav aria-label="Pagination" className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          aria-label="Previous page"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-[#E5E7EB] bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 disabled:opacity-40 disabled:pointer-events-none transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/40"
        >
          <ChevronLeft aria-hidden="true" className="w-3.5 h-3.5" />
          {!compact && <span>Prev</span>}
        </button>

        {!compact &&
          numbers.map((item) =>
            typeof item === 'string' ? (
              <span
                key={item}
                aria-hidden="true"
                className="px-1.5 text-[12px] text-slate-500 select-none"
              >
                &hellip;
              </span>
            ) : (
              <button
                key={item}
                type="button"
                aria-label={`Page ${item}`}
                aria-current={item === safePage ? 'page' : undefined}
                onClick={() => onPageChange(item)}
                className={`min-w-[30px] h-[30px] px-2 rounded-lg text-[12px] font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/40 ${
                  item === safePage
                    ? 'bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] font-semibold shadow-xs'
                    : 'bg-white border border-transparent text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                }`}
              >
                {item}
              </button>
            ),
          )}

        {compact && (
          <span className="px-2 text-[11.5px] font-medium text-slate-600">
            {safePage} / {Math.max(1, totalPages || 1)}
          </span>
        )}

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          aria-label="Next page"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border border-[#E5E7EB] bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 disabled:opacity-40 disabled:pointer-events-none transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/40"
        >
          {!compact && <span>Next</span>}
          <ChevronRight aria-hidden="true" className="w-3.5 h-3.5" />
        </button>
      </nav>
    </div>
  );
}
