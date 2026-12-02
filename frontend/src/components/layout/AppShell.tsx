import { useHospitalName } from '../../lib/hospital';
import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LicenseBanner } from './LicenseBanner';
import medoraHorizontalLogo from '../../assets/medora/medora-horizontal.png';
import { useAuth } from '../../features/auth/AuthContext';
import { ChatSidebar } from '../../features/chat/ChatSidebar';
import { getMenuIcon } from '../../features/menus/menuIcons';
import { menusApi } from '../../features/menus/menus.api';
import { notificationsApi } from '../../features/notifications/notifications.api';
import { CATALOG_PERMISSIONS, PHARMACY_BILLING } from '../../lib/features';
import { hasAnyPermission, hasPermission } from '../../lib/permissions';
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
  // Pharmacy POS appears only with pharmacy billing on (see lib/features); the Price List is always available.
  ...(PHARMACY_BILLING ? [{ route: '/pharmacy', label: 'Pharmacy POS' }] : []),
  { route: '/medicines', label: 'Price List' },
  { route: '/my-practice', label: 'Clinic' },
  { route: '/appointments', label: 'Appointments' },
  { route: '/prescriptions', label: 'Prescriptions' },
  { route: '/chat', label: 'Chat' },
] as const;

const clinicalRoutes = new Set<string>(clinicalNavigation.map((item) => item.route));

/**
 * Sidebar sections that fold related screens under one main entry, so the everyday menu stays short.
 * `main` opens a page and unfolds its section; a section without `main` only unfolds. Screens not listed here stay
 * single rows. Grouping changes only the layout: every screen and permission rule stays as it was.
 */
type NavSection = { key: string; label: string; main?: string; routes: string[] };
// Clinical stays a flat list: these are the screens staff open all day, one click each.
const clinicalSections: NavSection[] = [];
const managementSections: NavSection[] = [
  { key: 'billing', label: 'Billing & Refunds', main: '/billing', routes: ['/patient-bills', '/inpatient-billing', '/ward-requests'] },
];
const NAV_SECTIONS_KEY = 'medora.sidebar.openSections';
type NavEntry = { route: string; label: string; icon: ReactNode };
type NavRow = { kind: 'link'; item: NavEntry } | { kind: 'section'; section: NavSection; main: NavEntry | null; children: NavEntry[] };

/** Arranges the visible screens into rows: a section appears where its first screen would have been. */
function arrangeNav(items: NavEntry[], sections: NavSection[]): NavRow[] {
  const rows: NavRow[] = [];
  const placed = new Set<string>();
  for (const item of items) {
    const section = sections.find((s) => s.main === item.route || s.routes.includes(item.route));
    if (!section) { rows.push({ kind: 'link', item }); continue; }
    if (placed.has(section.key)) continue;
    placed.add(section.key);
    const main = section.main ? items.find((i) => i.route === section.main) ?? null : null;
    const children = section.routes.map((route) => items.find((i) => i.route === route)).filter((i): i is NavEntry => Boolean(i));
    if (!main && children.length === 1) rows.push({ kind: 'link', item: children[0] });
    else if (main && !children.length) rows.push({ kind: 'link', item: main });
    else if (main || children.length) rows.push({ kind: 'section', section, main, children });
  }
  return rows;
}

