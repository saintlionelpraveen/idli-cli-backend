import React, { useMemo, useState } from 'react';
import { DotMatrixChart } from './DotMatrixChart.jsx';

function SegmentedPills({ options, value, onChange }) {
  return (
    <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-50 border border-[#EAECEF]">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`px-2.5 py-1 rounded-md text-[11.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] ${
              active
                ? 'bg-white text-slate-900 font-semibold shadow-xs border border-[#EAECEF]/70'
                : 'text-slate-600 hover:text-slate-900 font-medium'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Computes client-side timeline buckets identical to backend _build_deploy_timeline
 * when the user filters down to an individual application.
 */
function buildFilteredTimeline(deployments, auditLogs, appName, rangeKey) {
  const hoursTotal = rangeKey === '24h' ? 24 : rangeKey === '30d' ? 24 * 30 : 24 * 7;
  const numBuckets = rangeKey === '24h' ? 12 : rangeKey === '30d' ? 10 : 7;
  const nowMs = Date.now();
  const startMs = nowMs - hoursTotal * 3600 * 1000;
  const stepMs = (hoursTotal * 3600 * 1000) / numBuckets;

  const targetDeps =
    !appName || appName === 'all'
      ? deployments
      : deployments.filter((d) => d.app_name === appName || d.name === appName);
  const targetNs = new Set(targetDeps.map((d) => d.cli_namespace).filter(Boolean));
  const targetLogs =
    !appName || appName === 'all'
      ? auditLogs
      : auditLogs.filter(
          (l) => targetNs.has(l.target_namespace) || String(l.details || '').includes(appName)
        );

  const buckets = Array.from({ length: numBuckets }).map((_, idx) => {
    const dt = new Date(startMs + (idx + 1) * stepMs);
    const label =
      rangeKey === '24h'
        ? dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
        : rangeKey === '30d'
        ? dt.toLocaleDateString([], { month: 'short', day: 'numeric' })
        : dt.toLocaleDateString([], { weekday: 'short' });
    return { label, deployed: 0, failed: 0, stopped: 0, actions: 0, total: 0 };
  });

  const slotOf = (ts) => {
    if (!ts) return -1;
    const ms = new Date(String(ts).replace(' ', 'T')).getTime();
    if (Number.isNaN(ms) || ms < startMs || ms > nowMs) return -1;
    return Math.min(numBuckets - 1, Math.max(0, Math.floor((ms - startMs) / stepMs)));
  };

  for (const d of targetDeps) {
    const idx = slotOf(d.deployed_at || d.last_action_time || d.creation);
    if (idx < 0) continue;
    const st = String(d.status || '').toLowerCase();
    if (st === 'deployed') buckets[idx].deployed += 1;
    else if (st === 'failed') buckets[idx].failed += 1;
    else if (st === 'stopped') buckets[idx].stopped += 1;
    buckets[idx].total += 1;
  }

  for (const l of targetLogs) {
    const idx = slotOf(l.timestamp);
    if (idx >= 0) buckets[idx].actions += 1;
  }
  return buckets;
}

export function DeployMatrixPanel({
  title = 'DEPLOYMENT ACTIVITY MATRIX',
  deployTimeline = null,
  deployments = [],
  auditLogs = [],
  deployStats = null,
}) {
  const [rangeKey, setRangeKey] = useState('7d');
  const [statusFilter, setStatusFilter] = useState('all'); // all | deployed | failed
  const [appFilter, setAppFilter] = useState('all');

  const appNames = useMemo(() => {
    const set = new Set(deployments.map((d) => d.app_name).filter(Boolean));
    return Array.from(set).sort();
  }, [deployments]);

  const rawBuckets = useMemo(() => {
    if (appFilter !== 'all') {
      return buildFilteredTimeline(deployments, auditLogs, appFilter, rangeKey);
    }
    const serverSeries = deployTimeline?.[rangeKey];
    if (Array.isArray(serverSeries) && serverSeries.length > 0) {
      return serverSeries;
    }
    return buildFilteredTimeline(deployments, auditLogs, 'all', rangeKey).map((b, i) => ({
      ...b,
      label: b.label || `${i + 1}`,
    }));
  }, [appFilter, deployTimeline, deployments, auditLogs, rangeKey]);

  const totalDeployedInView = rawBuckets.reduce((s, b) => s + Number(b.deployed || 0), 0);
  const totalFailedInView = rawBuckets.reduce((s, b) => s + Number(b.failed || 0), 0);
  const totalActionsInView = rawBuckets.reduce((s, b) => s + Number(b.actions || 0), 0);

  const headlineNum =
    statusFilter === 'deployed'
      ? `${totalDeployedInView} Succeeded`
      : statusFilter === 'failed'
      ? `${totalFailedInView} Failed`
      : `${deployStats?.totalDeploys ?? totalDeployedInView + totalFailedInView} Total · ${
          totalActionsInView
        } Events`;

  const groups = useMemo(() => {
    return rawBuckets.map((b, idx) => {
      const columns =
        statusFilter === 'deployed'
          ? [
              { key: 'deployed', value: b.deployed, color: '#D93AB0', ghostColor: '#F6ECF3' },
              { key: 'actions', value: b.actions, color: '#F0ABFC', ghostColor: '#F6ECF3' },
            ]
          : statusFilter === 'failed'
          ? [
              { key: 'failed', value: b.failed, color: '#E11D48', ghostColor: '#FCEBF0' },
              { key: 'stopped', value: b.stopped, color: '#64748B', ghostColor: '#F3F4F6' },
            ]
          : [
              { key: 'deployed', value: b.deployed, color: '#D93AB0', ghostColor: '#F6ECF3' },
              { key: 'actions', value: b.actions, color: '#0F172A', ghostColor: '#F6ECF3' },
              { key: 'failed', value: b.failed, color: '#F43F5E', ghostColor: '#F6ECF3' },
            ];

      return {
        key: `${b.label}-${idx}`,
        label: b.label,
        columns,
        tooltipTitle: `${b.label}${appFilter !== 'all' ? ` · ${appFilter}` : ''}`,
        tooltipItems: [
          { label: 'Deployed', value: b.deployed || 0, color: '#D93AB0' },
          { label: 'Events', value: b.actions || 0, color: '#0F172A' },
          { label: 'Failed', value: b.failed || 0, color: '#F43F5E' },
        ],
      };
    });
  }, [rawBuckets, statusFilter, appFilter]);

  const legend =
    statusFilter === 'deployed'
      ? [
          { label: 'Deployed', color: '#D93AB0' },
          { label: 'Lifecycle Events', color: '#F0ABFC' },
        ]
      : statusFilter === 'failed'
      ? [
          { label: 'Failed', color: '#E11D48' },
          { label: 'Stopped', color: '#64748B' },
        ]
      : [
          { label: 'Deployed', color: '#D93AB0' },
          { label: 'Rollout Events', color: '#0F172A' },
          { label: 'Failed', color: '#F43F5E' },
        ];

  return (
    <DotMatrixChart
      title={title}
      headlineLabel="Window Summary"
      headlineValue={headlineNum}
      legend={legend}
      rows={10}
      maxValue={4}
      groups={groups}
      secondaryFilters={
        <div className="flex flex-wrap items-center gap-2">
          {appNames.length > 0 && (
            <select
              aria-label="Filter metrics by application"
              value={appFilter}
              onChange={(e) => setAppFilter(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-[#EAECEF] bg-white text-[11.5px] font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:border-[#C0269B]"
            >
              <option value="all">All Applications</option>
              {appNames.map((nm) => (
                <option key={nm} value={nm}>
                  {nm}
                </option>
              ))}
            </select>
          )}
          <SegmentedPills
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'deployed', label: 'Deployed' },
              { value: 'failed', label: 'Failed' },
            ]}
          />
        </div>
      }
      filters={
        <SegmentedPills
          value={rangeKey}
          onChange={setRangeKey}
          options={[
            { value: '24h', label: '24h' },
            { value: '7d', label: '7d' },
            { value: '30d', label: '30d' },
          ]}
        />
      }
    />
  );
}
