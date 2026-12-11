import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  LogOut,
  MapPin,
  Menu,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  Terminal,
  User as UserIcon,
} from 'lucide-react';
import { markNotificationsRead } from '../api.js';

function UserAvatar({ userImage, initials, sizeClass = 'w-8 h-8', textClass = 'text-[11.5px]' }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [userImage]);

  if (userImage && !imgFailed) {
    return (
      <img
        src={userImage}
        alt="Profile"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-[#EBC1E0] shrink-0 bg-white`}
      />
    );
  }
  return (
    <span
      className={`${sizeClass} rounded-full bg-gradient-to-br from-[#F9DDF1] to-[#F3C1E5] border border-[#EBC1E0] text-[#B52291] font-semibold ${textClass} flex items-center justify-center shrink-0`}
    >
      {initials}
    </span>
  );
}

export function Header({
  viewer,
  workspaces = [],
  alerts = [],
  deployments = [],
  auditLogs = [],
  nodes = [],
  refreshing,
  lastSyncedAt,
  onRefresh,
  onOpenPalette,
  onInspectDeployment,
  onEditProfile,
  onLogout,
  onToggleMobileMenu,
  onToast,
}) {
  const [wsOpen, setWsOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);

  const storageKey = `idli_read_notif_${viewer?.userId || viewer?.email || 'default'}`;
  const [readIds, setReadIds] = useState(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      const local = saved ? JSON.parse(saved) : [];
      const remote = Array.isArray(viewer?.readNotifIds) ? viewer.readNotifIds : [];
      return new Set([...local, ...remote]);
    } catch {
      return new Set(Array.isArray(viewer?.readNotifIds) ? viewer.readNotifIds : []);
    }
  });

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      const local = saved ? JSON.parse(saved) : [];
      const remote = Array.isArray(viewer?.readNotifIds) ? viewer.readNotifIds : [];
      const merged = new Set([...local, ...remote]);
      setReadIds(merged);
      if (remote.length > 0) {
        window.localStorage.setItem(storageKey, JSON.stringify([...merged].slice(-200)));
      }
    } catch {
      setReadIds(new Set(Array.isArray(viewer?.readNotifIds) ? viewer.readNotifIds : []));
    }
  }, [storageKey, viewer?.readNotifIds]);

  const wsRef = useRef(null);
  const bellRef = useRef(null);
  const userRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wsRef.current && !wsRef.current.contains(e.target)) setWsOpen(false);
      if (bellRef.current && !bellRef.current.contains(e.target)) setBellOpen(false);
      if (userRef.current && !userRef.current.contains(e.target)) setUserOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setWsOpen(false);
        setBellOpen(false);
        setUserOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const isAdmin = !!viewer?.isAdmin;

  const ownWorkspace = useMemo(() => {
    const em = (viewer?.email || '').toLowerCase();
    const usr = (viewer?.user || '').toLowerCase();
    return (
      workspaces.find(
        (w) =>
          (w.email && w.email.toLowerCase() === em) ||
          (w.user && w.user.toLowerCase() === usr),
      ) || null
    );
  }, [workspaces, viewer]);

  const initials = useMemo(() => {
    const src = (viewer?.fullName || viewer?.email || 'U').trim();
    const parts = src.split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return src.slice(0, 2).toUpperCase();
  }, [viewer]);

  const readyNodes = nodes.filter((n) => n.ready).length;
  const nodeTotal = nodes.length;

  const failedDeps = useMemo(
    () => deployments.filter((d) => String(d.status).toLowerCase() === 'failed'),
    [deployments],
  );

  // Build notification items with deterministic IDs, and filter out all read/cleared items
  const allAlerts = useMemo(
    () =>
      alerts.slice(0, 8).map((a, idx) => ({
        ...a,
        notifId: `alert:${a.podName || a.name || idx}:${a.reason || a.status || 'warn'}:${a.restarts || 0}`,
      })),
    [alerts],
  );

  const allFailed = useMemo(
    () =>
      failedDeps.slice(0, 5).map((d) => ({
        ...d,
        notifId: `fail:${d.appName}:${d.updatedAt || d.status}`,
      })),
    [failedDeps],
  );

  const allAudit = useMemo(
    () =>
      auditLogs.slice(0, 6).map((a) => ({
        ...a,
        notifId: `audit:${a.name}`,
      })),
    [auditLogs],
  );

  const visibleAlerts = useMemo(
    () => allAlerts.filter((a) => !readIds.has(a.notifId)),
    [allAlerts, readIds],
  );
  const visibleFailed = useMemo(
    () => allFailed.filter((d) => !readIds.has(d.notifId)),
    [allFailed, readIds],
  );
  const visibleAudit = useMemo(
    () => allAudit.filter((a) => !readIds.has(a.notifId)),
    [allAudit, readIds],
  );

  const allNotificationIds = useMemo(
    () => [
      ...allAlerts.map((a) => a.notifId),
      ...allFailed.map((d) => d.notifId),
      ...allAudit.map((a) => a.notifId),
    ],
    [allAlerts, allFailed, allAudit],
  );

  const totalUnreadCount =
    visibleAlerts.length + visibleFailed.length + visibleAudit.length;
  const hasUnread = totalUnreadCount > 0;

  const markAllRead = () => {
    const mergedList = [...new Set([...readIds, ...allNotificationIds])].slice(-200);
    setReadIds(new Set(mergedList));
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(mergedList));
    } catch {
      // ignore storage failure
    }
    markNotificationsRead(mergedList).catch(() => {});
    onToast?.('Notifications cleared');
  };

  const displayImage = viewer?.userImage || ownWorkspace?.userImage || '';

  return (
    <header className="h-[60px] bg-white/95 backdrop-blur-md border-b border-[#EBECEF] px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-30 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
      {/* Left: Mobile Menu + Cluster Status Pill */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          className="md:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
          aria-label="Open menu"
        >
          <Menu aria-hidden="true" className="w-5 h-5" />
        </button>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white border border-[#EAEBEF] shadow-xs">
          <span aria-hidden="true" className="w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-emerald-100" />
          <span className="text-[12.5px] font-semibold text-slate-800 whitespace-nowrap">
            {isAdmin ? 'K3s Mesh' : 'Cloud Workspace'}
          </span>
          <span className="text-[11.5px] text-slate-600 hidden sm:inline whitespace-nowrap">
            {isAdmin && nodeTotal > 0
              ? `${readyNodes}/${nodeTotal} Nodes Ready`
              : 'Isolated & Ready'}
          </span>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Refresh telemetry"
          aria-label="Refresh telemetry"
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
        >
          <RefreshCw
            aria-hidden="true"
            className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#E040C0]' : ''}`}
          />
        </button>

        {lastSyncedAt && (
          <span
            className="text-[11px] text-slate-500 hidden lg:inline whitespace-nowrap"
            aria-label={`Last telemetry sync at ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
          >
            Synced {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      {/* Right: Quick Search + Own Workspace Popover + Notifications + User Profile */}
      <div className="flex items-center gap-2 sm:gap-2.5">
        {onOpenPalette && (
          <button
            type="button"
            onClick={onOpenPalette}
            aria-label="Quick command palette (Ctrl+K)"
            title="Quick jump (Ctrl+K)"
            className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-full border border-[#EAECEF] bg-white hover:bg-slate-50 text-slate-600 text-[12px] shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
          >
            <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden lg:inline">Quick Jump</span>
            <kbd className="hidden xl:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 border border-slate-200 rounded text-slate-500">
              ⌘K
            </kbd>
          </button>
        )}

        {/* Own Workspace Alone Button + Popover */}
        <div className="relative" ref={wsRef}>
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={wsOpen}
            aria-label="My Workspace details"
            onClick={() => {
              setWsOpen((v) => !v);
              setBellOpen(false);
              setUserOpen(false);
            }}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-full bg-white border border-[#E5E7EB] hover:border-[#E040C0]/40 hover:bg-slate-50/70 text-[12.5px] font-medium text-slate-700 shadow-xs transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
          >
            {displayImage ? (
              <UserAvatar
                userImage={displayImage}
                initials={initials}
                sizeClass="w-5 h-5"
                textClass="text-[9px]"
              />
            ) : (
              <UserIcon aria-hidden="true" className="w-3.5 h-3.5 text-slate-500" />
            )}
            <span className="hidden sm:inline max-w-[140px] truncate">My Workspace</span>
            <ChevronDown
              aria-hidden="true"
              className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-150 ${
                wsOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {wsOpen && (
            <div
              role="dialog"
              aria-label="Own workspace overview"
              className="idli-popover-in idli-popover max-sm:fixed max-sm:left-4 max-sm:right-4 max-sm:top-[64px] sm:absolute sm:right-0 sm:mt-2 sm:w-[310px] bg-white rounded-2xl border border-[#ECECEF] py-3 px-4 z-50"
            >
              <div className="flex items-center gap-3 pb-3 border-b border-[#F1F2F6]">
                <UserAvatar
                  userImage={displayImage}
                  initials={initials}
                  sizeClass="w-11 h-11"
                  textClass="text-[13px]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <div className="text-[13.5px] font-semibold text-slate-900 truncate">
                      {viewer?.fullName || viewer?.email || 'Workspace User'}
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold uppercase tracking-wide ${
                        isAdmin
                          ? 'bg-[#FCE5F4] text-[#C0269B]'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {isAdmin ? 'Admin' : 'Member'}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-slate-600 truncate">
                    {viewer?.email}
                  </div>
                </div>
              </div>

              <div className="py-3 space-y-2 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Workspace</span>
                  <span className="font-mono text-[11px] font-medium text-slate-800 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded">
                    {ownWorkspace?.namespace || `saas-${viewer?.userId || 'personal'}`}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Active Workloads</span>
                  <span className="font-semibold text-slate-900">
                    {ownWorkspace?.activeApps ?? deployments.length}{' '}
                    {(ownWorkspace?.maxApps ?? viewer?.maxApps) != null
                      ? `/ ${ownWorkspace?.maxApps ?? viewer?.maxApps} slots`
                      : 'active'}
                  </span>
                </div>
                {viewer?.location && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600">Location</span>
                    <span className="inline-flex items-center gap-1 text-slate-700 truncate max-w-[180px]">
                      <MapPin aria-hidden="true" className="w-3 h-3 text-slate-500 shrink-0" />
                      <span className="truncate">{viewer.location}</span>
                    </span>
                  </div>
                )}
              </div>

              {onEditProfile && (
                <div className="pt-2 border-t border-[#F1F2F6]">
                  <button
                    type="button"
                    onClick={() => {
                      setWsOpen(false);
                      onEditProfile();
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[12.5px] font-medium bg-[#FDF4FB] hover:bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
                  >
                    <Pencil aria-hidden="true" className="w-3.5 h-3.5" />
                    <span>Profile Settings</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Notifications */}
        <div className="relative" ref={bellRef}>
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={bellOpen}
            aria-label={hasUnread ? `Notifications (${totalUnreadCount} unread)` : 'Notifications'}
            onClick={() => {
              setBellOpen((v) => !v);
              setWsOpen(false);
              setUserOpen(false);
            }}
            className="relative p-2 rounded-full border border-[#EAECEF] bg-white hover:bg-slate-50 text-slate-600 transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
          >
            <Bell aria-hidden="true" className="w-4 h-4" />
            {hasUnread && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#E040C0] ring-2 ring-white animate-pulse"
              />
            )}
          </button>

          {bellOpen && (
            <div
              role="dialog"
              aria-label="Notifications"
              className="idli-popover-in idli-popover max-sm:fixed max-sm:left-4 max-sm:right-4 max-sm:top-[64px] sm:absolute sm:right-0 sm:mt-2 sm:w-[345px] bg-white rounded-2xl border border-[#ECECEF] py-2.5 z-50"
            >
              <div className="px-4 py-2 border-b border-[#F1F2F6] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[12.5px] font-semibold text-slate-900">
                    Notifications
                  </span>
                  {totalUnreadCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#FCE5F4] text-[#C0269B] text-[10px] font-semibold">
                      {totalUnreadCount}
                    </span>
                  )}
                </div>

                {hasUnread && (
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-[#C0269B] hover:bg-[#FDF2FA] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
                  >
                    <CheckCheck aria-hidden="true" className="w-3.5 h-3.5" />
                    <span>Read all</span>
                  </button>
                )}
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-[#F6F6F9]">
                {totalUnreadCount === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <div className="w-9 h-9 rounded-full bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center mx-auto mb-2.5">
                      <CheckCircle2 aria-hidden="true" className="w-4 h-4" />
                    </div>
                    <div className="text-[12.5px] font-semibold text-slate-800">
                      All caught up
                    </div>
                    <div className="text-[11.5px] text-slate-500 mt-0.5">
                      No unread alerts or activity events.
                    </div>
                  </div>
                ) : (
                  <>
                    {visibleAlerts.map((a) => (
                      <div
                        key={a.notifId}
                        className="px-4 py-2.5 flex items-start gap-2.5 bg-rose-50/55"
                      >
                        <AlertTriangle aria-hidden="true" className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold text-rose-700 truncate">
                              {a.name}
                            </span>
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 shrink-0">
                              {a.reason || a.status || 'Alert'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 truncate mt-0.5">
                            {a.message || `${a.namespace || 'cluster'} • ${a.restarts || 0} restarts`}
                          </div>
                        </div>
                      </div>
                    ))}

                    {visibleFailed.map((d) => (
                      <button
                        key={d.notifId}
                        type="button"
                        onClick={() => {
                          setBellOpen(false);
                          if (onInspectDeployment) {
                            onInspectDeployment(d, 'logs');
                          }
                        }}
                        className="w-full text-left px-4 py-2.5 hover:bg-rose-50/70 flex items-start gap-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#E040C0]/45"
                      >
                        <AlertTriangle aria-hidden="true" className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-[12px] font-semibold text-rose-700 truncate">
                            {d.appName} deployment failed
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">
                            {d.namespace} &middot; Click to inspect logs
                          </div>
                        </div>
                      </button>
                    ))}

                    {visibleAudit.map((a) => (
                      <div
                        key={a.notifId}
                        className="px-4 py-2.5 flex items-start gap-2.5 hover:bg-slate-50/80 transition-colors"
                      >
                        <Terminal aria-hidden="true" className="w-3.5 h-3.5 text-[#E040C0] shrink-0 mt-1" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-medium text-slate-800 truncate">
                              {String(a.action || '').toUpperCase()} {a.appName || ''}
                            </span>
                            <span className="text-[10px] text-slate-500 shrink-0">
                              {a.timestampLabel || ''}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">
                            {a.details}
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* User Avatar + Profile Popover */}
        <div className="relative" ref={userRef}>
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={userOpen}
            aria-label={`Account menu for ${viewer?.fullName || viewer?.email || 'user'}`}
            onClick={() => {
              setUserOpen((v) => !v);
              setWsOpen(false);
              setBellOpen(false);
            }}
            className="rounded-full transition-transform duration-150 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
            title={viewer?.email || 'Account'}
          >
            <UserAvatar userImage={displayImage} initials={initials} />
          </button>

          {userOpen && (
            <div
              role="dialog"
              aria-label="Account actions"
              className="idli-popover-in idli-popover max-sm:fixed max-sm:left-4 max-sm:right-4 max-sm:top-[64px] sm:absolute sm:right-0 sm:mt-2 sm:w-64 bg-white rounded-2xl border border-[#ECECEF] py-2.5 z-50"
            >
              <div className="px-4 py-2 border-b border-[#F1F2F6] flex items-center gap-3">
                <UserAvatar
                  userImage={displayImage}
                  initials={initials}
                  sizeClass="w-9 h-9"
                  textClass="text-[11.5px]"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-slate-900 truncate">
                    {viewer?.fullName || viewer?.email}
                  </div>
                  <div className="text-[11px] text-slate-600 truncate">
                    {viewer?.email}
                  </div>
                  <div className="mt-1 inline-flex items-center gap-1 text-[10.5px] font-medium text-[#C0269B]">
                    <Shield aria-hidden="true" className="w-3 h-3" />
                    <span>{isAdmin ? 'Cluster Admin' : 'Tenant Workspace'}</span>
                  </div>
                </div>
              </div>

              {onEditProfile && (
                <button
                  type="button"
                  onClick={() => {
                    setUserOpen(false);
                    onEditProfile();
                  }}
                  className="w-full text-left px-4 py-2 text-[12.5px] font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 transition-colors mt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#E040C0]/45"
                >
                  <Pencil aria-hidden="true" className="w-3.5 h-3.5 text-slate-600" />
                  <span>Edit Profile</span>
                </button>
              )}

              <button
                type="button"
                onClick={onLogout}
                className="w-full text-left px-4 py-2 text-[12.5px] font-medium text-rose-600 hover:bg-rose-50 flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-500/40"
              >
                <LogOut aria-hidden="true" className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
