import React, { useState } from 'react';
import { ArrowUpRight, Layers, Minus, Plus, Shield, Sliders, User } from 'lucide-react';
import { adminUpdateUserQuota } from '../api.js';

export function WorkspacesView({
  viewer,
  workspaces = [],
  namespaces = [],
  activeWorkspace,
  onSelectWorkspace,
  onMutated,
  onOpenUsersQuotas,
}) {
  const isAdmin = Boolean(viewer?.isAdmin);
  const [busyUser, setBusyUser] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const adjustQuota = async (ws, delta) => {
    const current = Number(ws.maxApps ?? 5);
    const next = Math.max(0, Math.min(100, current + delta));
    if (next === current) return;
    setBusyUser(ws.user);
    setErrMsg('');
    try {
      await adminUpdateUserQuota({ user_email: ws.user, max_apps: next, sync_k8s: 0 });
      if (onMutated) await onMutated();
    } catch (err) {
      setErrMsg(err.message || 'Failed to update workspace quota');
    } finally {
      setBusyUser('');
    }
  };

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
            {isAdmin ? 'Cluster Fleet · Tenant Isolation' : 'Workspace Boundary'}
          </div>
          <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
            {isAdmin ? 'Workspaces' : 'My Workspace'}
          </h1>
          <p className="text-[13px] text-slate-700 mt-1">
            {isAdmin
              ? 'Inspect isolated user workspaces, live resource footprints, quotas, and deploy reliability across the fleet.'
              : 'Every application you deploy stays isolated inside your private workspace with clear quota tracking.'}
          </p>
        </div>

        {isAdmin && onOpenUsersQuotas && (
          <button
            type="button"
            onClick={onOpenUsersQuotas}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium self-start sm:self-auto transition-colors shadow-xs"
          >
            <Sliders className="w-4 h-4" />
            <span>Manage Users &amp; Quotas</span>
          </button>
        )}
      </div>

      {errMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12.5px]">
          {errMsg}
        </div>
      )}

      {/* Workspace Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {workspaces.map((ws) => {
          const isSelected = activeWorkspace === ws.email || activeWorkspace === ws.user;
          const maxApps = Number(ws.maxApps ?? 5);
          const activeApps = Number(ws.activeApps || 0);
          const quotaLeft = ws.quotaLeft ?? Math.max(0, maxApps - activeApps);
          const pct = maxApps > 0 ? Math.min(100, Math.round((activeApps / maxApps) * 100)) : 100;
          const stepping = busyUser === ws.user;

          return (
            <div
              key={ws.email}
              className={`rounded-[14px] border p-5 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between ${
                isSelected ? 'border-[#E040C0] ring-1 ring-[#E040C0]/20' : 'border-[#EAECEF]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-[10px] bg-[#FCE5F4] text-[#C0269B] flex items-center justify-center shrink-0">
                      {ws.role === 'admin' ? (
                        <Shield className="w-5 h-5" />
                      ) : (
                        <User className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold text-slate-900 truncate">
                        {ws.fullName || ws.email}
                      </h3>
                      <p className="text-[12px] text-slate-500 truncate">{ws.email}</p>
                    </div>
                  </div>
                  <span className="text-[10.5px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                    {ws.userId}
                  </span>
                </div>

                {/* Quota Meter */}
                <div className="mt-4">
                  <div className="flex items-center justify-between text-[12px] text-slate-600 mb-1.5">
                    <span className="inline-flex items-center gap-1.5">
                      <span>Quota Left</span>
                      {ws.isCustomQuota && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#FCE5F4] text-[#C0269B]">
                          Custom
                        </span>
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={stepping || maxApps <= 0}
                          onClick={() => adjustQuota(ws, -1)}
                          title="Decrease max app slots"
                          className="w-5 h-5 rounded border border-slate-200 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 flex items-center justify-center disabled:opacity-40"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                      )}
                      <span>
                        {quotaLeft} / {maxApps} slots
                      </span>
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={stepping || maxApps >= 100}
                          onClick={() => adjustQuota(ws, 1)}
                          title="Increase max app slots"
                          className="w-5 h-5 rounded border border-slate-200 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-600 flex items-center justify-center disabled:opacity-40"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${maxApps === 0 || activeApps >= maxApps ? 'bg-rose-500' : 'bg-[#E040C0]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                {/* Live Compute & Deploy Stats */}
                <div className="mt-4 grid grid-cols-2 gap-2.5 text-[11.5px]">
                  <div className="px-3 py-2 rounded-lg bg-slate-50 border border-[#F1F3F5]">
                    <div className="text-slate-400">Deploy Success</div>
                    <div className="font-semibold text-slate-800 mt-0.5">
                      {(ws.totalDeploys || 0) > 0 ? `${ws.successRatePct ?? 100}% (${ws.totalDeploys})` : '— (0 deploys)'}
                    </div>
                  </div>
                  <div className="px-3 py-2 rounded-lg bg-slate-50 border border-[#F1F3F5]">
                    <div className="text-slate-400">{isAdmin ? 'Live Memory / CPU' : 'Active Apps'}</div>
                    <div className="font-semibold text-slate-800 mt-0.5 truncate">
                      {isAdmin
                        ? `${ws.memUsedMi || 0} Mi · ${ws.cpuUsedM || 0}m`
                        : `${activeApps} deployed`}
                    </div>
                  </div>
                </div>

                {/* Namespaces */}
                <div className="mt-4 space-y-1.5">
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                    Allocated Namespaces ({ws.namespaces?.length || 0})
                  </div>
                  {ws.namespaces && ws.namespaces.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {ws.namespaces.map((ns) => (
                        <span
                          key={ns}
                          className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-50 border border-[#EAECEF] text-slate-700"
                        >
                          {ns}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[12px] text-slate-400">No namespaces provisioned yet</span>
                  )}
                </div>
              </div>

              <div className="pt-4 mt-4 border-t border-[#F1F3F5] flex items-center justify-between">
                <span className="text-[12px] text-slate-500">
                  {isAdmin
                    ? `${ws.runningReplicas || 0} pods running${ws.storageGi ? ` · ${ws.storageGi} GiB` : ''}`
                    : `${quotaLeft} slot${quotaLeft === 1 ? '' : 's'} remaining`}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectWorkspace(isAdmin ? ws.email : 'self')}
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#E040C0] hover:text-[#C932AC] transition-colors"
                >
                  <span>Inspect Apps</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Namespace Directory Table */}
      <div className="rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center gap-2">
          <Layers className="w-4 h-4 text-[#E040C0]" />
          <h2 className="text-[14px] font-semibold text-slate-900">
            Workspace Namespaces ({namespaces.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50 border-b border-[#EAECEF] text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Namespace</th>
                <th className="px-4 py-2.5 font-medium">Owner</th>
                <th className="px-4 py-2.5 font-medium">Cluster</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5]">
              {namespaces.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No namespaces registered in this scope.
                  </td>
                </tr>
              ) : (
                namespaces.map((ns) => (
                  <tr key={ns.name}>
                    <td className="px-4 py-2.5 font-mono text-slate-800">{ns.namespace_name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{ns.owner_user}</td>
                    <td className="px-4 py-2.5 text-slate-500">{ns.cluster || 'idlistack-k3s'}</td>
                    <td className="px-4 py-2.5 font-mono text-[11.5px] text-slate-500">
                      {ns.teleport_role || 'm2m-tenant'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                        {ns.status || 'Active'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
