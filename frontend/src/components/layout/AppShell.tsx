import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import medoraHorizontalLogo from '../../assets/medora/medora-horizontal.png';
import { useAuth } from '../../features/auth/AuthContext';
import { ChatSidebar } from '../../features/chat/ChatSidebar';
import { menusApi } from '../../features/menus/menus.api';
import { notificationsApi } from '../../features/notifications/notifications.api';
import { hasPermission } from '../../lib/permissions';
import type { MenuItem } from '../../types';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { PageLoader } from '../ui/Loader';
import { PatientSearchField } from '../ui/PatientSearchField';
import './AppShell.css';

function isRouteActive(pathname: string, route: string) {
  if (route === '/') return pathname === '/';
  return pathname === route || pathname.startsWith(`${route}/`);
}

const clinicalNavigation = [
  { route: '/patients', label: 'Patients' },
  { route: '/vaccination', label: 'Vaccination' },
  { route: '/inpatient', label: 'Inpatient & Beds' },
  { route: '/checkin', label: 'OPD Queue' },
  { route: '/emergency', label: 'Emergency (ER)' },
  { route: '/nursing', label: 'Nursing Station' },
  { route: '/surgery', label: 'Operation Theatre' },
  { route: '/laboratory', label: 'Laboratory (LIS)' },
  { route: '/radiology', label: 'Radiology (RIS)' },
  { route: '/pharmacy', label: 'Pharmacy POS' },
  { route: '/my-practice', label: 'Clinic' },
  { route: '/appointments', label: 'Appointments' },
  { route: '/calendar', label: 'Calendar' },
  { route: '/prescriptions', label: 'Prescriptions' },
  { route: '/chat', label: 'Chat' },
] as const;

const clinicalRoutes = new Set<string>(clinicalNavigation.map((item) => item.route));

const managementNavigation = [
  { route: '/hr', label: 'HR', permission: 'hr.view' },
  { route: '/payroll', label: 'Payroll', permission: 'payroll.view' },
  { route: '/stores', label: 'General Stores', permission: 'stores.view' },
  { route: '/credit-companies', label: 'Credit Companies', permission: 'credit_companies.view' },
  { route: '/referral-partners', label: 'Referral Partners', permission: 'referral_partners.view' },
  { route: '/memberships', label: 'Memberships', permission: 'memberships.view' },
  { route: '/supplier-payments', label: 'Supplier Payments', permission: 'supplier_payments.view' },
  { route: '/cash-management', label: 'Cash Management', permission: 'cash_management.view' },
  { route: '/channelling', label: 'Channelling', permission: 'channelling.view' },
  { route: '/doctor-payments', label: 'Doctor Payments', permission: 'doctor_payments.view' },
  { route: '/queue-tokens', label: 'Queue Console', permission: 'queue.view' },
  { route: '/optician', label: 'Optician', permission: 'optician.view' },
  { route: '/medical-certificates', label: 'Medical Certificates', permission: 'certificates.view' },
  { route: '/inpatient-billing', label: 'Inpatient Billing', permission: 'inpatient_billing.view' },
  { route: '/ward-requests', label: 'Ward Medicine Requests', permission: 'inpatient_billing.view' },

  { route: '/billing', label: 'Hospital Cashier', permission: 'billing.view' },
  { route: '/pharmacy', label: 'Inventory Mgmt', permission: 'pharmacy.inventory.view' },
  { route: '/suppliers', label: 'Suppliers', permission: 'pharmacy.procurement.view' },
  { route: '/expenses', label: 'Activities & Expenses', permission: 'expenses.view' },
  { route: '/fixed-assets', label: 'Fixed Assets', permission: 'fixed_assets.view' },
  { route: '/automation', label: 'Automation', permission: '' },
  { route: '/reports', label: 'Reports', permission: 'operations.view' },
] as const;
const managementRoutes = new Set<string>(managementNavigation.map((item) => item.route));

