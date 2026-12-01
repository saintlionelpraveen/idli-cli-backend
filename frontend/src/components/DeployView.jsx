import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  FileArchive,
  FolderUp,
  Loader2,
  RotateCcw,
  Terminal,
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
      const readBatch = () =>
        new Promise((res, rej) => reader.readEntries(res, rej));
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

export function DeployView({ onBack, onDeployed }) {
  const folderInputRef = useRef(null);
  const archiveInputRef = useRef(null);
  const logsEndRef = useRef(null);
  const abortRef = useRef(null);

  const [appName, setAppName] = useState('');
  const [port, setPort] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | packing | uploading | done | error
  const [statusNote, setStatusNote] = useState('');
  const [logs, setLogs] = useState([]);
  const [error, setError] = useState('');
  const [deployedResult, setDeployedResult] = useState(null);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    if (logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const appendLog = (line) => {
    setLogs((prev) => [...prev, line]);
  };

  const resetDeploy = () => {
    abortRef.current?.abort();
    setPhase('idle');
    setStatusNote('');
    setLogs([]);
    setError('');
    setDeployedResult(null);
    if (folderInputRef.current) folderInputRef.current.value = '';
    if (archiveInputRef.current) archiveInputRef.current.value = '';
  };

  const startDeployFromBytes = async ({ bytes, targetName, summaryLine }) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('uploading');
    setError('');
    setDeployedResult(null);
    appendLog(summaryLine);
    appendLog(`Starting cloud build & deployment for "${targetName}"...`);

    try {
      const result = await deployArchiveStream({
        appName: targetName,
        port: port.trim(),
        archiveBytes: bytes,
        onLog: (line) => appendLog(line),
        signal: controller.signal,
      });

      setPhase('done');
      setDeployedResult(result);
      setStatusNote(`Deployed cleanly${result?.url ? ` -> ${result.url}` : ''}`);
      if (onDeployed) {
        await onDeployed();
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        setPhase('error');
        setError('Deployment cancelled.');
      } else {
        setPhase('error');
        setError(err.message || 'Deployment failed.');
      }
    }
  };

  const handleFolderEntries = async (entries) => {
    if (!entries || entries.length === 0) return;

    // Single archive dropped cleanly?
    if (
      entries.length === 1 &&
      /\.(zip|tar\.gz|tgz|tar)$/i.test(entries[0].file?.name || '')
    ) {
      await handleArchiveFile(entries[0].file);
      return;
    }

    setPhase('packing');
    setError('');
    setLogs([]);
    setStatusNote('Packing workspace folder...');

    try {
      const packed = await packFilesToZip(entries);
      const chosenName = appName.trim() ? sanitizeSlug(appName) : sanitizeSlug(packed.folderName);
      if (!appName.trim()) {
        setAppName(chosenName);
      }
      const sizeKb = (packed.bytes.byteLength / 1024).toFixed(1);
      await startDeployFromBytes({
        bytes: packed.bytes,
        targetName: chosenName,
        summaryLine: `Packed ${packed.fileCount} files (${sizeKb} KB, skipped ${packed.skippedCount} ignored/cache entries).`,
      });
    } catch (err) {
      setPhase('error');
      setError(err.message || 'Failed to package project folder.');
    }
  };

  const handleArchiveFile = async (file) => {
    if (!file) return;
    if (file.size > 54 * 1024 * 1024) {
      setPhase('error');
      setError('Archive exceeds the 55MB upload limit.');
      return;
    }

    setPhase('packing');
    setError('');
    setLogs([]);
    const fallbackSlug = sanitizeSlug(file.name.replace(/\.(tar\.gz|tgz|zip|tar)$/i, ''));
    const chosenName = appName.trim() ? sanitizeSlug(appName) : fallbackSlug;
    if (!appName.trim()) {
      setAppName(chosenName);
    }

    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const sizeKb = (buf.byteLength / 1024).toFixed(1);
      await startDeployFromBytes({
        bytes: buf,
        targetName: chosenName,
        summaryLine: `Prepared archive ${file.name} (${sizeKb} KB).`,
      });
    } catch (err) {
      setPhase('error');
      setError(err.message || 'Failed to read archive.');
    }
  };

  const isBusy = phase === 'packing' || phase === 'uploading';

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
          Select your project folder and IdliStack will immediately upload, detect your stack, build, and publish it live.
        </p>
      </div>

      {/* Main Upload & Name Card */}
      <div className="bg-white border border-[#EAECEF] rounded-[14px] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] space-y-5">
        {/* Optional App Name & Port row */}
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

        {/* Hidden file inputs */}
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

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!isBusy) setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setDragActive(false);
            if (isBusy) return;
            const entries = await collectDroppedFiles(e.dataTransfer);
            handleFolderEntries(entries);
          }}
          className={`rounded-[12px] border-2 border-dashed p-8 text-center transition-colors ${
            dragActive
              ? 'border-[#E040C0] bg-[#FDF4FB]'
              : 'border-[#E5E7EB] bg-slate-50/40'
          }`}
        >
          <div className="w-12 h-12 rounded-xl bg-[#FCE5F4] text-[#E040C0] mx-auto flex items-center justify-center mb-3">
            {isBusy ? (
              <Loader2 className="w-6 h-6 animate-spin" />
            ) : (
              <FolderUp className="w-6 h-6" />
            )}
          </div>

          {isBusy ? (
            <div className="space-y-2">
              <p className="text-[14.5px] font-semibold text-slate-900">
                {phase === 'packing' ? 'Packing project folder...' : 'Uploading & deploying to cluster...'}
              </p>
              <p className="text-[12.5px] text-slate-500">
                {statusNote || 'Streaming live BuildKit & K3s progress below'}
              </p>
              <button
                type="button"
                onClick={resetDeploy}
                className="mt-2 px-3.5 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-[12px] font-medium transition-colors"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <p className="text-[14.5px] font-semibold text-slate-900">
                  Drag &amp; drop a project folder here
                </p>
                <p className="text-[12.5px] text-slate-500 mt-1">
                  Upload starts right away as soon as you pick a folder — Node, React/Vite, Python, Go, Static, or Dockerfile.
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
                Skips node_modules, .git, and local caches automatically · CLI &amp; VS Code deploys stay unchanged.
              </p>
            </div>
          )}
        </div>

        {/* Success Banner */}
        {phase === 'done' && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <div className="text-[13.5px] font-semibold text-emerald-900">
                  Application deployed successfully
                </div>
                {deployedResult?.url && (
                  <div className="text-[12px] font-mono text-emerald-700 mt-0.5 break-all">
                    {deployedResult.url}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {deployedResult?.url && (
                <a
                  href={deployedResult.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[12.5px] font-medium transition-colors"
                >
                  <span>Open App</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={resetDeploy}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 text-[12.5px] font-medium transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Deploy Another</span>
              </button>
            </div>
          </div>
        )}

        {/* Error Banner */}
        {phase === 'error' && error && (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="text-[12.5px] text-rose-800">{error}</div>
            </div>
            <button
              type="button"
              onClick={resetDeploy}
              className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-[12px] font-medium shrink-0 transition-colors"
            >
              Try Again
            </button>
          </div>
        )}
      </div>

      {/* Live Build Stream Logs */}
      {logs.length > 0 && (
        <div className="rounded-[14px] border border-[#EAECEF] bg-slate-950 overflow-hidden shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-[12px] font-medium text-slate-300">
              <Terminal className="w-3.5 h-3.5 text-[#E040C0]" />
              Build &amp; Rollout Output
            </span>
            <span className="text-[11px] font-mono text-slate-400">
              {phase === 'uploading' ? 'streaming...' : `${logs.length} lines`}
            </span>
          </div>
          <pre className="p-4 text-[11.5px] leading-relaxed font-mono text-slate-100 max-h-80 overflow-y-auto whitespace-pre-wrap">
            {logs.join('\n')}
            <div ref={logsEndRef} />
          </pre>
        </div>
      )}
    </div>
  );
}
