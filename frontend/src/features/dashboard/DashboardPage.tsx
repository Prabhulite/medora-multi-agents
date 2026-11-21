import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, getErrorMessage } from '../../lib/api';
import { useHospitalName } from '../../lib/hospital';
import { hasPermission } from '../../lib/permissions';
import type { ApiResponse } from '../../types';
import { useAuth } from '../auth/AuthContext';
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
const ICONS: Record<string, string> = {
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m14-17a4 4 0 0 1 0 8m6 9v-2a4 4 0 0 0-3-3.87M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  queue: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  bed: 'M3 3v18m0-6h18v6m0-6V9a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v6m0-3h14',
  rx: 'M7 3h10l4 4v14H3V3h4Zm2 6h6m-6 4h8m-8 4h5',
  rupee: 'M6 4h12M6 9h12M6 4c5 0 7 2 7 5s-3 5-7 5l8 6',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
};
const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;

function StatCard({ icon, tone, value, label, helper, to }: { icon: keyof typeof ICONS; tone: string; value: ReactNode; label: string; helper: string; to: string }) {
  return <Link to={to} className="dash-stat"><span className={`dash-stat__icon dash-tone--${tone}`}><Icon name={icon} /></span>
    <span className="dash-stat__body"><strong>{value}</strong><span>{label}</span><small>{helper}</small></span></Link>;
}

