import {
  Plus,
  Users,
  ClipboardList,
  LayoutGrid,
  Receipt,
  Shield,
  LogOut,
} from 'lucide-react';
import {PWAInstallButton} from './PWAInstallButton';

export type AppTab = 'overview' | 'farmers' | 'visits' | 'expenses' | 'team';

interface TopBarProps {
  activeTab: AppTab;
  isAdmin: boolean;
  onSelectTab: (tab: AppTab) => void;
  onOpenLogVisit: () => void;
  onLogout: () => void;
}

const BASE_NAV_ITEMS: {
  id: AppTab;
  label: string;
  mobileLabel: string;
  icon: typeof LayoutGrid;
  adminOnly?: boolean;
}[] = [
  {id: 'overview', label: 'Home', mobileLabel: 'Home', icon: LayoutGrid},
  {id: 'farmers', label: 'Farmers & Plots', mobileLabel: 'Plots', icon: Users},
  {id: 'visits', label: 'Visit History', mobileLabel: 'Visits', icon: ClipboardList},
  {id: 'expenses', label: 'Expenses', mobileLabel: 'Expenses', icon: Receipt},
  {
    id: 'team',
    label: 'Team',
    mobileLabel: 'Team',
    icon: Shield,
    adminOnly: true,
  },
];

export function TopBar({
  activeTab,
  isAdmin,
  onSelectTab,
  onOpenLogVisit,
  onLogout,
}: TopBarProps) {
  const navItems = BASE_NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);

  return (
    <>
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded"
          >
            VitiForce
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-6"
          >
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded ${
                    isActive
                      ? 'text-emerald-800'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-700"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && <PWAInstallButton />}

            <button
              type="button"
              onClick={onOpenLogVisit}
              className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 min-h-[40px] rounded-lg bg-emerald-700 hover:bg-emerald-800 active:scale-[0.98] text-white text-xs sm:text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Log Farmer Visit</span>
              <span className="sm:hidden">Visit</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              aria-label="Sign Out"
              className="p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className={`md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 grid ${
          isAdmin ? 'grid-cols-5' : 'grid-cols-4'
        } h-14`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[10px] font-medium transition-colors whitespace-nowrap ${
                isActive ? 'text-emerald-800' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-[76px]">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
