import React from 'react';
import { ArrowUpRight, Box, Terminal } from 'lucide-react';
import { formatRelativeTime, getAppTheme, getStatusStyle } from '../api.js';

export function DeploymentCard({
  deployment,
  showOwner = false,
  onInspect,
  onOpenLogs,
}) {
  const theme = getAppTheme(deployment.app_name || deployment.name);
  const st = getStatusStyle(deployment.status);
  const appInitial = (deployment.app_name || 'A').slice(0, 2).toUpperCase();
  const desiredReplicas = Number(deployment.replicas ?? 0);
  const readyReplicas = Number(deployment.running_replicas ?? 0);

  return (
    <div className="bg-white border border-[#EAECEF] rounded-2xl p-5 hover:border-[#E5B8DA] hover:shadow-[0_4px_20px_rgba(224,64,192,0.06)] transition-all flex flex-col justify-between">
      <div>
        {/* Card Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl ${theme.bg} ${theme.text} ring-1 ${theme.ring} flex items-center justify-center font-bold text-[13px] shrink-0`}
            >
              {appInitial || <Box className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-[15px] font-semibold text-slate-900 truncate">
                  {deployment.app_name}
                </h3>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10.5px] font-medium shrink-0 ${st.badge}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                  {st.label}
                </span>
              </div>
              <p className="text-[12px] text-slate-500 truncate mt-0.5 font-mono">
                {deployment.cli_namespace || 'default'}
              </p>
            </div>
          </div>
        </div>

        {/* Summary Description */}
        <p className="mt-3.5 text-[12.5px] leading-relaxed text-slate-600 line-clamp-2 min-h-[40px]">
          {showOwner && deployment.ownerEmail
            ? `Workspace ${deployment.ownerEmail} · `
            : ''}
          {deployment.image_tag ? `Image :${deployment.image_tag}` : 'Container workload'}
          {' · '}
          {deployment.last_action || 'Managed via IdliStack CLI'}
          {deployment.last_action_time ? ` (${formatRelativeTime(deployment.last_action_time)})` : ''}
        </p>

        {/* Secondary Outline Chip matching "Read more ↗" */}
        <div className="mt-2.5">
          <button
            type="button"
            onClick={() => onInspect(deployment, 'pods')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#E5E7EB] bg-white hover:bg-slate-50 text-[12px] font-medium text-slate-700 transition-colors"
          >
            <span>Pods &amp; Telemetry</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
        </div>
      </div>

      <div>
        <div className="border-t border-[#F1F3F5] my-4" />

        {/* Middle Replicas + Live Ingress Row matching "Annual plan | View plans" */}
        <div className="flex items-end justify-between gap-3 mb-4">
          <div>
            <div className="text-[11px] text-slate-400 mb-1">HA Replicas</div>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F4F5F7] text-slate-800 text-[12px] font-semibold">
              {readyReplicas} / {desiredReplicas} Ready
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

        {/* Footer Action Row matching [Icon btn] + [Vibrant Magenta CTA] */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenLogs(deployment)}
            title="Inspect container logs"
            className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-xl border border-[#E5E7EB] bg-white hover:bg-slate-50 text-slate-700 transition-colors"
          >
            <Terminal className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onInspect(deployment, 'controls')}
            className="flex-1 h-10 rounded-xl bg-[#E040C0] hover:bg-[#C932AC] active:scale-[0.99] text-white font-medium text-[13px] transition-all shadow-[0_1px_2px_rgba(224,64,192,0.25)]"
          >
            Manage
          </button>
        </div>
      </div>
    </div>
  );
}