const managementNavigation = [
  { route: '/hr', label: 'HR', permission: 'hr.view' },
  { route: '/payroll', label: 'Payroll', permission: 'payroll.view' },
  { route: '/stores', label: 'General Stores', permission: 'stores.view' },
  { route: '/credit-companies', label: 'Credit Companies', permission: 'credit_companies.view' },
  { route: '/tpa', label: 'Insurance / TPA', permission: 'tpa.view' },
  { route: '/referral-partners', label: 'Referral Partners', permission: 'referral_partners.view' },
  { route: '/memberships', label: 'Memberships', permission: 'memberships.view' },
  { route: '/supplier-payments', label: 'Supplier Payments', permission: 'supplier_payments.view' },
  { route: '/cash-management', label: 'Cash Management', permission: 'cash_management.view' },
  { route: '/channelling', label: 'Channelling', permission: 'channelling.view' },
  { route: '/doctor-payments', label: 'Doctor Payments', permission: 'doctor_payments.view' },
  { route: '/queue-tokens', label: 'Queue Console', permission: 'queue.view' },
  { route: '/optician', label: 'Optician', permission: 'optician.view' },
  { route: '/medical-certificates', label: 'Medical Certificates', permission: 'certificates.view' },
  { route: '/patient-bills', label: 'Patient Bills (ER & IP)', permission: 'inpatient_billing.view|billing.view' },
  { route: '/inpatient-billing', label: 'Inpatient Billing', permission: 'inpatient_billing.view' },
  { route: '/ward-requests', label: 'Ward Medicine Requests', permission: 'inpatient_billing.view' },

  { route: '/billing', label: 'Billing & Refunds',permission: 'billing.view' },
  ...(PHARMACY_BILLING ? [{ route: '/pharmacy-dashboard', label: 'Pharmacy Dashboard', permission: 'pharmacy.inventory.view' }] : []),
  ...(PHARMACY_BILLING ? [{ route: '/pharmacy-billing', label: 'Pharmacy Billing', permission: 'pharmacy.inventory.update' }] : []),
  { route: '/pharmacy', label: 'Inventory Mgmt', permission: 'pharmacy.inventory.view' },
  { route: '/suppliers', label: 'Suppliers', permission: 'pharmacy.procurement.view' },
  { route: '/expenses', label: 'Activities & Expenses', permission: 'expenses.view' },
  { route: '/fixed-assets', label: 'Fixed Assets', permission: 'fixed_assets.view' },
  { route: '/automation', label: 'Automation', permission: '' },
  { route: '/reports', label: 'Reports', permission: 'operations.view' },
] as const;
const managementRoutes = new Set<string>(managementNavigation.map((item) => item.route));
/**
 * Modules outside the VRSI scope. Their code, pages and data are kept but they are left out of the menu.
 * To enable one, remove its route from this list (and give the role its permission under Roles).
 * '/pharmacy' here is the duplicate "Inventory Mgmt" entry; the same page is "Pharmacy POS" under Clinical.
 */
const HIDDEN_MANAGEMENT_ROUTES = new Set<string>([
  // Every management module (HR, Payroll, Stores, Expenses, ...) is shown; access is still controlled by permissions.
  // Pharmacy billing off: Inventory Mgmt, ward medicine requests and purchasing are done in the hospital's pharmacy software.
  ...(PHARMACY_BILLING ? [] : ['/pharmacy', '/ward-requests', '/suppliers']),
]);
/** Menus from the server for Medora's own pharmacy (e.g. Pharmacy Procurement) are hidden while pharmacy billing is off. */
// Services now lives in Price List (Services tab); its old menu entry is hidden.
const hiddenServerMenu = (route: string) => route === '/services' || (!PHARMACY_BILLING && (route === '/pharmacy' || route.startsWith('/pharmacy/')));
/** Doctors and admins keep the medicine list; it has no menu row on the server, so it is shown by permission. */
const MEDICINES_PERMISSIONS = CATALOG_PERMISSIONS;

