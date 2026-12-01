import React from 'react';
import { ArrowUpRight, Boxes, Layers, Server, Users } from 'lucide-react';
import { formatRelativeTime, getStatusStyle } from '../api.js';

export function OverviewView({
  viewer,
  workspaces = [],
  deployments = [],
  nodes = [],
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
          label: 'Workspace Status',
          value: 'Isolated',
          sub: `Tenant ID: ${viewer?.userId || 'active'}`,
          icon: Server,
        },
      ];

  return (
    <div className="space-y-7">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
            {isAdmin ? 'Cluster Fleet · Admin' : 'Workspace'}
          </div>
          <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
            Overview
          </h1>
          <p className="text-[13px] text-slate-700 mt-1">
            {isAdmin
              ? 'Cluster-wide deployment status, K3s worker capacity, and tenant workspace utilization.'
              : `Deployment summary and remaining app quota for your workspace (${viewer?.email}).`}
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
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {metrics.map((m) => {
          const Icon = m.icon;
          return (
            <div
              key={m.label}
              className="p-5 rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex items-start justify-between"
            >
              <div>
                <div className="text-[12px] font-medium text-slate-500">{m.label}</div>
                <div className="text-[28px] font-semibold text-slate-900 mt-1">{m.value}</div>
                <div className="text-[12px] text-slate-400 mt-1">{m.sub}</div>
              </div>
              <div className="w-10 h-10 rounded-[10px] bg-[#FCE5F4] text-[#C0269B] flex items-center justify-center">
                <Icon className="w-5 h-5" strokeWidth={1.8} />
              </div>
            </div>
          );
        })}
      </div>

      {/* K3s Cluster Nodes Topology (Admin only) */}
      {isAdmin && nodes.length > 0 && (
        <div className="rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-slate-900">K3s Cluster Nodes</h2>
            <span className="text-[11.5px] text-slate-400">Live via Teleport M2M</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#F1F3F5]">
            {nodes.map((node) => (
              <div key={node.name} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        node.ready ? 'bg-emerald-500' : 'bg-rose-500'
                      }`}
                    />
                    <span className="text-[13.5px] font-semibold text-slate-900">{node.name}</span>
                  </div>
                  <div className="text-[11.5px] text-slate-500 mt-1 font-mono">
                    {node.ip || 'internal'} · {node.roles}
                  </div>
                </div>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                  {node.version || 'k3s'}
                </span>
              </div>
            ))}
          </div>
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
            <h2 className="text-[14px] font-semibold text-slate-900">Latest Audit Trail</h2>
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
