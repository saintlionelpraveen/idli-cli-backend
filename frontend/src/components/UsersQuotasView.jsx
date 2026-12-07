import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Shield,
  Sliders,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import {
  adminCreateUser,
  adminDeleteUser,
  adminUpdateDefaultQuota,
  adminUpdateUser,
  adminUpdateUserQuota,
} from '../api.js';
import { Pagination, usePagination } from './Pagination.jsx';

function ModalShell({ title, subtitle, onClose, children }) {
  const headingId = useId();
  const dialogRef = useRef(null);

  useEffect(() => {
    const prevFocus = document.activeElement;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    dialogRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (prevFocus && typeof prevFocus.focus === 'function') {
        prevFocus.focus();
      }
    };
  }, [onClose]);

  const modal = (
    <div
      className="idli-backdrop-in fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className="idli-modal-in idli-popover w-full max-w-lg rounded-2xl bg-white border border-[#E6E9F0] overflow-hidden focus:outline-none"
      >
        <div className="px-5 py-4 border-b border-[#F1F3F5] bg-[#FDF4FB]/70 flex items-start justify-between gap-3">
          <div>
            <h3 id={headingId} className="text-[16px] font-semibold text-slate-900">
              {title}
            </h3>
            {subtitle && <p className="text-[12px] text-slate-600 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="idli-btn-subtle p-1.5 rounded-lg text-slate-600 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
            aria-label="Close modal"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}

export function UsersQuotasView({
  viewer,
  users = [],
  quotaDefaults = null,
  onMutated,
  onToast,
}) {
  const defMaxApps = Number(quotaDefaults?.maxApps ?? viewer?.maxApps ?? 5);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // all | admin | user | custom | disabled
  const [busyKey, setBusyKey] = useState('');
  const [banner, setBanner] = useState(null); // { type: 'ok' | 'err', text: string }

  // Global Defaults drawer/panel
  const [showDefaults, setShowDefaults] = useState(false);
  const [defForm, setDefForm] = useState({
    max_apps: defMaxApps,
    max_cpu_m: Number(quotaDefaults?.maxCpuM ?? 0),
    max_mem_mi: Number(quotaDefaults?.maxMemMi ?? 0),
    max_storage_gi: Number(quotaDefaults?.maxStorageGi ?? 0),
    max_replicas: Number(quotaDefaults?.maxReplicas ?? 0),
  });

  // Add User Modal
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    full_name: '',
    email: '',
    password: '',
    role: 'user',
    max_apps: String(defMaxApps),
    max_cpu_m: '',
    max_mem_mi: '',
    max_storage_gi: '',
    max_replicas: '',
    notes: '',
  });

  // Edit User Modal
  const [editUserTarget, setEditUserTarget] = useState(null);
  const [editUserForm, setEditUserForm] = useState({
    full_name: '',
    role: 'user',
    enabled: true,
    password: '',
  });

  // Edit Quota Modal
  const [quotaTarget, setQuotaTarget] = useState(null);
  const [quotaForm, setQuotaForm] = useState({
    max_apps: 5,
    max_cpu_m: 0,
    max_mem_mi: 0,
    max_storage_gi: 0,
    max_replicas: 0,
    notes: '',
    sync_k8s: true,
  });

  // Delete User Modal
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteTeardown, setDeleteTeardown] = useState(true);

  const summary = useMemo(() => {
    const total = users.length;
    const enabledCount = users.filter((u) => u.enabled).length;
    const customCount = users.filter((u) => u.isCustomQuota).length;
    const totalSlots = users.reduce((s, u) => s + Number(u.maxApps ?? defMaxApps), 0);
    const usedSlots = users.reduce((s, u) => s + Number(u.activeApps || 0), 0);
    const depOk = users.reduce((s, u) => s + Number(u.deployedDeploys || 0), 0);
    const depFail = users.reduce((s, u) => s + Number(u.failedDeploys || 0), 0);
    const completed = depOk + depFail;
    const successPct = completed > 0 ? Math.round((depOk / completed) * 1000) / 10 : depOk > 0 ? 100 : 100;
    return { total, enabledCount, customCount, totalSlots, usedSlots, successPct };
  }, [users, defMaxApps]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (filter === 'admin' && u.role !== 'admin') return false;
      if (filter === 'user' && u.role === 'admin') return false;
      if (filter === 'custom' && !u.isCustomQuota) return false;
      if (filter === 'disabled' && u.enabled) return false;
      if (!q) return true;
      return (
        String(u.fullName || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q) ||
        String(u.user || '').toLowerCase().includes(q) ||
        String(u.userId || '').toLowerCase().includes(q)
      );
    });
  }, [users, search, filter]);

  const usersPagination = usePagination(filteredUsers, 6, [search, filter]);

  const syncDefaultsPanel = () => {
    setDefForm({
      max_apps: Number(quotaDefaults?.maxApps ?? viewer?.maxApps ?? 5),
      max_cpu_m: Number(quotaDefaults?.maxCpuM ?? 0),
      max_mem_mi: Number(quotaDefaults?.maxMemMi ?? 0),
      max_storage_gi: Number(quotaDefaults?.maxStorageGi ?? 0),
      max_replicas: Number(quotaDefaults?.maxReplicas ?? 0),
    });
    setShowDefaults((v) => !v);
  };

  const refreshState = async (msg) => {
    if (onMutated) await onMutated();
    if (msg) {
      setBanner({ type: 'ok', text: msg });
      onToast?.(msg, 'ok');
    }
  };

  const handleSaveDefaults = async (e) => {
    e.preventDefault();
    setBusyKey('defaults');
    setBanner(null);
    try {
      await adminUpdateDefaultQuota({
        max_apps: Number(defForm.max_apps),
        max_cpu_m: Number(defForm.max_cpu_m || 0),
        max_mem_mi: Number(defForm.max_mem_mi || 0),
        max_storage_gi: Number(defForm.max_storage_gi || 0),
        max_replicas: Number(defForm.max_replicas || 0),
      });
      await refreshState(`Global default quota updated (${defForm.max_apps} app slots).`);
      setShowDefaults(false);
    } catch (err) {
      setBanner({ type: 'err', text: err.message || 'Failed to update default quotas' });
    } finally {
      setBusyKey('');
    }
  };

  const handleQuickStep = async (u, delta) => {
    const currentMax = Number(u.maxApps ?? defMaxApps);
    const nextMax = Math.max(0, Math.min(100, currentMax + delta));
    if (nextMax === currentMax) return;
    setBusyKey(`step:${u.user}`);
    setBanner(null);
    try {
      await adminUpdateUserQuota({
        user_email: u.user,
        max_apps: nextMax,
        sync_k8s: 0,
      });
      await refreshState(`Updated ${u.email} app quota to ${nextMax} slot${nextMax === 1 ? '' : 's'}.`);
    } catch (err) {
      setBanner({ type: 'err', text: err.message || 'Failed to adjust user quota' });
    } finally {
      setBusyKey('');
    }
  };

  const handleAddUser = async (e) => {
    e.preventDefault();
    setBusyKey('add-user');
    setBanner(null);
    try {
      await adminCreateUser({
        email: addForm.email.trim(),
        password: addForm.password,
        full_name: addForm.full_name.trim(),
        role: addForm.role,
        max_apps: addForm.max_apps === '' ? undefined : Number(addForm.max_apps),
        max_cpu_m: addForm.max_cpu_m === '' ? 0 : Number(addForm.max_cpu_m),
        max_mem_mi: addForm.max_mem_mi === '' ? 0 : Number(addForm.max_mem_mi),
        max_storage_gi: addForm.max_storage_gi === '' ? 0 : Number(addForm.max_storage_gi),
        max_replicas: addForm.max_replicas === '' ? 0 : Number(addForm.max_replicas),
        notes: addForm.notes.trim(),
      });
      const createdEmail = addForm.email.trim().toLowerCase();
      setAddOpen(false);
      setAddForm({
        full_name: '',
        email: '',
        password: '',
        role: 'user',
        max_apps: String(defMaxApps),
        max_cpu_m: '',
        max_mem_mi: '',
        max_storage_gi: '',
        max_replicas: '',
        notes: '',
      });
      await refreshState(`Created user ${createdEmail} and synced Teleport identity.`);
    } catch (err) {
      setBanner({ type: 'err', text: err.message || 'Failed to create user' });
    } finally {
      setBusyKey('');
    }
  };

  const openEditUser = (u) => {
    setEditUserTarget(u);
    setEditUserForm({
      full_name: u.fullName || '',
      role: u.role || 'user',
      enabled: Boolean(u.enabled),
      password: '',
    });
  };

  const handleSaveEditUser = async (e) => {
    e.preventDefault();
    if (!editUserTarget) return;
    setBusyKey('edit-user');
    setBanner(null);
    try {
      await adminUpdateUser({
        user_email: editUserTarget.user,
        full_name: editUserForm.full_name.trim(),
        role: editUserForm.role,
        enabled: editUserForm.enabled ? 1 : 0,
        password: editUserForm.password.trim() || undefined,
      });
      const targetEmail = editUserTarget.email;
      setEditUserTarget(null);
      await refreshState(`Updated account settings for ${targetEmail}.`);
    } catch (err) {
      setBanner({ type: 'err', text: err.message || 'Failed to update user' });
    } finally {
      setBusyKey('');
    }
  };

  const handleToggleEnabled = async (u) => {
    setBusyKey(`toggle:${u.user}`);
    setBanner(null);
    try {
      await adminUpdateUser({
        user_email: u.user,
        enabled: u.enabled ? 0 : 1,
      });
      await refreshState(`${u.enabled ? 'Disabled' : 'Enabled'} user ${u.email}.`);
    } catch (err) {
      setBanner({ type: 'err', text: err.message || 'Failed to update account status' });
    } finally {
      setBusyKey('');
    }
  };

  const openEditQuota = (u) => {
    setQuotaTarget(u);
    setQuotaForm({
      max_apps: Number(u.maxApps ?? defMaxApps),
      max_cpu_m: Number(u.maxCpuM || 0),
      max_mem_mi: Number(u.maxMemMi || 0),
      max_storage_gi: Number(u.maxStorageGi || 0),
      max_replicas: Number(u.maxReplicas || 0),
      notes: u.quotaNotes || '',
      sync_k8s: true,
    });
  };

  const handleSaveQuota = async (e) => {
    e.preventDefault();
    if (!quotaTarget) return;
    setBusyKey('save-quota');
    setBanner(null);
    try {
      const res = await adminUpdateUserQuota({
        user_email: quotaTarget.user,
        max_apps: Number(quotaForm.max_apps),
        max_cpu_m: Number(quotaForm.max_cpu_m || 0),
        max_mem_mi: Number(quotaForm.max_mem_mi || 0),
        max_storage_gi: Number(quotaForm.max_storage_gi || 0),
        max_replicas: Number(quotaForm.max_replicas || 0),
        notes: quotaForm.notes,
        sync_k8s: quotaForm.sync_k8s ? 1 : 0,
      });
      const synced = res?.syncedNamespaces?.length || 0;
      const email = quotaTarget.email;
      setQuotaTarget(null);
      await refreshState(
        `Saved quota for ${email} (${quotaForm.max_apps} app slots)${
          synced > 0 ? ` and synced ${synced} K3s ResourceQuota${synced === 1 ? '' : 's'}.` : '.'
        }`
      );
    } catch (err) {
      setBanner({ type: 'err', text: err.message || 'Failed to save quota' });
    } finally {
      setBusyKey('');
    }
  };

  const handleResetQuota = async () => {
    if (!quotaTarget) return;
    setBusyKey('reset-quota');
    setBanner(null);
    try {
      await adminUpdateUserQuota({
        user_email: quotaTarget.user,
        reset_to_default: 1,
      });
      const email = quotaTarget.email;
      setQuotaTarget(null);
      await refreshState(`Reset ${email} back to global default quota (${defMaxApps} slots).`);
    } catch (err) {
      setBanner({ type: 'err', text: err.message || 'Failed to reset quota' });
    } finally {
      setBusyKey('');
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteTarget) return;
    setBusyKey('delete-user');
    setBanner(null);
    try {
      const res = await adminDeleteUser({
        user_email: deleteTarget.user,
        teardown_apps: deleteTeardown ? 1 : 0,
      });
      const removed = deleteTarget.email;
      const torn = res?.tornDownNamespaces?.length || 0;
      setDeleteTarget(null);
      await refreshState(
        `Removed user ${removed}${torn > 0 ? ` and tore down ${torn} active namespace${torn === 1 ? '' : 's'}` : ''}.`
      );
    } catch (err) {
      setBanner({ type: 'err', text: err.message || 'Failed to remove user' });
    } finally {
      setBusyKey('');
    }
  };

  const isProtectedUser = (u) => {
    const uname = String(u.user || '').toLowerCase();
    const uemail = String(u.email || '').toLowerCase();
    const vname = String(viewer?.user || '').toLowerCase();
    const vemail = String(viewer?.email || '').toLowerCase();
    return uname === 'administrator' || uname === 'guest' || uname === vname || uemail === vemail;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-slate-700">
            Admin Governance · Quotas &amp; Access
          </div>
          <h1 className="text-[22px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
            Users &amp; Quotas
          </h1>
          <p className="text-[13px] text-slate-700 mt-1">
            Add or remove developer accounts, adjust app slot quotas, and set live K3s compute caps dynamically.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={syncDefaultsPanel}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-[13px] font-medium transition-all duration-150 ${
              showDefaults
                ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B] shadow-[0_2px_6px_-1px_rgba(224,64,192,0.2)]'
                : 'idli-btn-subtle'
            }`}
          >
            <Settings2 className="w-4 h-4" />
            <span>Global Defaults ({defMaxApps})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAddForm((prev) => ({ ...prev, max_apps: String(defMaxApps) }));
              setAddOpen(true);
            }}
            className="idli-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px]"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add User</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          role={banner.type === 'ok' ? 'status' : 'alert'}
          aria-live={banner.type === 'ok' ? 'polite' : 'assertive'}
          className={`idli-fade-up p-3.5 rounded-xl border shadow-xs flex items-center justify-between gap-3 text-[13px] ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          <span className="inline-flex items-center gap-2 font-medium">
            {banner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{banner.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded hover:bg-black/5 transition-colors"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Global Default Quotas Editor */}
      {showDefaults && (
        <form
          onSubmit={handleSaveDefaults}
          className="idli-fade-up idli-card border-[#F3CBE7] bg-gradient-to-br from-[#FDF4FB]/70 to-white p-5 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-semibold text-slate-900 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-[#E040C0]" />
                <span>Global Default Workspace Limits</span>
              </h2>
              <p className="text-[12px] text-slate-600 mt-0.5">
                Inherited dynamically by all accounts without a custom quota override. Set compute caps to 0 for automatic plan sizing.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Max Apps
              </span>
              <input
                type="number"
                min={0}
                max={100}
                value={defForm.max_apps}
                onChange={(e) => setDefForm((f) => ({ ...f, max_apps: e.target.value }))}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white text-[13px] focus:outline-none focus:border-[#E040C0]"
                required
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                CPU Cap (m)
              </span>
              <input
                type="number"
                min={0}
                max={64000}
                value={defForm.max_cpu_m}
                onChange={(e) => setDefForm((f) => ({ ...f, max_cpu_m: e.target.value }))}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white text-[13px] focus:outline-none focus:border-[#E040C0]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                RAM Cap (MiB)
              </span>
              <input
                type="number"
                min={0}
                max={262144}
                value={defForm.max_mem_mi}
                onChange={(e) => setDefForm((f) => ({ ...f, max_mem_mi: e.target.value }))}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white text-[13px] focus:outline-none focus:border-[#E040C0]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Storage (GiB)
              </span>
              <input
                type="number"
                min={0}
                max={500}
                value={defForm.max_storage_gi}
                onChange={(e) => setDefForm((f) => ({ ...f, max_storage_gi: e.target.value }))}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white text-[13px] focus:outline-none focus:border-[#E040C0]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Max Replicas
              </span>
              <input
                type="number"
                min={0}
                max={20}
                value={defForm.max_replicas}
                onChange={(e) => setDefForm((f) => ({ ...f, max_replicas: e.target.value }))}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white text-[13px] focus:outline-none focus:border-[#E040C0]"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowDefaults(false)}
              className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 text-[12.5px] font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyKey === 'defaults'}
              className="px-4 py-1.5 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[12.5px] font-medium disabled:opacity-50"
            >
              {busyKey === 'defaults' ? 'Saving...' : 'Save Global Defaults'}
            </button>
          </div>
        </form>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="idli-card idli-card-hover p-4">
          <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-500">
            Total Accounts
          </div>
          <div className="text-[25px] font-semibold text-slate-900 mt-1 tabular-nums">
            {summary.total}
          </div>
          <div className="text-[11.5px] text-slate-600 mt-1">
            {summary.enabledCount} active · {summary.total - summary.enabledCount} disabled
          </div>
        </div>

        <div className="idli-card idli-card-hover p-4">
          <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-500">
            Custom Quotas
          </div>
          <div className="text-[25px] font-semibold text-slate-900 mt-1 tabular-nums">
            {summary.customCount}
          </div>
          <div className="text-[11.5px] text-slate-600 mt-1">
            Default cap: {defMaxApps} app slots/user
          </div>
        </div>

        <div className="idli-card idli-card-hover p-4">
          <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-500">
            Fleet Slot Usage
          </div>
          <div className="text-[25px] font-semibold text-slate-900 mt-1 tabular-nums">
            {summary.usedSlots} / {summary.totalSlots}
          </div>
          <div className="text-[11.5px] text-slate-600 mt-1">
            {Math.max(0, summary.totalSlots - summary.usedSlots)} total slots available
          </div>
        </div>

        <div className="idli-card idli-card-hover p-4">
          <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-500">
            Deploy Success Rate
          </div>
          <div className="text-[25px] font-semibold text-emerald-700 mt-1 tabular-nums">
            {summary.successPct}%
          </div>
          <div className="text-[11.5px] text-slate-600 mt-1">
            Across all managed tenant namespaces
          </div>
        </div>
      </div>

      {/* Search & Filter Row */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <label htmlFor="users-search-input" className="sr-only">
            Search users, email, or tenant ID
          </label>
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            id="users-search-input"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, or tenant ID..."
            className="w-full pl-9 pr-8 py-2 rounded-xl border border-[#E4E7EC] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#E040C0] focus:ring-2 focus:ring-[#E040C0]/15 transition-all"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear user search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-slate-500 hover:text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: 'All Users' },
            { id: 'admin', label: 'Admins' },
            { id: 'user', label: 'Standard Users' },
            { id: 'custom', label: 'Custom Quota' },
            { id: 'disabled', label: 'Disabled' },
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              aria-pressed={filter === pill.id}
              onClick={() => setFilter(pill.id)}
              className={`px-3 py-1.5 rounded-xl text-[12.5px] font-medium border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] ${
                filter === pill.id
                  ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B] shadow-[0_2px_6px_-1px_rgba(224,64,192,0.2)]'
                  : 'bg-white border-[#E4E7EC] text-slate-600 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Users & Quotas Table & Mobile Cards */}
      <div className="idli-card overflow-hidden">
        {/* Mobile & Small Tablet Stacked Cards */}
        <div className="md:hidden divide-y divide-[#F1F3F5]">
          {filteredUsers.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-slate-500 space-y-2.5">
              <div>No users match the current filter.</div>
              {(search || filter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                  }}
                  className="inline-flex items-center px-3 py-1.5 rounded-lg border border-[#EAECEF] bg-white text-[12px] font-medium text-[#C0269B] hover:bg-[#FDF4FB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            usersPagination.pageItems.map((u) => {
              const maxApps = Number(u.maxApps ?? defMaxApps);
              const activeApps = Number(u.activeApps || 0);
              const quotaLeft = u.quotaLeft ?? Math.max(0, maxApps - activeApps);
              const pct = maxApps > 0 ? Math.min(100, Math.round((activeApps / maxApps) * 100)) : 100;
              const protectedUser = isProtectedUser(u);
              const stepBusy = busyKey === `step:${u.user}`;
              const toggleBusy = busyKey === `toggle:${u.user}`;

              return (
                <div key={u.user} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      {u.userImage ? (
                        <img
                          src={u.userImage}
                          alt={u.fullName || u.email}
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                            const sib = e.currentTarget.nextElementSibling;
                            if (sib) sib.style.display = 'flex';
                          }}
                          className="w-9 h-9 rounded-xl object-cover border border-[#EBC1E0] shrink-0 bg-white shadow-2xs"
                        />
                      ) : null}
                      <div
                        style={u.userImage ? { display: 'none' } : undefined}
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                          u.role === 'admin'
                            ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                            : 'bg-slate-100 border-slate-200/80 text-slate-600'
                        }`}
                      >
                        {u.role === 'admin' ? <Shield className="w-4 h-4" /> : <User className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-[13.5px] text-slate-900 truncate">
                            {u.fullName || u.email}
                          </span>
                          <span
                            className={`text-[10.5px] font-medium px-1.5 py-0.5 rounded border shrink-0 ${
                              u.role === 'admin'
                                ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                          >
                            {u.role === 'admin' ? 'Admin' : 'User'}
                          </span>
                          {!u.enabled && (
                            <span className="text-[10.5px] font-medium px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 shrink-0">
                              Disabled
                            </span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-slate-600 truncate mt-0.5">
                          {u.email} &middot; <span className="font-mono text-slate-500">{u.userId}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Quota stepper & meter */}
                  <div className="flex items-center gap-2.5 bg-slate-50/70 rounded-xl p-2.5 border border-[#F1F3F5]">
                    <button
                      type="button"
                      disabled={stepBusy || maxApps <= 0}
                      onClick={() => handleQuickStep(u, -1)}
                      aria-label={`Decrease app quota for ${u.fullName || u.email}`}
                      className="w-8 h-8 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-100 flex items-center justify-center text-slate-700 disabled:opacity-40 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                    >
                      <Minus aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between text-[11.5px] mb-1">
                        <span className="font-semibold text-slate-800 tabular-nums">
                          {activeApps} / {maxApps} slots ({quotaLeft} left)
                        </span>
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                            u.isCustomQuota
                              ? 'bg-[#FCE5F4] text-[#C0269B]'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {u.isCustomQuota ? 'Custom' : 'Default'}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-200/70 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            maxApps === 0 || activeApps >= maxApps ? 'bg-rose-500' : 'bg-[#E040C0]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={stepBusy || maxApps >= 100}
                      onClick={() => handleQuickStep(u, 1)}
                      aria-label={`Increase app quota for ${u.fullName || u.email}`}
                      className="w-8 h-8 rounded-lg border border-[#E5E7EB] bg-white hover:bg-emerald-50 flex items-center justify-center text-slate-700 disabled:opacity-40 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                    >
                      <Plus aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Compute & activity summary */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <div className="flex flex-wrap gap-1">
                      <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF] font-mono">
                        CPU: {u.maxCpuM > 0 ? `${u.maxCpuM}m` : 'Auto'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF] font-mono">
                        RAM: {u.maxMemMi > 0 ? `${u.maxMemMi}Mi` : 'Auto'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF] font-mono">
                        Disk: {u.maxStorageGi > 0 ? `${u.maxStorageGi}Gi` : 'Auto'}
                      </span>
                    </div>
                    <span className="text-slate-600">
                      {u.deployedApps || 0} live ({u.totalDeploys || 0} deploys)
                    </span>
                  </div>

                  {/* Mobile Actions */}
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openEditQuota(u)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#F3CBE7] bg-[#FDF4FB] hover:bg-[#FCE5F4] text-[#C0269B] text-[12px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                    >
                      <Sliders aria-hidden="true" className="w-3.5 h-3.5" />
                      <span>Quota</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditUser(u)}
                      aria-label={`Edit user ${u.fullName || u.email}`}
                      className="idli-btn-subtle px-2.5 py-1.5 rounded-lg text-slate-700 inline-flex items-center gap-1 text-[12px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                    >
                      <Pencil aria-hidden="true" className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    {!protectedUser && (
                      <>
                        <button
                          type="button"
                          disabled={toggleBusy}
                          onClick={() => handleToggleEnabled(u)}
                          aria-label={
                            u.enabled
                              ? `Disable user ${u.fullName || u.email}`
                              : `Enable user ${u.fullName || u.email}`
                          }
                          className={`p-1.5 rounded-lg border shadow-xs transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B] ${
                            u.enabled
                              ? 'border-[#E5E7EB] bg-white hover:bg-amber-50 text-slate-600 hover:text-amber-700'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {u.enabled ? (
                            <UserX aria-hidden="true" className="w-4 h-4" />
                          ) : (
                            <UserCheck aria-hidden="true" className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteTarget(u);
                            setDeleteTeardown(true);
                          }}
                          aria-label={`Remove user ${u.fullName || u.email}`}
                          className="p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                        >
                          <Trash2 aria-hidden="true" className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50/90 border-b border-[#EAECEF] text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">User / Tenant</th>
                <th className="px-4 py-3 font-medium">App Quota (Add / Remove)</th>
                <th className="px-4 py-3 font-medium">Compute Limits</th>
                <th className="px-4 py-3 font-medium">Activity</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5]">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    <div>No users match the current filter.</div>
                    {(search || filter !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setFilter('all');
                        }}
                        className="mt-2.5 inline-flex items-center px-3 py-1.5 rounded-lg border border-[#EAECEF] bg-white text-[12px] font-medium text-[#C0269B] hover:bg-[#FDF4FB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C0269B]"
                      >
                        Clear filters
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                usersPagination.pageItems.map((u) => {
                  const maxApps = Number(u.maxApps ?? defMaxApps);
                  const activeApps = Number(u.activeApps || 0);
                  const quotaLeft = u.quotaLeft ?? Math.max(0, maxApps - activeApps);
                  const pct = maxApps > 0 ? Math.min(100, Math.round((activeApps / maxApps) * 100)) : 100;
                  const protectedUser = isProtectedUser(u);
                  const stepBusy = busyKey === `step:${u.user}`;
                  const toggleBusy = busyKey === `toggle:${u.user}`;

                  return (
                    <tr key={u.user} className="hover:bg-[#FDF4FB]/40 transition-colors">
                      {/* User Info */}
                      <td className="px-4 py-3 align-middle">
                        <div className="flex items-center gap-3 min-w-0">
                          {u.userImage ? (
                            <img
                              src={u.userImage}
                              alt={u.fullName || u.email}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                                const sib = e.currentTarget.nextElementSibling;
                                if (sib) sib.style.display = 'flex';
                              }}
                              className="w-9 h-9 rounded-xl object-cover border border-[#EBC1E0] shrink-0 bg-white shadow-2xs"
                            />
                          ) : null}
                          <div
                            style={u.userImage ? { display: 'none' } : undefined}
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                              u.role === 'admin'
                                ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                                : 'bg-slate-100 border-slate-200/80 text-slate-600'
                            }`}
                          >
                            {u.role === 'admin' ? (
                              <Shield className="w-4 h-4" />
                            ) : (
                              <User className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-slate-900 truncate max-w-[180px]">
                                {u.fullName || u.email}
                              </span>
                              <span
                                className={`text-[10.5px] font-medium px-1.5 py-0.5 rounded border shrink-0 ${
                                  u.role === 'admin'
                                    ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                                    : 'bg-slate-50 border-slate-200 text-slate-600'
                                }`}
                              >
                                {u.role === 'admin' ? 'Admin' : 'User'}
                              </span>
                              {!u.enabled && (
                                <span className="text-[10.5px] font-medium px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 shrink-0">
                                  Disabled
                                </span>
                              )}
                            </div>
                            <div className="text-[11.5px] text-slate-600 truncate max-w-[250px] mt-0.5">
                              {u.email} &middot; <span className="font-mono text-slate-500">{u.userId}</span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* App Quota Controls */}
                      <td className="px-4 py-3 align-middle min-w-[230px]">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={stepBusy || maxApps <= 0}
                            onClick={() => handleQuickStep(u, -1)}
                            title="Remove 1 app quota slot"
                            aria-label={`Decrease app quota for ${u.fullName || u.email}`}
                            className="w-7 h-7 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-100 hover:border-slate-300 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/40 flex items-center justify-center text-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors shrink-0"
                          >
                            <Minus aria-hidden="true" className="w-3.5 h-3.5" />
                          </button>

                          <div className="flex-1 min-w-[115px]">
                            <div className="flex items-center justify-between text-[11.5px] mb-1">
                              <span className="font-semibold text-slate-800 tabular-nums">
                                {activeApps} / {maxApps} slots
                              </span>
                              <span
                                className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                  u.isCustomQuota
                                    ? 'bg-[#FCE5F4] text-[#C0269B]'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {u.isCustomQuota ? 'Custom' : 'Default'}
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  maxApps === 0 || activeApps >= maxApps ? 'bg-rose-500' : 'bg-[#E040C0]'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="text-[10.5px] text-slate-500 mt-0.5">
                              {quotaLeft} remaining
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={stepBusy || maxApps >= 100}
                            onClick={() => handleQuickStep(u, 1)}
                            title="Add 1 app quota slot"
                            aria-label={`Increase app quota for ${u.fullName || u.email}`}
                            className="w-7 h-7 rounded-lg border border-[#E5E7EB] bg-white hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/40 flex items-center justify-center text-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors shrink-0"
                          >
                            <Plus aria-hidden="true" className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>

                      {/* Compute Limits */}
                      <td className="px-4 py-3 align-middle min-w-[190px]">
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF] text-slate-700 font-mono whitespace-nowrap">
                            CPU: {u.maxCpuM > 0 ? `${u.maxCpuM}m` : 'Auto'}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF] text-slate-700 font-mono whitespace-nowrap">
                            RAM: {u.maxMemMi > 0 ? `${u.maxMemMi}Mi` : 'Auto'}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF] text-slate-700 font-mono whitespace-nowrap">
                            Disk: {u.maxStorageGi > 0 ? `${u.maxStorageGi}Gi` : 'Auto'}
                          </span>
                          {u.maxReplicas > 0 && (
                            <span className="px-2 py-0.5 rounded bg-slate-50 border border-[#EAECEF] text-slate-700 font-mono whitespace-nowrap">
                              MaxRep: {u.maxReplicas}
                            </span>
                          )}
                        </div>
                        {(u.cpuUsedM > 0 || u.memUsedMi > 0) && (
                          <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1 whitespace-nowrap">
                            <Cpu aria-hidden="true" className="w-3 h-3" />
                            <span>
                              Live: {u.memUsedMi || 0} MiB &middot; {u.cpuUsedM || 0}m
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Activity */}
                      <td className="px-4 py-3 align-middle min-w-[130px] whitespace-nowrap">
                        <div className="text-slate-800 font-medium">
                          {u.deployedApps || 0} live{' '}
                          <span className="text-slate-500 font-normal">
                            ({u.totalDeploys || 0} deploys)
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {(u.totalDeploys || 0) > 0 ? `${u.successRatePct ?? 100}% success` : 'No deploys yet'}
                          {u.activeSessions > 0 ? ` · ${u.activeSessions} session${u.activeSessions === 1 ? '' : 's'}` : ''}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 align-middle min-w-[180px] whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditQuota(u)}
                            aria-label={`Configure quota for ${u.fullName || u.email}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#F3CBE7] bg-[#FDF4FB] hover:bg-[#FCE5F4] text-[#C0269B] text-[11.5px] font-medium shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
                          >
                            <Sliders aria-hidden="true" className="w-3.5 h-3.5" />
                            <span>Quota</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditUser(u)}
                            title="Edit user role, name, or password"
                            aria-label={`Edit user ${u.fullName || u.email}`}
                            className="idli-btn-subtle p-1.5 rounded-lg text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
                          >
                            <Pencil aria-hidden="true" className="w-3.5 h-3.5" />
                          </button>

                          {!protectedUser && (
                            <>
                              <button
                                type="button"
                                disabled={toggleBusy}
                                onClick={() => handleToggleEnabled(u)}
                                title={u.enabled ? 'Disable user account' : 'Enable user account'}
                                aria-label={
                                  u.enabled
                                    ? `Disable user ${u.fullName || u.email}`
                                    : `Enable user ${u.fullName || u.email}`
                                }
                                className={`p-1.5 rounded-lg border shadow-xs transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45 ${
                                  u.enabled
                                    ? 'border-[#E5E7EB] bg-white hover:bg-amber-50 hover:border-amber-200 text-slate-600 hover:text-amber-700'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                }`}
                              >
                                {u.enabled ? (
                                  <UserX aria-hidden="true" className="w-3.5 h-3.5" />
                                ) : (
                                  <UserCheck aria-hidden="true" className="w-3.5 h-3.5" />
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteTarget(u);
                                  setDeleteTeardown(true);
                                }}
                                title="Remove user"
                                aria-label={`Remove user ${u.fullName || u.email}`}
                                className="p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                              >
                                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={usersPagination.page}
          totalPages={usersPagination.totalPages}
          totalItems={usersPagination.totalItems}
          pageSize={usersPagination.pageSize}
          onPageChange={usersPagination.setPage}
        />
      </div>

      {/* Add User Modal */}
      {addOpen && (
        <ModalShell
          title="Add User & Allocate Quota"
          subtitle="Provisions a Frappe account, Teleport M2M developer identity, and initial workspace quota."
          onClose={() => setAddOpen(false)}
        >
          <form onSubmit={handleAddUser} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[12px] font-medium text-slate-700">Full Name</span>
                <input
                  type="text"
                  value={addForm.full_name}
                  onChange={(e) => setAddForm((f) => ({ ...f, full_name: e.target.value }))}
                  placeholder="Jane Doe"
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] text-[13px] focus:outline-none focus:border-[#E040C0]"
                />
              </label>

              <label className="block">
                <span className="text-[12px] font-medium text-slate-700">Email Address *</span>
                <input
                  type="email"
                  required
                  value={addForm.email}
                  onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="dev@company.com"
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] text-[13px] focus:outline-none focus:border-[#E040C0]"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[12px] font-medium text-slate-700">Password (min 6 chars) *</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={addForm.password}
                  onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="••••••••"
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] text-[13px] focus:outline-none focus:border-[#E040C0]"
                />
              </label>

              <label className="block">
                <span className="text-[12px] font-medium text-slate-700">Role</span>
                <select
                  value={addForm.role}
                  onChange={(e) => setAddForm((f) => ({ ...f, role: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white text-[13px] focus:outline-none focus:border-[#E040C0]"
                >
                  <option value="user">Standard User (Isolated Workspace)</option>
                  <option value="admin">Cluster Admin (System Manager)</option>
                </select>
              </label>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-[#EAECEF] space-y-3">
              <div className="text-[12px] font-semibold text-slate-800">Workspace Quotas</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <label className="block">
                  <span className="text-[11px] text-slate-500">Max App Slots</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={addForm.max_apps}
                    onChange={(e) => setAddForm((f) => ({ ...f, max_apps: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">CPU Cap (m, 0=Auto)</span>
                  <input
                    type="number"
                    min={0}
                    max={64000}
                    placeholder="Auto"
                    value={addForm.max_cpu_m}
                    onChange={(e) => setAddForm((f) => ({ ...f, max_cpu_m: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">RAM Cap (MiB, 0=Auto)</span>
                  <input
                    type="number"
                    min={0}
                    max={262144}
                    placeholder="Auto"
                    value={addForm.max_mem_mi}
                    onChange={(e) => setAddForm((f) => ({ ...f, max_mem_mi: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">Disk (GiB, 0=Auto)</span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    placeholder="Auto"
                    value={addForm.max_storage_gi}
                    onChange={(e) => setAddForm((f) => ({ ...f, max_storage_gi: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">Max Replicas (0=Auto)</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    placeholder="Auto"
                    value={addForm.max_replicas}
                    onChange={(e) => setAddForm((f) => ({ ...f, max_replicas: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
              </div>
              <input
                type="text"
                value={addForm.notes}
                onChange={(e) => setAddForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Optional admin notes (e.g. Demo tier, Intern)"
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[12.5px]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 text-[13px] font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === 'add-user'}
                className="px-4 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium disabled:opacity-50"
              >
                {busyKey === 'add-user' ? 'Provisioning...' : 'Create User'}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Edit User Modal */}
      {editUserTarget && (
        <ModalShell
          title={`Manage User · ${editUserTarget.email}`}
          subtitle="Update profile details, admin permissions, active status, or reset password."
          onClose={() => setEditUserTarget(null)}
        >
          <form onSubmit={handleSaveEditUser} className="space-y-4">
            <label className="block">
              <span className="text-[12px] font-medium text-slate-700">Full Name</span>
              <input
                type="text"
                value={editUserForm.full_name}
                onChange={(e) => setEditUserForm((f) => ({ ...f, full_name: e.target.value }))}
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] text-[13px] focus:outline-none focus:border-[#E040C0]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[12px] font-medium text-slate-700">Role</span>
                <select
                  value={editUserForm.role}
                  disabled={isProtectedUser(editUserTarget)}
                  onChange={(e) => setEditUserForm((f) => ({ ...f, role: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white text-[13px] disabled:bg-slate-50"
                >
                  <option value="user">Standard User</option>
                  <option value="admin">Cluster Admin</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[12px] font-medium text-slate-700">Account Status</span>
                <select
                  value={editUserForm.enabled ? '1' : '0'}
                  disabled={isProtectedUser(editUserTarget)}
                  onChange={(e) => setEditUserForm((f) => ({ ...f, enabled: e.target.value === '1' }))}
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white text-[13px] disabled:bg-slate-50"
                >
                  <option value="1">Active (Allowed to deploy)</option>
                  <option value="0">Disabled (Sessions revoked)</option>
                </select>
              </label>
            </div>

            <label className="block">
              <span className="text-[12px] font-medium text-slate-700">
                New Password (leave blank to keep existing)
              </span>
              <input
                type="password"
                minLength={6}
                value={editUserForm.password}
                onChange={(e) => setEditUserForm((f) => ({ ...f, password: e.target.value }))}
                placeholder="Optional new password"
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E5E7EB] text-[13px] focus:outline-none focus:border-[#E040C0]"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditUserTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 text-[13px] font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === 'edit-user'}
                className="px-4 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium disabled:opacity-50"
              >
                {busyKey === 'edit-user' ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Edit Quota Modal */}
      {quotaTarget && (
        <ModalShell
          title={`Edit Quotas · ${quotaTarget.fullName || quotaTarget.email}`}
          subtitle={`${quotaTarget.email} · Currently using ${quotaTarget.activeApps || 0} active app slot(s).`}
          onClose={() => setQuotaTarget(null)}
        >
          <form onSubmit={handleSaveQuota} className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[12px] font-medium text-slate-700">Max App Slots (0–100)</span>
                <div className="flex items-center gap-1.5">
                  {[0, 2, 5, 10, 20].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQuotaForm((f) => ({ ...f, max_apps: preset }))}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                        Number(quotaForm.max_apps) === preset
                          ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {preset === 0 ? '0 (Pause)' : preset}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                min={0}
                max={100}
                required
                value={quotaForm.max_apps}
                onChange={(e) => setQuotaForm((f) => ({ ...f, max_apps: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-[#E5E7EB] text-[14px] font-semibold focus:outline-none focus:border-[#E040C0]"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-[#EAECEF] space-y-3">
              <div className="text-[12px] font-semibold text-slate-800">
                Per-Namespace Compute Caps (0 = Dynamic Plan Default)
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] text-slate-500">CPU Limit (millicores)</span>
                  <input
                    type="number"
                    min={0}
                    max={64000}
                    value={quotaForm.max_cpu_m}
                    onChange={(e) => setQuotaForm((f) => ({ ...f, max_cpu_m: e.target.value }))}
                    className="mt-1 w-full px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">Memory Limit (MiB)</span>
                  <input
                    type="number"
                    min={0}
                    max={262144}
                    value={quotaForm.max_mem_mi}
                    onChange={(e) => setQuotaForm((f) => ({ ...f, max_mem_mi: e.target.value }))}
                    className="mt-1 w-full px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">PVC Storage Cap (GiB)</span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={quotaForm.max_storage_gi}
                    onChange={(e) => setQuotaForm((f) => ({ ...f, max_storage_gi: e.target.value }))}
                    className="mt-1 w-full px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">Max Replicas per App</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={quotaForm.max_replicas}
                    onChange={(e) => setQuotaForm((f) => ({ ...f, max_replicas: e.target.value }))}
                    className="mt-1 w-full px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[13px]"
                  />
                </label>
              </div>
              <label className="block">
                <span className="text-[11px] text-slate-500">Quota Notes</span>
                <input
                  type="text"
                  value={quotaForm.notes}
                  onChange={(e) => setQuotaForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Reason for custom allocation..."
                  className="mt-1 w-full px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-[12.5px]"
                />
              </label>
              <label className="flex items-center gap-2 text-[12px] text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={quotaForm.sync_k8s}
                  onChange={(e) => setQuotaForm((f) => ({ ...f, sync_k8s: e.target.checked }))}
                  className="accent-[#E040C0]"
                />
                <span>Patch existing K3s ResourceQuotas in active namespaces right away</span>
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              {quotaTarget.isCustomQuota ? (
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={handleResetQuota}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-[12.5px] font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset to Default</span>
                </button>
              ) : (
                <span className="text-[11.5px] text-slate-400">Using global default ({defMaxApps} slots)</span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuotaTarget(null)}
                  className="px-4 py-2 rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 text-[13px] font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(busyKey)}
                  className="px-4 py-2 rounded-lg bg-[#E040C0] hover:bg-[#C932AC] text-white text-[13px] font-medium disabled:opacity-50"
                >
                  {busyKey === 'save-quota' ? 'Saving...' : 'Save Quota'}
                </button>
              </div>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Confirm Remove User Modal */}
      {deleteTarget && (
        <ModalShell
          title="Remove User Account"
          subtitle="This permanently deletes the user from Frappe and revokes all CLI sessions."
          onClose={() => setDeleteTarget(null)}
        >
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[12.5px] flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold">
                  Removing {deleteTarget.fullName || deleteTarget.email} ({deleteTarget.email})
                </div>
                <p className="mt-1">
                  This user currently has <strong>{deleteTarget.activeApps || 0}</strong> active app(s) across{' '}
                  <strong>{deleteTarget.namespaces?.length || 0}</strong> namespace(s).
                </p>
              </div>
            </div>

            <label className="flex items-center gap-2 text-[13px] text-slate-700">
              <input
                type="checkbox"
                checked={deleteTeardown}
                onChange={(e) => setDeleteTeardown(e.target.checked)}
                className="accent-rose-600"
              />
              <span>Tear down all active K3s namespaces &amp; deployments owned by this user</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 text-[13px] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyKey === 'delete-user'}
                onClick={handleConfirmDeleteUser}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[13px] font-medium disabled:opacity-50"
              >
                {busyKey === 'delete-user' ? 'Removing...' : 'Confirm Remove User'}
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
