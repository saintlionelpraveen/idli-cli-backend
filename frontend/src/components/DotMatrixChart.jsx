import React, { useMemo, useState } from 'react';

/**
 * Miniature 5-bar vertical hairline sparkline matching KPI cards in reference layout.
 * @param {{ bars?: number[], accentIndex?: number, tone?: 'magenta' | 'slate' | 'emerald' }} props
 */
export function MiniSparkBars({ bars = [35, 62, 92, 54, 70], accentIndex = 2, tone = 'magenta' }) {
  const accentColor =
    tone === 'emerald'
      ? 'bg-emerald-500'
      : tone === 'slate'
      ? 'bg-slate-900'
      : 'bg-[#E040C0]';

  return (
    <div className="flex items-end gap-[5px] h-9 px-1 shrink-0" aria-hidden="true">
      {bars.map((val, idx) => {
        const h = Math.max(18, Math.min(100, Number(val || 0)));
        const isAccent = idx === accentIndex;
        return (
          <span
            key={idx}
            className={`w-[3px] rounded-full transition-all ${
              isAccent ? accentColor : 'bg-slate-200'
            }`}
            style={{ height: `${h}%` }}
          />
        );
      })}
    </div>
  );
}

/**
 * Interactive square dot-matrix / block chart modeled on the Sales Trend dot-grid reference,
 * styled cleanly in IdliStack blush-pink, magenta (#D93AB0), and deep slate ink.
 */
