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
    <div className="bg-white border border-[#EAECEF] rounded-[14px] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between">
      <div>
        {/* Card Header: App Icon + Name + Stacked Status */}
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-[10px] ${theme.bg} ${theme.text} ring-1 ${theme.ring} flex items-center justify-center font-bold text-[13px] shrink-0`}
          >
            {appInitial || <Box className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-slate-900 truncate leading-tight">
              {deployment.app_name}
            </h3>
            <div className={`text-[12px] font-medium mt-0.5 ${st.text}`}>
              {st.label}
            </div>
          </div>
        </div>

        {/* Site Description (no image URLs or replica strings) */}
        <p className="mt-3.5 text-[12.5px] leading-relaxed text-slate-500 line-clamp-2 min-h-[40px]">
          {summary}
        </p>

        {/* Secondary Outline Chip matching mockup */}
        <div className="mt-3">
          <button
            type="button"
            onClick={() => onInspect(deployment, isAdmin ? 'pods' : 'info')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#EAECEF] bg-white hover:bg-slate-50 hover:border-slate-300 text-[12px] font-medium text-slate-700 transition-colors"
          >
            <span>{isAdmin ? 'Pods & Telemetry' : 'App Details'}</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
        </div>
      </div>

      <div>
        <div className="border-t border-[#F1F3F5] my-4" />

        {/* Middle Quota Left + Open App Row */}
        <div className="flex items-end justify-between gap-3 mb-4">
          <div>
            <div className="text-[11px] text-slate-400 mb-1">Quota Left</div>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#F4F5F7] text-slate-700 text-[12px] font-semibold">
              {quotaLeft}/{maxApps}
            </span>
          </div>

          {deployment.access_url ? (
            <a
              href={deployment.access_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#3B82F6] hover:text-[#2563EB] transition-colors"
            >
              <span>Open App</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          ) : (
            <span className="text-[12px] text-slate-400">No public ingress</span>
          )}
        </div>

        {/* Footer Action Row: hover transitions ONLY on buttons */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenLogs(deployment)}
            title="Inspect container logs"
            className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-[10px] border border-[#EAECEF] bg-white hover:bg-slate-50 hover:border-slate-300 text-slate-600 transition-colors"
          >
            <Terminal className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onInspect(deployment, 'controls')}
            className="flex-1 h-10 rounded-[10px] bg-[#8E9298] hover:bg-[#73777D] active:scale-[0.99] text-white font-medium text-[13px] transition-all"
          >
            Manage
          </button>
        </div>
      </div>
    </div>
  );
}
