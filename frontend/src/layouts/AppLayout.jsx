import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LogOut, Moon, PanelLeftClose, PanelLeftOpen, Settings, Sun, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { resolveTheme } from '../utils/theme';
import { ACCOUNT_ITEMS, NAV_ITEMS, PAGE_TITLES } from '../config/navigation';
import Logo from '../components/Logo';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Dropdown from '../components/ui/Dropdown';
import NotificationBell from '../components/calendar/NotificationBell';
import GlobalSearch from '../components/GlobalSearch';

const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || '?';

export function Avatar({ user }) {
  return (
    <span className="hv-avatar">
      {user.photo_url ? <img src={user.photo_url} alt="" referrerPolicy="no-referrer" /> : initials(user.full_name || user.email)}
    </span>
  );
}

function SidebarItem({ item }) {
  const Icon = item.icon;
  if (!item.enabled) {
    return (
      <span className="hv-nav-item" aria-disabled="true" title={`${item.label} is coming in a later phase`}>
        <Icon size={18} aria-hidden />
        <span className="hv-nav-label">{item.label}</span>
        <Badge>Soon</Badge>
      </span>
    );
  }
  return (
    <NavLink to={item.to} className={({ isActive }) => `hv-nav-item ${isActive ? 'active' : ''}`} title={item.label}>
      <Icon size={18} aria-hidden />
      <span className="hv-nav-label">{item.label}</span>
    </NavLink>
  );
}

export default function AppLayout() {
  const { profile, applyProfile, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('havico-sidebar') === '1';
    } catch {
      return false;
    }
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const { user } = profile;
  const isDark = resolveTheme(user.theme) === 'dark';

  useEffect(() => {
    const handleShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const toggleSidebar = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem('havico-sidebar', c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  const toggleTheme = async () => {
    try {
      applyProfile(await api.patch('/users/me', { theme: isDark ? 'light' : 'dark' }));
    } catch (err) {
      toast.error(err.message);
    }
  };

  const signOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className={`hv-shell ${collapsed ? 'hv-shell--collapsed' : ''}`}>
      <aside className="hv-sidebar" aria-label="Primary">
        <NavLink to="/dashboard" className="hv-sidebar__brand">
          <Logo />
          <span>Havico</span>
        </NavLink>
        <nav className="hv-sidebar__nav">
          {NAV_ITEMS.map((item) => (
            <SidebarItem key={item.to} item={item} />
          ))}
        </nav>
        <div className="hv-sidebar__foot">
          <Button
            variant="ghost"
            size="sm"
            block
            icon={collapsed ? PanelLeftOpen : PanelLeftClose}
            onClick={toggleSidebar}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? '' : 'Collapse'}
          </Button>
        </div>
      </aside>

      <div className="hv-main">
        <header className="hv-topbar">
          <span className="hv-topbar__title">{PAGE_TITLES[pathname] || (pathname.startsWith('/projects/') ? 'Project workspace' : pathname.startsWith('/goals/') ? 'Goal details' : pathname.startsWith('/exams/') ? 'Exam details' : 'Havico')}</span>
          <span className="hv-topbar__spacer" />
          <GlobalSearch open={searchOpen} onOpen={() => setSearchOpen(true)} onClose={() => setSearchOpen(false)} />
          <NotificationBell />
          <Button
            variant="ghost"
            iconOnly
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Light theme' : 'Dark theme'}
          >
            {isDark ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
          </Button>
          <Dropdown
            trigger={({ toggle, open }) => (
              <button className="hv-profile-btn" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-label="Account menu">
                <Avatar user={user} />
              </button>
            )}
          >
            {(close) => (
              <>
                <div className="hv-menu__label">
                  <div style={{ fontWeight: 600 }}>{user.full_name || 'Your account'}</div>
                  <div className="hv-muted" style={{ fontSize: 12 }}>{user.email}</div>
                </div>
                <div className="hv-menu__sep" />
                <NavLink to="/profile" className="hv-menu__item" role="menuitem" onClick={close}>
                  <User size={16} aria-hidden /> Profile
                </NavLink>
                <NavLink to="/settings" className="hv-menu__item" role="menuitem" onClick={close}>
                  <Settings size={16} aria-hidden /> Settings
                </NavLink>
                <div className="hv-menu__sep" />
                <button className="hv-menu__item" role="menuitem" onClick={signOut}>
                  <LogOut size={16} aria-hidden /> Sign out
                </button>
              </>
            )}
          </Dropdown>
        </header>
        <main className="hv-content">
          <Outlet />
        </main>
      </div>

      <nav className="hv-bottomnav" aria-label="Primary mobile">
        {[
          NAV_ITEMS[0],
          NAV_ITEMS.find((item) => item.to === '/focus'),
          NAV_ITEMS.find((item) => item.to === '/productivity'),
          NAV_ITEMS.find((item) => item.to === '/tasks'),
          NAV_ITEMS.find((item) => item.to === '/projects'),
          NAV_ITEMS.find((item) => item.to === '/goals'),
          NAV_ITEMS.find((item) => item.to === '/habits'),
          NAV_ITEMS.find((item) => item.to === '/calendar'),
          NAV_ITEMS.find((item) => item.to === '/notes'),
          NAV_ITEMS.find((item) => item.to === '/recovery'),
          NAV_ITEMS.find((item) => item.to === '/daily-review'),
          ...ACCOUNT_ITEMS,
        ].map((item) => {
          const Icon = item.icon;
          return (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => (isActive ? 'active' : '')}>
              <Icon size={20} aria-hidden />
              {item.label}
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
