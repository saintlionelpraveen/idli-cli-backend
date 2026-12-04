import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, FolderUp, Search, X } from 'lucide-react';
import { fetchBootstrap, getSession, logout } from './api.js';
import { AuditView, SessionsView } from './components/AuditSessionsView.jsx';
import { CliSetupView } from './components/CliSetupView.jsx';
import { DeployView } from './components/DeployView.jsx';
import { DeployMatrixPanel } from './components/DeployMatrixPanel.jsx';
import { DeploymentCard } from './components/DeploymentCard.jsx';
import { DeploymentDrawer } from './components/DeploymentDrawer.jsx';
import { Header } from './components/Header.jsx';
import { LoginView } from './components/LoginView.jsx';
import { OverviewView } from './components/OverviewView.jsx';
import { Sidebar } from './components/Sidebar.jsx';
import { UsersQuotasView } from './components/UsersQuotasView.jsx';
import { WorkspacesView } from './components/WorkspacesView.jsx';

const VALID_TABS = new Set(['overview', 'deployments', 'deploy', 'workspaces', 'users', 'audit', 'sessions', 'cli']);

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

  const selectTab = (tabId) => {
    setActiveTab(tabId);
    setMobileMenuOpen(false);
    try {
      window.location.hash = `#${tabId}`;
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const onHashChange = () => setActiveTab(readTabFromHash());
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

  const handleChangeWorkspace = async (ws) => {
    setWorkspaceFilter(ws);
    await loadBootstrap({ wsOverride: ws });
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

  if (authLoading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[#FCE5F4] border-t-[#E040C0] animate-spin" />
          <span className="text-[13px] text-slate-500">Connecting to Frappe backend...</span>
        </div>
      </div>
    );
  }

  if (!session?.authenticated) {
    return <LoginView onAuthenticated={handleAuthenticated} />;
  }

  const activeWsLabel =
    isAdmin && workspaceFilter !== 'all'
      ? workspaces.find((w) => w.email === workspaceFilter)?.fullName || workspaceFilter
      : '';

  const selectedQuota = selectedDeployment ? getQuotaForDeployment(selectedDeployment) : fallbackQuota;

  return (
    <div className="min-h-screen bg-white flex text-slate-900">
      {/* Desktop Left Sidebar */}
      <div className="hidden md:flex">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={selectTab}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          isAdmin={isAdmin}
          counts={{
            deployments: deployments.length,
            workspaces: workspaces.length,
            users: users.length,
            sessions: sessions.filter((s) => s.status === 'Active').length,
          }}
          onLogout={handleLogout}
        />
      </div>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="relative z-10 flex">
            <Sidebar
              activeTab={activeTab}
              onSelectTab={selectTab}
              collapsed={false}
              onToggleCollapse={() => {}}
              isAdmin={isAdmin}
              counts={{
                deployments: deployments.length,
                workspaces: workspaces.length,
                users: users.length,
                sessions: sessions.filter((s) => s.status === 'Active').length,
              }}
              onLogout={handleLogout}
            />
          </div>
          <div
            className="flex-1 bg-slate-950/30 relative"
            onClick={() => setMobileMenuOpen(false)}
          >
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-4 right-4 p-2 rounded-lg bg-white text-slate-700 shadow"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col bg-white">
        <Header
          viewer={viewer}
          workspaces={workspaces}
          activeWorkspace={workspaceFilter || (isAdmin ? 'all' : 'self')}
          onChangeWorkspace={handleChangeWorkspace}
          auditLogs={auditLogs}
          nodes={nodes}
          refreshing={dataLoading}
          onRefresh={() => loadBootstrap()}
          onLogout={handleLogout}
          onToggleMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 px-5 sm:px-8 py-6 max-w-[1400px] w-full mx-auto">
          {dataError && (
            <div className="mb-5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[13px]">
              {dataError}
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              viewer={viewer}
              workspaces={workspaces}
              deployments={deployments}
              nodes={nodes}
              alerts={alerts}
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
              {/* Hero Header Row with prominent magenta Deploy Here button */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
                    {isAdmin
                      ? workspaceFilter === 'all'
                        ? 'Cluster Fleet · Admin'
                        : `Workspace · ${activeWsLabel}`
                      : 'Workspace'}
                  </div>
                  <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
                    Deployments
                  </h1>
                  <p className="text-[13px] text-slate-700 mt-1">
                    {isAdmin && workspaceFilter === 'all'
                      ? 'Full visibility into live deployed workloads across every developer workspace.'
                      : 'Deploy project folders, inspect logs, and manage live applications inside your isolated workspace.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => selectTab('deploy')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium self-start sm:self-auto transition-colors shadow-xs"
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
                    className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-[#E5E7EB] bg-white text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0]"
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
                        className={`px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium border transition-colors ${
                          active
                            ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                            : 'bg-white border-[#E5E7EB] text-slate-600 hover:bg-slate-50'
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
                      className={`px-3 py-1.5 rounded-lg text-[12px] font-medium border transition-colors ${
                        includeHistory
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-[#E5E7EB] text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      {includeHistory ? 'Showing History' : 'Active Fleet Only'}
                    </button>
                  )}
                </div>
              </div>

              {/* 3-Column Card Grid */}
              {filteredDeployments.length === 0 ? (
                <div className="rounded-[14px] border border-dashed border-[#E5E7EB] p-12 text-center bg-slate-50/30">
                  <div className="w-11 h-11 rounded-xl bg-[#FCE5F4] text-[#E040C0] mx-auto flex items-center justify-center mb-3">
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
                      : 'Clear your search or switch the workspace filter above to view workloads.'}
                  </p>
                  {deployments.length === 0 && (
                    <button
                      type="button"
                      onClick={() => selectTab('deploy')}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium transition-colors"
                    >
                      <FolderUp className="w-4 h-4" />
                      <span>Upload Folder &amp; Deploy</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {filteredDeployments.map((dep) => {
                    const q = getQuotaForDeployment(dep);
                    return (
                      <DeploymentCard
                        key={dep.name}
                        deployment={dep}
                        quotaLeft={q.quotaLeft}
                        maxApps={q.maxApps}
                        isAdmin={isAdmin}
                        showOwner={isAdmin && workspaceFilter === 'all'}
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
              )}

              {/* Live Filtered Deployments Dot-Matrix Graph right inside Deployments View */}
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
              activeWorkspace={workspaceFilter}
              onMutated={() => loadBootstrap()}
              onOpenUsersQuotas={() => selectTab('users')}
              onSelectWorkspace={async (wsEmail) => {
                if (isAdmin) {
                  await handleChangeWorkspace(wsEmail);
                }
                selectTab('deployments');
              }}
            />
          )}

          {activeTab === 'users' && isAdmin && (
            <UsersQuotasView
              viewer={viewer}
              users={users}
              quotaDefaults={quotaDefaults}
              onMutated={() => loadBootstrap()}
              onInspectWorkspace={async (wsEmail) => {
                await handleChangeWorkspace(wsEmail);
                selectTab('deployments');
              }}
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
        </main>
      </div>

      {/* Live Inspection & Lifecycle Drawer */}
      <DeploymentDrawer
        deployment={selectedDeployment}
        initialTab={drawerTab}
        isAdmin={isAdmin}
        quotaLeft={selectedQuota.quotaLeft}
        maxApps={selectedQuota.maxApps}
        onClose={() => setSelectedDeployment(null)}
        onMutated={() => loadBootstrap()}
      />
    </div>
  );
}
