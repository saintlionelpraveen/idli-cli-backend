import React from 'react';
import {
  Activity,
  ArrowLeftRight,
  Boxes,
  KeyRound,
  Layers,
  LayoutGrid,
  LogOut,
  Terminal,
  Users,
} from 'lucide-react';
import { IdliLogo } from './Logo.jsx';

export function Sidebar({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  isAdmin,
  counts = {},
  onLogout,
}) {
  const workspaceNav = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    {
      id: 'deployments',
      label: 'Deployments',
      icon: Boxes,
      count: counts.deployments,
      matchAlso: 'deploy',
    },
  ];

  const infraNav = [
    {
      id: 'workspaces',
      label: isAdmin ? 'All Workspaces' : 'My Workspace',
      icon: Layers,
      count: counts.workspaces,
    },
    ...(isAdmin
      ? [{ id: 'users', label: 'Users & Quotas', icon: Users, count: counts.users }]
      : []),
    { id: 'audit', label: 'Audit Logs', icon: Activity },
    { id: 'sessions', label: 'CLI Sessions', icon: KeyRound, count: counts.sessions },
  ];

  const renderItem = (item) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id || (item.matchAlso && activeTab === item.matchAlso);
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectTab(item.id)}
        title={collapsed ? item.label : undefined}
        className={`group relative w-full flex items-center transition-all duration-200 ease-out rounded-xl text-[13.5px] ${
          collapsed ? 'justify-center px-2 py-2.5' : 'justify-between px-3 py-2'
        } ${
          isActive
            ? 'bg-white border border-[#F0CBE5] text-[#C0269B] font-semibold shadow-[0_2px_8px_-2px_rgba(224,64,192,0.18),0_1px_2px_rgba(15,23,42,0.04)]'
            : 'border border-transparent text-slate-600 hover:bg-white/65 hover:text-slate-900 hover:shadow-[0_1px_3px_rgba(15,23,42,0.03)]'
        }`}
      >
        {isActive && !collapsed && (
          <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#E040C0]" />
        )}
        <span className={`flex items-center ${collapsed ? '' : 'gap-2.5 min-w-0'}`}>
          <Icon
            className={`w-[17px] h-[17px] shrink-0 transition-transform duration-200 ${
              isActive
                ? 'text-[#D93AB0]'
                : 'text-slate-500 group-hover:text-slate-800 group-hover:scale-105'
            }`}
            strokeWidth={isActive ? 2 : 1.8}
          />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </span>
        {!collapsed && typeof item.count === 'number' && (
          <span
            className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums transition-colors ${
              isActive
                ? 'bg-[#FCE5F4] text-[#C0269B]'
                : 'bg-white/80 text-slate-500 border border-[#EFE6EE]'
            }`}
          >
            {item.count}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside
      className={`relative shrink-0 bg-gradient-to-b from-[#FDF4FB] via-[#FCF0F9] to-[#FAF2F8] border-r border-[#F0DFEC] shadow-[1px_0_8px_rgba(15,23,42,0.03)] flex flex-col justify-between transition-[width] duration-250 ease-out select-none ${
        collapsed ? 'w-[70px]' : 'w-[232px]'
      }`}
    >
      {/* Floating border collapse toggle */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className="hidden md:flex items-center justify-center w-[26px] h-[26px] rounded-lg bg-white border border-[#E6DCE6] text-slate-400 hover:text-[#C0269B] hover:border-[#E040C0]/40 shadow-[0_2px_6px_rgba(15,23,42,0.08)] absolute -right-[13px] top-[58%] z-20 transition-all duration-150 hover:scale-105 active:scale-95"
      >
        <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.8} />
      </button>

      <div>
        <div
          className={`h-[62px] flex items-center border-b border-[#F2E2EE]/60 ${
            collapsed ? 'justify-center px-2' : 'px-5'
          }`}
        >
          <IdliLogo collapsed={collapsed} />
        </div>

        <div className={`pt-4 ${collapsed ? 'px-2.5' : 'px-3.5'} space-y-6`}>
          <div>
            {!collapsed && (
              <div className="px-2.5 mb-2 text-[10.5px] font-bold tracking-wider text-slate-700 uppercase">
                {isAdmin ? 'Cluster Fleet' : 'Workspace'}
              </div>
            )}
            <nav className="space-y-1">{workspaceNav.map(renderItem)}</nav>
          </div>

          <div>
            {!collapsed && (
              <div className="px-2.5 mb-2 text-[10.5px] font-bold tracking-wider text-slate-700 uppercase">
                Platform
              </div>
            )}
            <nav className="space-y-1">{infraNav.map(renderItem)}</nav>
          </div>
        </div>
      </div>

      <div
        className={`border-t border-[#F0DFEC] py-3.5 ${
          collapsed ? 'px-2.5' : 'px-3.5'
        } space-y-1`}
      >
        {renderItem({ id: 'cli', label: 'CLI & Setup', icon: Terminal })}
        <button
          type="button"
          onClick={onLogout}
          title={collapsed ? 'Sign Out' : undefined}
          className={`w-full flex items-center rounded-xl text-[13.5px] text-slate-600 hover:bg-white/80 hover:text-rose-600 hover:shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition-all duration-150 ${
            collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2'
          }`}
        >
          <LogOut className="w-[17px] h-[17px] shrink-0 text-slate-500" strokeWidth={1.8} />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </aside>
  );
}
