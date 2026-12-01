import React, { useState } from 'react';
import { Activity, KeyRound, ShieldOff } from 'lucide-react';
import { formatRelativeTime, getStatusStyle, revokeCliSession } from '../api.js';

export function AuditView({ viewer, auditLogs = [] }) {
  const [filter, setFilter] = useState('all');
  const isAdmin = Boolean(viewer?.isAdmin);

  const visibleLogs = auditLogs.filter((l) =>
    filter === 'all' ? true : String(l.action || '').toLowerCase() === filter
  );

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
          {isAdmin ? 'Cluster Audit Trail' : 'Workspace Audit Trail'}
        </div>
        <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
          Audit &amp; CLI Logs
        </h1>
        <p className="text-[13px] text-slate-700 mt-1">
          Immutable log of CLI deployments, Teleport kubeconfig mints, lifecycle actions, and sessions stored in Frappe.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {['all', 'deploy', 'down', 'scale', 'restart', 'stop', 'login'].map((act) => (
          <button
            key={act}
            type="button"
            onClick={() => setFilter(act)}
            className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium border capitalize transition-colors ${
              filter === act
                ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                : 'bg-white border-[#E5E7EB] text-slate-600 hover:bg-slate-50'
            }`}
          >
            {act}
          </button>
        ))}
      </div>

      <div className="rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50 border-b border-[#EAECEF] text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Action</th>
                <th className="px-4 py-2.5 font-medium">User</th>
                <th className="px-4 py-2.5 font-medium">Namespace</th>
                <th className="px-4 py-2.5 font-medium">Details</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5]">
              {visibleLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    No matching audit records.
                  </td>
                </tr>
              ) : (
                visibleLogs.map((log) => {
                  const st = getStatusStyle(log.status);
                  return (
                    <tr key={log.name} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5 font-semibold uppercase text-slate-800 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5 text-[#E040C0]" />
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
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${st.badge}`}>
                          {log.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">
                        {formatRelativeTime(log.timestamp)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SessionsView({ viewer, sessions = [], onRefresh }) {
  const [busyId, setBusyId] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const isAdmin = Boolean(viewer?.isAdmin);

  const handleRevoke = async (sessionName) => {
    setBusyId(sessionName);
    setErrMsg('');
    try {
      await revokeCliSession(sessionName);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setErrMsg(err.message || 'Failed to revoke session');
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
          {isAdmin ? 'Cluster Tokens & Sessions' : 'My CLI Sessions'}
        </div>
        <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
          CLI Sessions
        </h1>
        <p className="text-[13px] text-slate-700 mt-1">
          Inspect active CLI &amp; portal authentication sessions. Secret bearer tokens are redacted; only safe prefixes are shown.
        </p>
      </div>

      {errMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12.5px]">
          {errMsg}
        </div>
      )}

      <div className="rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50 border-b border-[#EAECEF] text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">User</th>
                <th className="px-4 py-2.5 font-medium">Client / Device</th>
                <th className="px-4 py-2.5 font-medium">Token Preview</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Last Active</th>
                <th className="px-4 py-2.5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5]">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    No CLI sessions found in this scope.
                  </td>
                </tr>
              ) : (
                sessions.map((s) => {
                  const st = getStatusStyle(s.status);
                  const isActive = s.status === 'Active';
                  return (
                    <tr key={s.name} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5 font-medium text-slate-800">{s.user}</td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {s.device_id || 'IdliStack-CLI'}{' '}
                        {s.client_version ? (
                          <span className="text-[11px] text-slate-400">v{s.client_version}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11.5px] text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                          {s.tokenPreview || '••••'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${st.badge}`}>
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
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-[12px] font-medium disabled:opacity-50"
                          >
                            <ShieldOff className="w-3.5 h-3.5" />
                            <span>{busyId === s.name ? 'Revoking...' : 'Revoke'}</span>
                          </button>
                        ) : (
                          <span className="text-[11.5px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
