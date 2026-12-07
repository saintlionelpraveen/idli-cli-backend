import React, { useMemo, useState } from 'react';
import { Activity, KeyRound, Search, ShieldOff, X } from 'lucide-react';
import { formatRelativeTime, getStatusStyle, revokeAllOtherSessions, revokeCliSession } from '../api.js';
import { Pagination, usePagination } from './Pagination.jsx';

export function AuditView({ viewer, auditLogs = [] }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const isAdmin = Boolean(viewer?.isAdmin);

  const visibleLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (filter !== 'all' && String(l.action || '').toLowerCase() !== filter) {
        return false;
      }
      if (!q) return true;
      return (
        String(l.action || '').toLowerCase().includes(q) ||
        String(l.user || '').toLowerCase().includes(q) ||
        String(l.target_namespace || '').toLowerCase().includes(q) ||
        String(l.details || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, filter, search]);

  const pagination = usePagination(visibleLogs, 8, [filter, search]);

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] font-bold tracking-wider uppercase text-slate-600">
          {isAdmin ? 'Cluster Audit Trail' : 'Workspace Audit Trail'}
        </div>
        <h1 className="text-[23px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
          Audit &amp; CLI Logs
        </h1>
        <p className="text-[13px] text-slate-600 mt-1">
          Immutable log of CLI deployments, Teleport kubeconfig mints, lifecycle actions, and sessions stored in Frappe.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <label htmlFor="audit-search-input" className="sr-only">
            Search audit logs
          </label>
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            id="audit-search-input"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search user, namespace, details..."
            className="w-full pl-9 pr-8 py-2 rounded-xl border border-[#E4E7EC] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0] focus:ring-2 focus:ring-[#E040C0]/15 transition-all"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear audit search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-slate-500 hover:text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {['all', 'deploy', 'down', 'scale', 'restart', 'stop', 'login'].map((act) => (
            <button
              key={act}
              type="button"
              aria-pressed={filter === act}
              onClick={() => setFilter(act)}
              className={`px-3 py-1.5 rounded-xl text-[12.5px] font-medium border capitalize transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] ${
                filter === act
                  ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B] shadow-[0_2px_6px_-1px_rgba(224,64,192,0.2)]'
                  : 'bg-white border-[#E4E7EC] text-slate-600 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
              }`}
            >
              {act}
            </button>
          ))}
        </div>
      </div>

      <div className="idli-card overflow-hidden">
        {/* Mobile stacked cards */}
        <div className="md:hidden divide-y divide-[#F1F3F5]">
          {visibleLogs.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-slate-500 space-y-2.5">
              <div>No matching audit records.</div>
              {(search || filter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                  }}
                  className="inline-flex items-center px-3 py-1.5 rounded-lg border border-[#EAECEF] bg-white text-[12px] font-medium text-[#C0269B] hover:bg-[#FDF4FB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            pagination.pageItems.map((log) => {
              const st = getStatusStyle(log.status);
              return (
                <div key={log.name} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold uppercase text-slate-900">
                      <Activity className="w-3.5 h-3.5 text-[#E040C0]" aria-hidden="true" />
                      {log.action}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${st.badge}`}>
                        {log.status}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {formatRelativeTime(log.timestamp)}
                      </span>
                    </div>
                  </div>
                  <div className="text-[12px] text-slate-600 break-all">{log.user}</div>
                  {log.target_namespace && (
                    <div className="text-[11.5px] font-mono text-slate-700 bg-slate-50 px-2 py-0.5 rounded border border-[#EAECEF] inline-block">
                      {log.target_namespace}
                    </div>
                  )}
                  <p className="text-[12px] text-slate-600 leading-relaxed break-words">
                    {log.details}
                  </p>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50/90 border-b border-[#EAECEF] text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Namespace</th>
                <th className="px-4 py-3 font-medium">Details</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5]">
              {visibleLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    <div>No matching audit records.</div>
                    {(search || filter !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setFilter('all');
                        }}
                        className="mt-2.5 inline-flex items-center px-3 py-1.5 rounded-lg border border-[#EAECEF] bg-white text-[12px] font-medium text-[#C0269B] hover:bg-[#FDF4FB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                      >
                        Clear filters
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((log) => {
                  const st = getStatusStyle(log.status);
                  return (
                    <tr key={log.name} className="hover:bg-[#FDF4FB]/35 transition-colors">
                      <td className="px-4 py-2.5 font-semibold uppercase text-slate-800 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5 text-[#E040C0]" aria-hidden="true" />
                          {log.action}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{log.user}</td>
                      <td className="px-4 py-2.5 font-mono text-[11.5px] text-slate-700">
                        {log.target_namespace || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 max-w-md truncate" title={log.details}>
                        {log.details}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${st.badge}`}>
                          {log.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                        {formatRelativeTime(log.timestamp)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          pageSize={pagination.pageSize}
          onPageChange={pagination.setPage}
        />
      </div>
    </div>
  );
}

export function SessionsView({ viewer, sessions = [], onRefresh, onToast }) {
  const [busyId, setBusyId] = useState('');
  const [revokingAll, setRevokingAll] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // all | active | revoked
  const isAdmin = Boolean(viewer?.isAdmin);

  const myActiveCount = useMemo(() => {
    const vUser = String(viewer?.user || '').toLowerCase();
    const vEmail = String(viewer?.email || '').toLowerCase();
    return sessions.filter((s) => {
      if (s.status !== 'Active') return false;
      const su = String(s.user || '').toLowerCase();
      return su === vUser || su === vEmail;
    }).length;
  }, [sessions, viewer]);

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (statusFilter === 'active' && s.status !== 'Active') return false;
      if (statusFilter === 'revoked' && s.status === 'Active') return false;
      if (!q) return true;
      return (
        String(s.user || '').toLowerCase().includes(q) ||
        String(s.device_id || '').toLowerCase().includes(q) ||
        String(s.tokenPreview || '').toLowerCase().includes(q)
      );
    });
  }, [sessions, search, statusFilter]);

  const pagination = usePagination(filteredSessions, 8, [search, statusFilter]);

  const handleRevoke = async (sessionName) => {
    setBusyId(sessionName);
    setErrMsg('');
    try {
      await revokeCliSession(sessionName);
      if (onRefresh) await onRefresh();
      onToast?.('CLI session revoked');
    } catch (err) {
      setErrMsg(err.message || 'Failed to revoke session');
    } finally {
      setBusyId('');
    }
  };

  const handleRevokeAllOther = async () => {
    setRevokingAll(true);
    setErrMsg('');
    try {
      const res = await revokeAllOtherSessions();
      const count = Number(res?.revokedCount || 0);
      if (onRefresh) await onRefresh();
      onToast?.(
        count > 0
          ? `Revoked ${count} CLI session${count === 1 ? '' : 's'}`
          : 'No active CLI sessions required revocation'
      );
    } catch (err) {
      setErrMsg(err.message || 'Failed to revoke sessions');
    } finally {
      setRevokingAll(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-slate-600">
            {isAdmin ? 'Cluster Tokens & Sessions' : 'My CLI Sessions'}
          </div>
          <h1 className="text-[23px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
            CLI Sessions
          </h1>
          <p className="text-[13px] text-slate-600 mt-1">
            Inspect active CLI &amp; portal authentication sessions. Secret bearer tokens are redacted; only safe prefixes are shown.
          </p>
        </div>

        {myActiveCount > 0 && (
          <button
            type="button"
            disabled={revokingAll}
            onClick={handleRevokeAllOther}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-[12.5px] font-medium shadow-xs disabled:opacity-50 transition-colors self-start sm:self-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
          >
            <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{revokingAll ? 'Revoking...' : 'Revoke All My Active CLI'}</span>
          </button>
        )}
      </div>

      {errMsg && (
        <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12.5px] shadow-xs">
          {errMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <label htmlFor="sessions-search-input" className="sr-only">
            Search CLI sessions by user or device
          </label>
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            id="sessions-search-input"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search user or device..."
            className="w-full pl-9 pr-8 py-2 rounded-xl border border-[#E4E7EC] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0] focus:ring-2 focus:ring-[#E040C0]/15 transition-all"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear session search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-slate-500 hover:text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'all', label: 'All Sessions' },
            { id: 'active', label: 'Active' },
            { id: 'revoked', label: 'Revoked / Expired' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={statusFilter === opt.id}
              onClick={() => setStatusFilter(opt.id)}
              className={`px-3 py-1.5 rounded-xl text-[12.5px] font-medium border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] ${
                statusFilter === opt.id
                  ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B] shadow-[0_2px_6px_-1px_rgba(224,64,192,0.2)]'
                  : 'bg-white border-[#E4E7EC] text-slate-600 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="idli-card overflow-hidden">
        {/* Mobile stacked cards */}
        <div className="md:hidden divide-y divide-[#F1F3F5]">
          {filteredSessions.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-slate-500 space-y-2.5">
              <div>No CLI sessions found in this scope.</div>
              {(search || statusFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('all');
                  }}
                  className="inline-flex items-center px-3 py-1.5 rounded-lg border border-[#EAECEF] bg-white text-[12px] font-medium text-[#C0269B] hover:bg-[#FDF4FB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            pagination.pageItems.map((s) => {
              const st = getStatusStyle(s.status);
              const isActive = s.status === 'Active';
              return (
                <div key={s.name} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-slate-900 truncate">{s.user}</div>
                      <div className="text-[12px] text-slate-600 mt-0.5">
                        {s.device_id || 'IdliStack-CLI'}{' '}
                        {s.client_version ? (
                          <span className="text-[11px] text-slate-500">v{s.client_version}</span>
                        ) : null}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium shrink-0 ${st.badge}`}>
                      {s.status}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11.5px] text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-mono">
                      <KeyRound className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                      {s.tokenPreview || '••••'}
                    </span>
                    <span className="text-slate-500">
                      {formatRelativeTime(s.last_active || s.expires_at)}
                    </span>
                  </div>

                  {isActive && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={busyId === s.name}
                        onClick={() => handleRevoke(s.name)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 shadow-xs text-[12px] font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                      >
                        <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{busyId === s.name ? 'Revoking...' : 'Revoke'}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50/90 border-b border-[#EAECEF] text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Client / Device</th>
                <th className="px-4 py-3 font-medium">Token Preview</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Last Active</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5]">
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    <div>No CLI sessions found in this scope.</div>
                    {(search || statusFilter !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setStatusFilter('all');
                        }}
                        className="mt-2.5 inline-flex items-center px-3 py-1.5 rounded-lg border border-[#EAECEF] bg-white text-[12px] font-medium text-[#C0269B] hover:bg-[#FDF4FB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                      >
                        Clear filters
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((s) => {
                  const st = getStatusStyle(s.status);
                  const isActive = s.status === 'Active';
                  return (
                    <tr key={s.name} className="hover:bg-[#FDF4FB]/35 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-slate-800">{s.user}</td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {s.device_id || 'IdliStack-CLI'}{' '}
                        {s.client_version ? (
                          <span className="text-[11px] text-slate-500">v{s.client_version}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11.5px] text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <KeyRound className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                          {s.tokenPreview || '••••'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${st.badge}`}>
                          {s.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-500">
                        {formatRelativeTime(s.last_active || s.expires_at)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {isActive ? (
                          <button
                            type="button"
                            disabled={busyId === s.name}
                            onClick={() => handleRevoke(s.name)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 shadow-xs text-[12px] font-medium disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                          >
                            <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{busyId === s.name ? 'Revoking...' : 'Revoke'}</span>
                          </button>
                        ) : (
                          <span className="text-[11.5px] text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          pageSize={pagination.pageSize}
          onPageChange={pagination.setPage}
        />
      </div>
    </div>
  );
}
