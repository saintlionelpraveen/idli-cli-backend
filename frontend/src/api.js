const BOOT = (typeof window !== 'undefined' && window.__IDLI_BOOT__) || {};
let csrfToken = BOOT.csrfToken || '';
const TOKEN_KEY = 'idli_portal_bearer_token';

export function getBootConfig() {
  return {
    cloudUrl: BOOT.cloudUrl || 'https://16.179.218.223.sslip.io',
    siteOrigin: BOOT.siteOrigin || (typeof window !== 'undefined' ? window.location.origin : ''),
  };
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
    headers.Authorization = `Bearer ${tok}`;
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
  return callPortal('portal_session', { httpMethod: 'GET' });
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
  try {
    return await callPortal('portal_logout', { httpMethod: 'POST', body: {} });
  } finally {
    setStoredToken('');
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
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      label: status || 'Deployed',
    };
  }
  if (s === 'deploying' || s === 'pending') {
    return {
      dot: 'bg-amber-500 animate-pulse',
      badge: 'bg-amber-50 text-amber-700 border-amber-200',
      label: status || 'Deploying',
    };
  }
  if (s === 'stopped' || s === 'revoked' || s === 'terminating' || s === 'expired') {
    return {
      dot: 'bg-slate-400',
      badge: 'bg-slate-100 text-slate-600 border-slate-200',
      label: status || 'Stopped',
    };
  }
  return {
    dot: 'bg-rose-500',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    label: status || 'Failed',
  };
}
