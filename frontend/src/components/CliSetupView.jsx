import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Terminal } from 'lucide-react';
import { getBootConfig } from '../api.js';

function CodeSnippet({ title, command, onToast }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      onToast?.(`${title} copied to clipboard`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast?.('Clipboard unavailable in this browser context', 'error');
    }
  };

  return (
    <div className="idli-card overflow-hidden">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-[#EAECEF] flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-slate-700">{title}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={`Copy ${title}`}
          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-600 hover:text-slate-900 rounded px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-4 text-[12.5px] font-mono text-slate-800 overflow-x-auto bg-white">
        {command}
      </pre>
    </div>
  );
}

export function CliSetupView({ viewer, onToast }) {
  const { cloudUrl } = getBootConfig();

  return (
    <div className="space-y-7 max-w-4xl">
      <div>
        <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
          Developer Workflow
        </div>
        <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
          CLI &amp; Teleport M2M Setup
        </h1>
        <p className="text-[13px] text-slate-700 mt-1">
          Deploy Node, React, Python, or static apps straight from your terminal or VS Code extension into your isolated K3s workspace.
        </p>
      </div>

      <div className="idli-card p-5 border-[#F3CBE7] bg-gradient-to-br from-[#FDF4FB] to-white flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-xl bg-white border border-[#F3CBE7] text-[#E040C0] flex items-center justify-center shrink-0">
          <Terminal className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-slate-900 break-words">
            Active Workspace Identity: <span className="font-mono text-[#C0269B]">{viewer?.userId}</span>
          </h3>
          <p className="text-[12.5px] text-slate-600 mt-1 leading-relaxed break-words">
            Every workload pushed as <span className="font-medium text-slate-800">{viewer?.email}</span> automatically gets an isolated <span className="font-mono">saas-{viewer?.userId}-&lt;app&gt;</span> Kubernetes namespace, Traefik ingress hostname, BuildKit multi-stage build, and short-lived Teleport M2M kubeconfig.
          </p>
        </div>
      </div>

      <div className="space-y-4">
        <CodeSnippet
          title="1. Authenticate CLI with IdliStack"
          command={`idlistack login --frappe-url ${cloudUrl}\n# Or terminal prompt:\nidlistack login --cli -u ${viewer?.email || 'you@example.com'} --frappe-url ${cloudUrl}`}
          onToast={onToast}
        />
        <CodeSnippet
          title="2. Deploy Current Project Directory (Auto-detected Build & K3s)"
          command={`idlistack up\n# Preview detected build plan first:\nidlistack up --inspect`}
          onToast={onToast}
        />
        <CodeSnippet
          title="3. Inspect Identity, Status, Logs, or Tear Down"
          command={`idlistack whoami\nidlistack status\nidlistack logs\nidlistack down`}
          onToast={onToast}
        />
      </div>
    </div>
  );
}

export function CliDeployModal({ open, onClose, viewer, onToast }) {
  const { cloudUrl } = getBootConfig();

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/30 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cli-modal-title"
        className="w-full max-w-lg rounded-2xl bg-white border border-[#EAECEF] shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-[#F1F3F5] bg-[#FDF4FB] flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              IdliStack Cloud CLI
            </div>
            <h3 id="cli-modal-title" className="text-[17px] font-semibold text-[#C0269B]">
              Deploy into Workspace
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close CLI modal"
            className="px-2.5 py-1 rounded-lg border border-[#E5E7EB] bg-white text-[12px] text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
          >
            Close
          </button>
        </div>
        <div className="p-6 space-y-4">
          <p className="text-[13px] text-slate-600 leading-relaxed">
            Run these commands inside any project folder (Node, Vite/React, Python, Go, or Dockerfile). Deployments immediately appear in your console here.
          </p>
          <CodeSnippet
            title="Terminal Quickstart"
            command={`idlistack login --frappe-url ${cloudUrl}\nidlistack up`}
            onToast={onToast}
          />
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-2"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
