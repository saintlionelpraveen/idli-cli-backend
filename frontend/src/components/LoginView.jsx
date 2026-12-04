import React, { useState } from 'react';
import { ArrowRight, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import { login, register } from '../api.js';
import { IdliLogo } from './Logo.jsx';

export function LoginView({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await login({ username: username.trim(), password })
          : await register({ email: username.trim(), password, full_name: fullName.trim() });
      onAuthenticated(res);
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#FDF4FB] via-[#FAF9FC] to-[#F4F6FB] flex items-center justify-center p-4">
      <div className="idli-modal-in w-full max-w-[420px] bg-white border border-[#EDE2EC] rounded-2xl shadow-[0_12px_40px_-8px_rgba(224,64,192,0.14),0_4px_12px_rgba(15,23,42,0.06)] overflow-hidden">
        <div className="px-7 pt-7 pb-5 border-b border-[#F5EEF3] bg-[#FDF4FB]/60">
          <IdliLogo size="lg" />
          <h1 className="text-[19px] font-semibold text-slate-900 mt-4">
            {mode === 'login' ? 'Sign in to Cloud Console' : 'Create Developer Workspace'}
          </h1>
          <p className="text-[12.5px] text-slate-500 mt-1">
            {mode === 'login'
              ? 'Use your Frappe email (or Administrator) to manage your workspace and deployments.'
              : 'Provision an isolated K3s workspace backed by Frappe Auth & Teleport M2M.'}
          </p>
        </div>

        <form onSubmit={submit} className="p-7 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[12.5px]">
              {error}
            </div>
          )}

          {mode === 'register' && (
            <div>
              <label className="block text-[12px] font-medium text-slate-700 mb-1.5">
                Full Name
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-[#E5E7EB] text-[13px] focus:outline-none focus:border-[#E040C0]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-[12px] font-medium text-slate-700 mb-1.5">
              {mode === 'login' ? 'Email or Username' : 'Developer Email'}
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={mode === 'login' ? 'text' : 'email'}
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={mode === 'login' ? 'you@example.com or Administrator' : 'you@example.com'}
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-[#E5E7EB] text-[13px] focus:outline-none focus:border-[#E040C0]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-slate-700 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-[#E5E7EB] text-[13px] focus:outline-none focus:border-[#E040C0]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full h-10 rounded-xl bg-[#E040C0] hover:bg-[#C932AC] text-white font-medium text-[13.5px] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            <span>{busy ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Workspace'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <div className="pt-2 flex items-center justify-between text-[12px] text-slate-500 border-t border-[#F5EEF3]">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError('');
              }}
              className="font-medium text-[#C0269B] hover:underline"
            >
              {mode === 'login' ? 'Create a new workspace' : 'Already have an account? Sign in'}
            </button>
            <span className="inline-flex items-center gap-1 text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              Teleport M2M
            </span>
          </div>
        </form>
      </div>
    </div>
  );
}
