import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronRight,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  Sun,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFocusTimer } from '../context/FocusTimerContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { formatCountdown } from '../utils/focusTimer';
import { resolveTheme } from '../utils/theme';
import {
  ACCOUNT_ITEMS,
  MOBILE_PRIMARY_ITEMS,
  MOBILE_PRIMARY_PATHS,
  NAV_SECTIONS,
  resolvePageMeta,
} from '../config/navigation';
import Logo from '../components/Logo';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Drawer from '../components/ui/Drawer';
import Dropdown from '../components/ui/Dropdown';
import NotificationBell from '../components/calendar/NotificationBell';
import GlobalSearch from '../components/GlobalSearch';
import FloatingAssistant from '../components/assistant/FloatingAssistant';

const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || '?';

const focusModeLabel = (mode) => {
  if (mode === 'short_break') return 'Break';
  if (mode === 'long_break') return 'Long break';
  return 'Focus';
};

export function Avatar({ user }) {
  return (
    <span className="hv-avatar">
      {user.photo_url ? (
        <img src={user.photo_url} alt="" referrerPolicy="no-referrer" />
      ) : (
        initials(user.full_name || user.email)
      )}
    </span>
  );
}

function SidebarItem({ item, collapsed }) {
  const Icon = item.icon;
  if (!item.enabled) {
    return (
      <span className="hv-nav-item" aria-disabled="true" title={`${item.label} is coming soon`}>
        <Icon size={17} aria-hidden />
        <span className="hv-nav-label">{item.label}</span>
        {!collapsed && <Badge>Soon</Badge>}
      </span>
    );
  }
  return (
    <NavLink
      to={item.to}
      className={({ isActive }) => `hv-nav-item ${isActive ? 'active' : ''}`}
      title={collapsed ? item.label : undefined}
      aria-label={collapsed ? item.label : undefined}
    >
      <Icon size={17} aria-hidden />
      <span className="hv-nav-label">{item.label}</span>
    </NavLink>
  );
}

