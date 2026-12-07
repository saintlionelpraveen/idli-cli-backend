import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  HardDrive,
} from 'lucide-react';
import { formatRelativeTime, getStatusStyle } from '../api.js';
import { DotMatrixChart, MiniSparkBars } from './DotMatrixChart.jsx';
import { DeployMatrixPanel } from './DeployMatrixPanel.jsx';
import { Pagination, usePagination } from './Pagination.jsx';

function formatGiB(mi) {
  if (!mi) return '0 MiB';
  if (mi >= 1024) return `${(mi / 1024).toFixed(1)} GiB`;
  return `${mi} MiB`;
}

export function OverviewView({
  viewer,
  workspaces = [],
  deployments = [],
  nodes = [],
  controlPlane = null,
  deployStats = null,
  deployTimeline = null,
  auditLogs = [],
  onOpenDeployments,
  onInspectDeployment,
}) {
  const isAdmin = Boolean(viewer?.isAdmin);
  const [nodeMetricFilter, setNodeMetricFilter] = useState('all'); // all | cpu | memory | pods
  const [cpMetricFilter, setCpMetricFilter] = useState('health'); // health | restarts

  const lbPagination = usePagination(workspaces, 5);
  const recentDepPagination = usePagination(deployments, 5);
  const recentAuditPagination = usePagination(auditLogs, 5);

  const activeApps = deployments.filter((d) => String(d.status).toLowerCase() !== 'stopped');
  const deployedCount = deployments.filter((d) => d.status === 'Deployed').length;
  const maxApps = Number(viewer?.maxApps ?? 5);
  const ownWs = workspaces[0];
  const usedApps = isAdmin ? activeApps.length : Number(ownWs?.activeApps ?? activeApps.length);
  const quotaLeft = Math.max(0, maxApps - usedApps);
  const totalRunningPods = deployments.reduce((acc, d) => acc + Number(d.running_replicas || 0), 0);

  const stats = deployStats || {
    totalDeploys: deployments.length,
    deployedDeploys: deployedCount,
    failedDeploys: deployments.filter((d) => d.status === 'Failed').length,
    successRatePct:
      deployments.length > 0 ? Math.round((deployedCount / deployments.length) * 100) : 100,
  };

  const metrics = isAdmin
    ? [
        {
          label: 'ACTIVE FLEET APPS',
          value: activeApps.length,
          sub: `${deployedCount} live · ${deployments.length} total workloads`,
          bars: [35, 58, 92, 66, 80],
          accentIndex: 2,
          tone: 'magenta',
        },
        {
          label: 'RUNNING REPLICAS',
          value: totalRunningPods,
          sub: `${nodes.filter((n) => n.ready).length}/${nodes.length || 0} worker nodes ready`,
          bars: [45, 86, 62, 95, 70],
          accentIndex: 3,
          tone: 'slate',
        },
        {
          label: 'TENANT WORKSPACES',
          value: workspaces.length,
          sub: 'Isolated developer namespaces',
          bars: [30, 52, 74, 88, 60],
          accentIndex: 3,
          tone: 'magenta',
        },
        {
          label: 'FLEET SUCCESS RATE',
          value: `${stats.successRatePct}%`,
          sub: `${stats.deployedDeploys} succeeded · ${stats.failedDeploys} failed`,
          bars: [50, 72, 85, 94, 100],
          accentIndex: 4,
          tone: stats.failedDeploys > 0 ? 'magenta' : 'emerald',
        },
      ]
    : [
        {
          label: 'ACTIVE APPS',
          value: activeApps.length,
          sub: `${deployedCount} live · ${deployments.length} total apps`,
          bars: [32, 60, 88, 52, 74],
          accentIndex: 2,
          tone: 'magenta',
        },
        {
          label: 'QUOTA LEFT',
          value: `${quotaLeft} / ${maxApps}`,
          sub: `${usedApps} active of ${maxApps} workspace slots`,
          bars: [80, 64, 48, Math.max(20, Math.round((quotaLeft / Math.max(1, maxApps)) * 100)), 62],
          accentIndex: 3,
          tone: 'slate',
        },
        {
          label: 'DEPLOY SUCCESS RATE',
          value: stats.totalDeploys > 0 ? `${stats.successRatePct}%` : '—',
          sub: `${stats.totalDeploys} deploy${stats.totalDeploys === 1 ? '' : 's'} · ${stats.failedDeploys} failed`,
          bars: [54, 70, 82, 90, 96],
          accentIndex: 4,
          tone: 'emerald',
        },
      ];

  // Build Worker Nodes Dot-Matrix groups (Admin)
  const nodeMatrix = useMemo(() => {
    const readyNodes = nodes.filter((n) => n.ready).length;
    const avgCpu =
      nodes.length > 0
        ? (nodes.reduce((s, n) => s + Number(n.cpuPct || 0), 0) / nodes.length).toFixed(1)
        : '0';
    const avgMem =
      nodes.length > 0
        ? (nodes.reduce((s, n) => s + Number(n.memPct || 0), 0) / nodes.length).toFixed(1)
        : '0';
    const totalPods = nodes.reduce((s, n) => s + Number(n.podCount || 0), 0);

    const maxPods = Math.max(12, ...nodes.map((n) => Number(n.podCount || 0)));

    const groups = nodes.map((nd) => {
      const cpuPct = Math.round(Number(nd.cpuPct || 0));
      const memPct = Math.round(Number(nd.memPct || 0));
      const podPct = Math.min(100, Math.round((Number(nd.podCount || 0) / maxPods) * 100));
      const readyPct = nd.ready ? 100 : 15;

      let columns = [];
      if (nodeMetricFilter === 'cpu') {
        columns = [
          { key: 'cpu-a', value: cpuPct, color: '#D93AB0', ghostColor: '#F6ECF3' },
          { key: 'cpu-b', value: cpuPct, color: '#E040C0', ghostColor: '#F6ECF3' },
          { key: 'cpu-c', value: cpuPct, color: '#F0ABFC', ghostColor: '#F6ECF3' },
          { key: 'headroom', value: Math.max(0, 100 - cpuPct), color: '#E2E8F0', ghostColor: '#F6ECF3' },
        ];
      } else if (nodeMetricFilter === 'memory') {
        columns = [
          { key: 'mem-a', value: memPct, color: '#0F172A', ghostColor: '#F6ECF3' },
          { key: 'mem-b', value: memPct, color: '#1E293B', ghostColor: '#F6ECF3' },
          { key: 'mem-c', value: memPct, color: '#475569', ghostColor: '#F6ECF3' },
          { key: 'headroom', value: Math.max(0, 100 - memPct), color: '#E2E8F0', ghostColor: '#F6ECF3' },
        ];
      } else if (nodeMetricFilter === 'pods') {
        columns = [
          { key: 'pods-a', value: podPct, color: '#A855F7', ghostColor: '#F6ECF3' },
          { key: 'pods-b', value: podPct, color: '#A855F7', ghostColor: '#F6ECF3' },
          { key: 'ready-a', value: readyPct, color: nd.ready ? '#10B981' : '#E11D48', ghostColor: '#F6ECF3' },
          { key: 'ready-b', value: readyPct, color: nd.ready ? '#34D399' : '#E11D48', ghostColor: '#F6ECF3' },
        ];
      } else {
        columns = [
          { key: 'cpu-1', value: cpuPct, color: '#D93AB0', ghostColor: '#F6ECF3' },
          { key: 'cpu-2', value: cpuPct, color: '#E040C0', ghostColor: '#F6ECF3' },
          { key: 'mem-1', value: memPct, color: '#0F172A', ghostColor: '#F6ECF3' },
          { key: 'mem-2', value: memPct, color: '#334155', ghostColor: '#F6ECF3' },
          { key: 'pods-1', value: podPct, color: '#A855F7', ghostColor: '#F6ECF3' },
          { key: 'ready', value: readyPct, color: nd.ready ? '#10B981' : '#E11D48', ghostColor: '#F6ECF3' },
        ];
      }

      return {
        key: nd.name,
        label: nd.name,
        sublabel: nd.ip || '',
        statusDot: nd.ready ? 'bg-emerald-500' : 'bg-rose-500',
        columns,
        tooltipTitle: `${nd.name} (${(nd.roles || ['worker']).join(',')})`,
        tooltipItems: [
          { label: 'CPU', value: `${nd.cpuUsedM || 0}m (${cpuPct}%)`, color: '#D93AB0' },
          { label: 'Memory', value: `${formatGiB(nd.memUsedMi)} (${memPct}%)`, color: '#0F172A' },
          { label: 'Pods', value: `${nd.runningPodCount ?? nd.podCount ?? 0} live`, color: '#A855F7' },
          { label: 'State', value: nd.ready ? 'Ready' : 'NotReady', color: nd.ready ? '#10B981' : '#E11D48' },
        ],
      };
    });

    const headline =
      nodeMetricFilter === 'cpu'
        ? `${avgCpu}% Avg CPU (${readyNodes}/${nodes.length || 0} Ready)`
        : nodeMetricFilter === 'memory'
        ? `${avgMem}% Avg Memory`
        : nodeMetricFilter === 'pods'
        ? `${totalPods} Scheduled Pods`
        : `${readyNodes}/${nodes.length || 0} Ready · ${avgCpu}% CPU · ${avgMem}% RAM`;

    const legend =
      nodeMetricFilter === 'cpu'
        ? [
            { label: 'CPU Used %', color: '#D93AB0' },
            { label: 'Free Headroom %', color: '#E2E8F0' },
          ]
        : nodeMetricFilter === 'memory'
        ? [
            { label: 'Memory Used %', color: '#0F172A' },
            { label: 'Free Headroom %', color: '#E2E8F0' },
          ]
        : nodeMetricFilter === 'pods'
        ? [
            { label: 'Pod Density', color: '#A855F7' },
            { label: 'Node Ready', color: '#10B981' },
          ]
        : [
            { label: 'CPU %', color: '#D93AB0' },
            { label: 'Memory %', color: '#0F172A' },
            { label: 'Pod Load', color: '#A855F7' },
            { label: 'Node Ready', color: '#10B981' },
          ];

    return { groups, headline, legend };
  }, [nodes, nodeMetricFilter]);

  // Build Control Plane Dot-Matrix groups (Admin)
  const cpMatrix = useMemo(() => {
    const rawList = controlPlane?.components || [];
    const fallbackList = [
      { name: 'mariadb', namespace: 'idlistack-auth', ready: controlPlane?.mariadb ? '1/1' : '0/1', ok: Boolean(controlPlane?.mariadb), restarts: 0, score: controlPlane?.mariadb ? 100 : 0 },
      { name: 'signer', namespace: 'idlistack-auth', ready: controlPlane?.teleportSigner ? '1/1' : '0/1', ok: Boolean(controlPlane?.teleportSigner), restarts: 0, score: controlPlane?.teleportSigner ? 100 : 0 },
      { name: 'tbot', namespace: 'idlistack-auth', ready: controlPlane?.teleportBot ? '1/1' : '0/1', ok: Boolean(controlPlane?.teleportBot), restarts: 0, score: controlPlane?.teleportBot ? 100 : 0 },
      { name: 'build-gw', namespace: 'idlistack-saas', ready: controlPlane?.buildGateway ? '1/1' : '0/1', ok: Boolean(controlPlane?.buildGateway), restarts: 0, score: controlPlane?.buildGateway ? 100 : 0 },
    ];
    const items = rawList.length > 0 ? rawList : controlPlane ? fallbackList : [];

    const groups = items.slice(0, 8).map((cp) => {
      const score = Number(cp.score ?? (cp.ok ? 100 : 0));
      const restarts = Number(cp.restarts || 0);
      const shortName = cp.name;
      const columns =
        cpMetricFilter === 'restarts'
          ? [
              { key: 'restarts', value: restarts, color: restarts > 0 ? '#E11D48' : '#10B981', ghostColor: '#F6ECF3' },
              { key: 'ok', value: cp.ok ? 1 : 0, color: '#D93AB0', ghostColor: '#F6ECF3' },
            ]
          : [
              { key: 'score-a', value: score, color: cp.ok ? '#D93AB0' : '#E11D48', ghostColor: '#F6ECF3' },
              { key: 'score-b', value: cp.ok ? 100 : 0, color: '#0F172A', ghostColor: '#F6ECF3' },
            ];

      return {
        key: `${cp.namespace}-${cp.name}`,
        label: shortName,
        statusDot: cp.ok ? 'bg-emerald-500' : 'bg-rose-500',
        columns,
        tooltipTitle: `${cp.name} (${cp.namespace})`,
        tooltipItems: [
          { label: 'Ready Pods', value: cp.ready || (cp.ok ? '1/1' : '0/1'), color: '#D93AB0' },
          { label: 'Health Score', value: `${score}%`, color: '#0F172A' },
          { label: 'Restarts', value: restarts, color: restarts > 0 ? '#E11D48' : '#10B981' },
        ],
      };
    });

    const healthyCount = items.filter((c) => c.ok).length;
    const headline =
      controlPlane != null
        ? `${controlPlane.corePodsReady}/${controlPlane.corePodsTotal} Core Pods · ${healthyCount}/${items.length} OK`
        : 'Waiting for telemetry';

    return { groups, headline };
  }, [controlPlane, cpMetricFilter]);

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-slate-600">
            {isAdmin ? 'Cluster Fleet · Admin Telemetry' : 'Workspace Metrics'}
          </div>
          <h1 className="text-[23px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
            Overview
          </h1>
          <p className="text-[13px] text-slate-600 mt-1">
            {isAdmin
              ? 'Live worker-node dot-matrix telemetry, control-plane health, fleet rollout analytics, and tenant usage.'
              : `Live deployment analytics, success rate, and workspace quota for ${viewer?.email}.`}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenDeployments}
          className="idli-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] self-start sm:self-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-2"
        >
          <span>View All Deployments</span>
          <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Top KPI Cards with layered depth shadows & mini sparklines */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          isAdmin ? 'xl:grid-cols-4' : 'md:grid-cols-3'
        } gap-5`}
      >
        {metrics.map((m) => (
          <div
            key={m.label}
            className="idli-card idli-card-hover p-5 flex items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-500">
                {m.label}
              </div>
              <div className="text-[27px] font-semibold text-slate-900 mt-1.5 tabular-nums leading-tight">
                {m.value}
              </div>
              <div className="text-[11.5px] text-slate-600 mt-1.5 truncate">{m.sub}</div>
            </div>
            <MiniSparkBars bars={m.bars} accentIndex={m.accentIndex} tone={m.tone} />
          </div>
        ))}
      </div>

      {/* Admin Live Dot-Matrix Cluster Charts */}
      {isAdmin && (
        <div className="space-y-5">
          {/* Worker Nodes Matrix + Control Plane Matrix */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-6">
              <DotMatrixChart
                title="WORKER NODES TELEMETRY MATRIX"
                headlineLabel="Cluster Mesh"
                headlineValue={nodeMatrix.headline}
                legend={nodeMatrix.legend}
                rows={10}
                maxValue={100}
                ySuffix="%"
                groups={nodeMatrix.groups}
                emptyMessage="Node metrics unavailable."
                filters={
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100/80 border border-[#E7EAF0]">
                    {[
                      { value: 'all', label: 'All' },
                      { value: 'cpu', label: 'CPU' },
                      { value: 'memory', label: 'RAM' },
                      { value: 'pods', label: 'Pods' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={nodeMetricFilter === opt.value}
                        onClick={() => setNodeMetricFilter(opt.value)}
                        className={`px-2.5 py-1 rounded-md text-[11.5px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] ${
                          nodeMetricFilter === opt.value
                            ? 'bg-white text-slate-900 font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.08)]'
                            : 'text-slate-600 hover:text-slate-900 font-medium'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                }
              />
            </div>

            <div className="xl:col-span-6">
              <DotMatrixChart
                title="CONTROL PLANE HEALTH MATRIX"
                headlineLabel="Core Systems"
                headlineValue={cpMatrix.headline}
                legend={
                  cpMetricFilter === 'restarts'
                    ? [
                        { label: 'Restarts', color: '#E11D48' },
                        { label: 'Online', color: '#D93AB0' },
                      ]
                    : [
                        { label: 'Service Health %', color: '#D93AB0' },
                        { label: 'Ready State', color: '#0F172A' },
                      ]
                }
                rows={10}
                maxValue={cpMetricFilter === 'restarts' ? 4 : 100}
                ySuffix={cpMetricFilter === 'restarts' ? '' : '%'}
                groups={cpMatrix.groups}
                emptyMessage="Control plane telemetry loading."
                filters={
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100/80 border border-[#E7EAF0]">
                    {[
                      { value: 'health', label: 'Health' },
                      { value: 'restarts', label: 'Restarts' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={cpMetricFilter === opt.value}
                        onClick={() => setCpMetricFilter(opt.value)}
                        className={`px-2.5 py-1 rounded-md text-[11.5px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] ${
                          cpMetricFilter === opt.value
                            ? 'bg-white text-slate-900 font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.08)]'
                            : 'text-slate-600 hover:text-slate-900 font-medium'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                }
              />
            </div>
          </div>

          {/* Cluster-wide Deployment Telemetry Dot Matrix */}
          <DeployMatrixPanel
            title="CLUSTER DEPLOYMENT TELEMETRY MATRIX"
            deployTimeline={deployTimeline}
            deployments={deployments}
            auditLogs={auditLogs}
            deployStats={stats}
          />

          {/* Per-Tenant Resource Leaderboard with Pagination */}
          {workspaces.length > 0 && (
            <div className="idli-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                  <HardDrive className="w-4 h-4 text-[#E040C0]" aria-hidden="true" />
                  Per-Tenant Resource Leaderboard
                </span>
                <span className="text-[11.5px] text-slate-500">Live usage vs workspace quota</span>
              </div>

              {/* Mobile stacked cards */}
              <div className="md:hidden divide-y divide-[#F1F3F5]">
                {lbPagination.pageItems.map((ws) => (
                  <div key={ws.email} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold text-slate-900 truncate">
                          {ws.fullName || ws.email}
                        </div>
                        <div className="text-[11.5px] text-slate-500 truncate">{ws.email}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11.5px] font-medium shrink-0">
                        {ws.successRatePct ?? 100}% ({ws.totalDeploys || 0})
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[12px]">
                      <div className="rounded-lg bg-slate-50/80 px-2.5 py-1.5">
                        <div className="text-[10.5px] uppercase tracking-wide text-slate-500">Apps / Quota</div>
                        <div className="font-medium text-slate-800 mt-0.5">
                          <span className="font-semibold">{ws.activeApps}</span> active ·{' '}
                          {ws.quotaLeft ?? Math.max(0, (ws.maxApps ?? 5) - (ws.activeApps || 0))}/
                          {ws.maxApps ?? 5} left
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50/80 px-2.5 py-1.5">
                        <div className="text-[10.5px] uppercase tracking-wide text-slate-500">CPU / Storage</div>
                        <div className="font-mono text-slate-800 mt-0.5">
                          {ws.cpuUsedM || 0}m · {ws.storageGi ? `${ws.storageGi} GiB` : '—'}
                        </div>
                      </div>
                    </div>
                    <div className="text-[11.5px] font-mono text-slate-700">
                      RAM: {ws.memUsedMi || 0} MiB
                      {ws.memLimitMi ? (
                        <span className="text-slate-500"> / {ws.memLimitMi} MiB</span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="bg-slate-50/90 border-b border-[#EAECEF] text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Tenant</th>
                      <th className="px-4 py-2.5 font-medium">Apps / Quota Left</th>
                      <th className="px-4 py-2.5 font-medium">Live CPU</th>
                      <th className="px-4 py-2.5 font-medium">Live Memory</th>
                      <th className="px-4 py-2.5 font-medium">PVC Storage</th>
                      <th className="px-4 py-2.5 font-medium">Deploy Success</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F5]">
                    {lbPagination.pageItems.map((ws) => (
                      <tr key={ws.email} className="hover:bg-[#FDF4FB]/35 transition-colors">
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{ws.fullName || ws.email}</div>
                          <div className="text-[11px] text-slate-500">{ws.email}</div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          <span className="font-semibold">{ws.activeApps}</span> active ·{' '}
                          <span className="text-slate-600">
                            {ws.quotaLeft ?? Math.max(0, (ws.maxApps ?? 5) - (ws.activeApps || 0))}/
                            {ws.maxApps ?? 5} left
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{ws.cpuUsedM || 0}m</td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">
                          {ws.memUsedMi || 0} MiB
                          {ws.memLimitMi ? (
                            <span className="text-slate-500"> / {ws.memLimitMi} MiB</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">
                          {ws.storageGi ? `${ws.storageGi} GiB` : '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium">
                            {ws.successRatePct ?? 100}% ({ws.totalDeploys || 0})
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={lbPagination.page}
                totalPages={lbPagination.totalPages}
                totalItems={lbPagination.totalItems}
                pageSize={lbPagination.pageSize}
                onPageChange={lbPagination.setPage}
              />
            </div>
          )}
        </div>
      )}

      {/* Standard User Hero Deployments Dot-Matrix Graph with Filters */}
      {!isAdmin && (
        <DeployMatrixPanel
          title="MY DEPLOYMENTS METRICS"
          deployTimeline={deployTimeline}
          deployments={deployments}
          auditLogs={auditLogs}
          deployStats={stats}
        />
      )}

      {/* Recent Rollouts & Audit with Pagination */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="idli-card overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-slate-900">Recent Deployments</h2>
              <button
                type="button"
                onClick={onOpenDeployments}
                className="text-[12px] font-medium text-[#C0269B] hover:text-[#9D1E7F] hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
              >
                Browse cards
              </button>
            </div>
            <div className="divide-y divide-[#F1F3F5]">
              {deployments.length === 0 ? (
                <div className="px-5 py-8 text-center text-[13px] text-slate-500">
                  No active deployments in this workspace yet.
                </div>
              ) : (
                recentDepPagination.pageItems.map((dep) => {
                  const st = getStatusStyle(dep.status);
                  return (
                    <button
                      key={dep.name}
                      type="button"
                      onClick={() => onInspectDeployment(dep, isAdmin ? 'pods' : 'info')}
                      className="w-full px-5 py-3 flex items-center justify-between text-left hover:bg-[#FDF4FB]/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#C0269B]"
                    >
                      <div className="min-w-0 pr-3">
                        <div className="text-[13.5px] font-medium text-slate-900 truncate">
                          {dep.app_name}
                        </div>
                        <div className="text-[11.5px] text-slate-500 font-mono truncate">
                          {dep.cli_namespace}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {isAdmin && (
                          <span className="text-[12px] text-slate-500">
                            {dep.running_replicas}/{dep.replicas}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${st.badge}`}
                        >
                          {st.label}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
          <Pagination
            page={recentDepPagination.page}
            totalPages={recentDepPagination.totalPages}
            totalItems={recentDepPagination.totalItems}
            pageSize={recentDepPagination.pageSize}
            onPageChange={recentDepPagination.setPage}
            compact
          />
        </div>

        <div className="idli-card overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                <Activity className="w-4 h-4 text-[#E040C0]" aria-hidden="true" />
                Latest Audit Trail
              </span>
              <span className="text-[11.5px] text-slate-500">CLI &amp; Portal</span>
            </div>
            <div className="divide-y divide-[#F1F3F5]">
              {auditLogs.length === 0 ? (
                <div className="px-5 py-8 text-center text-[13px] text-slate-500">
                  No audit events recorded yet.
                </div>
              ) : (
                recentAuditPagination.pageItems.map((log) => (
                  <div
                    key={log.name}
                    className="px-5 py-3 flex items-start justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-slate-900 uppercase">
                        {log.action}{' '}
                        <span className="normal-case font-normal text-slate-600">
                          · {log.target_namespace || log.user}
                        </span>
                      </div>
                      <p className="text-[12px] text-slate-600 truncate mt-0.5">{log.details}</p>
                    </div>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {formatRelativeTime(log.timestamp)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
          <Pagination
            page={recentAuditPagination.page}
            totalPages={recentAuditPagination.totalPages}
            totalItems={recentAuditPagination.totalItems}
            pageSize={recentAuditPagination.pageSize}
            onPageChange={recentAuditPagination.setPage}
            compact
          />
        </div>
      </div>
    </div>
  );
}
