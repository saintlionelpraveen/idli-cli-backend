import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  Cpu,
  HardDrive,
  Layers,
  Server,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { formatRelativeTime, getStatusStyle } from '../api.js';

function MeterBar({ pct = 0, colorClass = 'bg-[#E040C0]' }) {
  const safePct = Math.max(0, Math.min(100, Number(pct || 0)));
  const tone =
    safePct >= 85 ? 'bg-rose-500' : safePct >= 65 ? 'bg-amber-500' : colorClass;
  return (
    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
      <div
        className={`h-full rounded-full transition-all duration-500 ${tone}`}
        style={{ width: `${safePct}%` }}
      />
    </div>
  );
}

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
  alerts = [],
  controlPlane = null,
  deployStats = null,
  auditLogs = [],
  onOpenDeployments,
  onInspectDeployment,
}) {
  const isAdmin = Boolean(viewer?.isAdmin);
  const activeApps = deployments.filter((d) => String(d.status).toLowerCase() !== 'stopped');
  const deployedCount = deployments.filter((d) => d.status === 'Deployed').length;
  const maxApps = Number(viewer?.maxApps || 5);
  const ownWs = workspaces[0];
  const usedApps = isAdmin ? activeApps.length : Number(ownWs?.activeApps ?? activeApps.length);
  const quotaLeft = Math.max(0, maxApps - usedApps);
  const totalRunningPods = deployments.reduce((acc, d) => acc + Number(d.running_replicas || 0), 0);

  const stats = deployStats || {
    totalDeploys: deployments.length,
    deployedDeploys: deployedCount,
    failedDeploys: deployments.filter((d) => d.status === 'Failed').length,
    successRatePct: deployments.length > 0 ? Math.round((deployedCount / deployments.length) * 100) : 100,
  };

  const metrics = isAdmin
    ? [
        {
          label: 'Active Fleet Apps',
          value: activeApps.length,
          sub: `${deployedCount} Deployed · ${deployments.length} Total`,
          icon: Boxes,
        },
        {
          label: 'Running Replicas',
          value: totalRunningPods,
          sub: 'Live HA pods scheduled across K3s',
          icon: Server,
        },
        {
          label: 'Tenant Workspaces',
          value: workspaces.length,
          sub: 'Isolated developer sandboxes',
          icon: Users,
        },
        {
          label: 'Fleet Success Rate',
          value: `${stats.successRatePct}%`,
          sub: `${stats.deployedDeploys} succeeded · ${stats.failedDeploys} failed`,
          icon: TrendingUp,
        },
      ]
    : [
        {
          label: 'Active Apps',
          value: activeApps.length,
          sub: `${deployedCount} Live · ${deployments.length} Total`,
          icon: Boxes,
        },
        {
          label: 'Quota Left',
          value: `${quotaLeft} / ${maxApps}`,
          sub: `${usedApps} used of ${maxApps} workspace slots`,
          icon: Layers,
        },
        {
          label: 'Deploy Success Rate',
          value: stats.totalDeploys > 0 ? `${stats.successRatePct}%` : '—',
          sub: `${stats.totalDeploys} deploy${stats.totalDeploys === 1 ? '' : 's'} · ${stats.failedDeploys} failed`,
          icon: TrendingUp,
        },
      ];

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
            {isAdmin ? 'Cluster Fleet · Admin Telemetry' : 'Workspace Metrics'}
          </div>
          <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
            Overview
          </h1>
          <p className="text-[13px] text-slate-700 mt-1">
            {isAdmin
              ? 'Cluster-wide node utilization, deployment health alerts, control-plane status, and tenant resource usage.'
              : `Deployment reliability and remaining workspace quota for ${viewer?.email}.`}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenDeployments}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium self-start sm:self-auto transition-colors"
        >
          <span>View All Deployments</span>
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>

      {/* Summary KPI Cards */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          isAdmin ? 'xl:grid-cols-4' : 'md:grid-cols-3'
        } gap-5`}
      >
        {metrics.map((m) => {
          const Icon = m.icon;
          return (
            <div
              key={m.label}
              className="p-5 rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex items-start justify-between"
            >
              <div>
                <div className="text-[12px] font-medium text-slate-500">{m.label}</div>
                <div className="text-[26px] font-semibold text-slate-900 mt-1 tabular-nums">{m.value}</div>
                <div className="text-[12px] text-slate-400 mt-1">{m.sub}</div>
              </div>
              <div className="w-10 h-10 rounded-[10px] bg-[#FCE5F4] text-[#C0269B] flex items-center justify-center shrink-0">
                <Icon className="w-5 h-5" strokeWidth={1.8} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Admin Cluster Health & Incident Alerts */}
      {isAdmin && (
        <div className="space-y-5">
          {/* Active Incidents / CrashLoop Alerts */}
          {alerts.length > 0 ? (
            <div className="rounded-[14px] border border-rose-200 bg-rose-50/40 overflow-hidden">
              <div className="px-5 py-3 border-b border-rose-200/70 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-rose-900">
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                  <span>Needs Attention ({alerts.length} Active Cluster Incident{alerts.length === 1 ? '' : 's'})</span>
                </span>
                <span className="text-[11px] font-medium text-rose-700">Live K3s Inspection</span>
              </div>
              <div className="divide-y divide-rose-200/50">
                {alerts.map((al) => {
                  const targetDep = deployments.find((d) => d.name === al.deploymentName || d.cli_namespace === al.namespace);
                  return (
                    <div
                      key={`${al.namespace}-${al.reason}`}
                      className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-white/70"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13px] font-semibold text-slate-900">{al.appName}</span>
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-rose-100 text-rose-700">
                            {al.reason}
                          </span>
                          {al.restarts > 0 && (
                            <span className="text-[11px] text-slate-500">{al.restarts} restarts</span>
                          )}
                          {al.ownerEmail && (
                            <span className="text-[11.5px] text-slate-500">· {al.ownerEmail}</span>
                          )}
                        </div>
                        <p className="text-[12px] text-slate-600 truncate mt-0.5">{al.message}</p>
                      </div>
                      {targetDep && (
                        <button
                          type="button"
                          onClick={() => onInspectDeployment(targetDep, 'logs')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-[12px] font-medium shrink-0 transition-colors"
                        >
                          <span>Inspect Logs</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="px-5 py-3 rounded-[14px] border border-emerald-200 bg-emerald-50/50 flex items-center justify-between text-[13px]">
              <span className="inline-flex items-center gap-2 font-medium text-emerald-800">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                All active cluster workloads are healthy — zero CrashLoopBackOff or restart incidents detected.
              </span>
            </div>
          )}

          {/* Live Node Utilization (CPU & Memory Bars) + Control Plane Health */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
            <div className="xl:col-span-2 rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                  <Cpu className="w-4 h-4 text-[#E040C0]" />
                  K3s Node Capacity &amp; Live Load
                </span>
                <span className="text-[11.5px] text-slate-400">Live via metrics-server</span>
              </div>
              {nodes.length === 0 ? (
                <div className="p-6 text-center text-[13px] text-slate-400">
                  Node metrics unavailable.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#F1F3F5]">
                  {nodes.map((node) => (
                    <div key={node.name} className="p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              node.ready ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                          <span className="text-[13.5px] font-semibold text-slate-900">{node.name}</span>
                        </div>
                        <span className="text-[10.5px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                          {node.roles?.join(',')}
                        </span>
                      </div>

                      <div className="text-[11px] font-mono text-slate-400">
                        {node.ip} · {node.version || 'k3s'}
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="text-slate-500">CPU</span>
                          <span className="font-medium text-slate-800 tabular-nums">
                            {node.cpuUsedM || 0}m ({node.cpuPct || 0}%)
                          </span>
                        </div>
                        <MeterBar pct={node.cpuPct} colorClass="bg-[#E040C0]" />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="text-slate-500">Memory</span>
                          <span className="font-medium text-slate-800 tabular-nums">
                            {formatGiB(node.memUsedMi)} ({node.memPct || 0}%)
                          </span>
                        </div>
                        <MeterBar pct={node.memPct} colorClass="bg-indigo-500" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Control Plane Health */}
            <div className="rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-[#E040C0]" />
                  Control Plane
                </span>
                {controlPlane && (
                  <span className="text-[11.5px] font-medium text-slate-500">
                    {controlPlane.corePodsReady}/{controlPlane.corePodsTotal} core pods
                  </span>
                )}
              </div>
              <div className="p-4 space-y-2.5 text-[12.5px]">
                {[
                  { label: 'Frappe & MariaDB', ok: controlPlane?.mariadb },
                  { label: 'Teleport M2M Signer', ok: controlPlane?.teleportSigner },
                  { label: 'Teleport tbot Kubeconfig', ok: controlPlane?.teleportBot },
                  { label: 'SaaS Build Gateway', ok: controlPlane?.buildGateway },
                ].map((svc) => (
                  <div
                    key={svc.label}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50/70 border border-[#F1F3F5]"
                  >
                    <span className="text-slate-700 font-medium">{svc.label}</span>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        svc.ok
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${svc.ok ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                      {svc.ok ? 'Healthy' : 'Check'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Per-Tenant Resource Leaderboard */}
          {workspaces.length > 0 && (
            <div className="rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                  <HardDrive className="w-4 h-4 text-[#E040C0]" />
                  Per-Tenant Resource Leaderboard
                </span>
                <span className="text-[11.5px] text-slate-400">Live usage vs workspace quota</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="bg-slate-50 border-b border-[#EAECEF] text-slate-500">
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
                    {workspaces.map((ws) => (
                      <tr key={ws.email}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{ws.fullName || ws.email}</div>
                          <div className="text-[11px] text-slate-400">{ws.email}</div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          <span className="font-semibold">{ws.activeApps}</span> active ·{' '}
                          <span className="text-slate-500">
                            {ws.quotaLeft ?? Math.max(0, (ws.maxApps || 5) - (ws.activeApps || 0))}/{ws.maxApps || 5} left
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{ws.cpuUsedM || 0}m</td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">
                          {ws.memUsedMi || 0} MiB
                          {ws.memLimitMi ? (
                            <span className="text-slate-400"> / {ws.memLimitMi} MiB</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">
                          {ws.storageGi ? `${ws.storageGi} GiB` : '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                            {ws.successRatePct ?? 100}% ({ws.totalDeploys || 0})
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Recent Rollouts & Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-slate-900">Recent Deployments</h2>
            <button
              type="button"
              onClick={onOpenDeployments}
              className="text-[12px] font-medium text-[#E040C0] hover:underline"
            >
              Browse cards
            </button>
          </div>
          <div className="divide-y divide-[#F1F3F5]">
            {deployments.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13px] text-slate-400">
                No active deployments in this workspace yet.
              </div>
            ) : (
              deployments.slice(0, 5).map((dep) => {
                const st = getStatusStyle(dep.status);
                return (
                  <button
                    key={dep.name}
                    type="button"
                    onClick={() => onInspectDeployment(dep, isAdmin ? 'pods' : 'info')}
                    className="w-full px-5 py-3 flex items-center justify-between text-left hover:bg-slate-50/70 transition-colors"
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
                      <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${st.badge}`}>
                        {st.label}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-slate-900">
              <Activity className="w-4 h-4 text-[#E040C0]" />
              Latest Audit Trail
            </span>
            <span className="text-[11.5px] text-slate-400">CLI &amp; Portal</span>
          </div>
          <div className="divide-y divide-[#F1F3F5]">
            {auditLogs.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13px] text-slate-400">
                No audit events recorded yet.
              </div>
            ) : (
              auditLogs.slice(0, 5).map((log) => (
                <div key={log.name} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-slate-900 uppercase">
                      {log.action}{' '}
                      <span className="normal-case font-normal text-slate-500">
                        · {log.target_namespace || log.user}
                      </span>
                    </div>
                    <p className="text-[12px] text-slate-500 truncate mt-0.5">{log.details}</p>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {formatRelativeTime(log.timestamp)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