function ActiveFocusChip() {
  const { timer, remainingSeconds } = useFocusTimer();
  if (!timer) return null;
  const paused = timer.status === 'paused';
  const label = focusModeLabel(timer.mode);
  const timeText = formatCountdown(remainingSeconds);

  return (
    <NavLink
      to="/focus"
      className={`hv-focus-chip ${paused ? 'is-paused' : ''}`}
      aria-label={`${label} timer ${paused ? 'paused' : 'running'}, ${timeText} remaining`}
      title="Open Focus Timer"
    >
      <span className="hv-focus-chip__dot" aria-hidden />
      <span className="hv-focus-chip__mode">{label}</span>
      <span className="hv-focus-chip__time hv-num">{timeText}</span>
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
  const [moreOpen, setMoreOpen] = useState(false);
  const { user } = profile;
  const isDark = resolveTheme(user.theme) === 'dark';
  const pageMeta = resolvePageMeta(pathname);

  const isMoreRouteActive = !MOBILE_PRIMARY_PATHS.includes(pathname);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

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
    setMoreOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  const secondarySections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => !MOBILE_PRIMARY_PATHS.includes(item.to)),
  })).filter((section) => section.items.length > 0);

  return (
    <div className={`hv-shell ${collapsed ? 'hv-shell--collapsed' : ''}`}>
      <a href="#main-content" className="hv-skip-link">
        Skip to main content
      </a>

      <aside className="hv-sidebar" aria-label="Primary navigation">
        <NavLink to="/dashboard" className="hv-sidebar__brand">
          <Logo size={28} />
          <span className="hv-sidebar__wordmark">Havico</span>
        </NavLink>

        <nav className="hv-sidebar__nav">
          {NAV_SECTIONS.map((section) => (
            <div key={section.id} className="hv-nav-group">
              {section.label && (
                <div className="hv-nav-group__label" aria-hidden={collapsed || undefined}>
                  {section.label}
                </div>
              )}
              {section.items.map((item) => (
                <SidebarItem key={item.to} item={item} collapsed={collapsed} />
              ))}
            </div>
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
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? '' : 'Collapse'}
          </Button>
        </div>
      </aside>

      <div className="hv-main">
        <header className="hv-topbar">
          <div className="hv-topbar__crumb">
            {pageMeta.parent ? (
              <>
                <Link to={pageMeta.parent.to} className="hv-topbar__parent">
                  {pageMeta.parent.label}
                </Link>
                <ChevronRight size={14} className="hv-topbar__sep" aria-hidden />
                <span className="hv-topbar__title">{pageMeta.title}</span>
              </>
            ) : (
              <>
                {pageMeta.section && (
                  <>
                    <span className="hv-topbar__section">{pageMeta.section}</span>
                    <ChevronRight size={14} className="hv-topbar__sep hv-topbar__section" aria-hidden />
                  </>
                )}
                <span className="hv-topbar__title">{pageMeta.title}</span>
              </>
            )}
          </div>

          <span className="hv-topbar__spacer" />

          <div className="hv-topbar__actions">
            <ActiveFocusChip />
            <GlobalSearch open={searchOpen} onOpen={() => setSearchOpen(true)} onClose={() => setSearchOpen(false)} />
            <Link
              to="/assistant"
              className="hv-btn hv-btn--ghost hv-btn--sm hv-btn--icon"
              aria-label="Open Havico AI"
              title="Havico AI"
            >
              <Sparkles size={17} aria-hidden />
            </Link>
            <NotificationBell />
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={isDark ? 'Light theme' : 'Dark theme'}
            >
              {isDark ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
            </Button>
            <Dropdown
              trigger={({ toggle, open, menuId }) => (
                <button
                  type="button"
                  className="hv-profile-btn"
                  onClick={toggle}
                  aria-haspopup="menu"
                  aria-expanded={open}
                  aria-controls={open ? menuId : undefined}
                  aria-label="Account menu"
                >
                  <Avatar user={user} />
                </button>
              )}
            >
              {(close) => (
                <>
                  <div className="hv-menu__label">
                    <div className="hv-menu__name">{user.full_name || 'Your account'}</div>
                    <div className="hv-menu__email hv-muted">{user.email}</div>
                  </div>
                  <div className="hv-menu__sep" />
                  <NavLink to="/notifications" className="hv-menu__item" role="menuitem" onClick={close}>
                    <Bell size={15} aria-hidden /> Notifications
                  </NavLink>
                  <NavLink to="/profile" className="hv-menu__item" role="menuitem" onClick={close}>
                    <User size={15} aria-hidden /> Profile
                  </NavLink>
                  <NavLink to="/settings" className="hv-menu__item" role="menuitem" onClick={close}>
                    <Settings size={15} aria-hidden /> Settings
                  </NavLink>
                  <div className="hv-menu__sep" />
                  <button type="button" className="hv-menu__item" role="menuitem" onClick={signOut}>
                    <LogOut size={15} aria-hidden /> Sign out
                  </button>
                </>
              )}
            </Dropdown>
          </div>
        </header>

        <main id="main-content" className="hv-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      <nav className="hv-bottomnav" aria-label="Primary mobile navigation">
        {MOBILE_PRIMARY_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `hv-bottomnav__item ${isActive ? 'active' : ''}`}
            >
              <Icon size={20} aria-hidden />
              <span>{item.shortLabel || item.label}</span>
            </NavLink>
          );
        })}
        <button
          type="button"
          className={`hv-bottomnav__item ${isMoreRouteActive || moreOpen ? 'active' : ''}`}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          onClick={() => setMoreOpen(true)}
        >
          <Menu size={20} aria-hidden />
          <span>More</span>
        </button>
      </nav>

      <Drawer
        open={moreOpen}
        title="More destinations"
        description={user.full_name || user.email}
        placement="bottom"
        onClose={() => setMoreOpen(false)}
        footer={
          <div className="hv-more-sheet__footer">
            <Button
              variant="secondary"
              size="sm"
              icon={isDark ? Sun : Moon}
              onClick={toggleTheme}
            >
              {isDark ? 'Light mode' : 'Dark mode'}
            </Button>
            <Button variant="ghost" size="sm" icon={LogOut} onClick={signOut}>
              Sign out
            </Button>
          </div>
        }
      >
        <div className="hv-more-sheet">
          {secondarySections.map((section) => (
            <div key={section.id} className="hv-more-sheet__group">
              {section.label && <div className="hv-eyebrow">{section.label}</div>}
              <div className="hv-more-sheet__grid">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setMoreOpen(false)}
                      className={({ isActive }) => `hv-more-sheet__link ${isActive ? 'active' : ''}`}
                    >
                      <Icon size={18} aria-hidden />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="hv-more-sheet__group">
            <div className="hv-eyebrow">Account</div>
            <div className="hv-more-sheet__grid">
              <NavLink
                to="/notifications"
                onClick={() => setMoreOpen(false)}
                className={({ isActive }) => `hv-more-sheet__link ${isActive ? 'active' : ''}`}
              >
                <Bell size={18} aria-hidden />
                <span>Notifications</span>
              </NavLink>
              {ACCOUNT_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    className={({ isActive }) => `hv-more-sheet__link ${isActive ? 'active' : ''}`}
                  >
                    <Icon size={18} aria-hidden />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        </div>
      </Drawer>

      {pathname !== '/assistant' && <FloatingAssistant />}
    </div>
  );
}