const clinicalIconPaths: Record<string, string> = {
  '/vaccination': 'M18 2l4 4M17 7l3-3M19 9 8.7 19.3a1 1 0 0 1-1.4 0l-2.6-2.6a1 1 0 0 1 0-1.4L15 5M9 11l4 4M5 19l-3 3M14 4l6 6',
  '/patients': 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m14-17a4 4 0 0 1 0 8m6 9v-2a4 4 0 0 0-3-3.87M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  '/inpatient': 'M3 3v18m0-6h18v6m0-6V9a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v6m0-3h14',
  '/nursing': 'M20 8a4 4 0 0 0-8-1 4 4 0 0 0-8 1c0 5 8 11 8 11s8-6 8-11ZM4 12h4l2-3 3 6 2-3h5',
  '/checkin': 'M3 11h4l9-5v12l-9-5H3v-2Zm13-3a5 5 0 0 1 0 8M7 13l2 7h3',
  '/emergency': 'M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4M9 16v-4a3 3 0 0 1 6 0v4m-8 0h10M8 20h8',
  '/surgery': 'M4 20 20 4M7 4l13 13M4 4l4 4m8 8 4 4M3 17l4 4m10-18 4 4',
  '/laboratory': 'M9 3h6m-5 0v7l-6 10h16l-6-10V3M7 16h10',
  '/radiology': 'M7 3H5a2 2 0 0 0-2 2v2m14-4h2a2 2 0 0 1 2 2v2M3 17v2a2 2 0 0 0 2 2h2m14-4v2a2 2 0 0 1-2 2h-2',
  '/pharmacy': 'M4 7h16l-1 13H5L4 7Zm-1-4h18M9 11h6m-3-3v6',
  '/medicines': 'M4 4h10l6 6-10 10-6-6V4ZM8.5 8.5h.01',
  '/my-practice': 'M3 20V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v15M3 20h18M12 7v8m-4-4h8',
  '/doctors': 'M6 3H4v6a5 5 0 0 0 10 0V3h-2M9 14v1a5 5 0 0 0 10 0v-3M19 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  '/appointments': 'M7 2v4m10-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm4 9h2m3 0h2m-7 3h2',
  '/prescriptions': 'M7 3h10l4 4v14H3V3h4Zm2 6h6m-6 4h8m-8 4h5',
  '/chat': 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-5.5a9 9 0 0 1-.9-4A8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8v.5Z',
};

