import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Camera,
  Check,
  Layers,
  MapPin,
  Minus,
  Pencil,
  Phone,
  Plus,
  Shield,
  Sliders,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { adminUpdateUserQuota, updateMyProfile } from '../api.js';
import { Pagination, usePagination } from './Pagination.jsx';

function AvatarBadge({ userImage, fullName, email, role, sizeClass = 'w-10 h-10', iconClass = 'w-5 h-5' }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [userImage]);

  if (userImage && !imgFailed) {
    return (
      <img
        src={userImage}
        alt={fullName || email || 'Avatar'}
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-xl object-cover border border-[#EBC1E0] shadow-xs bg-white shrink-0`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} rounded-xl bg-[#FCE5F4] text-[#C0269B] border border-[#F3CBE7] shadow-xs flex items-center justify-center shrink-0`}
    >
      {role === 'admin' ? <Shield className={iconClass} /> : <User className={iconClass} />}
    </div>
  );
}

export function WorkspacesView({
  viewer,
  workspaces = [],
  namespaces = [],
  onSelectOwnWorkspace,
  onMutated,
  onOpenUsersQuotas,
  openProfileSignal = 0,
  onConsumedProfileSignal,
}) {
  const isAdmin = Boolean(viewer?.isAdmin);
  const [busyUser, setBusyUser] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [bio, setBio] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [avatarDataUri, setAvatarDataUri] = useState('');
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [profileErr, setProfileErr] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileSaved, setProfileSaved] = useState('');
  const fileInputRef = useRef(null);

  const wsCardsPagination = usePagination(workspaces, 6);
  const nsTablePagination = usePagination(namespaces, 6);

  const ownWorkspace = useMemo(() => {
    const em = (viewer?.email || '').toLowerCase();
    const usr = (viewer?.user || '').toLowerCase();
    return (
      workspaces.find(
        (w) =>
          (w.email && w.email.toLowerCase() === em) ||
          (w.user && w.user.toLowerCase() === usr),
      ) || null
    );
  }, [workspaces, viewer]);

  const openProfileEditor = () => {
    setFullName(viewer?.fullName || '');
    setPhone(viewer?.phone || '');
    setLocation(viewer?.location || '');
    setBio(viewer?.bio || '');
    setNewPassword('');
    setAvatarDataUri('');
    setRemoveAvatar(false);
    setProfileErr('');
    setProfileSaved('');
    setProfileOpen(true);
  };

  useEffect(() => {
    if (openProfileSignal > 0) {
      openProfileEditor();
      if (onConsumedProfileSignal) onConsumedProfileSignal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openProfileSignal]);

  const handleAvatarFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setProfileErr('Please select a PNG, JPG, or WebP image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setProfileErr('Profile image must be 2 MB or smaller.');
      return;
    }
    setProfileErr('');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarDataUri(reader.result);
        setRemoveAvatar(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setProfileErr('Full name cannot be empty.');
      return;
    }
    if (newPassword && newPassword.length < 6) {
      setProfileErr('New password must be at least 6 characters.');
      return;
    }
    setProfileBusy(true);
    setProfileErr('');
    setProfileSaved('');
    try {
      const payload = {
        full_name: fullName.trim(),
        phone: phone.trim(),
        location: location.trim(),
        bio: bio.trim(),
      };
      if (removeAvatar) {
        payload.remove_avatar = 1;
      } else if (avatarDataUri) {
        payload.avatar_base64 = avatarDataUri;
      }
      if (newPassword) {
        payload.new_password = newPassword;
      }
      await updateMyProfile(payload);
      if (onMutated) await onMutated();
      setProfileSaved('Profile updated cleanly.');
      setTimeout(() => {
        setProfileOpen(false);
      }, 350);
    } catch (err) {
      setProfileErr(err.message || 'Failed to update profile.');
    } finally {
      setProfileBusy(false);
    }
  };

  const adjustQuota = async (ws, delta) => {
    const current = Number(ws.maxApps ?? 5);
    const next = Math.max(0, Math.min(100, current + delta));
    if (next === current) return;
    setBusyUser(ws.user);
    setErrMsg('');
    try {
      await adminUpdateUserQuota({ user_email: ws.user, max_apps: next, sync_k8s: 0 });
      if (onMutated) await onMutated();
    } catch (err) {
      setErrMsg(err.message || 'Failed to update workspace quota');
    } finally {
      setBusyUser('');
    }
  };

  const viewerImage = viewer?.userImage || ownWorkspace?.userImage || '';
  const previewImage = removeAvatar ? '' : avatarDataUri || viewerImage;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-wider uppercase text-slate-600">
            {isAdmin ? 'Cluster Fleet · Tenant Isolation' : 'Workspace Boundary'}
          </div>
          <h1 className="text-[23px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
            {isAdmin ? 'Workspaces' : 'My Workspace'}
          </h1>
          <p className="text-[13px] text-slate-600 mt-1">
            {isAdmin
              ? 'Manage your workspace profile and inspect isolated developer workspaces, resource footprints, and quotas.'
              : 'Your personal profile, workspace namespace boundary, and deployment quota tracking.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={openProfileEditor}
            className="idli-btn-subtle inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium text-slate-700"
          >
            <Pencil className="w-3.5 h-3.5 text-[#C0269B]" />
            <span>Edit Profile</span>
          </button>

          {isAdmin && onOpenUsersQuotas && (
            <button
              type="button"
              onClick={onOpenUsersQuotas}
              className="idli-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px]"
            >
              <Sliders className="w-4 h-4" />
              <span>Manage Users &amp; Quotas</span>
            </button>
          )}
        </div>
      </div>

      {/* Own Profile & Workspace Identity Card */}
      <div className="idli-card p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-white via-white to-[#FDF6FB]">
        <div className="flex items-start sm:items-center gap-4 min-w-0">
          <div className="relative shrink-0">
            <AvatarBadge
              userImage={viewerImage}
              fullName={viewer?.fullName}
              email={viewer?.email}
              role={viewer?.role}
              sizeClass="w-16 h-16"
              iconClass="w-7 h-7"
            />
            <button
              type="button"
              onClick={openProfileEditor}
              title="Change profile photo"
              className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-white border border-[#E5E7EB] shadow-sm flex items-center justify-center text-slate-600 hover:text-[#C0269B] hover:border-[#F3CBE7] transition-colors"
            >
              <Camera className="w-3 h-3" />
            </button>
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[16px] font-semibold text-slate-900 truncate">
                {viewer?.fullName || viewer?.email || 'Workspace User'}
              </h2>
              <span
                className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-md border ${
                  isAdmin
                    ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                    : 'bg-slate-100 border-slate-200 text-slate-700'
                }`}
              >
                {isAdmin ? 'Cluster Admin' : 'Developer'}
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200/80 text-slate-600">
                {ownWorkspace?.namespace || `saas-${viewer?.userId || 'personal'}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-500">
              <span>{viewer?.email}</span>
              {viewer?.phone && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3 h-3 text-slate-400" />
                  {viewer.phone}
                </span>
              )}
              {viewer?.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-slate-400" />
                  {viewer.location}
                </span>
              )}
            </div>

            {viewer?.bio ? (
              <p className="text-[12.5px] text-slate-600 max-w-2xl line-clamp-2">{viewer.bio}</p>
            ) : (
              <p className="text-[12px] text-slate-400">
                Add a profile photo, bio, contact info, or update your password from Edit Profile.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {ownWorkspace && (
            <div className="px-3.5 py-2 rounded-xl bg-slate-50/90 border border-[#ECEEF3] text-right">
              <div className="text-[10.5px] uppercase tracking-wider font-semibold text-slate-400">
                Own Quota
              </div>
              <div className="text-[13px] font-semibold text-slate-900 tabular-nums mt-0.5">
                {ownWorkspace.activeApps ?? 0} / {ownWorkspace.maxApps ?? 5} apps
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={openProfileEditor}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FDF4FB] hover:bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] text-[12.5px] font-medium transition-colors"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Update Details</span>
          </button>
        </div>
      </div>

      {errMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12.5px] shadow-xs">
          {errMsg}
        </div>
      )}

      {/* Workspace Cards (Paginated) */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {wsCardsPagination.pageItems.map((ws) => {
            const maxApps = Number(ws.maxApps ?? 5);
            const activeApps = Number(ws.activeApps || 0);
            const quotaLeft = ws.quotaLeft ?? Math.max(0, maxApps - activeApps);
            const pct = maxApps > 0 ? Math.min(100, Math.round((activeApps / maxApps) * 100)) : 100;
            const stepping = busyUser === ws.user;
            const isOwnCard =
              (ws.email || '').toLowerCase() === (viewer?.email || '').toLowerCase();

            return (
              <div
                key={ws.email}
                className={`idli-card idli-card-hover p-5 flex flex-col justify-between ${
                  isOwnCard ? 'ring-1 ring-[#F3CBE7]' : ''
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarBadge
                        userImage={ws.userImage}
                        fullName={ws.fullName}
                        email={ws.email}
                        role={ws.role}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-[15px] font-semibold text-slate-900 truncate">
                            {ws.fullName || ws.email}
                          </h3>
                          {isOwnCard && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FCE5F4] text-[#C0269B] shrink-0">
                              You
                            </span>
                          )}
                        </div>
                        <p className="text-[12px] text-slate-500 truncate">{ws.email}</p>
                      </div>
                    </div>
                    <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200/70 shrink-0">
                      {ws.userId}
                    </span>
                  </div>

                  {/* Quota Meter */}
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-[12px] text-slate-600 mb-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <span>Quota Left</span>
                        {ws.isCustomQuota && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#FCE5F4] text-[#C0269B]">
                            Custom
                          </span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={stepping || maxApps <= 0}
                            onClick={() => adjustQuota(ws, -1)}
                            title="Decrease max app slots"
                            className="w-5 h-5 rounded border border-slate-200 bg-white hover:bg-slate-100 hover:border-slate-300 hover:text-slate-900 flex items-center justify-center disabled:opacity-40 transition-colors"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                        )}
                        <span className="tabular-nums">
                          {quotaLeft} / {maxApps} slots
                        </span>
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={stepping || maxApps >= 100}
                            onClick={() => adjustQuota(ws, 1)}
                            title="Increase max app slots"
                            className="w-5 h-5 rounded border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-600 flex items-center justify-center disabled:opacity-40 transition-colors"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          maxApps === 0 || activeApps >= maxApps ? 'bg-rose-500' : 'bg-[#E040C0]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Live Compute & Deploy Stats */}
                  <div className="mt-4 grid grid-cols-2 gap-2.5 text-[11.5px]">
                    <div className="px-3 py-2 rounded-xl bg-slate-50/90 border border-[#ECEEF3]">
                      <div className="text-slate-400">Deploy Success</div>
                      <div className="font-semibold text-slate-800 mt-0.5 tabular-nums">
                        {(ws.totalDeploys || 0) > 0
                          ? `${ws.successRatePct ?? 100}% (${ws.totalDeploys})`
                          : '— (0 deploys)'}
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-xl bg-slate-50/90 border border-[#ECEEF3]">
                      <div className="text-slate-400">
                        {isAdmin ? 'Live Memory / CPU' : 'Active Apps'}
                      </div>
                      <div className="font-semibold text-slate-800 mt-0.5 truncate tabular-nums">
                        {isAdmin
                          ? `${ws.memUsedMi || 0} Mi · ${ws.cpuUsedM || 0}m`
                          : `${activeApps} deployed`}
                      </div>
                    </div>
                  </div>

                  {/* Namespaces */}
                  <div className="mt-4 space-y-1.5">
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                      Allocated Namespaces ({ws.namespaces?.length || 0})
                    </div>
                    {ws.namespaces && ws.namespaces.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {ws.namespaces.slice(0, 4).map((ns) => (
                          <span
                            key={ns}
                            className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-50 border border-[#EAECEF] text-slate-700"
                          >
                            {ns}
                          </span>
                        ))}
                        {ws.namespaces.length > 4 && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-500">
                            +{ws.namespaces.length - 4} more
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[12px] text-slate-400">No namespaces provisioned yet</span>
                    )}
                  </div>
                </div>

                <div className="pt-4 mt-4 border-t border-[#F1F3F5] flex items-center justify-between gap-2">
                  <span className="text-[12px] text-slate-500">
                    {isAdmin
                      ? `${ws.runningReplicas || 0} pods running${ws.storageGi ? ` · ${ws.storageGi} GiB` : ''}`
                      : `${quotaLeft} slot${quotaLeft === 1 ? '' : 's'} remaining`}
                  </span>
                  {isAdmin ? (
                    <span className="text-[11.5px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                      {activeApps} active app{activeApps === 1 ? '' : 's'}
                    </span>
                  ) : (
                    onSelectOwnWorkspace && (
                      <button
                        type="button"
                        onClick={onSelectOwnWorkspace}
                        className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#E040C0] hover:text-[#C932AC] transition-colors"
                      >
                        <span>View My Apps</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {workspaces.length > 6 && (
          <Pagination
            variant="standalone"
            page={wsCardsPagination.page}
            totalPages={wsCardsPagination.totalPages}
            totalItems={wsCardsPagination.totalItems}
            pageSize={wsCardsPagination.pageSize}
            onPageChange={wsCardsPagination.setPage}
          />
        )}
      </div>

      {/* Namespace Directory Table with Pagination */}
      <div className="idli-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#F1F3F5] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#E040C0]" />
            <h2 className="text-[14px] font-semibold text-slate-900">
              Workspace Namespaces ({namespaces.length})
            </h2>
          </div>
          <span className="text-[11.5px] text-slate-400">Teleport RBAC Isolated</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50/90 border-b border-[#EAECEF] text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Namespace</th>
                <th className="px-4 py-2.5 font-medium">Owner</th>
                <th className="px-4 py-2.5 font-medium">Cluster</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F5]">
              {namespaces.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No namespaces registered in this scope.
                  </td>
                </tr>
              ) : (
                nsTablePagination.pageItems.map((ns) => (
                  <tr key={ns.name} className="hover:bg-[#FDF4FB]/35 transition-colors">
                    <td className="px-4 py-2.5 font-mono text-slate-800">{ns.namespace_name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{ns.owner_user}</td>
                    <td className="px-4 py-2.5 text-slate-500">{ns.cluster || 'idlistack-k3s'}</td>
                    <td className="px-4 py-2.5 font-mono text-[11.5px] text-slate-500">
                      {ns.teleport_role || 'm2m-tenant'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200/70 text-emerald-700 text-[11px] font-medium">
                        {ns.status || 'Active'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={nsTablePagination.page}
          totalPages={nsTablePagination.totalPages}
          totalItems={nsTablePagination.totalItems}
          pageSize={nsTablePagination.pageSize}
          onPageChange={nsTablePagination.setPage}
        />
      </div>

      {/* Edit Own Profile & Avatar Modal */}
      {profileOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-[2px] idli-backdrop-in">
          <div className="bg-white rounded-2xl border border-[#ECECEF] shadow-2xl w-full max-w-lg overflow-hidden animate-scale-in">
            <div className="px-5 py-4 border-b border-[#F1F2F6] flex items-center justify-between">
              <div>
                <h3 className="text-[16px] font-semibold text-slate-900">
                  Edit Workspace Profile
                </h3>
                <p className="text-[12px] text-slate-500 mt-0.5">
                  Update your avatar, personal details, and account password.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="p-5 space-y-4">
              {profileErr && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12px]">
                  {profileErr}
                </div>
              )}
              {profileSaved && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12px] flex items-center gap-1.5">
                  <Check className="w-4 h-4" />
                  <span>{profileSaved}</span>
                </div>
              )}

              {/* Avatar Upload Section */}
              <div className="flex items-center gap-4 p-3.5 rounded-xl bg-[#FDF9FC] border border-[#F2E2EE]">
                <AvatarBadge
                  userImage={previewImage}
                  fullName={fullName || viewer?.fullName}
                  email={viewer?.email}
                  role={viewer?.role}
                  sizeClass="w-16 h-16"
                  iconClass="w-7 h-7"
                />
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="text-[12.5px] font-semibold text-slate-800">
                    Profile Picture
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleAvatarFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#E5E7EB] hover:border-[#E040C0]/40 hover:bg-slate-50 text-[12px] font-medium text-slate-700 shadow-2xs transition-colors"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#C0269B]" />
                      <span>{previewImage ? 'Change Photo' : 'Upload Photo'}</span>
                    </button>
                    {previewImage && (
                      <button
                        type="button"
                        onClick={() => {
                          setAvatarDataUri('');
                          setRemoveAvatar(true);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-[12px] font-medium text-rose-600 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    PNG, JPG, or WebP up to 2 MB.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-medium text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your display name"
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+1 555 010 9988"
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-medium text-slate-700 mb-1">
                    Location
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="City, Country"
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-slate-700 mb-1">
                    New Password <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Leave blank to keep current"
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-slate-700 mb-1">
                  Bio / Team Notes
                </label>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Role, team, or short workspace description..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-[#F1F2F6]">
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="idli-btn-subtle px-4 py-2 rounded-xl text-[13px] font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={profileBusy}
                  className="idli-btn-primary px-4 py-2 rounded-xl text-[13px] disabled:opacity-60"
                >
                  {profileBusy ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