function Panel({ title, action, children, className = '' }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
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
    <path d={area} fill="var(--color-primary, #2196f3)" opacity="0.12" />
    <path d={line} fill="none" stroke="var(--color-primary, #2196f3)" strokeWidth="2.5" />
    {points.map((p) => <g key={p.day}><circle cx={p.x} cy={p.y} r="4" fill="var(--color-primary, #2196f3)" /><text x={p.x} y={p.y - 9} textAnchor="middle" fontSize="11" fill="#333">{p.visits}</text>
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
  const quick = [
    { label: 'Register patient', to: '/patients/new', ok: can('patients.create') },
    { label: 'OP check-in', to: '/checkin/new', ok: can('visits.checkin') },
    { label: 'Doctor queue', to: '/op-queue', ok: can('visits.consult') || can('visits.view') },
    { label: 'Admissions', to: '/inpatient', ok: can('inpatient.view') },
    { label: 'Inpatient bill', to: '/inpatient-billing', ok: can('inpatient_billing.view') },
    { label: 'OP billing', to: '/billing', ok: can('billing.view') },
    { label: 'Pharmacy', to: '/pharmacy', ok: can('pharmacy.inventory.view') },
    { label: 'Laboratory', to: '/laboratory', ok: can('laboratory.view') },
  ].filter((q) => q.ok);

  const op = data?.opToday;
  const stats = [
    data?.patients && <StatCard key="p" icon="users" tone="green" value={data.patients.total.toLocaleString('en-IN')} label="Total patients" helper={`${data.patients.today} registered today`} to="/patients" />,
    op && <StatCard key="o" icon="queue" tone="blue" value={op.total} label="OP visits today" helper={`${op.waiting} waiting · ${op.withDoctor} with doctor`} to="/checkin" />,
    data?.inpatient && <StatCard key="i" icon="bed" tone="orange" value={data.inpatient.admitted} label="In-patients" helper={`${data.inpatient.bedsFree} of ${data.inpatient.beds} beds free`} to="/inpatient" />,
    data?.prescriptionsToday !== undefined && <StatCard key="r" icon="rx" tone="purple" value={data.prescriptionsToday} label="Prescriptions today" helper="OP prescriptions written" to="/op-queue" />,
    data?.collections && <StatCard key="c" icon="rupee" tone="teal" value={rupees(data.collections.today)} label="Collection today" helper={`${data.collections.receiptsToday} receipts`} to="/billing" />,
  ].filter(Boolean);

  return <div className="dash">
    <div className="dash-head">
      <div><h1>{hospitalName}</h1><p>Welcome, {user?.fullName || 'Team'} · {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</p></div>
    </div>
    {error ? <p className="dash-error" role="alert">{error}</p> : null}
    {!data && !error ? <p className="dash-muted">Loading today's figures…</p> : null}

    {stats.length ? <section className="dash-stats">{stats}</section> : null}

    {data ? <section className="dash-row dash-row--3">
      {data.weeklyOp ? <Panel title="Overview" action={<Link to="/checkin">OPD list</Link>}>
        <div className="dash-kpis">
          {data.patients ? <div><span>New patients (month)</span><strong>{data.patients.month}</strong></div> : null}
          {op ? <div><span>Seen today</span><strong>{op.seen + op.checkedOut}</strong></div> : null}
          {data.collections ? <div><span>Collection (month)</span><strong>{rupees(data.collections.month)}</strong></div> : null}
          {data.receivables ? <div><span>Pending dues</span><strong>{rupees(data.receivables.due)}</strong></div> : null}
          {data.inpatient ? <div><span>Admitted / discharged today</span><strong>{data.inpatient.admittedToday} / {data.inpatient.dischargedToday}</strong></div> : null}
        </div>
        <p className="dash-caption">OP visits, last 7 days</p>
        <WeeklyChart data={data.weeklyOp} />
      </Panel> : null}

      {data.appointmentsToday ? <Panel title="Today's appointments" action={<Link to="/appointments">View all</Link>}>
        {data.appointmentsToday.length ? <ul className="dash-list">{data.appointmentsToday.slice(0, 6).map((a) => <li key={a.id}>
          <span className="dash-avatar">{a.patientName.charAt(0).toUpperCase()}</span>
          <div><strong>{a.patientName}</strong><small>{a.doctorName || 'Doctor not set'} · {a.status.replace(/_/g, ' ')}</small></div>
          <span className="dash-pill">{a.time}</span></li>)}</ul> : <p className="dash-empty">No appointments booked for today.</p>}
        {data.appointmentsToday.length > 6 ? <Link to="/appointments" className="dash-more">+{data.appointmentsToday.length - 6} more</Link> : null}
      </Panel> : null}

      {data.doctorsToday ? <Panel title="Doctors' OP today" action={<Link to="/op-queue">Doctor queue</Link>}>
        {data.doctorsToday.length ? <div className="dash-table-wrap"><table className="dash-table"><thead><tr><th>Doctor</th><th>Waiting</th><th>Seen</th><th>Total</th></tr></thead>
          <tbody>{data.doctorsToday.map((d) => <tr key={d.id} onClick={() => navigate(`/op-queue?doctorId=${d.id}`)}><td>{d.name}</td><td className={d.waiting ? 'is-warn' : ''}>{d.waiting}</td><td>{d.seen}</td><td>{d.total}</td></tr>)}</tbody></table></div>
          : <p className="dash-empty">No OP check-ins yet today.</p>}
      </Panel> : null}
    </section> : null}

    {data ? <section className="dash-row dash-row--3">
      {data.recentActivity ? <Panel title="Recent activity">
        {data.recentActivity.length ? <ul className="dash-activity">{data.recentActivity.map((a) => <li key={a.id}>
          <span className="dash-stat__icon dash-tone--green dash-activity__icon"><Icon name="activity" /></span>
          <div><Link to={`/patients/${a.patientId}`}>{a.summary || activityLabel(a.action)}</Link>
            <small>{new Date(a.at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}{a.byName ? ` · ${a.byName}` : ''}</small></div></li>)}</ul>
          : <p className="dash-empty">No activity recorded yet.</p>}
      </Panel> : null}

      {op ? <Panel title="OP status today" action={<Link to="/checkin">Check-in list</Link>}>
        <Donut parts={[
          { label: 'Waiting', value: op.waiting, color: '#ffb300' },
          { label: 'With doctor', value: op.withDoctor, color: '#2196f3' },
          { label: 'Seen', value: op.seen, color: '#43a047' },
          { label: 'Checked out', value: op.checkedOut, color: '#90a4ae' },
        ]} />
      </Panel> : null}

      {data.topDoctors ? <Panel title="Top doctors this month">
        {data.topDoctors.length ? <ol className="dash-top">{data.topDoctors.map((d, i) => <li key={d.id}><span className={`dash-rank dash-rank--${i + 1}`}>{i + 1}</span>
          <div><strong>{d.name}</strong><small>{d.specialization || 'Consultant'}</small></div><span className="dash-top__count"><strong>{d.visits}</strong><small>OP visits</small></span></li>)}</ol>
          : <p className="dash-empty">No OP visits this month yet.</p>}
      </Panel> : null}
    </section> : null}

    {quick.length ? <section className="dash-panel"><header><h2>Quick actions</h2></header>
      <div className="dash-quick">{quick.map((q) => <Link key={q.to} to={q.to}>{q.label}</Link>)}</div></section> : null}
    {data && !stats.length && !quick.length ? <p className="dash-empty">No workspaces are assigned to your account. Ask an administrator to review your role.</p> : null}
  </div>;
}
