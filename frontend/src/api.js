const BOOT = (typeof window !== 'undefined' && window.__IDLI_BOOT__) || {};
let csrfToken = BOOT.csrfToken || '';
const TOKEN_KEY = 'idli_portal_bearer_token';

export function getBootConfig() {
  return {
    cloudUrl: BOOT.cloudUrl || 'https://16.179.218.223.sslip.io',
    siteOrigin: BOOT.siteOrigin || (typeof window !== 'undefined' ? window.location.origin : ''),
  };
}

export function getDeployUrl() {
  if (typeof window !== 'undefined' && window.location.hostname === '16.179.218.223.sslip.io') {
    return '/api/v1/deploy';
  }
  const base = getBootConfig().cloudUrl.replace(/\/+$/, '');
  return `${base}/api/v1/deploy`;
}

export function getStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(tok) {
  try {
    if (tok) {
      window.localStorage.setItem(TOKEN_KEY, tok);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

function extractFrappeError(payload, fallback) {
  if (!payload || typeof payload !== 'object') return fallback;
  if (payload._server_messages) {
    try {
      const msgs = JSON.parse(payload._server_messages);
      if (Array.isArray(msgs) && msgs.length > 0) {
        const first = typeof msgs[0] === 'string' ? JSON.parse(msgs[0]) : msgs[0];
        if (first && first.message) {
          return String(first.message).replace(/<[^>]*>/g, '').trim();
        }
      }
    } catch {
      // fall through
    }
  }
  if (payload.exception) {
    const parts = String(payload.exception).split(':');
    return parts.slice(1).join(':').trim() || String(payload.exception);
  }
  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message.trim();
  }
  return fallback;
}

async function callPortal(method, { httpMethod = 'GET', params = null, body = null } = {}) {
  const qs = new URLSearchParams();
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        qs.set(k, String(v));
      }
    }
  }
  const url = `/api/method/idli_cli.api.portal.${method}${qs.toString() ? `?${qs.toString()}` : ''}`;

  const headers = {
    Accept: 'application/json',
  };
  const tok = getStoredToken();
  if (tok) {
    headers['X-CLI-Token'] = tok;
  }
  if (httpMethod !== 'GET') {
    headers['Content-Type'] = 'application/json';
    if (csrfToken) {
      headers['X-Frappe-CSRF-Token'] = csrfToken;
    }
  }

  const res = await fetch(url, {
    method: httpMethod,
    credentials: 'same-origin',
    headers,
    body: httpMethod !== 'GET' && body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Unexpected response (${res.status})`);
  }

  const msg = json?.message ?? json;
  if (msg && typeof msg === 'object' && msg.csrfToken) {
    csrfToken = msg.csrfToken;
  }

  if (!res.ok || json.exc) {
    const errMsg = extractFrappeError(json, `Request failed (${res.status})`);
    const err = new Error(errMsg);
    err.status = res.status;
    throw err;
  }

  return msg;
}

export async function getSession() {
  const res = await callPortal('portal_session', { httpMethod: 'GET' });
  if (res?.authenticated && res?.token) {
    setStoredToken(res.token);
  }
  return res;
}

export async function login({ username, password }) {
  const res = await callPortal('portal_login', {
    httpMethod: 'POST',
    body: { username, password },
  });
  if (res?.token) {
    setStoredToken(res.token);
  }
  return res;
}

export async function register({ email, password, full_name }) {
  const res = await callPortal('portal_register', {
    httpMethod: 'POST',
    body: { email, password, full_name },
  });
  if (res?.token) {
    setStoredToken(res.token);
  }
  return res;
}

export async function logout() {
  const tok = getStoredToken();
  setStoredToken('');
  try {
    return await callPortal('portal_logout', {
      httpMethod: 'POST',
      body: tok ? { token: tok } : {},
    });
  } catch {
    return { status: 'ok' };
  }
}

export async function fetchBootstrap({ workspace = '', includeHistory = false } = {}) {
  return callPortal('portal_bootstrap', {
    httpMethod: 'GET',
    params: {
      workspace: workspace || undefined,
      include_history: includeHistory ? 1 : 0,
    },
  });
}

export async function fetchDeploymentDetail(name, logLines = 120) {
  return callPortal('deployment_live_detail', {
    httpMethod: 'GET',
    params: { name, log_lines: logLines },
  });
}

export async function runDeploymentAction({ name, action, replicas }) {
  return callPortal('deployment_action', {
    httpMethod: 'POST',
    body: { name, action, replicas },
  });
}

export async function revokeCliSession(sessionName) {
  return callPortal('revoke_session', {
    httpMethod: 'POST',
    body: { session_name: sessionName },
  });
}

export async function adminCreateUser(payload) {
  return callPortal('admin_create_user', {
    httpMethod: 'POST',
    body: payload,
  });
}

export async function adminUpdateUser(payload) {
  return callPortal('admin_update_user', {
    httpMethod: 'POST',
    body: payload,
  });
}

export async function adminDeleteUser(payload) {
  return callPortal('admin_delete_user', {
    httpMethod: 'POST',
    body: payload,
  });
}

export async function adminUpdateUserQuota(payload) {
  return callPortal('admin_update_user_quota', {
    httpMethod: 'POST',
    body: payload,
  });
}

export async function adminUpdateDefaultQuota(payload) {
  return callPortal('admin_update_default_quota', {
    httpMethod: 'POST',
    body: payload,
  });
}

export async function updateMyProfile(payload) {
  return callPortal('update_my_profile', {
    httpMethod: 'POST',
    body: payload,
  });
}

export async function markNotificationsRead(ids) {
  return callPortal('mark_notifications_read', {
    httpMethod: 'POST',
    body: { ids },
  });
}

export async function revokeAllOtherSessions() {
  return callPortal('revoke_all_other_sessions', {
    httpMethod: 'POST',
  });
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.cache',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.turbo',
  'coverage',
  '.DS_Store',
]);

export function sanitizeSlug(raw = '') {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/[_\s.]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (clean || 'my-app').slice(0, 32).replace(/-+$/g, '') || 'my-app';
}

function shouldSkipPath(relPath) {
  const segs = relPath.split('/').filter(Boolean);
  for (const s of segs) {
    if (SKIP_DIRS.has(s)) return true;
  }
  const base = segs[segs.length - 1] || '';
  if (base === 'Thumbs.db' || base === '.DS_Store') return true;
  return false;
}

export async function packFilesToZip(entries) {
  if (!entries || entries.length === 0) {
    throw new Error('No files found inside the selected folder.');
  }

  // Detect common top-level folder prefix from webkitRelativePath / dropped tree
  const paths = entries.map((e) => (e.relPath || e.file?.webkitRelativePath || e.file?.name || '').replace(/^\/+/, ''));
  const firstSegments = new Set(paths.filter((p) => p.includes('/')).map((p) => p.split('/')[0]));
  const commonRoot = firstSegments.size === 1 && paths.every((p) => p.includes('/')) ? [...firstSegments][0] : '';

  const filesObj = {};
  let includedCount = 0;
  let skippedCount = 0;
  let rawBytes = 0;

  for (let i = 0; i < entries.length; i += 1) {
    const file = entries[i].file || entries[i];
    let rel = paths[i];
    if (commonRoot && rel.startsWith(`${commonRoot}/`)) {
      rel = rel.slice(commonRoot.length + 1);
    }
    rel = rel.replace(/^\/+/, '');
    if (!rel || shouldSkipPath(rel)) {
      skippedCount += 1;
      continue;
    }
    if (file.size > 40 * 1024 * 1024) {
      skippedCount += 1;
      continue;
    }
    rawBytes += file.size;
    if (rawBytes > 240 * 1024 * 1024) {
      throw new Error('Selected folder exceeds the 240MB workspace limit after ignoring caches.');
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    filesObj[rel] = buf;
    includedCount += 1;
  }

  if (includedCount === 0) {
    throw new Error('No deployable project files remained after skipping caches (.git/node_modules).');
  }

  const { zipSync } = await import('fflate');
  const zipped = zipSync(filesObj, { level: 6 });
  if (zipped.byteLength > 54 * 1024 * 1024) {
    throw new Error('Compressed project exceeds the 55MB upload limit.');
  }

  return {
    bytes: zipped,
    fileCount: includedCount,
    skippedCount,
    folderName: commonRoot || 'my-app',
  };
}

export async function deployArchiveStream({ appName, port, archiveBytes, onLog, onProgress, signal }) {
  let token = getStoredToken();
  if (!token) {
    const sess = await getSession();
    token = sess?.token || getStoredToken();
  }
  if (!token) {
    throw new Error('Active deploy token unavailable. Please sign in again.');
  }

  const slug = sanitizeSlug(appName);
  const params = new URLSearchParams({ name: slug });
  if (port && Number(port) > 0) {
    params.set('port', String(Number(port)));
  }

  const url = `${getDeployUrl()}?${params.toString()}`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-IdliStack-App', slug);
    if (port && Number(port) > 0) {
      xhr.setRequestHeader('X-IdliStack-Port', String(Number(port)));
    }

    let settled = false;
    let lastOffset = 0;
    let tailBuf = '';
    let finalResult = null;
    let currentPercent = 15;
    let buildStepCount = 0;

    const emitProgress = (stage, percent, detail, stackInfo = null) => {
      currentPercent = Math.max(currentPercent, Math.min(100, Math.round(percent)));
      if (onProgress) {
        onProgress({ stage, percent: currentPercent, detail, stackInfo });
      }
    };

    const handleLogLine = (line) => {
      if (onLog) onLog(line);
      const low = line.toLowerCase();
      if (low.includes('workspace extracted') || low.includes('detecting stack')) {
        emitProgress('detecting', 38, 'Inspecting files and detecting runtime stack...');
      } else if (low.includes('detected stack=')) {
        const stackMatch = line.match(/stack=([^\s]+)(?:\s+runtime=([^\s]*))?(?:\s+port=(\d+))?/i);
        const stackInfo = stackMatch
          ? {
              stack: stackMatch[1],
              runtime: stackMatch[2] || '',
              port: stackMatch[3] || '',
            }
          : null;
        emitProgress(
          'detecting',
          46,
          stackInfo
            ? `Detected ${stackInfo.stack.toUpperCase()}${stackInfo.runtime ? ` ${stackInfo.runtime}` : ''}`
            : 'Runtime detected cleanly',
          stackInfo
        );
      } else if (low.includes('waiting for available builder slot')) {
        emitProgress('building', 49, 'Acquiring cluster builder slot...');
      } else if (low.includes('building & pushing oci image')) {
        emitProgress('building', 52, 'Compiling container build plan...');
      } else if (/^#\d+\s/.test(line.trim())) {
        buildStepCount += 1;
        const pct = Math.min(82, 52 + buildStepCount * 2.5);
        const stageMsg = low.includes('pushing')
          ? 'Pushing image layers to cluster registry...'
          : low.includes('exporting')
          ? 'Packaging optimized OCI image...'
          : 'Building application layers & dependencies...';
        emitProgress('building', pct, stageMsg);
      } else if (low.includes('oci image built & pushed cleanly')) {
        emitProgress('deploying', 85, 'Image ready — scheduling cluster rollout...');
      } else if (low.includes('scheduling') || low.includes('applying kubernetes resources')) {
        emitProgress('deploying', 90, 'Provisioning isolated workspace & routes...');
      } else if (low.includes('waiting for container startup')) {
        emitProgress('deploying', 95, 'Starting containers & running health probes...');
      }
    };

    const parseChunkText = (chunk) => {
      tailBuf += chunk;
      const blocks = tailBuf.split(/\r?\n\r?\n/);
      tailBuf = blocks.pop() || '';
      for (const block of blocks) {
        if (!block.trim()) continue;
        const lines = block.split(/\r?\n/);
        const dataLines = [];
        for (const l of lines) {
          if (l.startsWith('data:')) dataLines.push(l.slice(5).trimStart());
        }
        if (dataLines.length === 0) continue;
        const raw = dataLines.join('\n').trim();
        if (!raw || raw === '[DONE]') continue;
        let ev;
        try {
          ev = JSON.parse(raw);
        } catch {
          handleLogLine(raw);
          continue;
        }
        if (ev.type === 'log' && ev.text) {
          handleLogLine(ev.text);
        } else if (ev.type === 'error') {
          throw new Error(ev.message || 'Deployment failed');
        } else if (ev.type === 'done' || ev.url || ev.app) {
          finalResult = ev;
        }
      }
    };

    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    if (signal) {
      if (signal.aborted) {
        xhr.abort();
        const abortErr = new Error('Deployment cancelled');
        abortErr.name = 'AbortError';
        return finishErr(abortErr);
      }
      signal.addEventListener(
        'abort',
        () => {
          xhr.abort();
          const abortErr = new Error('Deployment cancelled');
          abortErr.name = 'AbortError';
          finishErr(abortErr);
        },
        { once: true }
      );
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const ratio = ev.loaded / ev.total;
        const pct = 15 + ratio * 20; // 15% -> 35%
        emitProgress(
          'uploading',
          pct,
          `Uploading project workspace (${Math.round(ratio * 100)}%)...`
        );
      }
    };

    xhr.upload.onload = () => {
      emitProgress('detecting', 36, 'Upload complete — inspecting project files...');
    };

    xhr.onprogress = () => {
      if (xhr.status >= 400) return;
      const fresh = xhr.responseText.slice(lastOffset);
      lastOffset = xhr.responseText.length;
      if (fresh) {
        try {
          parseChunkText(fresh);
        } catch (err) {
          xhr.abort();
          finishErr(err);
        }
      }
    };

    xhr.onload = () => {
      if (settled) return;
      if (xhr.status < 200 || xhr.status >= 300) {
        const txt = xhr.responseText || '';
        let msg = `Deploy failed (${xhr.status})`;
        try {
          const j = JSON.parse(txt);
          if (j?.error) msg = j.error;
        } catch {
          if (txt.trim()) msg = txt.trim();
        }
        return finishErr(new Error(msg));
      }
      const remaining = xhr.responseText.slice(lastOffset);
      lastOffset = xhr.responseText.length;
      try {
        if (remaining || tailBuf.trim()) {
          parseChunkText((remaining || '') + '\n\n');
        }
        emitProgress('done', 100, 'Application deployed and live!');
        settled = true;
        resolve(finalResult || { ok: true });
      } catch (err) {
        finishErr(err);
      }
    };

    xhr.onerror = () => finishErr(new Error('Network error while communicating with cluster build gateway'));
    xhr.onabort = () => {
      const abortErr = new Error('Deployment cancelled');
      abortErr.name = 'AbortError';
      finishErr(abortErr);
    };

    emitProgress('uploading', 15, 'Starting secure upload...');
    xhr.send(archiveBytes);
  });
}

export function formatRelativeTime(value) {
  if (!value) return '—';
  const normalized = String(value).includes('T') ? value : String(value).replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return String(value);
  const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return `${Math.max(1, diffSec)}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return d.toLocaleDateString();
}

const APP_THEMES = [
  { bg: 'bg-slate-950', text: 'text-white', ring: 'ring-slate-200' },
  { bg: 'bg-emerald-50', text: 'text-emerald-600', ring: 'ring-emerald-100' },
  { bg: 'bg-rose-50', text: 'text-rose-500', ring: 'ring-rose-100' },
  { bg: 'bg-amber-50', text: 'text-amber-600', ring: 'ring-amber-100' },
  { bg: 'bg-indigo-50', text: 'text-indigo-600', ring: 'ring-indigo-100' },
  { bg: 'bg-fuchsia-50', text: 'text-fuchsia-600', ring: 'ring-fuchsia-100' },
];

export function getAppTheme(seed = '') {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return APP_THEMES[hash % APP_THEMES.length];
}

export function getStatusStyle(status = '') {
  const s = String(status).toLowerCase();
  if (s === 'deployed' || s === 'active' || s === 'success') {
    return {
      dot: 'bg-emerald-500',
      text: 'text-emerald-600',
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      label: status || 'Deployed',
    };
  }
  if (s === 'deploying' || s === 'pending') {
    return {
      dot: 'bg-amber-500 animate-pulse',
      text: 'text-amber-600',
      badge: 'bg-amber-50 text-amber-700 border-amber-200',
      label: status || 'Deploying',
    };
  }
  if (s === 'stopped' || s === 'revoked' || s === 'terminating' || s === 'expired') {
    return {
      dot: 'bg-rose-400',
      text: 'text-rose-500',
      badge: 'bg-rose-50 text-rose-600 border-rose-200',
      label: status || 'Stopped',
    };
  }
  return {
    dot: 'bg-rose-500',
    text: 'text-rose-600',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    label: status || 'Failed',
  };
}
