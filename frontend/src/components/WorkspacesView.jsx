import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Layers,
  Minus,
  Plus,
  Settings,
  Shield,
  Sliders,
  User,
} from 'lucide-react';
import { adminUpdateUserQuota } from '../api.js';
import { Pagination, usePagination } from './Pagination.jsx';

function AvatarBadge({ userImage, fullName, email, role, sizeClass = 'w-10 h-10', iconClass = 'w-5 h-5' }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [userImage]);

  if (userImage && !imgFailed) {
    return (
      <img
        src={userImage}
        alt={fullName || email || 'Avatar'}
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-xl object-cover border border-[#EBC1E0] shadow-xs bg-white shrink-0`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} rounded-xl bg-[#FCE5F4] text-[#C0269B] border border-[#F3CBE7] shadow-xs flex items-center justify-center shrink-0`}
    >
      {role === 'admin' ? <Shield className={iconClass} /> : <User className={iconClass} />}
    </div>
  );
}

export function WorkspacesView({
  viewer,
  workspaces = [],
  namespaces = [],
  onSelectOwnWorkspace,
  onMutated,
  onOpenUsersQuotas,
  onOpenSettings,
}) {
  const isAdmin = Boolean(viewer?.isAdmin);
  const [busyUser, setBusyUser] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const wsCardsPagination = usePagination(workspaces, 6);
  const nsTablePagination = usePagination(namespaces, 6);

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
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-slate-600">
            {isAdmin ? 'Cluster Fleet · Tenant Isolation' : 'Workspace Boundary'}
          </div>
          <h1 className="text-[23px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
            {isAdmin ? 'Workspaces' : 'My Workspace'}
          </h1>
          <p className="text-[13px] text-slate-600 mt-1">
            {isAdmin
              ? 'View isolated developer workspaces, profile avatars, resource footprints, and quotas across the fleet.'
              : 'Every application you deploy stays isolated inside your private workspace with clear quota tracking.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="idli-btn-subtle inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium text-slate-700"
            >
              <Settings className="w-3.5 h-3.5 text-[#C0269B]" />
              <span>Profile Settings</span>
            </button>
          )}

          {isAdmin && onOpenUsersQuotas && (
            <button
              type="button"
              onClick={onOpenUsersQuotas}
              className="idli-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px]"
            >
              <Sliders className="w-4 h-4" />
              <span>Manage Users &amp; Quotas</span>
            </button>
          )}
        </div>
      </div>

      {errMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12.5px] shadow-xs">
          {errMsg}
        </div>
      )}

      {/* Workspace Cards (Paginated) */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {wsCardsPagination.pageItems.map((ws) => {
            const maxApps = Number(ws.maxApps ?? 5);
            const activeApps = Number(ws.activeApps || 0);
            const quotaLeft = ws.quotaLeft ?? Math.max(0, maxApps - activeApps);
            const pct = maxApps > 0 ? Math.min(100, Math.round((activeApps / maxApps) * 100)) : 100;
            const stepping = busyUser === ws.user;
            const isOwnCard =
              (ws.email || '').toLowerCase() === (viewer?.email || '').toLowerCase();

            return (
              <div
                key={ws.email}
                className={`idli-card idli-card-hover p-5 flex flex-col justify-between ${
                  isOwnCard ? 'ring-1 ring-[#F3CBE7]' : ''
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarBadge
                        userImage={ws.userImage}
                        fullName={ws.fullName}
                        email={ws.email}
                        role={ws.role}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-[15px] font-semibold text-slate-900 truncate">
                            {ws.fullName || ws.email}
                          </h3>
                          {isOwnCard && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FCE5F4] text-[#C0269B] shrink-0">
                              You
                            </span>
                          )}
                        </div>
                        <p className="text-[12px] text-slate-500 truncate">{ws.email}</p>
                      </div>
                    </div>
                    <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200/70 shrink-0">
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
                            aria-label={`Decrease quota slots for ${ws.fullName || ws.email}`}
                            className="w-6 h-6 rounded border border-slate-200 bg-white hover:bg-slate-100 hover:border-slate-300 hover:text-slate-900 flex items-center justify-center disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                          >
                            <Minus className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                        <span className="tabular-nums">
                          {quotaLeft} / {maxApps} slots
                        </span>
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={stepping || maxApps >= 100}
                            onClick={() => adjustQuota(ws, 1)}
                            title="Increase max app slots"
                            aria-label={`Increase quota slots for ${ws.fullName || ws.email}`}
                            className="w-6 h-6 rounded border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-600 flex items-center justify-center disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          maxApps === 0 || activeApps >= maxApps ? 'bg-rose-500' : 'bg-[#E040C0]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Live Compute & Deploy Stats */}
                  <div className="mt-4 grid grid-cols-2 gap-2.5 text-[11.5px]">
                    <div className="px-3 py-2 rounded-xl bg-slate-50/90 border border-[#ECEEF3]">
                      <div className="text-slate-500">Deploy Success</div>
                      <div className="font-semibold text-slate-800 mt-0.5 tabular-nums">
                        {(ws.totalDeploys || 0) > 0
                          ? `${ws.successRatePct ?? 100}% (${ws.totalDeploys})`
                          : '— (0 deploys)'}
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-xl bg-slate-50/90 border border-[#ECEEF3]">
                      <div className="text-slate-500">
                        {isAdmin ? 'Live Memory / CPU' : 'Active Apps'}
                      </div>
                      <div className="font-semibold text-slate-800 mt-0.5 truncate tabular-nums">
                        {isAdmin
                          ? `${ws.memUsedMi || 0} Mi · ${ws.cpuUsedM || 0}m`
                          : `${activeApps} deployed`}
                      </div>
                    </div>
                  </div>

                  {/* Namespaces */}
                  <div className="mt-4 space-y-1.5">
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                      Allocated Namespaces ({ws.namespaces?.length || 0})
                    </div>
                    {ws.namespaces && ws.namespaces.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {ws.namespaces.slice(0, 4).map((ns) => (
                          <span
                            key={ns}
                            className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-50 border border-[#EAECEF] text-slate-700"
                          >
                            {ns}
                          </span>
                        ))}
                        {ws.namespaces.length > 4 && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                            +{ws.namespaces.length - 4} more
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[12px] text-slate-500">No namespaces provisioned yet</span>
                    )}
                  </div>
                </div>

                <div className="pt-4 mt-4 border-t border-[#F1F3F5] flex items-center justify-between gap-2">
                  <span className="text-[12px] text-slate-500">
                    {isAdmin
                      ? `${ws.runningReplicas || 0} pods running${ws.storageGi ? ` · ${ws.storageGi} GiB` : ''}`
                      : `${quotaLeft} slot${quotaLeft === 1 ? '' : 's'} remaining`}
                  </span>
                  {isAdmin ? (
                    <span className="text-[11.5px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                      {activeApps} active app{activeApps === 1 ? '' : 's'}
                    </span>
                  ) : (
                    onSelectOwnWorkspace && (
                      <button
                        type="button"
                        onClick={onSelectOwnWorkspace}
                        className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#C0269B] hover:text-[#9D1E7F] rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                      >
                        <span>View My Apps</span>
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {workspaces.length > 6 && (
          <Pagination
            variant="standalone"
            page={wsCardsPagination.page}
            totalPages={wsCardsPagination.totalPages}
            totalItems={wsCardsPagination.totalItems}
            pageSize={wsCardsPagination.pageSize}
            onPageChange={wsCardsPagination.setPage}
          />
        )}
      </div>

      {/* Namespace Directory Table with Pagination */}
      <div className="idli-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#E040C0]" aria-hidden="true" />
            <h2 className="text-[14px] font-semibold text-slate-900">
              Workspace Namespaces ({namespaces.length})
            </h2>
          </div>
          <span className="text-[11.5px] text-slate-500">Teleport RBAC Isolated</span>
        </div>

        {/* Mobile stacked cards */}
        <div className="md:hidden divide-y divide-[#F1F3F5]">
          {namespaces.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-slate-500">
              No namespaces registered in this scope.
            </div>
          ) : (
            nsTablePagination.pageItems.map((ns) => (
              <div key={ns.name} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono text-[13px] font-semibold text-slate-900 break-all">
                    {ns.namespace_name}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200/70 text-emerald-700 text-[11px] font-medium shrink-0">
                    {ns.status || 'Active'}
                  </span>
                </div>
                <div className="text-[12px] text-slate-600 truncate">{ns.owner_user}</div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-mono">
                  <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF]">
                    Cluster: {ns.cluster || 'idlistack-k3s'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF]">
                    Role: {ns.teleport_role || 'm2m-tenant'}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50/90 border-b border-[#EAECEF] text-slate-600">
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
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No namespaces registered in this scope.
                  </td>
                </tr>
              ) : (
                nsTablePagination.pageItems.map((ns) => (
                  <tr key={ns.name} className="hover:bg-[#FDF4FB]/35 transition-colors">
                    <td className="px-4 py-2.5 font-mono text-slate-800">{ns.namespace_name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{ns.owner_user}</td>
                    <td className="px-4 py-2.5 text-slate-600">{ns.cluster || 'idlistack-k3s'}</td>
                    <td className="px-4 py-2.5 font-mono text-[11.5px] text-slate-600">
                      {ns.teleport_role || 'm2m-tenant'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200/70 text-emerald-700 text-[11px] font-medium">
                        {ns.status || 'Active'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={nsTablePagination.page}
          totalPages={nsTablePagination.totalPages}
          totalItems={nsTablePagination.totalItems}
          pageSize={nsTablePagination.pageSize}
          onPageChange={nsTablePagination.setPage}
        />
      </div>
    </div>
  );
}
