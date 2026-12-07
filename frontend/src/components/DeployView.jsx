import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileArchive,
  FolderUp,
  Rocket,
  RotateCcw,
  Sparkles,
  UploadCloud,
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
  const clampedPct = Math.max(4, Math.min(100, Number(percent || 0)));
  const walkLeftPct = stage === 'done' ? 84 : Math.max(7, Math.min(82, Math.round(clampedPct * 0.78 + 6)));

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 hover:text-slate-900 mb-3 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-1"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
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
      <div className="idli-card p-5 sm:p-6 space-y-6">
        {/* App Name & Optional Port */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="deploy-app-name" className="block text-[12px] font-medium text-slate-700 mb-1.5">
              Application Name <span className="text-slate-500 font-normal">(auto-filled from folder if blank)</span>
            </label>
            <input
              id="deploy-app-name"
              type="text"
              disabled={isBusy}
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder="e.g. my-portfolio"
              className="w-full px-3.5 py-2 rounded-lg border border-[#E5E7EB] text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0] focus-visible:ring-2 focus-visible:ring-[#C0269B]/30 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="deploy-port" className="block text-[12px] font-medium text-slate-700 mb-1.5">
              Port <span className="text-slate-500 font-normal">(optional)</span>
            </label>
            <input
              id="deploy-port"
              type="number"
              min="1"
              max="65535"
              disabled={isBusy}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="Auto-detect"
              className="w-full px-3.5 py-2 rounded-lg border border-[#E5E7EB] text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0] focus-visible:ring-2 focus-visible:ring-[#C0269B]/30 disabled:bg-slate-50"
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
            className={`rounded-[14px] border-2 border-dashed p-6 sm:p-9 text-center transition-colors ${
              dragActive ? 'border-[#E040C0] bg-[#FDF4FB]' : 'border-[#E5E7EB] bg-[#FFFCFE]'
            }`}
          >
            {/* Friendly Idle Sketchbook Folder Mascot */}
            <div className="w-20 h-16 mx-auto mb-3 select-none" aria-hidden="true">
              <svg viewBox="0 0 96 72" className="w-full h-full">
                <path
                  d="M16 24 L16 58 Q16 62 20 62 L76 62 Q80 62 80 58 L80 28 Q80 24 76 24 L48 24 L42 16 L20 16 Q16 16 16 24 Z"
                  fill="#FCE5F4"
                  stroke="#1E293B"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
                <circle cx="40" cy="40" r="1.8" fill="#1E293B" />
                <circle cx="56" cy="40" r="1.8" fill="#1E293B" />
                <path d="M43 46 Q48 51 53 46" fill="none" stroke="#1E293B" strokeWidth="2" strokeLinecap="round" />
                <path d="M48 16 L48 6 M42 11 L48 5 L54 11" fill="none" stroke="#E040C0" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>

            <div className="space-y-3">
              <div>
                <p className="text-[15px] font-semibold text-slate-900">
                  Drag &amp; drop a project folder here
                </p>
                <p className="text-[12.5px] text-slate-600 mt-1">
                  As soon as you pick a folder, upload &amp; deployment start automatically with live progress.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-2"
                >
                  <FolderUp className="w-4 h-4" aria-hidden="true" />
                  <span>Select Project Folder</span>
                </button>

                <button
                  type="button"
                  onClick={() => archiveInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-50 text-slate-700 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] focus-visible:ring-offset-1"
                >
                  <FileArchive className="w-4 h-4 text-slate-500" aria-hidden="true" />
                  <span>Upload .zip / .tar.gz</span>
                </button>
              </div>

              <p className="text-[11.5px] text-slate-500">
                Auto-skips node_modules, .git, and local caches · CLI &amp; VS Code deployments stay untouched.
              </p>
            </div>
          </div>
        ) : (
          <div
            className="rounded-[14px] border border-[#E6DCE4] p-6 sm:p-7 space-y-6"
            style={{
              backgroundColor: '#FFFCFE',
              backgroundImage: 'radial-gradient(#EAD8E6 1px, transparent 1px)',
              backgroundSize: '18px 18px',
            }}
          >
            {/* Top Status & Live Percentage Strip (Inline in Page) */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-[17px] font-semibold text-slate-900">
                    {stage === 'done'
                      ? `${appName || 'Application'} is Live`
                      : stage === 'error'
                      ? `Could not deploy ${appName || 'application'}`
                      : `Deploying ${appName || 'application'}...`}
                  </h2>
                  {stackInfo && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] text-[11px] font-semibold uppercase tracking-wide">
                      {stackInfo.stack}
                      {stackInfo.runtime ? ` · ${stackInfo.runtime}` : ''}
                    </span>
                  )}
                </div>
                <p
                  role={stage === 'error' ? 'alert' : 'status'}
                  aria-live={stage === 'error' ? 'assertive' : 'polite'}
                  className={`text-[13px] ${stage === 'error' ? 'text-rose-700 font-medium' : 'text-slate-600'}`}
                >
                  {stage === 'error' ? error : stageDetail || 'Walking your code over to K3s...'}
                </p>
              </div>

              <div className="flex items-center gap-2.5 shrink-0 px-3.5 py-1.5 rounded-xl bg-white border border-[#E6DCE4] shadow-xs">
                <span
                  className={`w-2 h-2 rounded-full ${
                    stage === 'done'
                      ? 'bg-emerald-500'
                      : stage === 'error'
                      ? 'bg-rose-500'
                      : 'bg-[#E040C0]'
                  }`}
                />
                <span className="text-[22px] font-bold tracking-tight text-slate-900 tabular-nums">
                  {percent}%
                </span>
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                  {stage}
                </span>
              </div>
            </div>

            {/* Hand-Drawn Sketchbook Walking Doodle Scene */}
            <div className="relative h-44 w-full rounded-xl border border-[#EDE2EB] bg-white/90 overflow-hidden select-none">
              {/* Gentle hand-drawn clouds & background accents */}
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox="0 0 800 176"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {/* Clouds */}
                <g className="doodle-cloud" stroke="#CBD5E1" strokeWidth="1.8" fill="none" strokeLinecap="round">
                  <path d="M90 38 c4-8 16-8 20-1 c6-3 14 2 13 9 H83 c-4 0-5-7 7-8 z" />
                  <path d="M410 28 c5-9 19-9 24-1 c7-4 17 2 15 10 H402 c-5 0-6-8 8-9 z" />
                  <path d="M640 42 c4-7 15-7 19-1 c5-3 12 2 11 8 H634 c-4 0-4-6 6-7 z" />
                </g>

                {/* Base ground line */}
                <line x1="24" y1="142" x2="776" y2="142" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" opacity="0.22" />

                {/* Dashed animated road path between source crate & live cloud server */}
                <line
                  x1="72"
                  y1="142"
                  x2="718"
                  y2="142"
                  stroke={stage === 'error' ? '#FDA4AF' : stage === 'done' ? '#34D399' : '#E040C0'}
                  strokeWidth="2.5"
                  strokeDasharray="8 6"
                  strokeLinecap="round"
                  className={isBusy ? 'doodle-road-moving' : ''}
                />

                {/* Milestone signpost ticks along the sketch road */}
                {[
                  { x: 110, pct: 10 },
                  { x: 250, pct: 25 },
                  { x: 400, pct: 45 },
                  { x: 560, pct: 70 },
                  { x: 700, pct: 98 },
                ].map((m, idx) => {
                  const passed = percent >= m.pct || stage === 'done';
                  return (
                    <g key={idx}>
                      <line x1={m.x} y1="142" x2={m.x} y2="150" stroke="#94A3B8" strokeWidth="1.5" />
                      <circle
                        cx={m.x}
                        cy="142"
                        r="4"
                        fill={passed ? (stage === 'error' ? '#E11D48' : '#E040C0') : '#FFFFFF'}
                        stroke="#1E293B"
                        strokeWidth="1.6"
                      />
                    </g>
                  );
                })}

                {/* Left Landmark: Hand-Drawn Project Folder */}
                <g transform="translate(24, 98)">
                  <path
                    d="M4 12 L4 38 Q4 42 8 42 L44 42 Q48 42 48 38 L48 16 Q48 12 44 12 L24 12 L20 7 L8 7 Q4 7 4 12 Z"
                    fill="#FCE5F4"
                    stroke="#1E293B"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                  <line x1="12" y1="24" x2="36" y2="24" stroke="#1E293B" strokeWidth="1.6" strokeLinecap="round" />
                  <line x1="12" y1="31" x2="28" y2="31" stroke="#D93AB0" strokeWidth="1.6" strokeLinecap="round" />
                </g>

                {/* Right Landmark: Hand-Drawn Cloud Server House */}
                <g transform="translate(722, 82)">
                  {/* Flag */}
                  <line x1="28" y1="14" x2="28" y2="2" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
                  <path
                    d="M28 2 L42 6 L28 11 Z"
                    fill={stage === 'done' ? '#10B981' : '#E2E8F0'}
                    stroke="#1E293B"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                  {/* Server cottage body */}
                  <rect
                    x="6"
                    y="18"
                    width="44"
                    height="40"
                    rx="6"
                    fill={stage === 'done' ? '#ECFDF5' : '#F8FAFC'}
                    stroke="#1E293B"
                    strokeWidth="2"
                  />
                  <line x1="14" y1="30" x2="42" y2="30" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
                  <line x1="14" y1="40" x2="34" y2="40" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
                  <circle
                    cx="40"
                    cy="48"
                    r="3.2"
                    fill={stage === 'done' ? '#10B981' : isBusy ? '#E040C0' : '#CBD5E1'}
                    stroke="#1E293B"
                    strokeWidth="1.2"
                  />
                </g>

                {/* Doodle Star Confetti at Destination when Live */}
                {stage === 'done' && (
                  <g stroke="#1E293B" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M685 45 L688 53 L696 55 L688 58 L685 66 L682 58 L674 55 L682 53 Z" fill="#FCE5F4" />
                    <path d="M748 48 L750 54 L756 56 L750 58 L748 64 L746 58 L740 56 L746 54 Z" fill="#D1FAE5" />
                    <circle cx="716" cy="40" r="3" fill="#E040C0" stroke="none" />
                  </g>
                )}
              </svg>

              {/* Animated Walking Doodle Character sliding smoothly from 0% -> 100% */}
              <div
                className="absolute bottom-[28px] w-20 h-20 pointer-events-none"
                style={{
                  left: `${walkLeftPct}%`,
                  transform: 'translateX(-50%)',
                  transition: 'left 0.5s cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                <svg viewBox="0 0 92 84" className="w-full h-full overflow-visible">
                  {/* Animated dust puffs behind sneakers while walking */}
                  {isBusy && (
                    <g fill="none" stroke="#CBD5E1" strokeWidth="1.8" strokeLinecap="round">
                      <path className="doodle-dust-1" d="M18 68 Q12 64 14 59" />
                      <path className="doodle-dust-2" d="M12 72 Q5 68 8 63" />
                    </g>
                  )}

                  <g className={isBusy ? 'doodle-walking-body' : ''}>
                    {/* Cozy Backpack */}
                    <rect
                      x="25"
                      y="33"
                      width="11"
                      height="19"
                      rx="4"
                      fill="#FCE5F4"
                      stroke="#1E293B"
                      strokeWidth="2.1"
                    />

                    {/* Back Leg */}
                    <g className={isBusy ? 'doodle-leg-back' : ''}>
                      <path
                        d="M42 54 L36 69 L30 70"
                        fill="none"
                        stroke="#1E293B"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <ellipse cx="32" cy="71" rx="4.5" ry="2.5" fill="#1E293B" />
                    </g>

                    {/* Torso (Doodle Hoodie) */}
                    <path
                      d="M35 33 Q35 28 44 28 Q53 28 53 33 L54 55 Q44 57 34 55 Z"
                      fill="#FFFFFF"
                      stroke="#1E293B"
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                    />

                    {/* Front Leg */}
                    <g className={isBusy ? 'doodle-leg-front' : ''}>
                      <path
                        d="M46 54 L53 69 L60 70"
                        fill="none"
                        stroke="#1E293B"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <ellipse cx="58" cy="71" rx="4.8" ry="2.6" fill="#E040C0" stroke="#1E293B" strokeWidth="1.4" />
                    </g>

                    {/* Doodle Head */}
                    <circle
                      cx="45"
                      cy="20"
                      r="11.5"
                      fill="#FFFDF9"
                      stroke="#1E293B"
                      strokeWidth="2.2"
                    />
                    {/* Knit Beanie Cap */}
                    <path
                      d="M33.5 17 C35 8, 55 8, 56.5 17 Z"
                      fill="#E040C0"
                      stroke="#1E293B"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    <circle cx="45" cy="7.5" r="3" fill="#FCE5F4" stroke="#1E293B" strokeWidth="1.8" />

                    {/* Friendly Eyes & Smile */}
                    <circle cx="43.5" cy="20" r="1.3" fill="#1E293B" />
                    <circle cx="50.5" cy="20" r="1.3" fill="#1E293B" />
                    {stage === 'error' ? (
                      <path d="M43 26 Q47 23.5 50 26" fill="none" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
                    ) : (
                      <path d="M43.5 24.5 Q47 27.5 51 24.5" fill="none" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
                    )}

                    {/* Carrying Arm & App Parcel Box OR Celebration Wave */}
                    {stage === 'done' ? (
                      <path
                        d="M52 36 L65 23"
                        fill="none"
                        stroke="#1E293B"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                    ) : stage === 'error' ? (
                      <g>
                        <path d="M51 39 L61 48" fill="none" stroke="#1E293B" strokeWidth="2.2" strokeLinecap="round" />
                        <path d="M62 12 Q65 9 63 16 Q61 18 65 20" fill="none" stroke="#E11D48" strokeWidth="1.8" strokeLinecap="round" />
                      </g>
                    ) : (
                      <g className="doodle-arm-carry">
                        {/* Parcel Crate */}
                        <rect
                          x="58"
                          y="31"
                          width="18"
                          height="16"
                          rx="3"
                          fill="#FEF3C7"
                          stroke="#1E293B"
                          strokeWidth="2"
                        />
                        <line x1="67" y1="31" x2="67" y2="47" stroke="#D97706" strokeWidth="1.5" />
                        <line x1="58" y1="38" x2="76" y2="38" stroke="#D97706" strokeWidth="1.4" />
                        {/* Front holding arm */}
                        <path
                          d="M48 39 L59 42"
                          fill="none"
                          stroke="#1E293B"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                        />
                      </g>
                    )}
                  </g>
                </svg>
              </div>
            </div>

            {/* Clean Track Progress Line */}
            <div className="w-full h-2 rounded-full bg-[#F2E6EF] overflow-hidden relative">
              <div
                className={`h-full rounded-full transition-all duration-500 ease-out relative overflow-hidden ${
                  stage === 'done'
                    ? 'bg-emerald-500'
                    : stage === 'error'
                    ? 'bg-rose-500'
                    : 'bg-[#E040C0]'
                }`}
                style={{ width: `${clampedPct}%` }}
              >
                {isBusy && (
                  <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent idli-shimmer" />
                )}
              </div>
            </div>

            {/* 5-Step Animated Pipeline Stepper */}
            <div className="flex flex-wrap justify-center gap-4 sm:grid sm:grid-cols-5 sm:gap-2">
              {PIPELINE_STEPS.map((step, idx) => {
                const Icon = step.icon;
                const completed = stage === 'done' || currentStepIdx > idx;
                const active = isBusy && currentStepIdx === idx;
                return (
                  <div key={step.id} className="flex flex-col items-center text-center gap-1.5 min-w-[68px] sm:min-w-0">
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center border transition-all duration-300 ${
                        completed
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                          : active
                          ? 'bg-[#FCE5F4] border-[#E040C0] text-[#C0269B] shadow-[0_0_0_4px_rgba(224,64,192,0.12)]'
                          : 'bg-white border-[#EAECEF] text-slate-500'
                      }`}
                    >
                      {completed ? (
                        <Check className="w-4 h-4" strokeWidth={2.4} aria-hidden="true" />
                      ) : (
                        <Icon className={`w-4 h-4 ${active ? 'animate-pulse' : ''}`} strokeWidth={1.8} aria-hidden="true" />
                      )}
                    </div>
                    <span
                      className={`text-[11.5px] font-medium ${
                        completed
                          ? 'text-emerald-700'
                          : active
                          ? 'text-[#C0269B]'
                          : 'text-slate-500'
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
              aria-expanded={showDetails}
              onClick={() => setShowDetails((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-600 hover:text-slate-900 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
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
