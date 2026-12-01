import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileArchive,
  FolderUp,
  Rocket,
  RotateCcw,
  Sparkles,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { deployArchiveStream, packFilesToZip, sanitizeSlug } from '../api.js';

async function collectDroppedFiles(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const files = [];

  async function walkEntry(entry, prefix = '') {
    if (!entry) return;
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      files.push({ file: f, relPath: prefix ? `${prefix}/${f.name}` : f.name });
      return;
    }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      const readBatch = () => new Promise((res, rej) => reader.readEntries(res, rej));
      while (true) {
        const batch = await readBatch();
        if (!batch || batch.length === 0) break;
        for (const child of batch) {
          await walkEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name);
        }
      }
    }
  }

  if (items.some((i) => typeof i.webkitGetAsEntry === 'function')) {
    for (const item of items) {
      const entry = item.webkitGetAsEntry();
      if (entry) {
        await walkEntry(entry, '');
      }
    }
  }

  if (files.length === 0 && dataTransfer?.files?.length) {
    for (const f of Array.from(dataTransfer.files)) {
      files.push({ file: f, relPath: f.webkitRelativePath || f.name });
    }
  }
  return files;
}

const PIPELINE_STEPS = [
  { id: 'packing', label: 'Pack', icon: FolderUp },
  { id: 'uploading', label: 'Upload', icon: UploadCloud },
  { id: 'detecting', label: 'Detect', icon: Sparkles },
  { id: 'building', label: 'Build', icon: Cpu },
  { id: 'deploying', label: 'Live', icon: Rocket },
];

const STEP_INDEX = {
  idle: -1,
  packing: 0,
  uploading: 1,
  detecting: 2,
  building: 3,
  deploying: 4,
  done: 5,
  error: 3,
};

