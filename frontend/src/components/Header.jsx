import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  Globe,
  Menu,
  RefreshCw,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';
import { formatRelativeTime, getStatusStyle } from '../api.js';

export function Header({
  viewer,
  workspaces = [],
  activeWorkspace = 'all',
  onChangeWorkspace,
  auditLogs = [],
  nodes = [],
  refreshing = false,
  onRefresh,
  onLogout,
  onToggleMobileMenu,
}) {
  const [wsOpen, setWsOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);

  const wsRef = useRef(null);
  const bellRef = useRef(null);
  const userRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wsRef.current && !wsRef.current.contains(e.target)) setWsOpen(false);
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

  const currentWsObj = workspaces.find((w) => w.email === activeWorkspace || w.user === activeWorkspace);
  const workspaceLabel = isAdmin
    ? activeWorkspace === 'all'
      ? 'All Workspaces'
      : currentWsObj?.fullName || activeWorkspace
    : 'My Workspace';

  const initials = (viewer?.fullName || viewer?.email || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <header className="h-[60px] bg-white border-b border-[#F1F3F5] px-4 md:px-8 flex items-center justify-between gap-4 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          className="md:hidden p-2 rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 transition-colors"
          aria-label="Open menu"
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Status pill: Admin shows node telemetry, standard users see crisp workspace status */}
        <div className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-slate-50 border border-[#EAECEF] text-[11.5px] text-slate-600">
          <span
            className={`w-2 h-2 rounded-full ${
              isAdmin
                ? readyNodes > 0
                  ? 'bg-emerald-500'
                  : 'bg-slate-300'
                : 'bg-emerald-500'
            }`}
          />
          <span className="font-medium text-slate-700">
            {isAdmin ? 'K3s Mesh' : 'Cloud Workspace'}
          </span>
          <span className="text-slate-400">·</span>
          <span>
            {isAdmin
              ? totalNodes > 0
                ? `${readyNodes}/${totalNodes} Nodes Ready`
                : 'Frappe & Teleport M2M'
              : 'Ready'}
          </span>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          title="Refresh workspace state"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#E040C0]' : ''}`} />
        </button>
      </div>

      {/* Right-aligned workspace selector, notifications, and profile */}
      <div className="flex items-center gap-3">
        {/* Workspace Switcher */}
        <div className="relative" ref={wsRef}>
          <button
            type="button"
            onClick={() => setWsOpen((v) => !v)}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#E4E7EC] bg-white hover:bg-slate-50 text-[13px] font-medium text-slate-700 transition-colors"
          >
            {isAdmin ? (
              <Users className="w-4 h-4 text-[#5B7CFA]" strokeWidth={1.8} />
            ) : (
              <User className="w-4 h-4 text-[#5B7CFA]" strokeWidth={1.8} />
            )}
            <span className="max-w-[140px] truncate">{workspaceLabel}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          </button>

          {wsOpen && (
            <div className="absolute right-0 mt-2 w-72 bg-white border border-[#E5E7EB] rounded-xl shadow-lg py-1.5 z-40">
              <div className="px-3 py-1.5 border-b border-[#F1F3F5] flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {isAdmin ? 'Admin Fleet Switcher' : 'Isolated Workspace'}
                </span>
                <span className="text-[10.5px] font-medium px-1.5 py-0.5 rounded bg-[#FCE5F4] text-[#C0269B]">
                  {isAdmin ? `${workspaces.length} Tenants` : viewer?.userId}
                </span>
              </div>

              <div className="max-h-64 overflow-y-auto py-1">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      onChangeWorkspace('all');
                      setWsOpen(false);
                    }}
                    className={`w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[#FDF4FB] text-[13px] transition-colors ${
                      activeWorkspace === 'all' ? 'bg-[#FDF4FB] font-medium text-[#C0269B]' : 'text-slate-700'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-[#E040C0]" />
                      <span>All Workspaces (Cluster Fleet)</span>
                    </span>
                    {activeWorkspace === 'all' && <Check className="w-3.5 h-3.5 text-[#E040C0]" />}
                  </button>
                )}

                {workspaces.map((ws) => {
                  const selected =
                    isAdmin
                      ? activeWorkspace === ws.email || activeWorkspace === ws.user
                      : true;
                  const maxApps = Number(ws.maxApps ?? 5);
                  const quotaLeft = Math.max(0, maxApps - Number(ws.activeApps || 0));
                  return (
                    <button
                      key={ws.email}
                      type="button"
                      onClick={() => {
                        if (isAdmin) {
                          onChangeWorkspace(ws.email);
                        }
                        setWsOpen(false);
                      }}
                      className={`w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[#FDF4FB] text-[12.5px] transition-colors ${
                        selected ? 'bg-[#FDF4FB]/80 text-[#C0269B]' : 'text-slate-700'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="font-medium truncate">{ws.fullName || ws.email}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {ws.email} · {ws.userId}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {isAdmin ? `${ws.deployedApps}/${ws.activeApps} apps` : `${quotaLeft}/${maxApps} left`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Notifications Popover */}
        <div className="relative" ref={bellRef}>
          <button
            type="button"
            onClick={() => setBellOpen((v) => !v)}
            aria-label="Recent audit events"
            className="relative p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <Bell className="w-[18px] h-[18px]" strokeWidth={1.7} />
            {auditLogs.length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#E040C0]" />
            )}
          </button>

          {bellOpen && (
            <div className="absolute right-0 mt-2 w-80 bg-white border border-[#E5E7EB] rounded-xl shadow-lg z-40 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-[#F1F3F5] flex items-center justify-between">
                <span className="text-[12px] font-semibold text-slate-800">Recent CLI Activity</span>
                <span className="text-[11px] text-slate-400">Latest 6 events</span>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-[#F5F6F8]">
                {auditLogs.length === 0 ? (
                  <div className="px-4 py-6 text-center text-[12.5px] text-slate-400">
                    No recent activity recorded.
                  </div>
                ) : (
                  auditLogs.slice(0, 6).map((log) => {
                    const st = getStatusStyle(log.status);
                    return (
                      <div key={log.name} className="px-3.5 py-2.5 hover:bg-slate-50/70">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-slate-800 uppercase">
                            {log.action}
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
            className="flex items-center gap-2 rounded-full p-0.5 border border-[#E4E7EC] hover:border-[#E040C0]/50 transition-colors"
            title={`${viewer?.email} (${viewer?.role})`}
          >
            <span className="w-8 h-8 rounded-full bg-gradient-to-br from-[#FCE5F4] to-[#E040C0]/20 text-[#A81E86] font-bold text-[12px] flex items-center justify-center">
              {initials}
            </span>
          </button>

          {userOpen && (
            <div className="absolute right-0 mt-2 w-64 bg-white border border-[#E5E7EB] rounded-xl shadow-lg p-3 z-40">
              <div className="flex items-start gap-2.5 pb-2.5 border-b border-[#F1F3F5]">
                <span className="w-9 h-9 rounded-full bg-[#FCE5F4] text-[#C0269B] font-bold text-[12.5px] flex items-center justify-center shrink-0">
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