/** Top menu bar groups, mirroring the module menus of the legacy hospital system. */
const menuGroupOrder = ['Clinical', 'Front Office', 'Inward', 'Finance', 'Stores', 'HR', 'Reports'];
const menuGroupByRoute: Record<string, string> = {
  '/channelling': 'Front Office', '/queue-tokens': 'Front Office', '/medical-certificates': 'Front Office', '/optician': 'Front Office', '/memberships': 'Front Office',
  '/inpatient-billing': 'Inward', '/ward-requests': 'Inward',
  '/billing': 'Finance', '/cash-management': 'Finance', '/credit-companies': 'Finance', '/referral-partners': 'Finance', '/supplier-payments': 'Finance', '/doctor-payments': 'Finance', '/expenses': 'Finance',
  '/pharmacy': 'Stores', '/suppliers': 'Stores', '/stores': 'Stores', '/fixed-assets': 'Stores',
  '/hr': 'HR', '/payroll': 'HR',
  '/reports': 'Reports',
  '/automation': 'Administration',
};

export function AppShell() {
  const { user, logout, refreshProfile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const canSearchPatients = hasPermission(user, 'patients.view');
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menubarRef = useRef<HTMLElement>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [navMenus, setNavMenus] = useState<MenuItem[]>([]);
  const pageTitle = location.pathname === '/' ? 'Dashboard' :
    [...clinicalNavigation].find((item) => isRouteActive(location.pathname, item.route))?.label ??
    [...managementNavigation].find((item) => isRouteActive(location.pathname, item.route))?.label ??
    (location.pathname === '/support-tickets' ? 'Raise Ticket' : undefined) ??
    navMenus.find((item) => isRouteActive(location.pathname, item.route))?.label ?? 'Medora';
  const [menuSearch, setMenuSearch] = useState('');
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => {
    let active = true;
    const refresh = () => { void notificationsApi.list().then((data) => { if (active) setUnreadNotifications(data.unreadCount); }).catch(() => undefined); };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('medora:notifications-updated', refresh);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('medora:notifications-updated', refresh); };
  }, [user?.id]);

  useEffect(() => {
    let active = true;

    // Keep AuthContext permissions in sync with nav (new menus/permissions after seed).
    void refreshProfile();

    menusApi
      .listNav()
      .then((menus) => {
        if (active) setNavMenus(menus);
      })
      .catch(() => {
        if (active) setNavMenus([]);
      });

    return () => {
      active = false;
    };
  }, [user?.id, refreshProfile]);

  const searchQuery = menuSearch.trim().toLowerCase();

  const childrenByParent = useMemo(() => {
    const map = new Map<number, MenuItem[]>();
    for (const menu of navMenus) {
      if (clinicalRoutes.has(menu.route) || managementRoutes.has(menu.route)) continue;
      if (!menu.parentId) continue;
      const list = map.get(menu.parentId) || [];
      list.push(menu);
      map.set(menu.parentId, list);
    }
    return map;
  }, [navMenus]);

  const rootMenus = useMemo(() => {
    const roots = navMenus.filter((menu) => !menu.parentId && !clinicalRoutes.has(menu.route) && !managementRoutes.has(menu.route));
    if (!searchQuery) return roots;

    return roots.filter((parent) => {
      const children = childrenByParent.get(parent.id) || [];
      if (parent.label.toLowerCase().includes(searchQuery)) return true;
      return children.some((child) => child.label.toLowerCase().includes(searchQuery));
    });
  }, [childrenByParent, navMenus, searchQuery]);

  const clinicalMenus = useMemo(() => clinicalNavigation.flatMap(({ route, label }) => {
    const destination = route === '/my-practice' && user?.isSuperAdmin ? '/doctors' : route;
    const menu = navMenus.find((item) => item.route === destination || (route === '/calendar' && item.route === '/appointments') || (route === '/nursing' && item.route === '/inpatient') || (route === '/prescriptions' && item.route === '/patients'));
    if (route === '/chat' && user && (!searchQuery || label.toLowerCase().includes(searchQuery))) return [{ id: -1, route, label, icon: 'menus' } as MenuItem];
    return menu && (!searchQuery || label.toLowerCase().includes(searchQuery) || menu.label.toLowerCase().includes(searchQuery))
      ? [{ ...menu, route: destination, label }]
      : [];
  }), [navMenus, searchQuery, user]);

  const managementMenus = managementNavigation.filter(({ label, permission }) => (permission === '' || hasPermission(user, permission)) && (!searchQuery || label.toLowerCase().includes(searchQuery)));

  const visibleChildrenByParent = useMemo(() => {
    if (!searchQuery) return childrenByParent;

    const map = new Map<number, MenuItem[]>();
    for (const [parentId, children] of childrenByParent.entries()) {
      const parent = navMenus.find((menu) => menu.id === parentId);
      const parentMatches = Boolean(parent?.label.toLowerCase().includes(searchQuery));
      const filtered = parentMatches
        ? children
        : children.filter((child) => child.label.toLowerCase().includes(searchQuery));
      if (filtered.length) map.set(parentId, filtered);
    }
    return map;
  }, [childrenByParent, navMenus, searchQuery]);

  useEffect(() => { setOpenMenu(null); }, [location.pathname]);
  useEffect(() => { document.title = `${pageTitle} - Medora HIMS`; }, [pageTitle]);
  useEffect(() => {
    const close = (event: MouseEvent) => { if (menubarRef.current && !menubarRef.current.contains(event.target as Node)) setOpenMenu(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpenMenu(null); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, []);

  const confirmLogout = () => {
    setLogoutConfirmOpen(false);
    logout();
  };


  const groupFor = (route: string) => menuGroupByRoute[route] ?? 'Administration';
  const menuGroups: { label: string; items: { key: string; route: string; label: string }[] }[] = menuGroupOrder.map((label) => ({ label, items: [] }));
  const pushItem = (group: string, item: { key: string; route: string; label: string }) => {
    let entry = menuGroups.find((g) => g.label === group);
    if (!entry) { entry = { label: group, items: [] }; menuGroups.push(entry); }
    if (!entry.items.some((existing) => existing.route === item.route)) entry.items.push(item);
  };
  clinicalMenus.forEach((item) => pushItem('Clinical', { key: `c${item.route}`, route: item.route, label: item.label }));
  managementMenus.forEach((item) => pushItem(groupFor(item.route), { key: `m${item.route}`, route: item.route, label: item.label }));
  rootMenus.filter((item) => item.route !== '/').forEach((item) => {
    const children = visibleChildrenByParent.get(item.id) || [];
    if (children.length) children.forEach((child) => pushItem(item.label, { key: `n${child.id}`, route: child.route, label: child.label }));
    else pushItem('Administration', { key: `n${item.id}`, route: item.route, label: item.label });
  });
  if (user) pushItem('Administration', { key: 'support', route: '/support-tickets', label: 'Raise Ticket' });
  const visibleGroups = menuGroups.filter((group) => group.items.length > 0);
  const searchResults = searchQuery ? visibleGroups.flatMap((group) => group.items.map((item) => ({ ...item, group: group.label }))) : [];

  return (
    <div className={`app-shell app-shell--menubar ${location.pathname.startsWith('/patients') ? 'is-patients-page' : ''}`}>
      <header className="app-shell__header">
        <div className="app-shell__brand">
          <NavLink to="/" className="app-shell__logo" title="Home"><img src={medoraHorizontalLogo} alt="Medora" /></NavLink>
          <span className="app-shell__institution">Hospital Information Management System</span>
        </div>
        <div className="app-shell__header-right">
          {canSearchPatients ? (
            <PatientSearchField required={false} label="" onSelect={(patient) => navigate(`/patients/${patient.id}`)} />
          ) : null}
          <button type="button" onClick={() => setChatOpen(true)} className="app-shell__icon-btn" aria-label="Staff chat" title="Staff chat">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-5.5a9 9 0 0 1-.9-4A8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8v.5Z" /></svg>
          </button>
          <NavLink to="/notifications" className="app-shell__icon-btn" aria-label={unreadNotifications > 0 ? `Notifications, ${unreadNotifications} unread` : 'Notifications'} title="Notifications">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" d="M6.2 9.8a5.8 5.8 0 0 1 11.6 0c0 4.1 1.4 5.3 1.4 5.3H4.8s1.4-1.2 1.4-5.3Z" /><path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" d="M10 18.4a2 2 0 0 0 4 0" /></svg>
            {unreadNotifications > 0 ? <span className="app-shell__notification-badge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span> : null}
          </NavLink>
          <details className="app-shell__account-menu">
            <summary className="app-shell__account" title="Account menu" aria-label="Account menu">
              <span className="app-shell__account-name">{user?.fullName || 'User'}</span>
              <span className="app-shell__caret" aria-hidden="true">{'\u25BE'}</span>
            </summary>
            <div className="app-shell__account-popover">
              <strong>{user?.fullName}</strong>
              <span>{user?.roleCodes.join(', ') || 'User'}</span>
              <NavLink to="/account/security">Account security</NavLink>
              <button type="button" onClick={() => setLogoutConfirmOpen(true)}>Logout</button>
            </div>
          </details>
        </div>
      </header>

      <nav className="app-shell__menubar" aria-label="Main" ref={menubarRef}>
        <NavLink to="/" end className={({ isActive }) => `app-shell__menubar-link ${isActive ? 'is-active' : ''}`}>Home</NavLink>
        {visibleGroups.map((group) => {
          const active = group.items.some((item) => isRouteActive(location.pathname, item.route));
          const open = openMenu === group.label;
          return (
            <div key={group.label} className={`app-shell__menubar-group ${open ? 'is-open' : ''}`}>
              <button type="button" className={`app-shell__menubar-link ${active ? 'is-active' : ''}`} aria-haspopup="true" aria-expanded={open} onClick={() => setOpenMenu(open ? null : group.label)}>
                {group.label}<span className="app-shell__caret" aria-hidden="true">{'\u25BE'}</span>
              </button>
              {open ? (
                <div className="app-shell__menubar-dropdown" role="menu">
                  {group.items.map((item) => (
                    <NavLink key={item.key} to={item.route} role="menuitem" className={({ isActive }) => `app-shell__menubar-item ${isActive ? 'is-active' : ''}`} onClick={() => setOpenMenu(null)}>{item.label}</NavLink>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        <div className="app-shell__menu-search">
          <input type="search" value={menuSearch} onChange={(event) => setMenuSearch(event.target.value)} placeholder="Find menu..." aria-label="Find menu" />
          {searchQuery ? (
            <div className="app-shell__menubar-dropdown app-shell__menu-results" role="menu">
              {searchResults.length ? searchResults.map((item) => (
                <NavLink key={`s${item.key}`} to={item.route} role="menuitem" className="app-shell__menubar-item" onClick={() => setMenuSearch('')}>{item.label}<small>{item.group}</small></NavLink>
              )) : <span className="app-shell__menu-empty">No menu found</span>}
            </div>
          ) : null}
        </div>
      </nav>

      <main className="app-shell__content">
        <Suspense fallback={<div className="app-shell__loading"><PageLoader label={'Loading page\u2026'} /></div>}>
          <Outlet />
        </Suspense>
      </main>

      <ConfirmDialog
        open={logoutConfirmOpen}
        title="Confirm logout"
        message="Are you sure you want to logout?"
        confirmLabel="Logout"
        tone="danger"
        onCancel={() => setLogoutConfirmOpen(false)}
        onConfirm={confirmLogout}
      />
      <ChatSidebar open={chatOpen} onClose={() => setChatOpen(false)} />
    </div>
  );
}