export function DeployView({ onBack, onDeployed }) {
  const folderInputRef = useRef(null);
  const archiveInputRef = useRef(null);
  const abortRef = useRef(null);

  const [appName, setAppName] = useState('');
  const [port, setPort] = useState('');
  const [stage, setStage] = useState('idle'); // idle | packing | uploading | detecting | building | deploying | done | error
  const [percent, setPercent] = useState(0);
  const [stageDetail, setStageDetail] = useState('');
  const [stackInfo, setStackInfo] = useState(null);
  const [logs, setLogs] = useState([]);
  const [showDetails, setShowDetails] = useState(false);
  const [error, setError] = useState('');
  const [deployedResult, setDeployedResult] = useState(null);
  const [dragActive, setDragActive] = useState(false);

  // Subtle smooth heartbeat tick while building/deploying so the percentage feels continuously alive
  useEffect(() => {
    if (stage !== 'building' && stage !== 'deploying') return undefined;
    const cap = stage === 'building' ? 81 : 97;
    const timer = setInterval(() => {
      setPercent((prev) => (prev < cap ? prev + 1 : prev));
    }, 1800);
    return () => clearInterval(timer);
  }, [stage]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const resetDeploy = () => {
    abortRef.current?.abort();
    setStage('idle');
    setPercent(0);
    setStageDetail('');
    setStackInfo(null);
    setLogs([]);
    setShowDetails(false);
    setError('');
    setDeployedResult(null);
    if (folderInputRef.current) folderInputRef.current.value = '';
    if (archiveInputRef.current) archiveInputRef.current.value = '';
  };

  const startDeployFromBytes = async ({ bytes, targetName, initialNote }) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setStage('uploading');
    setPercent(15);
    setStageDetail(initialNote || `Uploading "${targetName}"...`);
    setError('');
    setDeployedResult(null);
    setLogs([initialNote]);

    try {
      const result = await deployArchiveStream({
        appName: targetName,
        port: port.trim(),
        archiveBytes: bytes,
        onLog: (line) => setLogs((prev) => [...prev, line]),
        onProgress: ({ stage: nextStage, percent: nextPct, detail, stackInfo: sInfo }) => {
          setStage(nextStage);
          setPercent((prev) => Math.max(prev, nextPct));
          if (detail) setStageDetail(detail);
          if (sInfo) setStackInfo(sInfo);
        },
        signal: controller.signal,
      });

      setStage('done');
      setPercent(100);
      setStageDetail('Application deployed and live!');
      setDeployedResult(result);
      if (onDeployed) {
        await onDeployed();
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        setStage('error');
        setError('Deployment cancelled.');
      } else {
        setStage('error');
        setError(err.message || 'Deployment failed.');
      }
    }
  };

  const handleFolderEntries = async (entries) => {
    if (!entries || entries.length === 0) return;

    if (entries.length === 1 && /\.(zip|tar\.gz|tgz|tar)$/i.test(entries[0].file?.name || '')) {
      await handleArchiveFile(entries[0].file);
      return;
    }

    setStage('packing');
    setPercent(6);
    setStageDetail('Preparing and compressing project files...');
    setStackInfo(null);
    setShowDetails(false);
    setError('');
    setLogs([]);

    try {
      const packed = await packFilesToZip(entries);
      const chosenName = appName.trim() ? sanitizeSlug(appName) : sanitizeSlug(packed.folderName);
      if (!appName.trim()) {
        setAppName(chosenName);
      }
      setPercent(14);
      const sizeKb = (packed.bytes.byteLength / 1024).toFixed(1);
      await startDeployFromBytes({
        bytes: packed.bytes,
        targetName: chosenName,
        initialNote: `Packed ${packed.fileCount} files (${sizeKb} KB, skipped ${packed.skippedCount} ignored entries)`,
      });
    } catch (err) {
      setStage('error');
      setError(err.message || 'Failed to package project folder.');
    }
  };

  const handleArchiveFile = async (file) => {
    if (!file) return;
    if (file.size > 54 * 1024 * 1024) {
      setStage('error');
      setError('Archive exceeds the 55MB upload limit.');
      return;
    }

    setStage('packing');
    setPercent(8);
    setStageDetail('Reading archive...');
    setStackInfo(null);
    setShowDetails(false);
    setError('');
    setLogs([]);

    const fallbackSlug = sanitizeSlug(file.name.replace(/\.(tar\.gz|tgz|zip|tar)$/i, ''));
    const chosenName = appName.trim() ? sanitizeSlug(appName) : fallbackSlug;
    if (!appName.trim()) {
      setAppName(chosenName);
    }

    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      setPercent(14);
      const sizeKb = (buf.byteLength / 1024).toFixed(1);
      await startDeployFromBytes({
        bytes: buf,
        targetName: chosenName,
        initialNote: `Prepared archive ${file.name} (${sizeKb} KB)`,
      });
    } catch (err) {
      setStage('error');
      setError(err.message || 'Failed to read archive.');
    }
  };

  const isBusy = ['packing', 'uploading', 'detecting', 'building', 'deploying'].includes(stage);
  const currentStepIdx = STEP_INDEX[stage] ?? -1;

  // Radial SVG ring geometry
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(100, percent)) / 100);

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 hover:text-slate-900 mb-3 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Deployments</span>
        </button>

        <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
          Workspace Deploy
        </div>
        <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
          Deploy Application
        </h1>
        <p className="text-[13px] text-slate-600 mt-1">
          Choose your project folder and watch live animated progress from upload to launch.
        </p>
      </div>

      {/* Main Card */}
      <div className="bg-white border border-[#EAECEF] rounded-[14px] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] space-y-6">
        {/* App Name & Optional Port */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-[12px] font-medium text-slate-700 mb-1.5">
              Application Name <span className="text-slate-400 font-normal">(auto-filled from folder if blank)</span>
            </label>
            <input
              type="text"
              disabled={isBusy}
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder="e.g. my-portfolio"
              className="w-full px-3.5 py-2 rounded-lg border border-[#E5E7EB] text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0] disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-slate-700 mb-1.5">
              Port <span className="text-slate-400 font-normal">(optional)</span>
            </label>
            <input
              type="number"
              min="1"
              max="65535"
              disabled={isBusy}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="Auto-detect"
              className="w-full px-3.5 py-2 rounded-lg border border-[#E5E7EB] text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0] disabled:bg-slate-50"
            />
          </div>
        </div>

        {/* Hidden Inputs */}
        <input
          ref={folderInputRef}
          type="file"
          webkitdirectory=""
          directory=""
          multiple
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files || []).map((f) => ({
              file: f,
              relPath: f.webkitRelativePath || f.name,
            }));
            handleFolderEntries(list);
          }}
        />
        <input
          ref={archiveInputRef}
          type="file"
          accept=".zip,.tar,.gz,.tgz"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleArchiveFile(file);
          }}
        />

        {/* Idle Dropzone vs Animated Progress Experience */}
        {stage === 'idle' ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={async (e) => {
              e.preventDefault();
              setDragActive(false);
              const entries = await collectDroppedFiles(e.dataTransfer);
              handleFolderEntries(entries);
            }}
            className={`rounded-[12px] border-2 border-dashed p-9 text-center transition-colors ${
              dragActive ? 'border-[#E040C0] bg-[#FDF4FB]' : 'border-[#E5E7EB] bg-slate-50/40'
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-[#FCE5F4] text-[#E040C0] mx-auto flex items-center justify-center mb-3">
              <FolderUp className="w-6 h-6" />
            </div>

            <div className="space-y-3">
              <div>
                <p className="text-[15px] font-semibold text-slate-900">
                  Drag &amp; drop a project folder here
                </p>
                <p className="text-[12.5px] text-slate-500 mt-1">
                  As soon as you pick a folder, upload &amp; deployment start automatically with live progress.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium transition-colors shadow-xs"
                >
                  <FolderUp className="w-4 h-4" />
                  <span>Select Project Folder</span>
                </button>

                <button
                  type="button"
                  onClick={() => archiveInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-50 text-slate-700 text-[13px] font-medium transition-colors"
                >
                  <FileArchive className="w-4 h-4 text-slate-500" />
                  <span>Upload .zip / .tar.gz</span>
                </button>
              </div>

              <p className="text-[11.5px] text-slate-400">
                Auto-skips node_modules, .git, and local caches · CLI &amp; VS Code deployments stay untouched.
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-[14px] border border-[#F2E2EE] bg-gradient-to-b from-[#FDF4FB]/80 to-white p-7 space-y-7">
            {/* Radial Progress Gauge + Percentage Readout */}
            <div className="flex flex-col items-center text-center">
              <div className="relative w-32 h-32 flex items-center justify-center">
                {isBusy && (
                  <div className="absolute inset-2 rounded-full bg-[#E040C0]/15 animate-ping" style={{ animationDuration: '2.2s' }} />
                )}
                <svg className="w-32 h-32 -rotate-90" viewBox="0 0 120 120">
                  <defs>
                    <linearGradient id="idliRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor={stage === 'done' ? '#10B981' : stage === 'error' ? '#EF4444' : '#E040C0'} />
                      <stop offset="100%" stopColor={stage === 'done' ? '#059669' : stage === 'error' ? '#DC2626' : '#A855F7'} />
                    </linearGradient>
                  </defs>
                  <circle
                    cx="60"
                    cy="60"
                    r={radius}
                    fill="none"
                    stroke="#F3E8F1"
                    strokeWidth="9"
                  />
                  <circle
                    cx="60"
                    cy="60"
                    r={radius}
                    fill="none"
                    stroke="url(#idliRingGrad)"
                    strokeWidth="9"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                    style={{ transition: 'stroke-dashoffset 0.55s cubic-bezier(0.22, 1, 0.36, 1)' }}
                  />
                </svg>

                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  {stage === 'done' ? (
                    <>
                      <CheckCircle2 className="w-7 h-7 text-emerald-600 mb-0.5" />
                      <span className="text-[18px] font-bold text-emerald-700 tabular-nums">100%</span>
                    </>
                  ) : stage === 'error' ? (
                    <>
                      <XCircle className="w-7 h-7 text-rose-500 mb-0.5" />
                      <span className="text-[14px] font-semibold text-rose-600">{percent}%</span>
                    </>
                  ) : (
                    <>
                      <span className="text-[28px] font-bold tracking-tight text-slate-900 tabular-nums">
                        {percent}%
                      </span>
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#C0269B]">
                        {stage}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Headline & Stack Chip */}
              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  <h2 className="text-[16px] font-semibold text-slate-900">
                    {stage === 'done'
                      ? `${appName || 'Application'} is Live`
                      : stage === 'error'
                      ? `Could not deploy ${appName || 'application'}`
                      : `Deploying ${appName || 'application'}...`}
                  </h2>
                  {stackInfo && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] text-[11.5px] font-medium">
                      <Sparkles className="w-3 h-3" />
                      {stackInfo.stack.toUpperCase()}
                      {stackInfo.runtime ? ` ${stackInfo.runtime}` : ''}
                    </span>
                  )}
                </div>
                <p className="text-[13px] text-slate-600">
                  {stage === 'error' ? error : stageDetail || 'Working on your deployment...'}
                </p>
              </div>
            </div>

            {/* Shimmer Horizontal Progress Bar */}
            <div className="w-full h-2.5 rounded-full bg-[#F3E8F1] overflow-hidden relative">
              <div
                className={`h-full rounded-full transition-all duration-500 ease-out relative overflow-hidden ${
                  stage === 'done'
                    ? 'bg-emerald-500'
                    : stage === 'error'
                    ? 'bg-rose-500'
                    : 'bg-gradient-to-r from-[#E040C0] via-[#EC4899] to-[#A855F7]'
                }`}
                style={{ width: `${Math.max(4, percent)}%` }}
              >
                {isBusy && (
                  <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent idli-shimmer" />
                )}
              </div>
            </div>

            {/* 5-Step Animated Pipeline Stepper */}
            <div className="grid grid-cols-5 gap-2">
              {PIPELINE_STEPS.map((step, idx) => {
                const Icon = step.icon;
                const completed = stage === 'done' || currentStepIdx > idx;
                const active = isBusy && currentStepIdx === idx;
                return (
                  <div key={step.id} className="flex flex-col items-center text-center gap-1.5">
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center border transition-all duration-300 ${
                        completed
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                          : active
                          ? 'bg-[#FCE5F4] border-[#E040C0] text-[#C0269B] shadow-[0_0_0_4px_rgba(224,64,192,0.12)]'
                          : 'bg-white border-[#EAECEF] text-slate-400'
                      }`}
                    >
                      {completed ? (
                        <Check className="w-4 h-4" strokeWidth={2.4} />
                      ) : (
                        <Icon className={`w-4 h-4 ${active ? 'animate-pulse' : ''}`} strokeWidth={1.8} />
                      )}
                    </div>
                    <span
                      className={`text-[11.5px] font-medium ${
                        completed
                          ? 'text-emerald-700'
                          : active
                          ? 'text-[#C0269B]'
                          : 'text-slate-400'
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Footer Controls */}
            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              {isBusy && (
                <button
                  type="button"
                  onClick={resetDeploy}
                  className="px-4 py-2 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-[12.5px] font-medium transition-colors"
                >
                  Cancel Deployment
                </button>
              )}

              {stage === 'done' && (
                <>
                  {deployedResult?.url && (
                    <a
                      href={deployedResult.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium transition-colors"
                    >
                      <span>Open Live App</span>
                      <ArrowUpRight className="w-4 h-4" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={onBack}
                    className="px-4 py-2.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-50 text-slate-800 text-[13px] font-medium transition-colors"
                  >
                    View Deployments
                  </button>
                  <button
                    type="button"
                    onClick={resetDeploy}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-50 text-slate-600 text-[13px] font-medium transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Deploy Another</span>
                  </button>
                </>
              )}

              {stage === 'error' && (
                <button
                  type="button"
                  onClick={resetDeploy}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Try Another Folder</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Collapsed Optional Build Details (only visible after error or completion if user expands) */}
        {(stage === 'error' || stage === 'done') && logs.length > 0 && (
          <div className="border-t border-[#F1F3F5] pt-3">
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-500 hover:text-slate-800 transition-colors"
            >
              {showDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>{showDetails ? 'Hide technical build details' : 'View technical build details'}</span>
            </button>
            {showDetails && (
              <pre className="mt-3 p-4 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11.5px] leading-relaxed max-h-64 overflow-y-auto whitespace-pre-wrap">
                {logs.join('\n')}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
