import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  ScanFace,
  Users,
  UserPlus,
  Fingerprint,
  Activity,
  TrendingUp,
  History,
  Video,
  FileBarChart2,
  Settings as SettingsIcon,
  LogOut,
  Aperture,
} from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/live', label: 'Live Vision', icon: ScanFace },
  { to: '/employees', label: 'Employees', icon: Users },
  { to: '/register', label: 'Registration', icon: UserPlus },
  { to: '/enrolment', label: 'Face Enrolment', icon: Fingerprint },
  { to: '/activity', label: 'Activity Monitoring', icon: Activity },
  { to: '/predictions', label: 'Movement Predictions', icon: TrendingUp },
  { to: '/history', label: 'Recognition History', icon: History },
  { to: '/cameras', label: 'Cameras', icon: Video },
  { to: '/reports', label: 'Reports', icon: FileBarChart2 },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-white/[0.06] bg-ink-900/80 backdrop-blur-xl lg:flex">
        <div className="flex items-center gap-3 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-electric-500/15 text-electric-400 ring-1 ring-electric-500/40">
            <Aperture className="h-5 w-5" strokeWidth={1.9} />
          </div>
          <div className="leading-tight">
            <div className="font-display text-sm font-semibold tracking-[0.16em] text-white">RADA</div>
            <div className="text-[9px] font-medium tracking-[0.22em] text-electric-400/80">AI VISION</div>
          </div>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] transition-all duration-200 ${
                  isActive
                    ? 'bg-electric-500/12 text-white shadow-[inset_0_0_0_1px_rgba(56,189,248,0.25)]'
                    : 'text-white/55 hover:bg-white/[0.05] hover:text-white/90'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-white/[0.06] px-4 py-4">
          <div className="mb-3 flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white">
              {(user?.full_name || user?.email || '?').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-white/85">{user?.full_name || user?.email}</div>
              <div className="text-[10px] uppercase tracking-wider text-electric-400/70">{user?.role}</div>
            </div>
          </div>
          <button
            onClick={() => {
              logout();
              navigate('/login');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-white/50 transition hover:bg-white/[0.06] hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-h-screen flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/[0.06] bg-ink-950/80 px-4 py-3 backdrop-blur-xl lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-electric-500/15 text-electric-400 lg:hidden">
              <Aperture className="h-4 w-4" />
            </div>
            <div>
              <div className="font-display text-[13px] font-semibold tracking-[0.2em] text-white">RADA AI VISION</div>
              <div className="text-[9px] font-medium tracking-[0.3em] text-white/35">SEE. RECOGNISE. UNDERSTAND.</div>
            </div>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-white/40">
            <span className="hidden sm:inline">Local processing · CPU</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-emerald-400" /> SECURE
            </span>
          </div>
        </header>

        <MobileNav />

        <main className="flex-1 px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}

function MobileNav() {
  return (
    <div className="sticky top-[57px] z-30 flex gap-1 overflow-x-auto border-b border-white/[0.06] bg-ink-950/90 px-3 py-2 backdrop-blur-xl lg:hidden">
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            `flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] transition ${
              isActive ? 'bg-electric-500/15 text-white' : 'text-white/50'
            }`
          }
        >
          <Icon className="h-3.5 w-3.5" /> {label}
        </NavLink>
      ))}
    </div>
  );
}
