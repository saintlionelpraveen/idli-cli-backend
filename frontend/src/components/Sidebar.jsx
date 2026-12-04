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
        className={`group w-full flex items-center transition-all rounded-lg text-[13.5px] ${
          collapsed ? 'justify-center px-2 py-2.5' : 'justify-between px-3 py-2'
        } ${
          isActive
            ? 'bg-[#FCE5F4] border border-[#F3CBE7] text-[#C0269B] font-medium shadow-[0_1px_2px_rgba(224,64,192,0.06)]'
            : 'border border-transparent text-slate-600 hover:bg-[#F9EBF5] hover:text-slate-900'
        }`}
      >
        <span className={`flex items-center ${collapsed ? '' : 'gap-2.5 min-w-0'}`}>
          <Icon
            className={`w-[17px] h-[17px] shrink-0 ${
              isActive ? 'text-[#C0269B]' : 'text-slate-500 group-hover:text-slate-800'
            }`}
            strokeWidth={1.8}
          />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </span>
        {!collapsed && typeof item.count === 'number' && (
          <span
            className={`text-[11px] font-medium px-1.5 py-0.5 rounded-md ${
              isActive
                ? 'bg-white/80 text-[#C0269B]'
                : 'bg-white/70 text-slate-500'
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
      className={`relative shrink-0 bg-[#FDF4FB] border-r border-[#F2E2EE] flex flex-col justify-between transition-[width] duration-200 ease-out select-none ${
        collapsed ? 'w-[68px]' : 'w-[228px]'
      }`}
    >
      {/* Floating border collapse toggle */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className="hidden md:flex items-center justify-center w-[26px] h-[26px] rounded-md bg-white border border-[#EAE4EA] text-slate-400 hover:text-slate-700 hover:border-[#E040C0]/40 shadow-sm absolute -right-[13px] top-[58%] z-20 transition-colors"
      >
        <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.8} />
      </button>

      <div>
        <div
          className={`h-[60px] flex items-center ${
            collapsed ? 'justify-center px-2' : 'px-5'
          }`}
        >
          <IdliLogo collapsed={collapsed} />
        </div>

        <div className={`pt-2 ${collapsed ? 'px-2.5' : 'px-4'} space-y-6`}>
          <div>
            {!collapsed && (
              <div className="px-2.5 mb-2 text-[10.5px] font-bold tracking-wider text-slate-800 uppercase">
                {isAdmin ? 'Cluster Fleet' : 'Workspace'}
              </div>
            )}
            <nav className="space-y-1">{workspaceNav.map(renderItem)}</nav>
          </div>

          <div>
            {!collapsed && (
              <div className="px-2.5 mb-2 text-[10.5px] font-bold tracking-wider text-slate-800 uppercase">
                Platform
              </div>
            )}
            <nav className="space-y-1">{infraNav.map(renderItem)}</nav>
          </div>
        </div>
      </div>

      <div
        className={`border-t border-[#F2E2EE]/90 py-4 ${
          collapsed ? 'px-2.5' : 'px-4'
        } space-y-1`}
      >
        {renderItem({ id: 'cli', label: 'CLI & Setup', icon: Terminal })}
        <button
          type="button"
          onClick={onLogout}
          title={collapsed ? 'Sign Out' : undefined}
          className={`w-full flex items-center rounded-lg text-[13.5px] text-slate-600 hover:bg-[#F9EBF5] hover:text-rose-600 transition-colors ${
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