function ClinicalIcon({ route }: { route: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={clinicalIconPaths[route]} /></svg>;
}

/** One icon per Management page so items are easy to tell apart. */
const managementIconPaths: Record<string, string> = {
  '/pharmacy-dashboard': 'M10.5 20.5a5 5 0 0 1-7-7l6-6a5 5 0 0 1 7 7l-6 6ZM8.5 8.5l7 7',
  '/pharmacy-billing': 'M5 2h14v20l-3-2-2 2-2-2-2 2-2-2-3 2V2Zm3 6h8m-8 4h8m-8 4h5',
  '/queue-tokens': 'M3 7a2 2 0 0 0 0 4v6h18v-6a2 2 0 0 0 0-4V3H3v4ZM13 3v2m0 4v2m0 4v2',
  '/medical-certificates': 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6ZM14 3v6h6M12 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  '/inpatient-billing': 'M5 2v20l2.5-1.5L10 22l2-1.5 2 1.5 2.5-1.5L19 22V2l-2.5 1.5L14 2l-2 1.5L10 2 7.5 3.5 5 2ZM8 8h8M8 12h8M8 16h5',
  '/ward-requests': 'M9 3h6v3H9zM8 5H5v16h14V5h-3M9 11h6M9 15h6',
  '/billing': 'M2 6h20v12H2zM2 10h20M6 15h4',
  '/pharmacy': 'M10.5 20.5a5 5 0 0 1-7-7l6-6a5 5 0 0 1 7 7l-6 6ZM8.5 8.5l7 7',
  '/suppliers': 'M2 20V10l6 4V10l6 4V6l8-3v17H2Zm4-4h2m4 0h2m4 0h2',
  '/reports': 'M3 3v18h18M7 16v-5m5 5V7m5 9v-4',
  '/hr': 'M16 3H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2ZM10 3v3h4V3M12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM9 17a3 3 0 0 1 6 0',
  '/payroll': 'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 9v.01M18 15v.01',
  '/stores': 'M21 8 12 3 3 8v8l9 5 9-5V8ZM3 8l9 5 9-5M12 13v8',
  '/credit-companies': 'M3 7h18v13H3zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18',
  '/tpa': 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10ZM12 8v6M9 11h6',
  '/referral-partners': 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
  '/memberships': 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1L12 2Z',
  '/supplier-payments': 'M1 3h15v13H1zM16 8h4l3 3v5h-7M5.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM18.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  '/cash-management': 'M3 4h18v16H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM12 9V7M12 17v-2M7 20v2M17 20v2',
  '/channelling': 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z',
  '/doctor-payments': 'M6 3h12M6 8h12M6 13l8.5 8M6 13h3a5 5 0 0 0 0-10',
  '/optician': 'M2 14a4 4 0 1 0 8 0 4 4 0 0 0-8 0ZM14 14a4 4 0 1 0 8 0 4 4 0 0 0-8 0ZM10 14a2 2 0 0 1 4 0M2 14l2-8h3M22 14l-2-8h-3',
  '/patient-bills': 'M8 2h10a2 2 0 0 1 2 2v14M4 6h12v16H4zM7 11h6M7 15h6M7 19h3',
  '/expenses': 'M20 12V8H6a2 2 0 0 1 0-4h12v4M4 6v12a2 2 0 0 0 2 2h14v-4M18 12a2 2 0 0 0 0 4h4v-4h-4Z',
  '/fixed-assets': 'M2 4h20v12H2zM8 20h8M12 16v4',
  '/automation': 'M13 2 3 14h9l-1 8 10-12h-9l1-8Z',
};

/** Icons for menus that come from the server (Master, Roster, Ambulance, ...) and other fixed entries. */
const otherIconPaths: Record<string, string> = {
  '/': 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  '/master': 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  '/users': 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM19 8v6M22 11h-6',
  '/roles': 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10ZM9 12l2 2 4-4',
  '/menus': 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  '/departments': 'M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M10 21v-4h4v4',
  '/specializations': 'M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM8.2 13.9 7 22l5-3 5 3-1.2-8.1',
  '/front-office': 'M3 18h18M5 18a7 7 0 0 1 14 0M12 8V6M10 6h4',
  '/hospital-profile': 'M3 21h18M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M12 7v4M10 9h4M10 21v-4h4v4',
  '/services': 'M9 3h6v3H9zM8 5H5v16h14V5h-3M9 12h.01M12 12h4M9 16h.01M12 16h4',
  '/roster': 'M8 2v4M16 2v4M3 10h18M21 12V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7M18 22a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM18 16.5V18l1 1',
  '/ambulance': 'M2 7h11v10H2zM13 10h4l4 4v3h-8M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM7.5 9.5v5M5 12h5',
  '/operations': 'M22 12h-4l-3 9L9 3l-3 9H2',
  '/audit-logs': 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M14 3v6h6M14 3l6 6v3M17 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM21 22l-1.9-1.9',
  '/pharmacy/procurement': 'M3 3h2l2.4 12.4a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 2-1.6L22 7H6M9 21h.01M18 21h.01',
  '/support-tickets': 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.9 4.9l4.3 4.3M14.8 14.8l4.3 4.3M14.8 9.2l4.3-4.3M4.9 19.1l4.3-4.3',
};

function PathIcon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

function ManagementIcon({ route }: { route: string }) {
  const path = managementIconPaths[route] ?? otherIconPaths[route];
  if (!path) return <>{getMenuIcon('hospital')}</>;
  return <PathIcon d={path} />;
}

/** Icon for a server menu: chosen by its route so every entry is distinct; the stored icon code is the fallback. */
function RouteIcon({ route, icon }: { route: string; icon: string }) {
  const path = otherIconPaths[route] ?? clinicalIconPaths[route] ?? managementIconPaths[route];
  return path ? <PathIcon d={path} /> : <>{getMenuIcon(icon)}</>;
}

/**
 * The screens this user can open from the sidebar (same rules as the sidebar itself), for pickers such as the
 * dashboard's "Add shortcut". `navMenus` is the list from menusApi.listNav().
 */
export type SidebarScreen = { route: string; label: string; section: string };
export function listSidebarScreens(navMenus: MenuItem[], user: Parameters<typeof hasPermission>[0]): SidebarScreen[] {
  const clinical = clinicalNavigation.flatMap(({ route, label }): SidebarScreen[] => {
    const destination = route === '/my-practice' && user?.isSuperAdmin ? '/doctors' : route;
    if (route === '/chat') return user ? [{ route, label, section: 'Clinical' }] : [];
    if (route === '/medicines') return hasAnyPermission(user, MEDICINES_PERMISSIONS) ? [{ route, label, section: 'Clinical' }] : [];
    const menu = navMenus.find((item) => item.route === destination || (route === '/nursing' && item.route === '/inpatient') || (route === '/prescriptions' && item.route === '/patients'));
    return menu ? [{ route: destination, label, section: 'Clinical' }] : [];
  });
  const management = managementNavigation
    .filter(({ route, permission }) => !HIDDEN_MANAGEMENT_ROUTES.has(route) && (permission === '' || permission.split('|').some((p) => hasPermission(user, p))))
    .map(({ route, label }): SidebarScreen => ({ route, label, section: 'Management' }));
  const seen = new Set<string>();
  return [...clinical, ...management].filter((item) => { if (seen.has(item.route)) return false; seen.add(item.route); return true; });
}

export function AppShell() {
  const { user, logout, refreshProfile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const canSearchPatients = hasPermission(user, 'patients.view');
  // On a phone the menu is a drawer: closed by default and closed again after choosing a screen.
  const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
  const [sidebarExpanded, setSidebarExpanded] = useState(() => !isPhone());
  useEffect(() => { if (isPhone()) setSidebarExpanded(false); }, [location.pathname]);
  const [chatOpen, setChatOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [navMenus, setNavMenus] = useState<MenuItem[]>([]);
  const pageTitle = location.pathname === '/' ? 'Dashboard' :
    [...clinicalNavigation].find((item) => isRouteActive(location.pathname, item.route))?.label ??
    [...managementNavigation].find((item) => isRouteActive(location.pathname, item.route))?.label ??
    (location.pathname === '/support-tickets' ? 'Raise Ticket' : undefined) ??
    navMenus.find((item) => isRouteActive(location.pathname, item.route))?.label ?? 'Medora';
  const [openGroups, setOpenGroups] = useState<Record<number, boolean>>({});
  const [menuSearch, setMenuSearch] = useState('');
  const hospitalName = useHospitalName();
  useEffect(() => { document.title = `${pageTitle} - ${hospitalName}`; }, [pageTitle, hospitalName]);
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
      if (clinicalRoutes.has(menu.route) || managementRoutes.has(menu.route) || hiddenServerMenu(menu.route)) continue;
      if (!menu.parentId) continue;
      const list = map.get(menu.parentId) || [];
      list.push(menu);
      map.set(menu.parentId, list);
    }
    return map;
  }, [navMenus]);

  const rootMenus = useMemo(() => {
    const roots = navMenus.filter((menu) => !menu.parentId && !clinicalRoutes.has(menu.route) && !managementRoutes.has(menu.route) && !hiddenServerMenu(menu.route));
    if (!searchQuery) return roots;

    return roots.filter((parent) => {
      const children = childrenByParent.get(parent.id) || [];
      if (parent.label.toLowerCase().includes(searchQuery)) return true;
      return children.some((child) => child.label.toLowerCase().includes(searchQuery));
    });
  }, [childrenByParent, navMenus, searchQuery]);

  const clinicalMenus = useMemo(() => clinicalNavigation.flatMap(({ route, label }) => {
    const destination = route === '/my-practice' && user?.isSuperAdmin ? '/doctors' : route;
    const menu = navMenus.find((item) => item.route === destination || (route === '/nursing' && item.route === '/inpatient') || (route === '/prescriptions' && item.route === '/patients'));
    if (route === '/chat' && user && (!searchQuery || label.toLowerCase().includes(searchQuery))) return [{ id: -1, route, label, icon: 'menus' } as MenuItem];
    if (route === '/medicines') return hasAnyPermission(user, MEDICINES_PERMISSIONS) && (!searchQuery || label.toLowerCase().includes(searchQuery)) ? [{ id: -2, route, label, icon: 'menus' } as MenuItem] : [];
    return menu && (!searchQuery || label.toLowerCase().includes(searchQuery) || menu.label.toLowerCase().includes(searchQuery))
      ? [{ ...menu, route: destination, label }]
      : [];
  }), [navMenus, searchQuery, user]);

  const managementMenus = managementNavigation.filter(({ route, label, permission }) => !HIDDEN_MANAGEMENT_ROUTES.has(route) && (permission === '' || permission.split('|').some((p) => hasPermission(user, p))) && (!searchQuery || label.toLowerCase().includes(searchQuery)));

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

  useEffect(() => {
    const next: Record<number, boolean> = {};
    for (const parent of rootMenus) {
      const children = visibleChildrenByParent.get(parent.id) || [];
      if (!children.length) continue;
      if (searchQuery) {
        next[parent.id] = true;
        continue;
      }
      next[parent.id] = children.some((child) => isRouteActive(location.pathname, child.route));
    }
    setOpenGroups((prev) => ({ ...prev, ...next }));
  }, [location.pathname, rootMenus, searchQuery, visibleChildrenByParent]);

  const confirmLogout = () => {
    setLogoutConfirmOpen(false);
    logout();
  };

  const toggleGroup = (id: number) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Which sidebar sections are unfolded; remembered on this computer so the menu looks the same tomorrow.
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(window.localStorage.getItem(NAV_SECTIONS_KEY) || '{}') as Record<string, boolean>; } catch { return {}; }
  });
  const setSectionOpen = (key: string, open: boolean) => setOpenSections((prev) => {
    if (prev[key] === open) return prev;
    const next = { ...prev, [key]: open };
    try { window.localStorage.setItem(NAV_SECTIONS_KEY, JSON.stringify(next)); } catch { /* menu still works without saving */ }
    return next;
  });
  // The section holding the current page always unfolds, so the highlighted screen is visible.
  useEffect(() => {
    for (const section of [...clinicalSections, ...managementSections]) {
      if (section.routes.some((route) => isRouteActive(location.pathname, route))) setSectionOpen(section.key, true);
    }
  }, [location.pathname]);

  const navLinkClass = (child = false) => ({ isActive }: { isActive: boolean }) => `app-shell__nav-link ${child ? 'app-shell__nav-link--child' : ''} ${isActive ? 'is-active' : ''}`;
  const renderNavRow = (row: NavRow) => {
    if (row.kind === 'link') {
      const { item } = row;
      return <NavLink key={item.route} to={item.route} title={item.label} className={navLinkClass()}><span className="app-shell__nav-icon">{item.icon}</span><span className="app-shell__nav-label">{item.label}</span></NavLink>;
    }
    const { section, main, children } = row;
    // With the sidebar folded to icons, or while searching, show every screen so nothing is hidden behind a click.
    const open = !sidebarExpanded || Boolean(searchQuery) || Boolean(openSections[section.key]);
    const childActive = children.some((child) => isRouteActive(location.pathname, child.route));
    const icon = main?.icon ?? children[0]?.icon;
    const caret = <button type="button" className="app-shell__nav-caret-btn" aria-label={`${open ? 'Hide' : 'Show'} ${section.label} screens`} aria-expanded={open} title={open ? 'Hide' : `Show ${children.map((c) => c.label).join(', ')}`} onClick={() => setSectionOpen(section.key, !open)}><span className="app-shell__nav-caret" aria-hidden="true">▾</span></button>;
    return <div key={section.key} className={`app-shell__nav-group ${open ? 'is-open' : ''}`}>
      {main
        ? <div className={`app-shell__nav-section-head ${childActive && !open ? 'has-active-child' : ''}`}>
            <NavLink to={main.route} title={main.label} className={navLinkClass()} onClick={() => setSectionOpen(section.key, true)}><span className="app-shell__nav-icon">{icon}</span><span className="app-shell__nav-label">{main.label}</span></NavLink>
            {sidebarExpanded ? caret : null}
          </div>
        : <button type="button" className={`app-shell__nav-link app-shell__nav-group-toggle ${childActive && !open ? 'is-active' : ''}`} title={section.label} aria-expanded={open} onClick={() => setSectionOpen(section.key, !open)}>
            <span className="app-shell__nav-icon">{icon}</span><span className="app-shell__nav-label">{section.label}</span><span className="app-shell__nav-caret" aria-hidden="true">▾</span>
          </button>}
      {open ? <div className="app-shell__nav-children">{children.map((child) => <NavLink key={child.route} to={child.route} title={child.label} className={navLinkClass(true)}><span className="app-shell__nav-icon">{child.icon}</span><span className="app-shell__nav-label">{child.label}</span></NavLink>)}</div> : null}
    </div>;
  };
  const clinicalRows = arrangeNav(clinicalMenus.map((item) => ({ route: item.route, label: item.label, icon: <ClinicalIcon route={item.route} /> })), clinicalSections);
  const pharmacyDashboardMenu = managementMenus.find((item) => item.route === '/pharmacy-dashboard');
  const pharmacyBillingMenu = managementMenus.find((item) => item.route === '/pharmacy-billing');
  const otherManagementMenus = managementMenus.filter((item) => item.route !== '/pharmacy-dashboard' && item.route !== '/pharmacy-billing');
  const managementRows = arrangeNav(otherManagementMenus.map((item) => ({ route: item.route, label: item.label, icon: <ManagementIcon route={item.route} /> })), managementSections);

  return (
    <div
      className={`app-shell ${sidebarExpanded ? 'is-sidebar-expanded' : 'is-sidebar-collapsed'} ${location.pathname.startsWith('/patients') ? 'is-patients-page' : ''}`}
    >
      {sidebarExpanded ? <button type="button" className="app-shell__backdrop" aria-label="Close menu" onClick={() => setSidebarExpanded(false)} /> : null}
      <aside className="app-shell__sidebar">
        <div className="app-shell__sidebar-top">
          <div className="app-shell__sidebar-mark" title="Medora">
            <img src={medoraHorizontalLogo} alt="" />
          </div>
          {sidebarExpanded ? (
            <label className="app-shell__menu-search">
              <span className="app-shell__menu-search-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="16" height="16">
                  <path
                    fill="currentColor"
                    d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"
                  />
                </svg>
              </span>
              <input
                type="search"
                value={menuSearch}
                onChange={(event) => setMenuSearch(event.target.value)}
                placeholder="Search menu..."
                aria-label="Search menu"
              />
            </label>
          ) : (
            <button
              type="button"
              className="app-shell__menu-search-btn"
              title="Search menu"
              aria-label="Search menu"
              onClick={() => setSidebarExpanded(true)}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"
                />
              </svg>
            </button>
          )}
        </div>

        <nav className="app-shell__nav" aria-label="Main">
          {(!searchQuery || 'main'.includes(searchQuery)) && <span className="app-shell__nav-heading">Main</span>}
          {rootMenus.filter((item) => item.route === '/').map((item) => <NavLink key={item.id} to={item.route} end title={item.label} className={({ isActive }) => `app-shell__nav-link ${isActive ? 'is-active' : ''}`}><span className="app-shell__nav-icon"><RouteIcon route={item.route} icon={item.icon} /></span><span className="app-shell__nav-label">{item.label}</span></NavLink>)}
          {pharmacyDashboardMenu && <NavLink to={pharmacyDashboardMenu.route} title={pharmacyDashboardMenu.label} className={navLinkClass()}><span className="app-shell__nav-icon"><ManagementIcon route={pharmacyDashboardMenu.route} /></span><span className="app-shell__nav-label">{pharmacyDashboardMenu.label}</span></NavLink>}
          {pharmacyBillingMenu && <NavLink to={pharmacyBillingMenu.route} title={pharmacyBillingMenu.label} className={navLinkClass()}><span className="app-shell__nav-icon"><ManagementIcon route={pharmacyBillingMenu.route} /></span><span className="app-shell__nav-label">{pharmacyBillingMenu.label}</span></NavLink>}
          {clinicalMenus.length > 0 && <><span className="app-shell__nav-heading">Clinical</span>{clinicalRows.map(renderNavRow)}</>}
          {(rootMenus.some((item) => item.route !== '/') || otherManagementMenus.length > 0) && <span className="app-shell__nav-heading">Management</span>}
          {managementRows.map(renderNavRow)}
          {rootMenus.filter((item) => item.route !== '/').map((item) => {
            const children = visibleChildrenByParent.get(item.id) || [];
            if (!children.length) {
              return (
                <NavLink
                  key={item.id}
                  to={item.route}
                  end={item.route === '/'}
                  title={item.label}
                  className={({ isActive }) =>
                    `app-shell__nav-link ${isActive ? 'is-active' : ''}`
                  }
                >
                  <span className="app-shell__nav-icon"><RouteIcon route={item.route} icon={item.icon} /></span>
                  <span className="app-shell__nav-label">{item.label}</span>
                </NavLink>
              );
            }

            const groupOpen = Boolean(openGroups[item.id]);
            const groupActive = children.some((child) =>
              isRouteActive(location.pathname, child.route),
            );

            return (
              <div key={item.id} className={`app-shell__nav-group ${groupOpen ? 'is-open' : ''}`}>
                <button
                  type="button"
                  className={`app-shell__nav-link app-shell__nav-group-toggle ${groupActive ? 'is-active' : ''}`}
                  title={item.label}
                  aria-expanded={groupOpen}
                  onClick={() => toggleGroup(item.id)}
                >
                  <span className="app-shell__nav-icon"><RouteIcon route={item.route} icon={item.icon} /></span>
                  <span className="app-shell__nav-label">{item.label}</span>
                  <span className="app-shell__nav-caret" aria-hidden="true">
                    ▾
                  </span>
                </button>

                {groupOpen ? (
                  <div className="app-shell__nav-children">
                    {children.map((child) => (
                      <NavLink
                        key={child.id}
                        to={child.route}
                        title={child.label}
                        className={({ isActive }) =>
                          `app-shell__nav-link app-shell__nav-link--child ${isActive ? 'is-active' : ''}`
                        }
                      >
                        <span className="app-shell__nav-icon"><RouteIcon route={child.route} icon={child.icon} /></span>
                        <span className="app-shell__nav-label">{child.label}</span>
                      </NavLink>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
          {searchQuery && !rootMenus.length && !clinicalMenus.length && !managementMenus.length ? (
            <p className="app-shell__menu-empty">No menu found</p>
          ) : null}
          {user && (!searchQuery || 'raise ticket'.includes(searchQuery)) && <><span className="app-shell__nav-heading">Account</span><NavLink to="/support-tickets" className={({ isActive }) => `app-shell__nav-link ${isActive ? 'is-active' : ''}`}><span className="app-shell__nav-icon"><RouteIcon route="/support-tickets" icon="menus" /></span><span className="app-shell__nav-label">Raise Ticket</span></NavLink></>}
        </nav>

      </aside>

      <div className="app-shell__main">
        <header className="app-shell__header">
          <div className="app-shell__header-left">
            <button
              type="button"
              className="app-shell__menu-btn"
              onClick={() => setSidebarExpanded((open) => !open)}
              aria-label={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
              aria-expanded={sidebarExpanded}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path
                  d="M4 7h16M4 12h16M4 17h16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <strong className="app-shell__page-title">{pageTitle}</strong>
            <span className="app-shell__hospital-name" title="Hospital">{hospitalName}</span>
          </div>
          <div className="app-shell__header-right">
            {canSearchPatients ? (
              <PatientSearchField
                required={false}
                label=""
                onSelect={(patient) => navigate(`/patients/${patient.id}`)}
              />
            ) : null}
            <button type="button" onClick={() => setChatOpen(true)} className="app-shell__notification-btn" aria-label="Staff chat" title="Staff chat">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-5.5a9 9 0 0 1-.9-4A8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8v.5Z" /></svg>
            </button>
            <NavLink
              to="/notifications"
              className="app-shell__notification-btn"
              aria-label={
                unreadNotifications > 0
                  ? `Notifications, ${unreadNotifications} unread`
                  : 'Notifications'
              }
              title="Notifications"
            >
              <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6.2 9.8a5.8 5.8 0 0 1 11.6 0c0 4.1 1.4 5.3 1.4 5.3H4.8s1.4-1.2 1.4-5.3Z"
                />
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M10 18.4a2 2 0 0 0 4 0"
                />
              </svg>
              {unreadNotifications > 0 ? (
                <span className="app-shell__notification-badge">
                  {unreadNotifications > 99 ? '99+' : unreadNotifications}
                </span>
              ) : null}
            </NavLink>
            <details className="app-shell__account-menu">
              <summary className="app-shell__avatar" title={user?.fullName || 'Account menu'} aria-label="Account menu">{(user?.fullName || 'M').split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</summary>
              <div className="app-shell__account-popover">
                <strong>{user?.fullName}</strong>
                <span>{user?.roleCodes.join(', ') || 'User'}</span>
                <NavLink to="/account/security">Account security</NavLink>
                <button type="button" onClick={() => setLogoutConfirmOpen(true)}>Logout</button>
              </div>
            </details>
          </div>
        </header>

        <main className="app-shell__content">
          <LicenseBanner />
          <Suspense
            fallback={
              <div className="app-shell__loading">
                <PageLoader label="Loading page…" />
              </div>
            }
          >
            <Outlet />
          </Suspense>

        </main>
      </div>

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
