import { PHARMACY_BILLING } from '../../lib/features';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { listSidebarScreens } from '../../components/layout/AppShell';
import { api, getErrorMessage } from '../../lib/api';
import { useHospitalName } from '../../lib/hospital';
import { hasPermission } from '../../lib/permissions';
import type { ApiResponse } from '../../types';
import { useAuth } from '../auth/AuthContext';
import { menusApi } from '../menus/menus.api';
import './DashboardPage.css';

type Summary = {
  today: string;
  patients?: { total: number; today: number; month: number };
  opToday?: { total: number; waiting: number; withDoctor: number; seen: number; checkedOut: number; cancelled: number };
  weeklyOp?: Array<{ day: string; visits: number }>;
  doctorsToday?: Array<{ id: number; name: string; total: number; waiting: number; seen: number }>;
  topDoctors?: Array<{ id: number; name: string; specialization: string | null; visits: number }>;
  inpatient?: { admitted: number; admittedToday: number; dischargedToday: number; beds: number; bedsFree: number };
  prescriptionsToday?: number;
  appointmentsToday?: Array<{ id: number; time: string; status: string; patientName: string; doctorName: string | null }>;
  collections?: { today: number; month: number; receiptsToday: number };
  receivables?: { due: number; invoices: number };
  recentActivity?: Array<{ id: number; action: string; summary: string; at: string; byName: string | null; patientId: number }>;
};

const rupees = (value: number) => `₹ ${Math.round(value).toLocaleString('en-IN')}`;
/** Icon for a screen the user added as a shortcut (falls back to a generic box). */
const ROUTE_ICON: Record<string, string> = {
  '/patients': 'users', '/vaccination': 'activity', '/inpatient': 'bed', '/checkin': 'queue', '/emergency': 'activity',
  '/surgery': 'steth', '/laboratory': 'activity', '/radiology': 'activity', '/pharmacy': 'pill', '/appointments': 'calendar',
  '/prescriptions': 'rx', '/billing': 'card', '/inpatient-billing': 'invoice', '/reports': 'chart', '/doctors': 'doctor',
  '/users': 'shield', '/hospital-profile': 'building', '/suppliers': 'box', '/medical-certificates': 'rx',
};

const ICONS: Record<string, string> = {
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m14-17a4 4 0 0 1 0 8m6 9v-2a4 4 0 0 0-3-3.87M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  queue: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  bed: 'M3 3v18m0-6h18v6m0-6V9a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v6m0-3h14',
  rx: 'M7 3h10l4 4v14H3V3h4Zm2 6h6m-6 4h8m-8 4h5',
  rupee: 'M6 4h12M6 9h12M6 4c5 0 7 2 7 5s-3 5-7 5l8 6',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  userPlus: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm10-3v6m3-3h-6',
  checkin: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  calendar: 'M7 2v4m10-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.3-4.3',
  steth: 'M5 3v6a5 5 0 0 0 10 0V3M10 14v3a4 4 0 0 0 8 0v-1M18 16a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  pill: 'M10.5 20.5a5 5 0 0 1-7-7l6-6a5 5 0 0 1 7 7l-6 6ZM8.5 8.5l7 7',
  box: 'M21 8 12 3 3 8v8l9 5 9-5V8ZM3 8l9 5 9-5M12 13v8',
  invoice: 'M5 2v20l2.5-1.5L10 22l2-1.5 2 1.5 2.5-1.5L19 22V2l-2.5 1.5L14 2l-2 1.5L10 2 7.5 3.5 5 2ZM8 8h8M8 12h8M8 16h5',
  card: 'M2 6h20v12H2zM2 10h20M6 15h4',
  chart: 'M3 3v18h18M7 16v-5m5 5V7m5 9v-4',
  doctor: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 10v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M12 14v4m-2-2h4',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z',
  building: 'M3 21h18M5 21V7l7-4 7 4v14M9 9h1m4 0h1M9 13h1m4 0h1M10 21v-4h4v4',
};
export const DashboardIcon = ({ name }: { name: keyof typeof ICONS }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;

export function DashboardStatCard({ icon, tone, value, label, helper, to }: { icon: keyof typeof ICONS; tone: string; value: ReactNode; label: string; helper: string; to: string }) {
  return <Link to={to} className="dash-stat"><span className={`dash-stat__icon dash-tone--${tone}`}><DashboardIcon name={icon} /></span>
    <span className="dash-stat__body"><strong>{value}</strong><span>{label}</span><small>{helper}</small></span></Link>;
}

export function DashboardPanel({ title, action, children, className = '' }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`dash-panel ${className}`}><header><h2>{title}</h2>{action}</header>{children}</section>;
}

