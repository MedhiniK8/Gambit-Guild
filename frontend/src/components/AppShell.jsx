import { useEffect, useId, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Award,
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Compass,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  Shield,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import Brand from './Brand';
import NotificationBell from './NotificationBell';
import { useAuth } from '../context/AuthContext';
import { getNavigationItemsForRole } from '../utils/uiHelpers';

const ICONS = {
  admin: LayoutDashboard,
  registrations: ClipboardList,
  retention: HardDrive,
  tournaments: Compass,
  'my-registrations': CalendarDays,
  notifications: Bell,
  settings: Settings,
  relationships: Users,
  official: Shield
};

export function getNavigationForRole(role) {
  return getNavigationItemsForRole(role).map((item) => ({
    ...item,
    icon: item.key === 'relationships' && role === 'PLAYER' ? UserPlus : (item.key === 'official' && role === 'PLAYER' ? Award : (ICONS[item.key] || Compass))
  }));
}

function SidebarContent({ user, collapsed = false, onToggleCollapse, onNavigate, onLogout }) {
  const navItems = getNavigationForRole(user.role);
  const groups = [...new Set(navItems.map((i) => i.group))];

  return (
    <>
      <div className="sidebar-header">
        {!collapsed && <Brand />}
        {onToggleCollapse && (
          <button
            type="button"
            className="icon-btn desktop-collapse-btn"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            aria-controls="desktop-sidebar"
            onClick={onToggleCollapse}
          >
            {collapsed ? <ChevronRight size={17} aria-hidden="true" /> : <ChevronLeft size={17} aria-hidden="true" />}
          </button>
        )}
      </div>
      {!collapsed && (
        <div className="sidebar-role">
          <span className="sidebar-role-name">{user.role.replaceAll('_', ' ')}</span>
          <span className="eyebrow">Active</span>
        </div>
      )}
      <nav className="sidebar-nav" aria-label="Workspace navigation">
        {groups.map((groupName) => (
          <div key={groupName}>
            {!collapsed && <div className="sidebar-group-label">{groupName}</div>}
            {navItems
              .filter((item) => item.group === groupName)
              .map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    aria-label={item.label}
                    title={collapsed ? item.label : undefined}
                    className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
                    onClick={onNavigate}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span className={collapsed ? 'sr-only' : undefined}>{item.label}</span>
                  </NavLink>
                );
              })}
          </div>
        ))}
      </nav>
      <div className="sidebar-footer">
        {!collapsed && (
          <div className="sidebar-user">
            <strong>{user.name}</strong>
            <span>{user.email}</span>
          </div>
        )}
        <button type="button" className="icon-btn" aria-label="Log out" title="Log out" onClick={onLogout}>
          <LogOut size={16} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}

export default function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const mobileTriggerRef = useRef(null);
  const mobileCloseRef = useRef(null);
  const wasMobileOpenRef = useRef(false);
  const mobileDrawerId = useId();

  useEffect(() => {
    if (mobileOpen) {
      wasMobileOpenRef.current = true;
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      mobileCloseRef.current?.focus();

      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          setMobileOpen(false);
        }
      };
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.body.style.overflow = prevOverflow;
        document.removeEventListener('keydown', onKeyDown);
      };
    }
    if (wasMobileOpenRef.current) {
      wasMobileOpenRef.current = false;
      mobileTriggerRef.current?.focus();
    }
    return undefined;
  }, [mobileOpen]);

  const handleLogout = () => {
    logout();
    setMobileOpen(false);
    navigate('/');
  };

  if (!user) {
    return (
      <>
        <header className="site-header">
          <Brand />
          <nav aria-label="Main navigation">
            <NavLink to="/" end>Home</NavLink>
            <NavLink to="/tournaments">Tournaments</NavLink>
            <NavLink to="/about">About us</NavLink>
          </nav>
          <div className="site-account">
            <NavLink className="btn btn-quiet" to="/login">Log in</NavLink>
            <NavLink className="btn btn-primary" to="/register">Sign up</NavLink>
          </div>
        </header>
        <div className="public-content">
          <Outlet />
        </div>
      </>
    );
  }

  return (
    <div className={`app-shell${desktopCollapsed ? ' sidebar-collapsed' : ''}`}>
      <aside id="desktop-sidebar" className="app-sidebar" aria-label="Sidebar">
        <SidebarContent
          user={user}
          collapsed={desktopCollapsed}
          onToggleCollapse={() => setDesktopCollapsed((c) => !c)}
          onLogout={handleLogout}
        />
      </aside>

      {mobileOpen && (
        <div
          className="mobile-drawer-backdrop"
          role="presentation"
          onClick={(e) => { if (e.target === e.currentTarget) setMobileOpen(false); }}
        >
          <aside
            id={mobileDrawerId}
            className="mobile-drawer-sidebar"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
          >
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                ref={mobileCloseRef}
                type="button"
                className="icon-btn"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <SidebarContent user={user} onNavigate={() => setMobileOpen(false)} onLogout={handleLogout} />
          </aside>
        </div>
      )}

      <div className="app-main-col">
        <header className="app-topbar">
          <div className="topbar-left">
            <button
              ref={mobileTriggerRef}
              type="button"
              className="icon-btn mobile-menu-btn"
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              aria-controls={mobileDrawerId}
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={19} aria-hidden="true" />
            </button>
            <NavLink className="text-link" to="/tournaments">Tournaments</NavLink>
            <span className="muted" aria-hidden="true">·</span>
            <NavLink className="text-link" to="/about">About</NavLink>
          </div>
          <div className="topbar-right">
            <NotificationBell />
            <NavLink className="btn btn-quiet btn-sm" to="/settings">
              {user.name}
            </NavLink>
          </div>
        </header>
        <main className="app-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
