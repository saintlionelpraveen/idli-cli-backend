import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, FolderUp, Search, X } from 'lucide-react';
import { fetchBootstrap, getSession, logout } from './api.js';
import { DeployMatrixPanel } from './components/DeployMatrixPanel.jsx';
import { DeploymentCard } from './components/DeploymentCard.jsx';
import { Header } from './components/Header.jsx';
import { LoadingMascot } from './components/LoadingMascot.jsx';
import { LoginView } from './components/LoginView.jsx';
import { Pagination, usePagination } from './components/Pagination.jsx';
import { Sidebar } from './components/Sidebar.jsx';
import { SiteBackground } from './components/SiteBackground.jsx';

const OverviewView = lazy(() =>
  import('./components/OverviewView.jsx').then((m) => ({ default: m.OverviewView })),
);
const DeployView = lazy(() =>
  import('./components/DeployView.jsx').then((m) => ({ default: m.DeployView })),
);
const WorkspacesView = lazy(() =>
  import('./components/WorkspacesView.jsx').then((m) => ({ default: m.WorkspacesView })),
);
const UsersQuotasView = lazy(() =>
  import('./components/UsersQuotasView.jsx').then((m) => ({ default: m.UsersQuotasView })),
);
const AuditView = lazy(() =>
  import('./components/AuditSessionsView.jsx').then((m) => ({ default: m.AuditView })),
);
const SessionsView = lazy(() =>
  import('./components/AuditSessionsView.jsx').then((m) => ({ default: m.SessionsView })),
);
const CliSetupView = lazy(() =>
  import('./components/CliSetupView.jsx').then((m) => ({ default: m.CliSetupView })),
);
const SettingsView = lazy(() =>
  import('./components/SettingsView.jsx').then((m) => ({ default: m.SettingsView })),
);
const DeploymentDrawer = lazy(() =>
  import('./components/DeploymentDrawer.jsx').then((m) => ({ default: m.DeploymentDrawer })),
);

const VALID_TABS = new Set(['overview', 'deployments', 'deploy', 'workspaces', 'users', 'audit', 'sessions', 'cli', 'settings']);

function readTabFromHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').trim();
  return VALID_TABS.has(raw) ? raw : 'deployments';
}

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [session, setSession] = useState(null);
  const [activeTab, setActiveTab] = useState(readTabFromHash);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [workspaceFilter, setWorkspaceFilter] = useState('');
  const [includeHistory, setIncludeHistory] = useState(false);
  const [bootstrap, setBootstrap] = useState(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  const [selectedDeployment, setSelectedDeployment] = useState(null);
  const [drawerTab, setDrawerTab] = useState('pods');
  const [tabSwitching, setTabSwitching] = useState(false);
  const switchTimerRef = useRef(null);

  useEffect(() => () => {
    if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
  }, []);

  const triggerTabLoading = () => {
    if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
    setTabSwitching(true);
    switchTimerRef.current = setTimeout(() => {
      setTabSwitching(false);
    }, 280);
  };

  const selectTab = (tabId) => {
    setMobileMenuOpen(false);
    if (tabId !== activeTab) {
      triggerTabLoading();
      setActiveTab(tabId);
    }
    try {
      window.location.hash = `#${tabId}`;
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const onHashChange = () => {
      const next = readTabFromHash();
      setActiveTab((prev) => {
        if (prev !== next) triggerTabLoading();
        return next;
      });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const loadBootstrap = useCallback(
    async ({ wsOverride, historyOverride } = {}) => {
      setDataLoading(true);
      setDataError('');
      try {
        const ws = wsOverride !== undefined ? wsOverride : workspaceFilter;
        const hist = historyOverride !== undefined ? historyOverride : includeHistory;
        const data = await fetchBootstrap({ workspace: ws, includeHistory: hist });
        setBootstrap(data);
        if (data?.activeWorkspace && !ws) {
          setWorkspaceFilter(data.activeWorkspace);
        }
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          setSession(null);
          setBootstrap(null);
        } else {
          setDataError(err.message || 'Failed to sync cluster state from Frappe');
        }
      } finally {
        setDataLoading(false);
      }
    },
    [workspaceFilter, includeHistory]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const s = await getSession();
        if (!mounted) return;
        if (s?.authenticated) {
          setSession(s);
          const initialWs = s.isAdmin ? 'all' : 'self';
          setWorkspaceFilter(initialWs);
          const data = await fetchBootstrap({ workspace: initialWs, includeHistory: false });
          if (mounted) setBootstrap(data);
        }
      } catch {
        // anonymous / unauthenticated
      } finally {
        if (mounted) setAuthLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleAuthenticated = async (authRes) => {
    setSession(authRes);
    const initialWs = authRes?.isAdmin ? 'all' : 'self';
    setWorkspaceFilter(initialWs);
    await loadBootstrap({ wsOverride: initialWs, historyOverride: false });
  };

  const handleLogout = async () => {
    await logout();
    setSession(null);
    setBootstrap(null);
    setSelectedDeployment(null);
    setWorkspaceFilter('');
  };

  const handleToggleHistory = async () => {
    const next = !includeHistory;
    setIncludeHistory(next);
    await loadBootstrap({ historyOverride: next });
  };

  const viewer = bootstrap?.viewer || session;
  const isAdmin = Boolean(viewer?.isAdmin);
  const deployments = bootstrap?.deployments || [];
  const workspaces = bootstrap?.workspaces || [];
  const users = bootstrap?.users || [];
  const quotaDefaults = bootstrap?.quotaDefaults || null;
  const namespaces = bootstrap?.namespaces || [];
  const auditLogs = bootstrap?.auditLogs || [];
  const sessions = bootstrap?.sessions || [];
  const nodes = bootstrap?.nodes || [];
  const alerts = bootstrap?.alerts || [];
  const controlPlane = bootstrap?.controlPlane || null;
  const deployStats = bootstrap?.deployStats || null;
  const deployTimeline = bootstrap?.deployTimeline || null;

  const defaultMaxApps = Number(viewer?.maxApps ?? quotaDefaults?.maxApps ?? 5);
  const quotaByOwner = useMemo(() => {
    const map = {};
    for (const ws of workspaces) {
      const max = Number(ws.maxApps ?? defaultMaxApps);
      const active = Number(ws.activeApps || 0);
      const entry = { quotaLeft: Math.max(0, max - active), maxApps: max };
      if (ws.email) map[ws.email.toLowerCase()] = entry;
      if (ws.user) map[ws.user.toLowerCase()] = entry;
    }
    return map;
  }, [workspaces, defaultMaxApps]);

  const fallbackQuota = useMemo(() => {
    const activeCnt = deployments.filter((d) => String(d.status).toLowerCase() !== 'stopped').length;
    return {
      quotaLeft: Math.max(0, defaultMaxApps - activeCnt),
      maxApps: defaultMaxApps,
    };
  }, [deployments, defaultMaxApps]);

  const getQuotaForDeployment = (dep) => {
    const ownerKey = String(dep.ownerEmail || dep.user || '').toLowerCase();
    return quotaByOwner[ownerKey] || fallbackQuota;
  };

  const filteredDeployments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deployments.filter((dep) => {
      if (statusFilter !== 'All') {
        if (String(dep.status || '').toLowerCase() !== statusFilter.toLowerCase()) {
          return false;
        }
      }
      if (!q) return true;
      return (
        String(dep.app_name || '').toLowerCase().includes(q) ||
        String(dep.cli_namespace || '').toLowerCase().includes(q) ||
        String(dep.ownerEmail || dep.user || '').toLowerCase().includes(q) ||
        String(dep.access_url || '').toLowerCase().includes(q)
      );
    });
  }, [deployments, searchQuery, statusFilter]);

  const deploymentsPagination = usePagination(filteredDeployments, 6, [
    searchQuery,
    statusFilter,
    includeHistory,
  ]);

  if (authLoading) {
    return (
      <>
        <SiteBackground />
        <LoadingMascot fullScreen label="Loading..." />
      </>
    );
  }

  if (!session?.authenticated) {
    return (
      <>
        <SiteBackground />
        <LoginView onAuthenticated={handleAuthenticated} />
      </>
    );
  }

  const selectedQuota = selectedDeployment ? getQuotaForDeployment(selectedDeployment) : fallbackQuota;

  return (
    <>
      <SiteBackground />
      <div className="min-h-screen flex text-slate-900 relative z-10">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 px-3.5 py-2 rounded-xl bg-white border border-[#E040C0] text-[#C0269B] text-[13px] font-semibold shadow-lg"
        >
          Skip to main content
        </a>
        {/* Desktop Left Sidebar (sticky to viewport across all pages) */}
        <div className="hidden md:flex sticky top-0 h-screen shrink-0 z-20">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={selectTab}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            isAdmin={isAdmin}
            onLogout={handleLogout}
          />
        </div>

        {/* Mobile Drawer Sidebar */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <div className="relative z-10 flex idli-drawer-slide">
              <Sidebar
                activeTab={activeTab}
                onSelectTab={selectTab}
                collapsed={false}
                onToggleCollapse={() => {}}
                isAdmin={isAdmin}
                onLogout={handleLogout}
              />
            </div>
            <div
              className="idli-backdrop-in flex-1 bg-slate-950/35 backdrop-blur-[1px] relative"
              onClick={() => setMobileMenuOpen(false)}
            >
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="absolute top-4 right-4 p-2 rounded-xl bg-white text-slate-700 shadow-lg"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Main Content Shell */}
        <div className="flex-1 min-w-0 flex flex-col">
          <Header
            viewer={viewer}
            workspaces={workspaces}
            alerts={alerts}
            deployments={deployments}
            auditLogs={auditLogs}
            nodes={nodes}
            refreshing={dataLoading}
            onRefresh={() => loadBootstrap()}
            onInspectDeployment={(dep, tabName) => {
              setSelectedDeployment(dep);
              setDrawerTab(tabName || (isAdmin ? 'pods' : 'info'));
            }}
            onEditProfile={() => selectTab('settings')}
            onLogout={handleLogout}
            onToggleMobileMenu={() => setMobileMenuOpen(true)}
          />

          <main
            id="main-content"
            tabIndex={-1}
            className="flex-1 px-5 sm:px-8 py-6 max-w-[1400px] w-full mx-auto focus:outline-none"
          >
            {dataError && (
              <div
                role="alert"
                className="idli-fade-up mb-5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[13px] shadow-xs"
              >
                {dataError}
              </div>
            )}

            {tabSwitching ? (
              <LoadingMascot label="Loading..." />
            ) : (
              <div key={activeTab} className="idli-fade-up">
                <Suspense fallback={<LoadingMascot label="Loading..." />}>
                  {activeTab === 'overview' && (
              <OverviewView
                viewer={viewer}
                workspaces={workspaces}
                deployments={deployments}
                nodes={nodes}
                controlPlane={controlPlane}
                deployStats={deployStats}
                deployTimeline={deployTimeline}
                auditLogs={auditLogs}
                onOpenDeployments={() => selectTab('deployments')}
                onInspectDeployment={(dep, tabName) => {
                  setSelectedDeployment(dep);
                  setDrawerTab(tabName || (isAdmin ? 'pods' : 'info'));
                }}
              />
            )}

            {activeTab === 'deploy' && (
              <DeployView
                onBack={() => selectTab('deployments')}
                onDeployed={async () => {
                  await loadBootstrap();
                }}
              />
            )}

            {activeTab === 'deployments' && (
              <div className="space-y-6">
                {/* Hero Header Row */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div>
                    <div className="text-[11px] font-bold tracking-wider uppercase text-slate-600">
                      {isAdmin ? 'Cluster Fleet · Admin' : 'Workspace'}
                    </div>
                    <h1 className="text-[23px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
                      Deployments
                    </h1>
                    <p className="text-[13px] text-slate-600 mt-1">
                      {isAdmin
                        ? 'Full visibility into live deployed workloads across every developer workspace.'
                        : 'Deploy project folders, inspect logs, and manage live applications inside your isolated workspace.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => selectTab('deploy')}
                    className="idli-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] self-start sm:self-auto"
                  >
                    <span>Deploy Here</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Search & Status Filter Pills Row */}
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search applications..."
                      className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-[#E4E7EC] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0] focus:ring-2 focus:ring-[#E040C0]/10 transition-all"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {['All', 'Deployed', 'Deploying', 'Stopped', 'Failed'].map((pill) => {
                      const active = statusFilter === pill;
                      return (
                        <button
                          key={pill}
                          type="button"
                          onClick={() => setStatusFilter(pill)}
                          className={`px-3.5 py-1.5 rounded-xl text-[12.5px] font-medium border transition-all duration-150 ${
                            active
                              ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B] shadow-[0_2px_6px_-1px_rgba(224,64,192,0.2)]'
                              : 'bg-white border-[#E4E7EC] text-slate-600 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                          }`}
                        >
                          {pill}
                        </button>
                      );
                    })}

                    {isAdmin && (
                      <button
                        type="button"
                        onClick={handleToggleHistory}
                        className={`px-3 py-1.5 rounded-xl text-[12px] font-medium border transition-all duration-150 ${
                          includeHistory
                            ? 'bg-slate-900 border-slate-900 text-white shadow-sm'
                            : 'bg-white border-[#E4E7EC] text-slate-500 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                        }`}
                      >
                        {includeHistory ? 'Showing History' : 'Active Fleet Only'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Paginated 3-Column Card Grid */}
                {filteredDeployments.length === 0 ? (
                  <div className="idli-card border-dashed p-12 text-center">
                    <div className="w-11 h-11 rounded-xl bg-[#FCE5F4] text-[#E040C0] mx-auto flex items-center justify-center mb-3 shadow-xs">
                      <FolderUp className="w-5 h-5" />
                    </div>
                    <h3 className="text-[15px] font-semibold text-slate-900">
                      {deployments.length === 0
                        ? 'No deployments yet in this workspace'
                        : 'No applications match your filters'}
                    </h3>
                    <p className="text-[13px] text-slate-500 max-w-md mx-auto mt-1">
                      {deployments.length === 0
                        ? 'Upload a project folder directly from your browser or run idli deploy from your terminal.'
                        : 'Clear your search or status filter above to view workloads.'}
                    </p>
                    {deployments.length === 0 && (
                      <button
                        type="button"
                        onClick={() => selectTab('deploy')}
                        className="idli-btn-primary mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px]"
                      >
                        <FolderUp className="w-4 h-4" />
                        <span>Upload Folder &amp; Deploy</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                      {deploymentsPagination.pageItems.map((dep) => {
                        const q = getQuotaForDeployment(dep);
                        return (
                          <DeploymentCard
                            key={dep.name}
                            deployment={dep}
                            quotaLeft={q.quotaLeft}
                            maxApps={q.maxApps}
                            isAdmin={isAdmin}
                            showOwner={isAdmin}
                            onInspect={(d, tabName) => {
                              setSelectedDeployment(d);
                              setDrawerTab(tabName || (isAdmin ? 'pods' : 'info'));
                            }}
                            onOpenLogs={(d) => {
                              setSelectedDeployment(d);
                              setDrawerTab('logs');
                            }}
                          />
                        );
                      })}
                    </div>

                    {filteredDeployments.length > 6 && (
                      <Pagination
                        variant="standalone"
                        page={deploymentsPagination.page}
                        totalPages={deploymentsPagination.totalPages}
                        totalItems={deploymentsPagination.totalItems}
                        pageSize={deploymentsPagination.pageSize}
                        onPageChange={deploymentsPagination.setPage}
                      />
                    )}
                  </div>
                )}

                {/* Live Filtered Deployments Dot-Matrix Graph */}
                <DeployMatrixPanel
                  title={isAdmin ? 'FLEET DEPLOYMENT TELEMETRY MATRIX' : 'MY DEPLOYMENTS METRICS'}
                  deployTimeline={deployTimeline}
                  deployments={deployments}
                  auditLogs={auditLogs}
                  deployStats={deployStats}
                />
              </div>
            )}

            {activeTab === 'workspaces' && (
              <WorkspacesView
                viewer={viewer}
                workspaces={workspaces}
                namespaces={namespaces}
                onMutated={() => loadBootstrap()}
                onOpenUsersQuotas={() => selectTab('users')}
                onSelectOwnWorkspace={!isAdmin ? () => selectTab('deployments') : undefined}
                onOpenSettings={() => selectTab('settings')}
              />
            )}

            {activeTab === 'users' && isAdmin && (
              <UsersQuotasView
                viewer={viewer}
                users={users}
                quotaDefaults={quotaDefaults}
                onMutated={() => loadBootstrap()}
              />
            )}

            {activeTab === 'audit' && <AuditView viewer={viewer} auditLogs={auditLogs} />}

            {activeTab === 'sessions' && (
              <SessionsView
                viewer={viewer}
                sessions={sessions}
                onRefresh={() => loadBootstrap()}
              />
            )}

            {activeTab === 'cli' && <CliSetupView viewer={viewer} />}

            {activeTab === 'settings' && (
              <SettingsView
                viewer={viewer}
                workspaces={workspaces}
                deployments={deployments}
                onMutated={() => loadBootstrap()}
                onOpenDeployments={() => selectTab('deployments')}
                onOpenCli={() => selectTab('cli')}
                onLogout={handleLogout}
              />
            )}
                  </Suspense>
                </div>
              )}
          </main>
        </div>

        {/* Live Inspection & Lifecycle Drawer */}
        <Suspense fallback={null}>
          <DeploymentDrawer
            deployment={selectedDeployment}
            initialTab={drawerTab}
            isAdmin={isAdmin}
            quotaLeft={selectedQuota.quotaLeft}
            maxApps={selectedQuota.maxApps}
            onClose={() => setSelectedDeployment(null)}
            onMutated={() => loadBootstrap()}
          />
        </Suspense>
      </div>
    </>
  );
}