function WeeklyChart({ data }: { data: Array<{ day: string; visits: number }> }) {
  const width = 520; const height = 160; const max = Math.max(1, ...data.map((d) => d.visits));
  const step = width / Math.max(data.length - 1, 1);
  const points = data.map((d, i) => ({ ...d, x: i * step, y: height - (d.visits / max) * (height - 24) - 12 }));
  const line = points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');
  const area = `${line} L ${width} ${height} L 0 ${height} Z`;
  return <svg className="dash-chart" viewBox={`-14 -18 ${width + 28} ${height + 44}`} preserveAspectRatio="none" role="img" aria-label="OP visits in the last 7 days">
    {[0, 1, 2, 3].map((i) => <line key={i} x1="0" x2={width} y1={12 + ((height - 12) / 3) * i} y2={12 + ((height - 12) / 3) * i} stroke="#e9ecef" />)}
    <path d={area} fill="var(--color-primary, #168447)" opacity="0.12" />
    <path d={line} fill="none" stroke="var(--color-primary, #168447)" strokeWidth="2.5" />
    {points.map((p) => <g key={p.day}><circle cx={p.x} cy={p.y} r="4" fill="var(--color-primary, #168447)" /><text x={p.x} y={p.y - 9} textAnchor="middle" fontSize="11" fill="#333">{p.visits}</text>
      <text x={p.x} y={height + 20} textAnchor="middle" fontSize="11" fill="#6c757d">{new Date(`${p.day}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' })}</text></g>)}
  </svg>;
}

function Donut({ parts }: { parts: Array<{ label: string; value: number; color: string }> }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  let acc = 0;
  const stops = parts.map((p) => { const from = acc; acc += total ? (p.value / total) * 100 : 0; return `${p.color} ${from}% ${acc}%`; });
  return <div className="dash-donut-wrap">
    <div className="dash-donut" style={{ background: total ? `conic-gradient(${stops.join(', ')})` : '#e9ecef' }}><div><strong>{total}</strong><span>Total</span></div></div>
    <ul className="dash-legend">{parts.map((p) => <li key={p.label}><span style={{ background: p.color }} />{p.label}<strong>{p.value}{total ? ` (${Math.round((p.value / total) * 100)}%)` : ''}</strong></li>)}</ul>
  </div>;
}

const activityLabel = (action: string) => action.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const hospitalName = useHospitalName();
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = () => api.get<ApiResponse<Summary>>('/dashboard/summary')
      .then((r) => { if (active) { setData(r.data.data); setError(''); } })
      .catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load dashboard figures')); });
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const can = (permission: string) => hasPermission(user, permission);
  /** One tap to the screens in the agreed scope, grouped by who uses them; only what the user may open is shown. */
  const quickGroups: Array<{ title: string; items: Array<{ label: string; hint: string; to: string; icon: keyof typeof ICONS; ok: boolean }> }> = [
    { title: 'Front desk', items: [
      { label: 'Register patient', hint: 'New UHID', to: '/patients/new', icon: 'userPlus', ok: can('patients.create') },
      { label: 'OP check-in', hint: 'Token & vitals', to: '/checkin/new', icon: 'checkin', ok: can('visits.checkin') },
      { label: 'Book appointment', hint: 'Doctor-wise slots', to: '/appointments/new', icon: 'calendar', ok: can('appointments.create') },
      { label: 'Find patient', hint: 'Records & history', to: '/patients', icon: 'search', ok: can('patients.view') },
    ] },
    // Billing: each tile opens that bill straight away (lab / imaging open the bill window on their screen).
    { title: 'Billing', items: [
      { label: 'Lab bill', hint: 'Tests only, pay & go', to: '/laboratory?bill=1', icon: 'activity', ok: can('billing.create') && can('laboratory.view') },
      { label: 'Imaging bill', hint: 'X-ray, scan, pay & go', to: '/radiology?bill=1', icon: 'activity', ok: can('billing.create') && can('radiology.view') },
      { label: 'OP bill', hint: 'Consultation & services', to: '/checkin', icon: 'invoice', ok: can('billing.create') },
      { label: 'Other bills & payments', hint: 'Invoices, dues, refunds', to: '/billing', icon: 'card', ok: can('billing.view') },
    ] },
    { title: 'Medicines', items: [
      PHARMACY_BILLING
        ? { label: 'Pharmacy', hint: 'Dispense & stock', to: '/pharmacy', icon: 'pill', ok: can('pharmacy.inventory.view') || can('pharmacy.view') }
        : { label: 'Medicines', hint: 'List doctors prescribe from', to: '/medicines', icon: 'pill', ok: can('pharmacy.inventory.create') || can('pharmacy.create') },
      { label: 'Purchase entry', hint: 'Suppliers & orders', to: '/suppliers', icon: 'box', ok: PHARMACY_BILLING && can('pharmacy.procurement.view') },
    ] },
    { title: 'Inpatient', items: [
      { label: 'Admissions', hint: 'Beds & discharge', to: '/inpatient', icon: 'bed', ok: can('inpatient.view') },
      { label: 'Inpatient bill', hint: 'Room & charges', to: '/inpatient-billing', icon: 'invoice', ok: can('inpatient_billing.view') },
    ] },
    { title: 'Management', items: [
      { label: 'Reports', hint: 'Daily & monthly', to: '/reports', icon: 'chart', ok: can('operations.view') },
      { label: 'Doctors', hint: 'Profiles & fees', to: '/doctors', icon: 'doctor', ok: can('doctors.view') },
      { label: 'Users & roles', hint: 'Staff access', to: '/users', icon: 'shield', ok: can('users.view') },
      { label: 'Hospital profile', hint: 'Letterhead & GST', to: '/hospital-profile', icon: 'building', ok: can('hospital_profile.view') },
    ] },
  ].map((g) => ({ ...g, items: g.items.filter((i) => i.ok) })).filter((g) => g.items.length);
  const quick = quickGroups.flatMap((g) => g.items);
  // Each user picks which shortcuts they see; the choice is kept in this browser.
  const prefKey = `medora.dashboard.hiddenShortcuts.${user?.id ?? 'anon'}`;
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try { return new Set<string>(JSON.parse(window.localStorage.getItem(prefKey) || '[]')); } catch { return new Set<string>(); }
  });
  const [editing, setEditing] = useState(false);
  const toggleShortcut = (key: string) => setHidden((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    try { window.localStorage.setItem(prefKey, JSON.stringify([...next])); } catch { /* storage blocked: choice lasts for this visit */ }
    return next;
  });
  const resetShortcuts = () => { setHidden(new Set()); try { window.localStorage.removeItem(prefKey); } catch { /* ignore */ } };
  const addedKey = `medora.dashboard.addedShortcuts.${user?.id ?? 'anon'}`;
  const [added, setAdded] = useState<string[]>(() => {
    try { const value = JSON.parse(window.localStorage.getItem(addedKey) || '[]'); return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []; } catch { return []; }
  });
  const [screens, setScreens] = useState<Array<{ route: string; label: string; section: string }>>([]);
  useEffect(() => { void menusApi.listNav().then((menus) => setScreens(listSidebarScreens(menus, user))).catch(() => setScreens([])); }, [user]);
  const saveAdded = (next: string[]) => { setAdded(next); try { window.localStorage.setItem(addedKey, JSON.stringify(next)); } catch { /* storage blocked */ } };
  // Only screens the user can still open are shown (a role change removes them automatically).
  const has = (route: string) => screens.some((x) => x.route === route);
  /** Everyday tasks offered under "+ Add shortcut", each opening the right form; shown only if the user may do it. */
  const mainTasks: Array<{ label: string; hint: string; to: string; icon: keyof typeof ICONS; ok: boolean }> = [
    { label: 'New OP registration', hint: 'Register patient, UHID', to: '/patients/new', icon: 'userPlus', ok: can('patients.create') },
    { label: 'OP check-in', hint: 'Token & vitals', to: '/checkin/new', icon: 'checkin', ok: can('visits.checkin') },
    { label: 'OP bill', hint: 'From the OPD list', to: '/checkin', icon: 'invoice', ok: can('billing.create') },
    { label: 'OPD list', hint: "Today's patients", to: '/checkin', icon: 'queue', ok: has('/checkin') },
    { label: 'New appointment', hint: 'Book a slot', to: '/appointments/new', icon: 'calendar', ok: can('appointments.create') },
    { label: 'Emergency case', hint: 'ER triage', to: '/emergency', icon: 'activity', ok: has('/emergency') },
    { label: 'New admission', hint: 'Admit & allot bed', to: '/inpatient', icon: 'bed', ok: has('/inpatient') },
    { label: 'IP bill / room charges', hint: 'Inpatient billing', to: '/inpatient-billing', icon: 'invoice', ok: has('/inpatient-billing') },
    { label: 'Vaccination', hint: 'Give & bill vaccines', to: '/vaccination', icon: 'activity', ok: has('/vaccination') },
    { label: 'Lab tests', hint: 'Orders & reports', to: '/laboratory', icon: 'activity', ok: has('/laboratory') },
    { label: 'X-ray / scan', hint: 'Radiology', to: '/radiology', icon: 'activity', ok: has('/radiology') },
    { label: 'Dispense medicines', hint: 'Pharmacy', to: '/pharmacy', icon: 'pill', ok: PHARMACY_BILLING && has('/pharmacy') },
    { label: 'Medicine list', hint: 'Add or correct names', to: '/medicines', icon: 'pill', ok: !PHARMACY_BILLING && has('/medicines') },
    { label: 'Collect payment / refund', hint: 'Bills & receipts', to: '/billing', icon: 'card', ok: can('billing.view') },
    { label: 'Medical certificate', hint: 'Fitness, leave', to: '/medical-certificates', icon: 'rx', ok: has('/medical-certificates') },
    { label: 'Purchase entry', hint: 'Stock from supplier', to: '/pharmacy/procurement', icon: 'box', ok: PHARMACY_BILLING && can('pharmacy.procurement.create') },
    { label: 'Add doctor', hint: 'Profile & fees', to: '/doctors/new', icon: 'doctor', ok: can('doctors.create') },
    { label: 'Add staff user', hint: 'Login & role', to: '/users/new', icon: 'shield', ok: can('users.create') },
    { label: 'Add service / charge', hint: 'Price list', to: '/services/new', icon: 'invoice', ok: can('services.create') },
  ].filter((t) => t.ok);
  // One catalogue (main tasks first, then every sidebar screen); a shortcut is stored as "route#label".
  const idOf = (item: { to: string; label: string }) => `${item.to}#${item.label}`;
  const catalog = [
    ...mainTasks.map((t) => ({ ...t, group: 'Main tasks' })),
    ...screens.map((x) => ({ label: x.label, hint: x.section, to: x.route, icon: (ROUTE_ICON[x.route] ?? 'box') as keyof typeof ICONS, ok: true, group: x.section })),
  ];
  const findItem = (id: string) => catalog.find((c) => idOf(c) === id) ?? (id.includes('#') ? undefined : catalog.find((c) => c.to === id));
  // Only shortcuts the user can still open are shown (a role change removes them automatically).
  const myShortcuts = added.flatMap((id) => { const item = findItem(id); return item ? [{ ...item, custom: true, id }] : []; });
  const onDashboard = new Set([...quick.filter((q) => !hidden.has(q.to + q.label)).map(idOf), ...myShortcuts.map((m) => idOf(m))]);
  const addable = catalog.filter((c) => !onDashboard.has(idOf(c)));
  const allGroups: Array<{ title: string; items: Array<{ label: string; hint: string; to: string; icon: keyof typeof ICONS; ok: boolean; custom?: boolean }> }> = myShortcuts.length ? [{ title: 'My shortcuts', items: myShortcuts }, ...quickGroups] : quickGroups;
  const shownGroups = editing ? allGroups : allGroups.map((g) => ({ ...g, items: g.items.filter((i) => i.custom || !hidden.has(i.to + i.label)) })).filter((g) => g.items.length);

  const op = data?.opToday;
  const stats = [
    data?.patients && <DashboardStatCard key="p" icon="users" tone="green" value={data.patients.total.toLocaleString('en-IN')} label="Total patients" helper={`${data.patients.today} registered today`} to="/patients" />,
    op && <DashboardStatCard key="o" icon="queue" tone="blue" value={op.total} label="OP visits today" helper={`${op.waiting} waiting · ${op.withDoctor} with doctor`} to="/checkin" />,
    data?.inpatient && <DashboardStatCard key="i" icon="bed" tone="orange" value={data.inpatient.admitted} label="In-patients" helper={`${data.inpatient.bedsFree} of ${data.inpatient.beds} beds free`} to="/inpatient" />,
    data?.prescriptionsToday !== undefined && <DashboardStatCard key="r" icon="rx" tone="purple" value={data.prescriptionsToday} label="Prescriptions today" helper="OP prescriptions written" to="/op-queue" />,
    data?.collections && <DashboardStatCard key="c" icon="rupee" tone="teal" value={rupees(data.collections.today)} label="Collection today" helper={`${data.collections.receiptsToday} receipts`} to="/billing" />,
  ].filter(Boolean);

  return <div className="dash">
    <div className="dash-head">
      <p className="dash-welcome">Welcome, <strong>{user?.fullName || 'Team'}</strong> · {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}<span className="sr-only"> · {hospitalName}</span></p>
    </div>
    {error ? <p className="dash-error" role="alert">{error}</p> : null}
    {!data && !error ? <p className="dash-muted">Loading today's figures…</p> : null}

    {stats.length ? <section className="dash-stats">{stats}</section> : null}

    {allGroups.length ? <section className={`dash-panel dash-actions${editing ? ' is-editing' : ''}`}>
      <header>
        <h2>Quick actions{editing ? <small> · tick the shortcuts to show</small> : null}</h2>
        <div className="dash-actions__tools">
          {editing && addable.length ? <select className="dash-actions__add" aria-label="Add a shortcut" value="" onChange={(e) => { if (e.target.value) saveAdded([...added, e.target.value]); }}>
            <option value="">+ Add shortcut…</option>
            {['Main tasks', 'Clinical', 'Management'].map((group) => { const options = addable.filter((x) => x.group === group); return options.length ? <optgroup key={group} label={group === 'Main tasks' ? 'Main tasks' : `${group} screens`}>{options.map((x) => <option key={idOf(x)} value={idOf(x)}>{x.label}</option>)}</optgroup> : null; })}
          </select> : null}
          {editing ? <button type="button" className="dash-actions__btn dash-actions__btn--plain" onClick={resetShortcuts}>Show all</button> : null}
          <button type="button" className="dash-actions__btn" aria-pressed={editing} onClick={() => setEditing((v) => !v)}>{editing ? 'Done' : 'Edit'}</button>
        </div>
      </header>
      {shownGroups.length ? <div className="dash-actions__groups">{shownGroups.map((g) => <div key={g.title} className="dash-actions__group">
        <h3>{g.title}</h3>
        <div className="dash-actions__grid">{g.items.map((q) => {
          const key = (q as { custom?: boolean }).custom ? `my:${q.to}#${q.label}` : q.to + q.label;
          const body = <><span className="dash-action__icon"><DashboardIcon name={q.icon} /></span><span><strong>{q.label}</strong><small>{q.hint}</small></span></>;
          if (editing && q.custom) return <div key={key} className="dash-action dash-action--pick">{body}<button type="button" className="dash-action__remove" aria-label={`Remove ${q.label}`} onClick={() => saveAdded(added.filter((id) => id !== (q as { id?: string }).id))}>×</button></div>;
          return editing
            ? <label key={key} className={`dash-action dash-action--pick${hidden.has(key) ? ' is-off' : ''}`}><input type="checkbox" checked={!hidden.has(key)} onChange={() => toggleShortcut(key)} />{body}</label>
            : <Link key={key} to={q.to} className="dash-action">{body}</Link>;
        })}</div>
      </div>)}</div> : <p className="dash-muted">No shortcuts selected. Click <strong>Edit</strong> to choose the ones you use.</p>}
    </section> : null}

    {data ? <section className="dash-row dash-row--3">
      {data.weeklyOp ? <DashboardPanel title="Overview" action={<Link to="/checkin">OPD list</Link>}>
        <div className="dash-kpis">
          {data.patients ? <div><span>New patients (month)</span><strong>{data.patients.month}</strong></div> : null}
          {op ? <div><span>Seen today</span><strong>{op.seen + op.checkedOut}</strong></div> : null}
          {data.collections ? <div><span>Collection (month)</span><strong>{rupees(data.collections.month)}</strong></div> : null}
          {data.receivables ? <div><span>Pending dues</span><strong>{rupees(data.receivables.due)}</strong></div> : null}
          {data.inpatient ? <div><span>Admitted / discharged today</span><strong>{data.inpatient.admittedToday} / {data.inpatient.dischargedToday}</strong></div> : null}
        </div>
        <p className="dash-caption">OP visits, last 7 days</p>
        <WeeklyChart data={data.weeklyOp} />
      </DashboardPanel> : null}

      {data.appointmentsToday ? <DashboardPanel title="Today's appointments" action={<Link to="/appointments">View all</Link>}>
        {data.appointmentsToday.length ? <ul className="dash-list">{data.appointmentsToday.slice(0, 6).map((a) => <li key={a.id}>
          <span className="dash-avatar">{a.patientName.charAt(0).toUpperCase()}</span>
          <div><strong>{a.patientName}</strong><small>{a.doctorName || 'Doctor not set'} · {a.status.replace(/_/g, ' ')}</small></div>
          <span className="dash-pill">{a.time}</span></li>)}</ul> : <p className="dash-empty">No appointments booked for today.</p>}
        {data.appointmentsToday.length > 6 ? <Link to="/appointments" className="dash-more">+{data.appointmentsToday.length - 6} more</Link> : null}
      </DashboardPanel> : null}

      {data.doctorsToday ? <DashboardPanel title="Doctors' OP today" action={<Link to="/op-queue">Doctor queue</Link>}>
        {data.doctorsToday.length ? <div className="dash-table-wrap"><table className="dash-table"><thead><tr><th>Doctor</th><th>Waiting</th><th>Seen</th><th>Total</th></tr></thead>
          <tbody>{data.doctorsToday.map((d) => <tr key={d.id} onClick={() => navigate(`/op-queue?doctorId=${d.id}`)}><td>{d.name}</td><td className={d.waiting ? 'is-warn' : ''}>{d.waiting}</td><td>{d.seen}</td><td>{d.total}</td></tr>)}</tbody></table></div>
          : <p className="dash-empty">No OP check-ins yet today.</p>}
      </DashboardPanel> : null}
    </section> : null}

    {data ? <section className="dash-row dash-row--3">
      {data.recentActivity ? <DashboardPanel title="Recent activity">
        {data.recentActivity.length ? <ul className="dash-activity">{data.recentActivity.map((a) => <li key={a.id}>
          <span className="dash-stat__icon dash-tone--green dash-activity__icon"><DashboardIcon name="activity" /></span>
          <div><Link to={`/patients/${a.patientId}`}>{a.summary || activityLabel(a.action)}</Link>
            <small>{new Date(a.at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}{a.byName ? ` · ${a.byName}` : ''}</small></div></li>)}</ul>
          : <p className="dash-empty">No activity recorded yet.</p>}
      </DashboardPanel> : null}

      {op ? <DashboardPanel title="OP status today" action={<Link to="/checkin">Check-in list</Link>}>
        <Donut parts={[
          { label: 'Waiting', value: op.waiting, color: '#ffb300' },
          { label: 'With doctor', value: op.withDoctor, color: '#0f6334' },
          { label: 'Seen', value: op.seen, color: '#43a047' },
          { label: 'Checked out', value: op.checkedOut, color: '#90a4ae' },
        ]} />
      </DashboardPanel> : null}

      {data.topDoctors ? <DashboardPanel title="Top doctors this month">
        {data.topDoctors.length ? <ol className="dash-top">{data.topDoctors.map((d, i) => <li key={d.id}><span className={`dash-rank dash-rank--${i + 1}`}>{i + 1}</span>
          <div><strong>{d.name}</strong><small>{d.specialization || 'Consultant'}</small></div><span className="dash-top__count"><strong>{d.visits}</strong><small>OP visits</small></span></li>)}</ol>
          : <p className="dash-empty">No OP visits this month yet.</p>}
      </DashboardPanel> : null}
    </section> : null}

    {data && !stats.length && !quick.length ? <p className="dash-empty">No workspaces are assigned to your account. Ask an administrator to review your role.</p> : null}
  </div>;
}
