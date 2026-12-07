import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Camera,
  Check,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  Phone,
  RotateCcw,
  Save,
  Shield,
  Terminal,
  Trash2,
  User,
} from 'lucide-react';
import { updateMyProfile } from '../api.js';

/**
 * Downscale uploaded PNG/JPG/WebP avatars in-browser to max 256x256
 * so large mobile photos upload reliably and load quickly across sessions.
 */
async function optimizeAvatarFile(file) {
  const MAX_DIM = 256;
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode selected image'));
      el.src = imgUrl;
    });

    const ratio = Math.min(1, MAX_DIM / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round((img.width || MAX_DIM) * ratio));
    const targetH = Math.max(1, Math.round((img.height || MAX_DIM) * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas compression unavailable');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Prefer WebP; fall back to PNG if canvas encoder yields another MIME
    let dataUri = canvas.toDataURL('image/webp', 0.88);
    if (!dataUri.startsWith('data:image/webp')) {
      dataUri = canvas.toDataURL('image/png');
    }
    return dataUri;
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

function ProfileAvatarPreview({ userImage, fullName, email, role }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [userImage]);

  if (userImage && !imgFailed) {
    return (
      <img
        src={userImage}
        alt={fullName || email || 'Profile avatar'}
        onError={() => setImgFailed(true)}
        className="w-20 h-20 rounded-2xl object-cover border border-[#EBC1E0] bg-white shadow-sm shrink-0"
      />
    );
  }

  return (
    <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[#F9DDF1] to-[#FCE9F7] border border-[#EBC1E0] text-[#B52291] shadow-sm flex items-center justify-center shrink-0">
      {role === 'admin' ? <Shield aria-hidden="true" className="w-8 h-8" /> : <User aria-hidden="true" className="w-8 h-8" />}
    </div>
  );
}

export function SettingsView({
  viewer,
  workspaces = [],
  deployments = [],
  onMutated,
  onOpenDeployments,
  onOpenCli,
  onLogout,
  onToast,
}) {
  const isAdmin = Boolean(viewer?.isAdmin);
  const fileInputRef = useRef(null);

  const [fullName, setFullName] = useState(viewer?.fullName || '');
  const [phone, setPhone] = useState(viewer?.phone || '');
  const [location, setLocation] = useState(viewer?.location || '');
  const [bio, setBio] = useState(viewer?.bio || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [avatarDataUri, setAvatarDataUri] = useState('');
  const [removeAvatar, setRemoveAvatar] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [okMsg, setOkMsg] = useState('');

  const syncFromViewer = () => {
    setFullName(viewer?.fullName || '');
    setPhone(viewer?.phone || '');
    setLocation(viewer?.location || '');
    setBio(viewer?.bio || '');
    setCurrentPassword('');
    setNewPassword('');
    setAvatarDataUri('');
    setRemoveAvatar(false);
    setErrMsg('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  useEffect(() => {
    syncFromViewer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewer?.user, viewer?.fullName, viewer?.phone, viewer?.location, viewer?.bio, viewer?.userImage]);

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

  const currentAvatar = viewer?.userImage || ownWorkspace?.userImage || '';
  const previewImage = removeAvatar ? '' : avatarDataUri || currentAvatar;

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setErrMsg('Please choose a PNG, JPG, or WebP image.');
      setOkMsg('');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrMsg('Original image must be 10 MB or smaller.');
      setOkMsg('');
      return;
    }
    setErrMsg('');
    setOkMsg('');
    try {
      const optimized = await optimizeAvatarFile(file);
      setAvatarDataUri(optimized);
      setRemoveAvatar(false);
    } catch {
      if (file.size > 2 * 1024 * 1024) {
        setErrMsg('Profile image must be 2 MB or smaller.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setAvatarDataUri(reader.result);
          setRemoveAvatar(false);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setErrMsg('Full name cannot be empty.');
      setOkMsg('');
      return;
    }
    if (newPassword) {
      if (!currentPassword) {
        setErrMsg('Please enter your current password to set a new password.');
        setOkMsg('');
        return;
      }
      if (newPassword.length < 6) {
        setErrMsg('New password must be at least 6 characters.');
        setOkMsg('');
        return;
      }
    }

    setBusy(true);
    setErrMsg('');
    setOkMsg('');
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
        payload.current_password = currentPassword;
        payload.new_password = newPassword;
      }
      await updateMyProfile(payload);
      setCurrentPassword('');
      setNewPassword('');
      setAvatarDataUri('');
      setRemoveAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (onMutated) await onMutated();
      setOkMsg('Profile settings saved.');
      onToast?.('Profile settings saved');
    } catch (err) {
      setErrMsg(err.message || 'Failed to update profile settings.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] font-bold tracking-wider uppercase text-slate-600">
          Account &middot; Personal Preferences
        </div>
        <h1 className="text-[23px] font-semibold text-[#D93AB0] tracking-tight mt-0.5">
          Settings
        </h1>
        <p className="text-[13px] text-slate-600 mt-1">
          Edit your profile photo, personal contact details, workspace bio, and account password.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Main Profile Editing Form */}
        <form onSubmit={handleSubmit} className="lg:col-span-2 idli-card p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#F1F2F6]">
            <div>
              <h2 className="text-[15.5px] font-semibold text-slate-900">
                Profile &amp; Workspace Identity
              </h2>
              <p className="text-[12px] text-slate-600 mt-0.5">
                Changes update your avatar across header menus, workspaces, and team views.
              </p>
            </div>
            <span
              className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-md border shrink-0 ${
                isAdmin
                  ? 'bg-[#FCE5F4] border-[#F3CBE7] text-[#C0269B]'
                  : 'bg-slate-100 border-slate-200 text-slate-700'
              }`}
            >
              {isAdmin ? 'Cluster Admin' : 'Developer'}
            </span>
          </div>

          {errMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12.5px]"
            >
              {errMsg}
            </div>
          )}

          {okMsg && (
            <div
              role="status"
              aria-live="polite"
              className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12.5px] flex items-center gap-2"
            >
              <Check aria-hidden="true" className="w-4 h-4 shrink-0" />
              <span>{okMsg}</span>
            </div>
          )}

          {/* Avatar Upload Box */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-xl bg-[#FDF8FC] border border-[#F2E2EE]">
            <ProfileAvatarPreview
              userImage={previewImage}
              fullName={fullName || viewer?.fullName}
              email={viewer?.email}
              role={viewer?.role}
            />
            <div className="flex-1 min-w-0 space-y-2">
              <div className="text-[13px] font-semibold text-slate-800">
                Profile Picture
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  id="settings-avatar-file"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label={previewImage ? 'Change profile photo' : 'Upload profile photo'}
                  className="idli-btn-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
                >
                  <Camera aria-hidden="true" className="w-3.5 h-3.5 text-[#C0269B]" />
                  <span>{previewImage ? 'Change Photo' : 'Upload Photo'}</span>
                </button>

                {previewImage && (
                  <button
                    type="button"
                    aria-label="Remove profile photo"
                    onClick={() => {
                      setAvatarDataUri('');
                      setRemoveAvatar(true);
                      setOkMsg('');
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-[12px] font-medium text-rose-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                  >
                    <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                PNG, JPG, or WebP &middot; Automatically optimized to crisp 256px WebP on upload.
              </p>
            </div>
          </div>

          {/* Profile Details Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="settings-full-name" className="block text-[12px] font-medium text-slate-700 mb-1.5">
                Full Name
              </label>
              <input
                id="settings-full-name"
                type="text"
                autoComplete="name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your display name"
                className="w-full px-3.5 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
              />
            </div>

            <div>
              <label htmlFor="settings-email" className="block text-[12px] font-medium text-slate-700 mb-1.5">
                Email Address
              </label>
              <input
                id="settings-email"
                type="text"
                readOnly
                value={viewer?.email || ''}
                className="w-full px-3.5 py-2 rounded-xl border border-[#ECEEF3] text-[13px] text-slate-600 bg-slate-50 cursor-not-allowed"
              />
            </div>

            <div>
              <label htmlFor="settings-phone" className="block text-[12px] font-medium text-slate-700 mb-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <Phone aria-hidden="true" className="w-3.5 h-3.5 text-slate-500" />
                  <span>Phone Number</span>
                </span>
              </label>
              <input
                id="settings-phone"
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 555 010 9988"
                className="w-full px-3.5 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
              />
            </div>

            <div>
              <label htmlFor="settings-location" className="block text-[12px] font-medium text-slate-700 mb-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin aria-hidden="true" className="w-3.5 h-3.5 text-slate-500" />
                  <span>Location</span>
                </span>
              </label>
              <input
                id="settings-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="City, Country"
                className="w-full px-3.5 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="settings-bio" className="block text-[12px] font-medium text-slate-700 mb-1.5">
              Bio / Workspace Notes
            </label>
            <textarea
              id="settings-bio"
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Role, team, or short workspace description..."
              className="w-full px-3.5 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
            />
          </div>

          <div className="pt-3 border-t border-[#F1F2F6] space-y-3">
            <div>
              <div className="text-[12.5px] font-semibold text-slate-800">
                Change Password <span className="text-slate-500 font-normal">(optional)</span>
              </div>
              <p className="text-[11.5px] text-slate-500 mt-0.5">
                Verify your current password whenever setting a new password.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-current-password" className="block text-[12px] font-medium text-slate-700 mb-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock aria-hidden="true" className="w-3.5 h-3.5 text-slate-500" />
                    <span>Current Password</span>
                  </span>
                </label>
                <input
                  id="settings-current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Required if changing password"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
                />
              </div>

              <div>
                <label htmlFor="settings-new-password" className="block text-[12px] font-medium text-slate-700 mb-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <KeyRound aria-hidden="true" className="w-3.5 h-3.5 text-slate-500" />
                    <span>New Password</span>
                  </span>
                </label>
                <input
                  id="settings-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 6 characters (optional)"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E5E7EB] text-[13px] text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#E040C0]/25 focus:border-[#E040C0]"
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#F1F2F6] flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                syncFromViewer();
                setOkMsg('');
              }}
              className="idli-btn-subtle inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
            >
              <RotateCcw aria-hidden="true" className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
            <button
              type="submit"
              disabled={busy}
              className="idli-btn-primary inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-[13px] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
            >
              <Save aria-hidden="true" className="w-3.5 h-3.5" />
              <span>{busy ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>

        {/* Right Column: Own Workspace & Account Session Cards */}
        <div className="space-y-5">
          <div className="idli-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#F1F2F6]">
              <h3 className="text-[14px] font-semibold text-slate-900">My Workspace</h3>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                {viewer?.userId || 'tenant'}
              </span>
            </div>

            <div className="space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Namespace</span>
                <span className="font-mono text-[11.5px] font-medium text-slate-800 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded">
                  {ownWorkspace?.namespace || `saas-${viewer?.userId || 'personal'}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">App Quota</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {ownWorkspace?.activeApps ?? deployments.length}{' '}
                  {ownWorkspace?.maxApps != null ? `/ ${ownWorkspace.maxApps} slots` : 'active'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Boundary</span>
                <span className="text-emerald-700 font-medium text-[11.5px] px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200/70">
                  Isolated &amp; Active
                </span>
              </div>
            </div>

            {onOpenDeployments && (
              <button
                type="button"
                onClick={onOpenDeployments}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FDF4FB] hover:bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
              >
                <span>Open Deployments</span>
                <ArrowUpRight aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="idli-card p-5 space-y-3">
            <h3 className="text-[14px] font-semibold text-slate-900">Account &amp; Session</h3>
            <p className="text-[12px] text-slate-600 leading-relaxed">
              Manage Teleport CLI login setup or sign out of the current browser session.
            </p>
            <div className="space-y-2 pt-1">
              {onOpenCli && (
                <button
                  type="button"
                  onClick={onOpenCli}
                  className="idli-btn-subtle w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-[12.5px] font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E040C0]/45"
                >
                  <Terminal aria-hidden="true" className="w-3.5 h-3.5 text-[#C0269B]" />
                  <span>CLI &amp; Token Setup</span>
                </button>
              )}
              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-[12.5px] font-medium transition-colors shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                >
                  <LogOut aria-hidden="true" className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
