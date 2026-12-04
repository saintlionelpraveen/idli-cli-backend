import React from 'react';
import {
  Activity,
  Box,
  ChevronsLeft,
  ChevronsRight,
  KeyRound,
  Layers,
  LayoutGrid,
  LogOut,
  Terminal,
  Users,
  X,
} from 'lucide-react';

export function Sidebar({
  activeTab,
  onSelectTab,
  isAdmin,
  onLogout,
  collapsed = false,
  onToggleCollapse,
  mobile = false,
  onCloseMobile,
}) {
  const clusterNav = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'deployments', label: 'Deployments', icon: Box },
  ];

  const platformNav = [
    {
      id: 'workspaces',
      label: isAdmin ? 'All Workspaces' : 'My Workspace',
      icon: Layers,
    },
    ...(isAdmin
      ? [{ id: 'users', label: 'Users & Quotas', icon: Users }]
      : []),
    { id: 'audit', label: 'Audit Logs', icon: Activity },
    { id: 'sessions', label: 'CLI Sessions', icon: KeyRound },
  ];

  const renderItem = (item) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          onSelectTab(item.id);
          if (mobile && onCloseMobile) onCloseMobile();
        }}
        title={collapsed ? item.label : undefined}
        className={`w-full flex items-center ${
          collapsed ? 'justify-center px-2' : 'justify-start px-3'
        } py-2.5 rounded-xl text-[13.5px] transition-all duration-150 group ${
          isActive
            ? 'bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] font-medium shadow-[0_1px_2px_rgba(224,64,192,0.06)]'
            : 'border border-transparent text-[#4B5563] hover:bg-white/70 hover:text-slate-900 font-normal'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Icon
            className={`w-4 h-4 shrink-0 transition-colors ${
              isActive
                ? 'text-[#D628B0]'
                : 'text-[#6B7280] group-hover:text-slate-800'
            }`}
          />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </span>
      </button>
    );
  };

  return (
    <aside
      className={`h-full relative flex flex-col shrink-0 bg-[#FDF4FB] border-r border-[#F2E2EE] select-none transition-all duration-200 ${
        collapsed ? 'w-[72px]' : 'w-[228px]'
      }`}
    >
      {/* Collapse Toggle */}
      {!mobile && onToggleCollapse && (
        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden md:flex items-center justify-center w-6 h-6 rounded-full bg-white border border-[#EED9E8] text-slate-500 hover:text-[#C0269B] hover:border-[#F0B4DF] shadow-sm transition-all duration-150 absolute -right-3 top-1/2 -translate-y-1/2 z-30"
        >
          {collapsed ? (
            <ChevronsRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronsLeft className="w-3.5 h-3.5" />
          )}
        </button>
      )}

      {/* Brand Wordmark */}
      <div
        className={`h-[60px] flex items-center shrink-0 ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectTab('overview')}
          className="flex items-center gap-1.5 group focus:outline-none"
          title="iDLiSTaCK Console"
        >
          {collapsed ? (
            <span className="w-9 h-9 rounded-xl bg-white border border-[#F0DCEE] shadow-xs flex items-center justify-center font-brand text-[18px] text-slate-900">
              iD
            </span>
          ) : (
            <span className="font-brand text-[21px] tracking-tight text-slate-950 leading-none">
              <span className="text-[19px]">i</span>DLIST
              <span className="text-[18px]">a</span>CK
            </span>
          )}
        </button>

        {mobile && onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/70"
            aria-label="Close navigation menu"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Navigation Sections */}
      <div
        className={`flex-1 overflow-y-auto py-3 space-y-5 ${
          collapsed ? 'px-2.5' : 'px-3.5'
        }`}
      >
        <div>
          {!collapsed && (
            <div className="px-3 mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#7D6C78]">
              {isAdmin ? 'Cluster Fleet' : 'Workspace'}
            </div>
          )}
          <div className="space-y-1">{clusterNav.map(renderItem)}</div>
        </div>

        <div>
          {!collapsed && (
            <div className="px-3 mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#7D6C78]">
              Platform
            </div>
          )}
          <div className="space-y-1">{platformNav.map(renderItem)}</div>
        </div>
      </div>

      {/* Bottom Sticky Actions */}
      <div
        className={`py-3 border-t border-[#F0DFEC] shrink-0 space-y-1 ${
          collapsed ? 'px-2.5' : 'px-3.5'
        }`}
      >
        {renderItem({ id: 'cli-setup', label: 'CLI & Setup', icon: Terminal })}

        <button
          type="button"
          onClick={onLogout}
          title={collapsed ? 'Sign Out' : undefined}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-2' : 'gap-3 px-3'
          } py-2.5 rounded-xl text-[13.5px] font-normal text-[#6B7280] hover:bg-white/70 hover:text-rose-600 transition-colors`}
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </aside>
  );
}
