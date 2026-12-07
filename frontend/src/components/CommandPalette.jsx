import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Box,
  CornerDownLeft,
  KeyRound,
  Layers,
  LayoutGrid,
  Search,
  Settings,
  Terminal,
  Users,
  X,
} from 'lucide-react';

/**
 * Keyboard-driven command palette (Ctrl/Cmd + K) to jump across console tabs
 * or jump straight into any deployment's container logs / controls.
 */
export function CommandPalette({
  open,
  onClose,
  isAdmin = false,
  deployments = [],
  onSelectTab,
  onInspectDeployment,
}) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const prevFocus = document.activeElement;
    setQuery('');
    setActiveIdx(0);
    setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      if (prevFocus && typeof prevFocus.focus === 'function') {
        prevFocus.focus();
      }
    };
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const navItems = [
      { id: 'tab:overview', group: 'Navigation', label: 'Overview', sub: 'Cluster & workspace telemetry', icon: LayoutGrid, run: () => onSelectTab('overview') },
      { id: 'tab:deployments', group: 'Navigation', label: 'Deployments', sub: 'Browse deployed applications', icon: Box, run: () => onSelectTab('deployments') },
      { id: 'tab:deploy', group: 'Navigation', label: 'Deploy Application', sub: 'Upload project folder or archive', icon: Box, run: () => onSelectTab('deploy') },
      { id: 'tab:workspaces', group: 'Navigation', label: isAdmin ? 'All Workspaces' : 'My Workspace', sub: 'Namespaces & quotas', icon: Layers, run: () => onSelectTab('workspaces') },
      ...(isAdmin ? [{ id: 'tab:users', group: 'Navigation', label: 'Users & Quotas', sub: 'Manage developer quotas', icon: Users, run: () => onSelectTab('users') }] : []),
      { id: 'tab:audit', group: 'Navigation', label: 'Audit Logs', sub: 'CLI & portal activity', icon: Activity, run: () => onSelectTab('audit') },
      { id: 'tab:sessions', group: 'Navigation', label: 'CLI Sessions', sub: 'Active terminal sessions', icon: KeyRound, run: () => onSelectTab('sessions') },
      { id: 'tab:cli', group: 'Navigation', label: 'CLI & Setup', sub: 'Teleport M2M quickstart', icon: Terminal, run: () => onSelectTab('cli') },
      { id: 'tab:settings', group: 'Navigation', label: 'Settings', sub: 'Profile picture, bio & password', icon: Settings, run: () => onSelectTab('settings') },
    ];

    const appItems = deployments.slice(0, 25).flatMap((d) => [
      {
        id: `logs:${d.name}`,
        group: 'Applications',
        label: `${d.app_name} — Logs`,
        sub: `${d.cli_namespace || 'workspace'} · ${d.status || 'Unknown'}`,
        icon: Terminal,
        run: () => onInspectDeployment(d, 'logs'),
      },
      {
        id: `manage:${d.name}`,
        group: 'Applications',
        label: `${d.app_name} — Manage`,
        sub: `Controls & telemetry (${d.ownerEmail || d.user || ''})`,
        icon: Box,
        run: () => onInspectDeployment(d, isAdmin ? 'pods' : 'controls'),
      },
    ]);

    const combined = [...navItems, ...appItems];
    if (!q) return combined.slice(0, 14);
    return combined
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.sub.toLowerCase().includes(q) ||
          it.group.toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [query, isAdmin, deployments, onSelectTab, onInspectDeployment]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const runItem = (item) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((idx) => (items.length ? (idx + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((idx) => (items.length ? (idx - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[activeIdx]) {
      e.preventDefault();
      runItem(items[activeIdx]);
    }
  };

  const dialog = (
    <div
      className="idli-backdrop-in fixed inset-0 z-[55] flex items-start justify-center pt-[12vh] p-4 bg-slate-950/40 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick command palette"
        onKeyDown={handleKeyDown}
        className="idli-modal-in idli-popover w-full max-w-lg rounded-2xl bg-white border border-[#E6E9F0] overflow-hidden shadow-2xl"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#F1F3F5]">
          <Search aria-hidden="true" className="w-4 h-4 text-slate-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Search tabs or applications"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to view, app logs, or settings..."
            className="flex-1 text-[13.5px] text-slate-900 placeholder:text-slate-500 bg-transparent focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        <div role="listbox" aria-label="Matching commands" className="max-h-80 overflow-y-auto py-2 divide-y divide-[#F8F9FB]">
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-slate-500">
              No matching pages or deployments.
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => runItem(item)}
                  className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                    active ? 'bg-[#FDF4FB] text-[#C0269B]' : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon aria-hidden="true" className={`w-4 h-4 shrink-0 ${active ? 'text-[#C0269B]' : 'text-slate-500'}`} />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium truncate">{item.label}</div>
                      <div className="text-[11.5px] text-slate-500 truncate">{item.sub}</div>
                    </div>
                  </div>
                  {active && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C0269B] shrink-0">
                      <CornerDownLeft aria-hidden="true" className="w-3 h-3" />
                      <span>Open</span>
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-slate-50 border-t border-[#F1F3F5] flex items-center justify-between text-[11px] text-slate-500">
          <span>Use &uarr;&darr; to navigate, Enter to select</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
