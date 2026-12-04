import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  CheckCheck,
  Globe,
  Menu,
  RefreshCw,
  ShieldCheck,
  User,
} from 'lucide-react';
import { formatRelativeTime, getStatusStyle } from '../api.js';

function readAckSet(storageKey) {
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function writeAckSet(storageKey, setObj) {
  try {
    const arr = Array.from(setObj).slice(-120);
    window.localStorage.setItem(storageKey, JSON.stringify(arr));
  } catch {
    // ignore storage quota errors
  }
}

export function Header({
  viewer,
  alerts = [],
  deployments = [],
  auditLogs = [],
  nodes = [],
  refreshing = false,
  onRefresh,
  onInspectDeployment,
  onLogout,
  onToggleMobileMenu,
}) {
  const [bellOpen, setBellOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);

  const bellRef = useRef(null);
  const userRef = useRef(null);

  const storageKey = `idli_read_notif_${String(viewer?.email || viewer?.user || 'user').toLowerCase()}`;
  const [readIds, setReadIds] = useState(() => readAckSet(storageKey));

  useEffect(() => {
    setReadIds(readAckSet(storageKey));
  }, [storageKey]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (bellRef.current && !bellRef.current.contains(e.target)) setBellOpen(false);
      if (userRef.current && !userRef.current.contains(e.target)) setUserOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const isAdmin = Boolean(viewer?.isAdmin);
  const readyNodes = nodes.filter((n) => n.ready).length;
  const totalNodes = nodes.length;
  const isLocalHost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'frappe.localhost' || window.location.hostname === 'localhost');

  const recentAudit = useMemo(() => auditLogs.slice(0, 6), [auditLogs]);

  const notificationIds = useMemo(() => {
    const ids = [];
    for (const al of alerts) {
      ids.push(`alert:${al.namespace}:${al.reason}:${al.restarts || 0}`);
    }
    for (const log of recentAudit) {
      ids.push(`log:${log.name}`);
    }
    return ids;
  }, [alerts, recentAudit]);

  const unreadIds = useMemo(
    () => notificationIds.filter((id) => !readIds.has(id)),
    [notificationIds, readIds]
  );
  const hasUnread = unreadIds.length > 0;

  const markAllRead = () => {
    const next = new Set(readIds);
    for (const id of notificationIds) {
      next.add(id);
    }
    setReadIds(next);
    writeAckSet(storageKey, next);
  };

  const initials = (viewer?.fullName || viewer?.email || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <header className="sticky top-0 z-30 h-[62px] bg-white/90 backdrop-blur-md border-b border-[#ECEEF3] shadow-[0_1px_3px_rgba(15,23,42,0.03)] px-4 md:px-8 flex items-center justify-between gap-4 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          className="md:hidden p-2 rounded-lg idli-btn-subtle"
          aria-label="Open menu"
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Status pill */}
        <div className="hidden sm:inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-50/90 border border-[#E6E9F0] shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[11.5px] text-slate-600">
          <span
            className={`w-2 h-2 rounded-full ${
              isAdmin
                ? readyNodes > 0
                  ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.6)]'
                  : 'bg-slate-300'
                : 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.6)]'
            }`}
          />
          <span className="font-semibold text-slate-800">
            {isAdmin ? 'K3s Mesh' : 'Cloud Workspace'}
          </span>
          <span className="text-slate-300">·</span>
          <span>
            {isAdmin
              ? totalNodes > 0
                ? `${readyNodes}/${totalNodes} Nodes Ready`
                : 'Frappe & Teleport M2M'
              : 'Isolated & Ready'}
          </span>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          title="Refresh workspace state"
          className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100/80 active:scale-95 transition-all duration-150"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#E040C0]' : ''}`} />
        </button>
      </div>

      {/* Right-aligned scope indicator, notifications, and profile */}
      <div className="flex items-center gap-2.5 sm:gap-3">
        {/* Static Role / Workspace Scope Pill (no admin user-workspace switching) */}
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[#E6E9F0] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[12.5px] font-medium text-slate-700">
          {isAdmin ? (
            <>
              <Globe className="w-3.5 h-3.5 text-[#D93AB0]" strokeWidth={2} />
              <span className="hidden xs:inline">Cluster Fleet</span>
              <span className="xs:hidden">Fleet</span>
            </>
          ) : (
            <>
              <User className="w-3.5 h-3.5 text-[#5B7CFA]" strokeWidth={2} />
              <span className="max-w-[140px] truncate">My Workspace</span>
            </>
          )}
        </div>

        {/* Notifications Popover */}
        <div className="relative" ref={bellRef}>
          <button
            type="button"
            onClick={() => setBellOpen((v) => !v)}
            aria-label="Notifications"
            className={`relative p-2 rounded-xl border transition-all duration-150 ${
              bellOpen
                ? 'bg-[#FDF4FB] border-[#F3CBE7] text-[#C0269B] shadow-[0_2px_8px_rgba(224,64,192,0.16)]'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/80'
            }`}
          >
            <Bell className="w-[18px] h-[18px]" strokeWidth={1.8} />
            {hasUnread && (
              <span
                aria-label={`${unreadIds.length} unread notifications`}
                className="absolute top-1.5 right-1.5 flex h-2 w-2"
              >
                {alerts.some((al) => !readIds.has(`alert:${al.namespace}:${al.reason}:${al.restarts || 0}`)) && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#E040C0] opacity-75" />
                )}
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#E040C0] ring-2 ring-white" />
              </span>
            )}
          </button>

          {bellOpen && (
            <div className="idli-popover idli-popover-in absolute right-0 mt-2.5 w-[350px] sm:w-[380px] bg-white border border-[#E6E9F0] rounded-2xl z-40 overflow-hidden">
              <div className="px-4 py-3 border-b border-[#F1F3F5] bg-gradient-to-r from-[#FDF4FB]/70 to-white flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] font-semibold text-slate-900">Notifications</span>
                  {hasUnread ? (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#FCE5F4] text-[#C0269B] text-[10.5px] font-semibold tabular-nums">
                      {unreadIds.length} new
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400">All caught up</span>
                  )}
                </div>

                {notificationIds.length > 0 && (
                  <button
                    type="button"
                    disabled={!hasUnread}
                    onClick={markAllRead}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-all duration-150 ${
                      hasUnread
                        ? 'bg-white border border-[#F3CBE7] text-[#C0269B] hover:bg-[#FCE5F4] shadow-[0_1px_2px_rgba(224,64,192,0.12)]'
                        : 'text-slate-400 cursor-default'
                    }`}
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Read all</span>
                  </button>
                )}
              </div>

              <div className="max-h-[400px] overflow-y-auto divide-y divide-[#F3F4F6]">
                {/* Active Cluster Incidents (moved from sticky Overview banner) */}
                {alerts.length > 0 && (
                  <div className="bg-rose-50/35">
                    <div className="px-4 py-2 text-[10.5px] font-bold uppercase tracking-wider text-rose-700 flex items-center justify-between border-b border-rose-100">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                        <span>Cluster Incidents ({alerts.length})</span>
                      </span>
                      <span className="text-[10px] font-medium text-rose-500">Live K3s</span>
                    </div>
                    <div className="divide-y divide-rose-100/80">
                      {alerts.map((al) => {
                        const alId = `alert:${al.namespace}:${al.reason}:${al.restarts || 0}`;
                        const isUnread = !readIds.has(alId);
                        const targetDep = deployments.find(
                          (d) => d.name === al.deploymentName || d.cli_namespace === al.namespace
                        );
                        return (
                          <div
                            key={alId}
                            className={`px-4 py-3 transition-colors ${
                              isUnread ? 'bg-rose-50/60' : 'bg-white/80 opacity-85'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {isUnread && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                                  )}
                                  <span className="text-[12.5px] font-semibold text-slate-900 truncate">
                                    {al.appName}
                                  </span>
                                  <span className="text-[10.5px] font-medium px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                                    {al.reason}
                                  </span>
                                  {al.restarts > 0 && (
                                    <span className="text-[10.5px] text-slate-500">
                                      {al.restarts} restarts
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11.5px] text-slate-600 line-clamp-2 mt-1">
                                  {al.message}
                                </p>
                              </div>
                              {targetDep && onInspectDeployment && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBellOpen(false);
                                    onInspectDeployment(targetDep, 'logs');
                                  }}
                                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-[11px] font-medium shrink-0 shadow-xs transition-colors"
                                >
                                  <span>Logs</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Recent Activity */}
                {recentAudit.length === 0 && alerts.length === 0 ? (
                  <div className="px-4 py-8 text-center text-[12.5px] text-slate-400">
                    No notifications or recent activity yet.
                  </div>
                ) : (
                  recentAudit.map((log) => {
                    const logId = `log:${log.name}`;
                    const isUnread = !readIds.has(logId);
                    const st = getStatusStyle(log.status);
                    return (
                      <div
                        key={log.name}
                        className={`px-4 py-2.5 transition-colors ${
                          isUnread ? 'bg-[#FDF4FB]/35 hover:bg-[#FDF4FB]/60' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-800 uppercase">
                            {isUnread && <span className="w-1.5 h-1.5 rounded-full bg-[#E040C0]" />}
                            <span>{log.action}</span>
                          </span>
                          <span className={`text-[10.5px] px-1.5 py-0.5 rounded border ${st.badge}`}>
                            {log.status}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-slate-500 line-clamp-2 mt-0.5">
                          {log.details || log.target_namespace || log.user}
                        </p>
                        <div className="text-[10.5px] text-slate-400 mt-1 flex items-center justify-between">
                          <span className="truncate">{log.user}</span>
                          <span>{formatRelativeTime(log.timestamp)}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Avatar & Role Popover */}
        <div className="relative" ref={userRef}>
          <button
            type="button"
            onClick={() => setUserOpen((v) => !v)}
            className="flex items-center gap-2 rounded-full p-0.5 border border-[#E4E7EC] bg-white hover:border-[#E040C0]/60 shadow-[0_1px_3px_rgba(15,23,42,0.06)] transition-all duration-150"
            title={`${viewer?.email} (${viewer?.role})`}
          >
            <span className="w-8 h-8 rounded-full bg-gradient-to-br from-[#FCE5F4] to-[#E040C0]/25 text-[#A81E86] font-bold text-[12px] flex items-center justify-center">
              {initials}
            </span>
          </button>

          {userOpen && (
            <div className="idli-popover idli-popover-in absolute right-0 mt-2.5 w-64 bg-white border border-[#E6E9F0] rounded-2xl p-3 z-40">
              <div className="flex items-start gap-2.5 pb-2.5 border-b border-[#F1F3F5]">
                <span className="w-9 h-9 rounded-full bg-[#FCE5F4] text-[#C0269B] font-bold text-[12.5px] flex items-center justify-center shrink-0 shadow-xs">
                  {initials}
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-slate-900 truncate">
                    {viewer?.fullName || viewer?.user}
                  </div>
                  <div className="text-[11.5px] text-slate-500 truncate">{viewer?.email}</div>
                  <div className="mt-1 inline-flex items-center gap-1 text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-[#FCE5F4] text-[#C0269B]">
                    <ShieldCheck className="w-3 h-3" />
                    <span>{isAdmin ? 'Cluster Admin (System Manager)' : `Workspace · ${viewer?.userId}`}</span>
                  </div>
                </div>
              </div>
              <div className="pt-2 space-y-1">
                {isAdmin && isLocalHost && (
                  <a
                    href="/app"
                    className="block w-full text-left px-2.5 py-1.5 rounded-lg text-[12.5px] text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                  >
                    Open Frappe Desk ↗
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUserOpen(false);
                    onLogout();
                  }}
                  className="block w-full text-left px-2.5 py-1.5 rounded-lg text-[12.5px] text-rose-600 hover:bg-rose-50 font-medium transition-colors"
                >
                  Sign Out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
