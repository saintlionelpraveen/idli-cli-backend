import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Globe,
  HardDrive,
  Play,
  RefreshCw,
  RotateCw,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  fetchDeploymentDetail,
  formatRelativeTime,
  getStatusStyle,
  runDeploymentAction,
} from '../api.js';
import { LoadingMascot } from './LoadingMascot.jsx';
import { Pagination, usePagination } from './Pagination.jsx';

function UsageBar({ label, valueLabel, pct }) {
  const safe = Math.max(0, Math.min(100, Number(pct || 0)));
  const color = safe >= 85 ? 'bg-rose-500' : safe >= 65 ? 'bg-amber-500' : 'bg-[#E040C0]';
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[12px]">
        <span className="text-slate-600">{label}</span>
        <span className="font-semibold text-slate-800 tabular-nums">{valueLabel}</span>
      </div>
      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-500 ${color}`} style={{ width: `${safe}%` }} />
      </div>
    </div>
  );
}

export function DeploymentDrawer({
  deployment,
  initialTab = 'pods',
  isAdmin = false,
  quotaLeft = 5,
  maxApps = 5,
  onClose,
  onMutated,
  onToast,
}) {
  const headingId = useId();
  const drawerRef = useRef(null);
  const defaultTab = !isAdmin && initialTab === 'pods' ? 'info' : initialTab;

  const [tab, setTab] = useState(defaultTab);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionBusy, setActionBusy] = useState('');
  const [actionFeedback, setActionFeedback] = useState('');
  const [targetReplicas, setTargetReplicas] = useState(Number(deployment?.replicas || 2));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);

  const loadLive = async () => {
    if (!deployment?.name) return;
    setLoading(true);
    setError('');
    try {
      const data = await fetchDeploymentDetail(deployment.name, 120);
      setDetail(data);
      if (data?.deployment?.replicas !== undefined) {
        setTargetReplicas(Number(data.deployment.replicas));
      }
    } catch (err) {
      setError(err.message || 'Unable to load live telemetry');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!deployment?.name) {
      setDetail(null);
      setError('');
      setActionFeedback('');
      return;
    }
    const mapped = !isAdmin && initialTab === 'pods' ? 'info' : initialTab || (isAdmin ? 'pods' : 'info');
    setTab(mapped);
    setDetail(null);
    setConfirmDelete(false);
    setActionFeedback('');
    setTargetReplicas(Number(deployment?.replicas || 2));
    loadLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deployment?.name, initialTab, isAdmin]);

  useEffect(() => {
    if (!deployment) return undefined;
    const prevFocus = document.activeElement;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    drawerRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (prevFocus && typeof prevFocus.focus === 'function') {
        prevFocus.focus();
      }
    };
  }, [deployment, onClose]);

  const pods = detail?.pods || [];
  const auditEvents = detail?.auditEvents || [];
  const k8sEvents = detail?.events || [];

  // Call all pagination hooks unconditionally before early return to obey Rules of Hooks
  const podsPagination = usePagination(pods, 5, [deployment?.name]);
  const eventsPagination = usePagination(k8sEvents, 5, [deployment?.name]);
  const auditPagination = usePagination(auditEvents, 6, [deployment?.name]);

  if (!deployment) return null;

  const liveDep = detail?.deployment || deployment;
  const st = getStatusStyle(liveDep.status);
  const isM2M = Boolean(deployment.isM2M || String(deployment.cli_namespace || '').startsWith('saas-'));
  const resources = detail?.resources;
  const healthSummary = detail?.healthSummary;
  const logsText = detail?.logs || '';

  const triggerAction = async (action, replicasOverride = null) => {
    setActionBusy(action);
    setError('');
    setActionFeedback('');
    try {
      await runDeploymentAction({
        name: deployment.name,
        action,
        replicas: replicasOverride !== null ? replicasOverride : targetReplicas,
      });
      setActionFeedback(`Action "${action}" executed cleanly.`);
      onToast?.(`Action "${action}" executed cleanly`);
      setConfirmDelete(false);
      await loadLive();
      if (onMutated) await onMutated();
    } catch (err) {
      setError(err.message || `Failed to run ${action}`);
    } finally {
      setActionBusy('');
    }
  };

  const copyLogs = async () => {
    if (!logsText) return;
    try {
      await navigator.clipboard.writeText(logsText);
      setCopiedLogs(true);
      onToast?.('Container logs copied to clipboard');
      setTimeout(() => setCopiedLogs(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const tabsList = isAdmin
    ? [
        { id: 'pods', label: `Pods & Metrics (${pods.length})`, icon: Cpu },
        { id: 'logs', label: 'Container Logs', icon: Terminal },
        { id: 'controls', label: 'Lifecycle Controls', icon: RotateCw },
        { id: 'audit', label: `Audit (${auditEvents.length})`, icon: Activity },
      ]
    : [
        { id: 'info', label: 'Overview & Metrics', icon: Globe },
        { id: 'logs', label: 'App Logs', icon: Terminal },
        { id: 'controls', label: 'Manage App', icon: RotateCw },
        { id: 'audit', label: `Activity (${auditEvents.length})`, icon: Activity },
      ];

  const renderHealthAndResources = () => (
    <div className="space-y-4">
      {healthSummary && (
        <div
          className={`p-3.5 rounded-xl border flex items-start gap-2.5 text-[12.5px] ${
            healthSummary.state === 'Healthy'
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
              : healthSummary.state === 'Crashing'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-amber-50 border-amber-200 text-amber-800'
          }`}
        >
          {healthSummary.state === 'Healthy' ? (
            <CheckCircle2 aria-hidden="true" className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle aria-hidden="true" className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <div>
            <div className="font-semibold">{healthSummary.headline}</div>
            {healthSummary.hint && <p className="mt-0.5 opacity-90">{healthSummary.hint}</p>}
          </div>
        </div>
      )}

      {resources && (
        <div className="p-4 rounded-xl border border-[#EAECEF] bg-white space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-slate-800">
              Live Compute &amp; Memory Usage
            </span>
            {resources.storageRequested && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                <HardDrive aria-hidden="true" className="w-3 h-3" />
                {resources.storageRequested} Storage
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <UsageBar
              label="CPU Usage"
              valueLabel={
                resources.cpuLimitM > 0
                  ? `${resources.cpuUsedM}m / ${resources.cpuLimitM}m (${resources.cpuPct}%)`
                  : `${resources.cpuUsedM}m`
              }
              pct={resources.cpuPct}
            />
            <UsageBar
              label="Memory Usage"
              valueLabel={
                resources.memLimitMi > 0
                  ? `${resources.memUsedMi} MiB / ${resources.memLimitMi} MiB (${resources.memPct}%)`
                  : `${resources.memUsedMi} MiB`
              }
              pct={resources.memPct}
            />
          </div>
        </div>
      )}
    </div>
  );

  const drawerNode = (
    <div
      className="idli-backdrop-in fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className="idli-drawer-slide idli-popover w-full max-w-2xl bg-white h-full border-l border-[#E6E9F0] flex flex-col focus:outline-none"
      >
        {/* Drawer Header */}
        <div className="px-6 py-4 border-b border-[#F1F3F5] flex items-start justify-between gap-4 bg-[#FDF4FB]/50">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 id={headingId} className="text-[18px] font-semibold text-slate-900 truncate">
                {deployment.app_name}
              </h2>
              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium ${st.badge}`}>
                <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                {st.label}
              </span>
              {!isM2M && (
                <span className="text-[10.5px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                  Historical Record
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-600">
              <span className="font-mono text-slate-700">{deployment.cli_namespace}</span>
              <span>&middot;</span>
              <span>Owner: {deployment.ownerEmail || deployment.user}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadLive}
              disabled={loading}
              aria-label="Refresh live status"
              className="p-2 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-50 text-slate-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
              title="Refresh live status"
            >
              <RefreshCw aria-hidden="true" className={`w-4 h-4 ${loading ? 'animate-spin text-[#E040C0]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-50 text-slate-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
              aria-label="Close inspector"
            >
              <X aria-hidden="true" className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Public Endpoint Strip */}
        {deployment.access_url && (
          <div className="px-6 py-2.5 bg-slate-50 border-b border-[#F1F3F5] flex items-center justify-between gap-3 text-[12.5px]">
            <span className="text-slate-600 truncate">
              App URL:{' '}
              <span className="font-mono text-slate-800">{deployment.access_url}</span>
            </span>
            <a
              href={deployment.access_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-[#C0269B] hover:text-[#9D1E7F] shrink-0 transition-colors"
            >
              <span>Open App</span>
              <ArrowUpRight aria-hidden="true" className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {/* Tabs */}
        <div role="tablist" aria-label="Deployment details sections" className="px-6 pt-3 border-b border-[#F1F3F5] flex items-center gap-2 overflow-x-auto">
          {tabsList.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-[13px] border-b-2 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45 rounded-t ${
                  active
                    ? 'border-[#E040C0] text-[#C0269B] font-medium'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon aria-hidden="true" className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12.5px]">
              {error}
            </div>
          )}
          {actionFeedback && (
            <div role="status" aria-live="polite" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12.5px]">
              {actionFeedback}
            </div>
          )}

          {tab === 'info' && !isAdmin && (
            <div className="space-y-4">
              {renderHealthAndResources()}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4 rounded-xl border border-[#EAECEF] bg-slate-50/50">
                  <div className="text-[11px] text-slate-500 uppercase font-medium">Status</div>
                  <div className={`text-[17px] font-semibold mt-1 ${st.text}`}>{st.label}</div>
                </div>
                <div className="p-4 rounded-xl border border-[#EAECEF] bg-slate-50/50">
                  <div className="text-[11px] text-slate-500 uppercase font-medium">Quota Left</div>
                  <div className="text-[17px] font-semibold text-slate-900 mt-1">
                    {quotaLeft} / {maxApps}
                  </div>
                </div>
                <div className="p-4 rounded-xl border border-[#EAECEF] bg-slate-50/50">
                  <div className="text-[11px] text-slate-500 uppercase font-medium">Last Updated</div>
                  <div className="text-[14px] font-medium text-slate-900 mt-2">
                    {formatRelativeTime(liveDep.last_action_time || liveDep.deployed_at)}
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-[#EAECEF] bg-white space-y-2.5 text-[12.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Workspace Namespace</span>
                  <span className="font-mono text-slate-800">{deployment.cli_namespace}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Container Image Tag</span>
                  <span className="font-mono text-slate-800 truncate max-w-[320px]">
                    {liveDep.image_tag || 'latest'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Public Endpoint</span>
                  <span className="font-mono text-slate-800 truncate max-w-[320px]">
                    {deployment.access_url || 'Not assigned'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Total Deploys</span>
                  <span className="font-medium text-slate-800">{deployment.deployCount || 1}</span>
                </div>
              </div>

              {k8sEvents.length > 0 && (
                <div className="idli-card overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50/90 border-b border-[#EAECEF] text-[12px] font-semibold text-slate-700">
                    Recent Runtime Diagnostics
                  </div>
                  <div className="divide-y divide-[#F1F3F5]">
                    {eventsPagination.pageItems.map((ev, i) => (
                      <div key={i} className="px-4 py-2.5 text-[12px]">
                        <div className="flex items-center justify-between">
                          <span className={`font-semibold ${ev.type !== 'Normal' ? 'text-rose-600' : 'text-slate-700'}`}>
                            {ev.reason}
                          </span>
                          <span className="text-[11px] text-slate-500">x{ev.count}</span>
                        </div>
                        <p className="text-slate-600 mt-0.5">{ev.message}</p>
                      </div>
                    ))}
                  </div>
                  <Pagination
                    page={eventsPagination.page}
                    totalPages={eventsPagination.totalPages}
                    totalItems={eventsPagination.totalItems}
                    pageSize={eventsPagination.pageSize}
                    onPageChange={eventsPagination.setPage}
                    compact
                  />
                </div>
              )}
            </div>
          )}

          {tab === 'pods' && isAdmin && (
            <div className="space-y-4">
              {renderHealthAndResources()}

              <div className="grid grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl border border-[#EAECEF] bg-slate-50/60 shadow-xs">
                  <div className="text-[11px] text-slate-500 uppercase font-medium">Ready Replicas</div>
                  <div className="text-[18px] font-semibold text-slate-900 mt-1">
                    {liveDep.running_replicas ?? 0} / {liveDep.replicas ?? 0}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-[#EAECEF] bg-slate-50/60 shadow-xs">
                  <div className="text-[11px] text-slate-500 uppercase font-medium">Active Pods</div>
                  <div className="text-[18px] font-semibold text-slate-900 mt-1">{pods.length}</div>
                </div>
                <div className="p-3.5 rounded-xl border border-[#EAECEF] bg-slate-50/60 shadow-xs">
                  <div className="text-[11px] text-slate-500 uppercase font-medium">Last Rollout</div>
                  <div className="text-[14px] font-medium text-slate-900 mt-2">
                    {formatRelativeTime(liveDep.last_action_time || liveDep.deployed_at)}
                  </div>
                </div>
              </div>

              {loading && pods.length === 0 ? (
                <LoadingMascot compact label="Querying live pods & metrics..." />
              ) : pods.length === 0 ? (
                <div className="py-10 text-center rounded-xl border border-dashed border-[#E5E7EB] text-[13px] text-slate-500">
                  No running pods found in {deployment.cli_namespace}.
                </div>
              ) : (
                <div className="idli-card overflow-hidden">
                  <table className="w-full text-left text-[12.5px]">
                    <thead className="bg-slate-50/90 border-b border-[#EAECEF] text-slate-500">
                      <tr>
                        <th className="px-3.5 py-2.5 font-medium">Pod</th>
                        <th className="px-3.5 py-2.5 font-medium">Node</th>
                        <th className="px-3.5 py-2.5 font-medium">Pod IP</th>
                        <th className="px-3.5 py-2.5 font-medium">Ready</th>
                        <th className="px-3.5 py-2.5 font-medium">State</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F3F5]">
                      {podsPagination.pageItems.map((p) => (
                        <tr key={p.name} className="hover:bg-[#FDF4FB]/35 transition-colors">
                          <td className="px-3.5 py-2.5 font-mono text-[11.5px] text-slate-800">{p.name}</td>
                          <td className="px-3.5 py-2.5 text-slate-600">{p.node}</td>
                          <td className="px-3.5 py-2.5 font-mono text-[11.5px] text-slate-600">{p.ip}</td>
                          <td className="px-3.5 py-2.5 font-medium text-slate-800">{p.ready}</td>
                          <td className="px-3.5 py-2.5">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium ${
                                p.isReady
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {p.state}
                              {p.restarts > 0 ? ` (${p.restarts} restarts)` : ''}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Pagination
                    page={podsPagination.page}
                    totalPages={podsPagination.totalPages}
                    totalItems={podsPagination.totalItems}
                    pageSize={podsPagination.pageSize}
                    onPageChange={podsPagination.setPage}
                    compact
                  />
                </div>
              )}

              {k8sEvents.length > 0 && (
                <div className="idli-card overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50/90 border-b border-[#EAECEF] text-[12px] font-semibold text-slate-700">
                    Kubernetes Events
                  </div>
                  <div className="divide-y divide-[#F1F3F5]">
                    {eventsPagination.pageItems.map((ev, i) => (
                      <div key={i} className="px-4 py-2.5 text-[12px]">
                        <div className="flex items-center justify-between">
                          <span className={`font-semibold ${ev.type !== 'Normal' ? 'text-rose-600' : 'text-slate-700'}`}>
                            {ev.reason}
                          </span>
                          <span className="text-[11px] text-slate-500">x{ev.count}</span>
                        </div>
                        <p className="text-slate-600 mt-0.5">{ev.message}</p>
                      </div>
                    ))}
                  </div>
                  <Pagination
                    page={eventsPagination.page}
                    totalPages={eventsPagination.totalPages}
                    totalItems={eventsPagination.totalItems}
                    pageSize={eventsPagination.pageSize}
                    onPageChange={eventsPagination.setPage}
                    compact
                  />
                </div>
              )}
            </div>
          )}

          {tab === 'logs' && (
            <div className="space-y-4">
              {renderHealthAndResources()}

              <div className="flex items-center justify-between gap-3">
                <span className="text-[12.5px] font-medium text-slate-600">
                  Latest container logs ({deployment.cli_namespace})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={loadLive}
                    disabled={loading}
                    aria-label="Reload container logs"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#E5E7EB] hover:bg-slate-50 text-[12px] text-slate-700 disabled:opacity-40 transition-colors"
                  >
                    <RefreshCw aria-hidden="true" className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#E040C0]' : ''}`} />
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    onClick={copyLogs}
                    disabled={!logsText}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#E5E7EB] hover:bg-slate-50 text-[12px] text-slate-700 disabled:opacity-40 transition-colors"
                  >
                    {copiedLogs ? <Check aria-hidden="true" className="w-3.5 h-3.5 text-emerald-600" /> : <Copy aria-hidden="true" className="w-3.5 h-3.5" />}
                    <span>{copiedLogs ? 'Copied' : 'Copy Logs'}</span>
                  </button>
                </div>
              </div>
              {loading && !logsText ? (
                <LoadingMascot compact label="Fetching live container logs..." />
              ) : (
                <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11.5px] leading-relaxed overflow-x-auto max-h-[520px] whitespace-pre-wrap">
                  {logsText || 'No container logs returned yet.'}
                </pre>
              )}
            </div>
          )}

          {tab === 'controls' && (
            <div className="space-y-5">
              {!isM2M ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-[#EAECEF] text-[13px] text-slate-600">
                  Lifecycle controls are only available for Teleport M2M workspace apps (<span className="font-mono">saas-*</span>).
                </div>
              ) : (
                <>
                  {isAdmin && (
                    <div className="p-4 rounded-xl border border-[#EAECEF] space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-[14px] font-semibold text-slate-900">Scale Replicas</h4>
                          <p className="text-[12px] text-slate-600">
                            Patch K3s deployment replica count inside <span className="font-mono">{deployment.cli_namespace}</span>
                          </p>
                        </div>
                        <span className="text-[13px] font-semibold px-2.5 py-1 rounded-lg bg-[#FCE5F4] text-[#C0269B]">
                          {targetReplicas} pods
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <input
                          type="range"
                          aria-label="Desired pod replica count"
                          min={0}
                          max={6}
                          value={targetReplicas}
                          onChange={(e) => setTargetReplicas(Number(e.target.value))}
                          className="flex-1 accent-[#E040C0]"
                        />
                        <button
                          type="button"
                          disabled={Boolean(actionBusy)}
                          onClick={() => triggerAction('scale', targetReplicas)}
                          className="px-4 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium disabled:opacity-50 transition-colors"
                        >
                          {actionBusy === 'scale' ? 'Applying...' : 'Apply Scale'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={() => triggerAction('restart')}
                      className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg border border-[#E5E7EB] hover:bg-slate-50 text-[13px] font-medium text-slate-800 disabled:opacity-50 transition-colors"
                    >
                      <RotateCw aria-hidden="true" className={`w-4 h-4 ${actionBusy === 'restart' ? 'animate-spin' : ''}`} />
                      <span>Restart App</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={() => triggerAction('start', Math.max(1, Number(deployment.replicas || 2)))}
                      className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg border border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50 text-[13px] font-medium text-emerald-700 disabled:opacity-50 transition-colors"
                    >
                      <Play aria-hidden="true" className="w-4 h-4" />
                      <span>Start App</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={() => triggerAction('stop', 0)}
                      className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg border border-amber-200 bg-amber-50/50 hover:bg-amber-50 text-[13px] font-medium text-amber-700 disabled:opacity-50 transition-colors"
                    >
                      <Square aria-hidden="true" className="w-4 h-4" />
                      <span>Stop App</span>
                    </button>
                  </div>

                  <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/40 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle aria-hidden="true" className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />
                      <div>
                        <h4 className="text-[13.5px] font-semibold text-rose-900">Remove Application</h4>
                        <p className="text-[12px] text-rose-700 mt-0.5">
                          Tears down namespace <span className="font-mono">{deployment.cli_namespace}</span> and frees your workspace quota slot.
                        </p>
                      </div>
                    </div>

                    {!confirmDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-700 hover:bg-rose-50 text-[12.5px] font-medium transition-colors"
                      >
                        <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                        <span>Delete App...</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={Boolean(actionBusy)}
                          onClick={() => triggerAction('delete')}
                          className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[12.5px] font-medium disabled:opacity-50 transition-colors"
                        >
                          {actionBusy === 'delete' ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[12.5px] transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'audit' && (
            <div className="idli-card overflow-hidden">
              {auditEvents.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-slate-500">
                  No namespace audit events found.
                </div>
              ) : (
                <>
                  <div className="divide-y divide-[#F1F3F5]">
                    {auditPagination.pageItems.map((ev) => {
                      const stEv = getStatusStyle(ev.status);
                      return (
                        <div key={ev.name} className="px-4 py-3 hover:bg-slate-50/60 transition-colors">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold uppercase text-slate-800">
                              {ev.action}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className={`px-1.5 py-0.5 rounded text-[10.5px] border ${stEv.badge}`}>
                                {ev.status}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                {formatRelativeTime(ev.timestamp)}
                              </span>
                            </div>
                          </div>
                          <p className="text-[12px] text-slate-600 mt-1">{ev.details}</p>
                          <div className="text-[11px] text-slate-500 mt-1">Actor: {ev.user}</div>
                        </div>
                      );
                    })}
                  </div>
                  <Pagination
                    page={auditPagination.page}
                    totalPages={auditPagination.totalPages}
                    totalItems={auditPagination.totalItems}
                    pageSize={auditPagination.pageSize}
                    onPageChange={auditPagination.setPage}
                    compact
                  />
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(drawerNode, document.body) : drawerNode;
}