export function DotMatrixChart({
  title = 'METRICS TREND',
  headlineLabel = '',
  headlineValue = '',
  legend = [],
  filters = null,
  secondaryFilters = null,
  groups = [],
  rows = 12,
  maxValue = 100,
  ySuffix = '',
  emptyMessage = 'No live metrics available yet.',
}) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const computedMax = useMemo(() => {
    const rawVals = groups.flatMap((g) => (g.columns || []).map((c) => Number(c.value || 0)));
    const peak = rawVals.length > 0 ? Math.max(...rawVals) : 0;
    const base = Math.max(maxValue || 0, peak);
    if (ySuffix === '%') return Math.max(100, Math.ceil(base / 25) * 25);
    if (base <= 4) return 4;
    if (base <= 8) return 8;
    if (base <= 12) return 12;
    return Math.ceil(base / 4) * 4;
  }, [groups, maxValue, ySuffix]);

  const yTicks = useMemo(() => {
    const steps = 4;
    const out = [];
    for (let s = steps; s >= 0; s--) {
      const val = Math.round((computedMax * s) / steps);
      out.push(`${val}${ySuffix}`);
    }
    return out;
  }, [computedMax, ySuffix]);

  const activeIdx =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < groups.length ? hoveredIdx : null;
  const activeGroup = activeIdx !== null ? groups[activeIdx] : null;
  const totalSubCols = groups.reduce((acc, g) => acc + (g.columns?.length || 0), 0);
  const cellSizeCls =
    totalSubCols <= 16
      ? 'w-[10px] h-[10px] sm:w-[12px] sm:h-[12px]'
      : totalSubCols <= 28
      ? 'w-[8px] h-[8px] sm:w-[10px] sm:h-[10px]'
      : 'w-[6px] h-[6px] sm:w-[8px] sm:h-[8px]';

  return (
    <div className="idli-card p-5 flex flex-col justify-between">
      {/* Header row */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-semibold tracking-wider uppercase text-slate-500">
              {title}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {secondaryFilters}
            {filters}
          </div>
        </div>

        {/* Hero Readout + Legend Row */}
        <div className="flex flex-wrap items-baseline justify-between gap-3 pt-0.5">
          <div className="flex items-baseline gap-2 min-w-0">
            {headlineLabel && (
              <span className="text-[13px] text-slate-500 font-medium">{headlineLabel} :</span>
            )}
            <span className="text-[22px] sm:text-[24px] font-semibold text-slate-900 tracking-tight tabular-nums truncate">
              {headlineValue}
            </span>
          </div>

          {legend.length > 0 && (
            <div className="flex flex-wrap items-center gap-4 text-[11px] font-medium uppercase tracking-wide text-slate-500">
              {legend.map((item) => (
                <span key={item.label} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  <span>{item.label}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Matrix Grid Canvas */}
      {groups.length === 0 ? (
        <div className="h-[220px] flex items-center justify-center text-[13px] text-slate-500">
          {emptyMessage}
        </div>
      ) : (
        <div className="mt-5 relative select-none">
          <div className="sr-only" aria-live="polite">
            {activeGroup
              ? `${activeGroup.tooltipTitle || activeGroup.label}: ${(activeGroup.tooltipItems || [])
                  .map((ti) => `${ti.label} ${ti.value}`)
                  .join(', ')}`
              : ''}
          </div>
          <div className="overflow-x-auto pb-1">
            <div className={`flex gap-3 items-stretch ${groups.length > 8 ? 'min-w-[440px] sm:min-w-0' : ''}`}>
              {/* Y-Axis Scale */}
              <div className="flex flex-col justify-between text-right pr-1 pt-2 pb-[2px] text-[10.5px] font-medium text-slate-500 tabular-nums shrink-0 min-w-[34px]">
                {yTicks.map((tick, idx) => (
                  <div key={idx} className="flex items-center justify-end gap-1.5 leading-none">
                    <span>{tick}</span>
                    <span className="w-1 h-1 rounded-full bg-slate-300" />
                  </div>
                ))}
              </div>

              {/* Plot Area */}
              <div className="flex-1 min-w-0 relative">
                {/* Background horizontal dotted guides */}
                <div className="absolute inset-0 flex flex-col justify-between pointer-events-none py-[4px]">
                  {yTicks.map((_, idx) => (
                    <div
                      key={idx}
                      className="w-full border-b border-dashed border-slate-100"
                    />
                  ))}
                </div>

                {/* Vertical Columns Matrix */}
                <div
                  className="relative z-10 grid gap-2 sm:gap-3 items-end pt-2"
                  style={{
                    gridTemplateColumns: `repeat(${groups.length}, minmax(0, 1fr))`,
                  }}
                  onMouseLeave={() => setHoveredIdx(null)}
                >
                  {groups.map((grp, gIdx) => {
                    const isHovered = activeIdx === gIdx;
                    const cols = grp.columns || [];
                    const maxRowsFilled = cols.reduce((mx, c) => {
                      const ratio = computedMax > 0 ? Number(c.value || 0) / computedMax : 0;
                      const cnt = c.value > 0 ? Math.max(1, Math.round(ratio * rows)) : 0;
                      return Math.max(mx, Math.min(rows, cnt));
                    }, 0);
                    const ariaSummary = `${grp.tooltipTitle || grp.label}: ${
                      (grp.tooltipItems || [])
                        .map((ti) => `${ti.label} ${ti.value}`)
                        .join(', ') || 'No events'
                    }`;

                    return (
                      <div
                        key={grp.key || gIdx}
                        role="group"
                        aria-label={ariaSummary}
                        onMouseEnter={() => setHoveredIdx(gIdx)}
                        onFocus={() => setHoveredIdx(gIdx)}
                        onBlur={() => setHoveredIdx(null)}
                        tabIndex={0}
                        className="relative flex flex-col items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-1 cursor-pointer group"
                      >
                        {/* Dashed Hover Vertical Guide + Top Dot Indicator */}
                        {isHovered && (
                          <>
                            <div
                              className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 border-l border-dashed border-slate-400/80 pointer-events-none z-20"
                            />
                            <div
                              className="absolute -translate-x-1/2 left-1/2 w-2.5 h-2.5 rounded-full bg-slate-900 ring-2 ring-white shadow-xs pointer-events-none z-30"
                              style={{
                                bottom: `${Math.min(96, Math.max(8, (maxRowsFilled / rows) * 100))}%`,
                              }}
                            />
                          </>
                        )}

                        {/* Sub-columns cluster forming crisp dot-matrix */}
                        <div className="flex items-end justify-center gap-[3px] w-full">
                          {cols.map((col, cIdx) => {
                            const ratio =
                              computedMax > 0 ? Number(col.value || 0) / computedMax : 0;
                            const filledRows =
                              Number(col.value || 0) > 0
                                ? Math.min(rows, Math.max(1, Math.round(ratio * rows)))
                                : 0;
                            const activeColor = col.color || '#D93AB0';
                            const ghostColor = col.ghostColor || '#F6ECF3';

                            return (
                              <div
                                key={cIdx}
                                className="flex flex-col-reverse gap-[3px]"
                              >
                                {Array.from({ length: rows }).map((_, rIdx) => {
                                  const isFilled = rIdx < filledRows;
                                  return (
                                    <span
                                      key={rIdx}
                                      className={`${cellSizeCls} rounded-[2px] transition-colors duration-150`}
                                      style={{
                                        backgroundColor: isFilled ? activeColor : ghostColor,
                                        opacity:
                                          activeIdx !== null && !isHovered && !isFilled
                                            ? 0.55
                                            : activeIdx !== null && !isHovered && isFilled
                                            ? 0.65
                                            : 1,
                                      }}
                                    />
                                  );
                                })}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Floating White Tooltip Card matching Reference */}
                {activeGroup && (
                  <div
                    className="pointer-events-none absolute top-2 z-40 transition-all duration-150"
                    style={{
                      left: `${((activeIdx + 0.5) / groups.length) * 100}%`,
                      transform:
                        activeIdx >= groups.length * 0.65
                          ? 'translateX(-104%)'
                          : 'translateX(12px)',
                    }}
                  >
                    <div className="min-w-[148px] rounded-xl border border-[#EAECEF] bg-white shadow-[0_8px_24px_rgba(15,23,42,0.10)] overflow-hidden text-left">
                      <div className="px-3 py-1.5 bg-slate-50/80 border-b border-[#F1F3F5] flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-semibold text-slate-700 truncate">
                          {activeGroup.tooltipTitle || activeGroup.label}
                        </span>
                        {activeGroup.statusDot && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeGroup.statusDot}`}
                          />
                        )}
                      </div>
                      <div className="px-3 py-2 space-y-1">
                        {(activeGroup.tooltipItems || []).map((ti) => (
                          <div
                            key={ti.label}
                            className="flex items-center justify-between gap-3 text-[11.5px]"
                          >
                            <span className="inline-flex items-center gap-1.5 text-slate-500">
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: ti.color || '#D93AB0' }}
                              />
                              <span>{ti.label}</span>
                            </span>
                            <span className="font-semibold text-slate-900 tabular-nums">
                              {ti.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* X-Axis Labels */}
                <div
                  className="grid gap-2 sm:gap-3 mt-3 pt-1"
                  style={{
                    gridTemplateColumns: `repeat(${groups.length}, minmax(0, 1fr))`,
                  }}
                >
                  {groups.map((grp, gIdx) => {
                    const isHovered = activeIdx === gIdx;
                    return (
                      <div key={grp.key || gIdx} className="text-center min-w-0">
                        <div className="inline-flex items-center justify-center gap-1 max-w-full">
                          <span
                            className={`text-[10px] tracking-wide whitespace-nowrap ${
                              isHovered
                                ? 'font-semibold text-slate-900'
                                : 'font-medium text-slate-500'
                            }`}
                          >
                            {grp.label}
                          </span>
                        </div>
                        {grp.sublabel && (
                          <div className="text-[9.5px] font-mono text-slate-500 truncate mt-0.5">
                            {grp.sublabel}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <table className="sr-only" aria-label={title}>
            <thead>
              <tr>
                <th>Label</th>
                {(groups[0]?.tooltipItems || []).map((ti) => (
                  <th key={ti.label}>{ti.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((grp, gIdx) => (
                <tr key={grp.key || gIdx}>
                  <td>{grp.tooltipTitle || grp.label}</td>
                  {(grp.tooltipItems || []).map((ti) => (
                    <td key={ti.label}>{ti.value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
