import React from 'react';
import { ArrowUpRight, Box, Terminal } from 'lucide-react';
import { formatRelativeTime, getAppTheme, getStatusStyle } from '../api.js';

function cleanHost(url = '') {
  return String(url || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .trim();
}

function buildSiteSummary(deployment, showOwner) {
  const status = String(deployment.status || '').toLowerCase();
  const host = cleanHost(deployment.access_url);
  const owner = deployment.ownerName || deployment.ownerEmail;
  const wsPhrase = showOwner && owner ? `${owner}'s workspace` : 'your isolated workspace';

  if (status === 'stopped') {
    return `${deployment.app_name} is currently stopped in ${wsPhrase}. Start or redeploy anytime from Manage.`;
  }
  if (status === 'failed') {
    return `${deployment.app_name} latest rollout encountered an error. Inspect logs or redeploy from Manage.`;
  }
  if (status === 'deploying') {
    return `Building and publishing the latest version of ${deployment.app_name} into ${wsPhrase}.`;
  }
  if (host) {
    return `Live application hosted at ${host} in ${wsPhrase}. Updated ${formatRelativeTime(
      deployment.last_action_time || deployment.deployed_at || deployment.modified
    )}.`;
  }
  return `Managed web application running in ${wsPhrase} (${deployment.cli_namespace || 'saas'}).`;
}

export function DeploymentCard({
  deployment,
  quotaLeft = 5,
  maxApps = 5,
  isAdmin = false,
  showOwner = false,
  onInspect,
  onOpenLogs,
}) {
  const theme = getAppTheme(deployment.app_name || deployment.name);
  const st = getStatusStyle(deployment.status);
  const appInitial = (deployment.app_name || 'A').slice(0, 2).toUpperCase();
  const summary = buildSiteSummary(deployment, showOwner);

  return (
    <div className="idli-card idli-card-hover p-5 flex flex-col justify-between">
      <div>
        {/* Card Header: App Icon + Name + Stacked Status */}
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl ${theme.bg} ${theme.text} ring-1 ${theme.ring} shadow-[0_2px_6px_rgba(15,23,42,0.08)] flex items-center justify-center font-bold text-[13px] shrink-0`}
          >
            {appInitial || <Box className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-slate-900 truncate leading-tight">
              {deployment.app_name}
            </h3>
            <div className={`inline-flex items-center gap-1.5 text-[12px] font-medium mt-0.5 ${st.text}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
              <span>{st.label}</span>
            </div>
          </div>
        </div>

        {/* Site Description (no image URLs or replica strings) */}
        <p className="mt-3.5 text-[12.5px] leading-relaxed text-slate-500 line-clamp-2 min-h-[40px]">
          {summary}
        </p>

        {/* Secondary Outline Chip */}
        <div className="mt-3">
          <button
            type="button"
            onClick={() => onInspect(deployment, isAdmin ? 'pods' : 'info')}
            aria-label={`${isAdmin ? 'Pods and telemetry' : 'App details'} for ${deployment.app_name}`}
            className="idli-btn-subtle inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-1"
          >
            <span>{isAdmin ? 'Pods & Telemetry' : 'App Details'}</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div>
        <div className="border-t border-[#F1F3F5] my-4" />

        {/* Middle Quota Left + Open App Row */}
        <div className="flex items-end justify-between gap-3 mb-4">
          <div>
            <div className="text-[11px] text-slate-500 mb-1">Quota Left</div>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-slate-100/90 border border-slate-200/60 text-slate-700 text-[12px] font-semibold tabular-nums">
              {quotaLeft}/{maxApps}
            </span>
          </div>

          {deployment.access_url ? (
            <a
              href={deployment.access_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#C0269B] hover:text-[#9D1E7F] transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-1"
            >
              <span>Open App</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          ) : (
            <span className="text-[12px] text-slate-500">No public ingress</span>
          )}
        </div>

        {/* Footer Action Row */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenLogs(deployment)}
            title="Inspect container logs"
            aria-label={`Inspect container logs for ${deployment.app_name}`}
            className="idli-btn-subtle px-3 h-10 shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl text-slate-700 text-[12.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-1"
          >
            <Terminal className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Logs</span>
          </button>
          <button
            type="button"
            onClick={() => onInspect(deployment, 'controls')}
            aria-label={`Manage ${deployment.app_name}`}
            className="flex-1 h-10 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.985] text-white font-medium text-[13px] shadow-[0_2px_8px_-2px_rgba(15,23,42,0.35)] hover:shadow-[0_6px_14px_-3px_rgba(15,23,42,0.4)] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-2"
          >
            Manage
          </button>
        </div>
      </div>
    </div>
  );
}
