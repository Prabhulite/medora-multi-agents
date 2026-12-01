/**
 * Report builder: the datasets staff can report on, and a SQL builder that only ever uses these fixed expressions.
 * User input chooses field keys, operators and values; values are always bound as parameters, never concatenated.
 */
export type FieldType = 'text' | 'number' | 'money' | 'date';
export interface ReportField { key: string; label: string; sql: string; type: FieldType; group?: boolean }
export interface ReportDataset { key: string; label: string; permission: string; from: string; where?: string; dateSql: string; dateLabel: string; fields: ReportField[]; defaultColumns: string[] }

const patientName = "CONCAT_WS(' ', p.first_name, p.last_name)";
const ageBand = "CASE WHEN p.age_years IS NULL THEN 'Unknown' WHEN p.age_years < 13 THEN '0-12' WHEN p.age_years < 18 THEN '13-17' WHEN p.age_years < 41 THEN '18-40' WHEN p.age_years < 61 THEN '41-60' ELSE '61+' END";
const day = (sql: string) => `DATE(${sql})`;
const month = (sql: string) => `DATE_FORMAT(${sql}, '%Y-%m')`;
const common = (dateSql: string, prefix = ''): ReportField[] => [
  { key: 'date', label: `${prefix}Date`, sql: day(dateSql), type: 'date', group: true },
  { key: 'month', label: `${prefix}Month`, sql: month(dateSql), type: 'text', group: true },
];
const patientFields: ReportField[] = [
  { key: 'uhid', label: 'UHID', sql: 'p.mrd_number', type: 'text' },
  { key: 'patient', label: 'Patient', sql: patientName, type: 'text' },
  { key: 'gender', label: 'Gender', sql: 'p.gender', type: 'text', group: true },
  { key: 'age_band', label: 'Age group', sql: ageBand, type: 'text', group: true },
];

export const DATASETS: ReportDataset[] = [
  {
    key: 'patients', label: 'Patient registrations', permission: 'patients.view', dateSql: 'p.registration_at', dateLabel: 'Registered',
    from: 'patients p LEFT JOIN registration_sources rs ON rs.id = p.registration_source_id', where: 'p.merged_into_patient_id IS NULL',
    fields: [...patientFields,
      { key: 'age', label: 'Age (years)', sql: 'p.age_years', type: 'number' },
      { key: 'blood_group', label: 'Blood group', sql: 'p.blood_group', type: 'text', group: true },
      { key: 'category', label: 'Patient category', sql: 'p.patient_category', type: 'text', group: true },
      { key: 'source', label: 'Registration source', sql: "COALESCE(rs.name, 'Unassigned')", type: 'text', group: true },
      { key: 'referred_by', label: 'Referred by', sql: 'p.referred_by', type: 'text', group: true },
      ...common('p.registration_at', 'Registration ')],
    defaultColumns: ['uhid', 'patient', 'gender', 'age', 'source', 'date'],
  },
  {
    key: 'op_visits', label: 'OP visits', permission: 'patients.view', dateSql: 'v.visit_at', dateLabel: 'Visit',
    from: 'patient_visits v JOIN patients p ON p.id = v.patient_id LEFT JOIN doctor_master d ON d.id = v.doctor_id LEFT JOIN departments dep ON dep.id = v.department_id',
    fields: [
      { key: 'visit_number', label: 'Visit no.', sql: 'v.visit_number', type: 'text' },
      { key: 'op_number', label: 'OP no.', sql: 'v.op_number', type: 'text' },
      ...patientFields,
      { key: 'doctor', label: 'Doctor', sql: "COALESCE(d.name, 'Unassigned')", type: 'text', group: true },
      { key: 'department', label: 'Department', sql: "COALESCE(dep.name, 'Unassigned')", type: 'text', group: true },
      { key: 'visit_type', label: 'Visit type', sql: 'v.visit_type', type: 'text', group: true },
      { key: 'status', label: 'Status', sql: 'v.status', type: 'text', group: true },
      { key: 'nature', label: 'Nature of visit', sql: 'v.nature_of_visit', type: 'text', group: true },
      { key: 'mlc', label: 'MLC', sql: "CASE WHEN v.is_mlc = 1 THEN 'Yes' ELSE 'No' END", type: 'text', group: true },
      { key: 'hour', label: 'Hour of day', sql: "LPAD(HOUR(v.visit_at), 2, '0')", type: 'text', group: true },
      { key: 'wait_minutes', label: 'Wait to consult (min)', sql: 'TIMESTAMPDIFF(MINUTE, v.visit_at, v.consultation_started_at)', type: 'number' },
      { key: 'consult_minutes', label: 'Consultation (min)', sql: 'TIMESTAMPDIFF(MINUTE, v.consultation_started_at, v.consultation_completed_at)', type: 'number' },
      ...common('v.visit_at', 'Visit ')],
    defaultColumns: ['visit_number', 'uhid', 'patient', 'doctor', 'department', 'status', 'date'],
  },
  {
    key: 'admissions', label: 'Admissions', permission: 'inpatient.view', dateSql: 'a.admitted_at', dateLabel: 'Admitted',
    from: 'admissions a JOIN patients p ON p.id = a.patient_id LEFT JOIN doctor_master d ON d.id = a.doctor_id LEFT JOIN departments dep ON dep.id = a.department_id LEFT JOIN beds b ON b.id = a.bed_id LEFT JOIN wards w ON w.id = b.ward_id',
    fields: [
      { key: 'admission_number', label: 'Admission no.', sql: 'a.admission_number', type: 'text' },
      ...patientFields,
      { key: 'doctor', label: 'Doctor', sql: "COALESCE(d.name, 'Unassigned')", type: 'text', group: true },
      { key: 'department', label: 'Department', sql: "COALESCE(dep.name, 'Unassigned')", type: 'text', group: true },
      { key: 'ward', label: 'Ward', sql: "COALESCE(w.name, '—')", type: 'text', group: true },
      { key: 'status', label: 'Status', sql: 'a.status', type: 'text', group: true },
      { key: 'discharged_on', label: 'Discharged on', sql: 'DATE(a.discharged_at)', type: 'date' },
      { key: 'stay_days', label: 'Length of stay (days)', sql: 'GREATEST(1, DATEDIFF(COALESCE(a.discharged_at, NOW()), a.admitted_at))', type: 'number' },
      ...common('a.admitted_at', 'Admission ')],
    defaultColumns: ['admission_number', 'uhid', 'patient', 'doctor', 'ward', 'status', 'date', 'stay_days'],
  },
  {
    key: 'bills', label: 'Bills (invoices)', permission: 'billing.view', dateSql: 'i.created_at', dateLabel: 'Billed',
    from: 'invoices i JOIN patients p ON p.id = i.patient_id LEFT JOIN users u ON u.id = i.created_by_id',
    fields: [
      { key: 'invoice_number', label: 'Bill no.', sql: 'i.invoice_number', type: 'text' },
      ...patientFields,
      { key: 'status', label: 'Status', sql: 'i.status', type: 'text', group: true },
      { key: 'subtotal', label: 'Subtotal', sql: 'i.subtotal', type: 'money' },
      { key: 'discount', label: 'Discount', sql: 'i.discount', type: 'money' },
      { key: 'tax', label: 'Tax', sql: 'i.tax', type: 'money' },
      { key: 'total', label: 'Total', sql: 'i.total', type: 'money' },
      { key: 'paid', label: 'Paid', sql: 'i.paid_amount', type: 'money' },
      { key: 'balance', label: 'Balance due', sql: 'i.balance_amount', type: 'money' },
      { key: 'billed_by', label: 'Billed by', sql: "COALESCE(u.full_name, '—')", type: 'text', group: true },
      ...common('i.created_at', 'Bill ')],
    defaultColumns: ['invoice_number', 'uhid', 'patient', 'status', 'total', 'paid', 'balance', 'date'],
  },
  {
    key: 'payments', label: 'Payments received', permission: 'billing.view', dateSql: 'pay.paid_at', dateLabel: 'Paid',
    from: 'payments pay JOIN invoices i ON i.id = pay.invoice_id JOIN patients p ON p.id = i.patient_id LEFT JOIN users u ON u.id = pay.created_by_id',
    fields: [
      { key: 'invoice_number', label: 'Bill no.', sql: 'i.invoice_number', type: 'text' },
      ...patientFields,
      { key: 'amount', label: 'Amount', sql: 'pay.amount', type: 'money' },
      { key: 'method', label: 'Method', sql: 'pay.method', type: 'text', group: true },
      { key: 'reference', label: 'Reference', sql: 'pay.reference_number', type: 'text' },
      { key: 'collected_by', label: 'Collected by', sql: "COALESCE(u.full_name, '—')", type: 'text', group: true },
      { key: 'hour', label: 'Hour of day', sql: "LPAD(HOUR(pay.paid_at), 2, '0')", type: 'text', group: true },
      ...common('pay.paid_at', 'Payment ')],
    defaultColumns: ['date', 'invoice_number', 'patient', 'method', 'amount', 'collected_by'],
  },
  {
    key: 'lab', label: 'Laboratory orders', permission: 'laboratory.view', dateSql: 'lo.ordered_at', dateLabel: 'Ordered',
    from: 'laboratory_orders lo JOIN patients p ON p.id = lo.patient_id LEFT JOIN doctor_master d ON d.id = lo.doctor_id',
    fields: [
      { key: 'order_number', label: 'Order no.', sql: 'lo.order_number', type: 'text' },
      ...patientFields,
      { key: 'test', label: 'Test', sql: 'lo.test_name_snapshot', type: 'text', group: true },
      { key: 'status', label: 'Status', sql: 'lo.status', type: 'text', group: true },
      { key: 'priority', label: 'Priority', sql: 'lo.priority', type: 'text', group: true },
      { key: 'doctor', label: 'Ordering doctor', sql: "COALESCE(d.name, '—')", type: 'text', group: true },
      { key: 'critical', label: 'Critical result', sql: "CASE WHEN lo.critical_result = 1 THEN 'Yes' ELSE 'No' END", type: 'text', group: true },
      { key: 'tat_minutes', label: 'Turnaround (min)', sql: 'TIMESTAMPDIFF(MINUTE, lo.ordered_at, lo.completed_at)', type: 'number' },
      ...common('lo.ordered_at', 'Order ')],
    defaultColumns: ['order_number', 'patient', 'test', 'status', 'priority', 'date', 'tat_minutes'],
  },
  {
    key: 'radiology', label: 'Radiology orders', permission: 'radiology.view', dateSql: 'ro.ordered_at', dateLabel: 'Ordered',
    from: 'radiology_orders ro JOIN patients p ON p.id = ro.patient_id LEFT JOIN radiology_modalities m ON m.id = ro.modality_id LEFT JOIN doctor_master d ON d.id = ro.doctor_id',
    fields: [
      { key: 'order_number', label: 'Order no.', sql: 'ro.order_number', type: 'text' },
      ...patientFields,
      { key: 'modality', label: 'Modality', sql: "COALESCE(m.modality_name, '—')", type: 'text', group: true },
      { key: 'study', label: 'Study', sql: 'ro.study_name', type: 'text', group: true },
      { key: 'status', label: 'Status', sql: 'ro.status', type: 'text', group: true },
      { key: 'priority', label: 'Priority', sql: 'ro.priority', type: 'text', group: true },
      { key: 'doctor', label: 'Ordering doctor', sql: "COALESCE(d.name, '—')", type: 'text', group: true },
      { key: 'tat_minutes', label: 'Order to report (min)', sql: 'TIMESTAMPDIFF(MINUTE, ro.ordered_at, ro.reported_at)', type: 'number' },
      ...common('ro.ordered_at', 'Order ')],
    defaultColumns: ['order_number', 'patient', 'modality', 'study', 'status', 'date'],
  },
  {
    key: 'tpa', label: 'Insurance / TPA cases', permission: 'tpa.view', dateSql: 'c.created_at', dateLabel: 'Opened',
    from: 'tpa_cases c JOIN patients p ON p.id = c.patient_id JOIN credit_companies co ON co.id = c.company_id',
    fields: [
      { key: 'case_number', label: 'Case no.', sql: 'c.case_number', type: 'text' },
      ...patientFields,
      { key: 'insurer', label: 'Insurer', sql: 'co.name', type: 'text', group: true },
      { key: 'tpa', label: 'TPA', sql: "COALESCE(c.tpa_name, '—')", type: 'text', group: true },
      { key: 'status', label: 'Status', sql: 'c.status', type: 'text', group: true },
      { key: 'requested', label: 'Requested', sql: 'c.requested_amount', type: 'money' },
      { key: 'approved', label: 'Approved', sql: 'c.approved_amount', type: 'money' },
      { key: 'final_bill', label: 'Final bill', sql: 'c.final_bill_amount', type: 'money' },
      { key: 'final_approved', label: 'Final approved', sql: 'c.final_approved_amount', type: 'money' },
      { key: 'deductions', label: 'Deductions', sql: 'c.deductions', type: 'money' },
      { key: 'settled', label: 'Received', sql: 'c.settled_amount', type: 'money' },
      ...common('c.created_at', 'Case ')],
    defaultColumns: ['case_number', 'patient', 'insurer', 'status', 'requested', 'approved', 'settled', 'date'],
  },
];

export type Aggregate = { fn: 'count' | 'sum' | 'avg' | 'min' | 'max'; field?: string };
export type FilterOp = 'eq' | 'neq' | 'contains' | 'gte' | 'lte';
export interface ReportFilter { field: string; op: FilterOp; value: string }
export interface ReportDefinition {
  dataset: string; columns: string[]; groupBy: string[]; aggregates: Aggregate[]; filters: ReportFilter[];
  from?: string | null; to?: string | null; sort?: { key: string; dir: 'asc' | 'desc' } | null; limit?: number;
}
export interface OutputColumn { key: string; label: string; type: FieldType }
export interface BuiltQuery { sql: string; params: unknown[]; columns: OutputColumn[]; totalsSql: string | null; totalsColumns: OutputColumn[] }

export class ReportError extends Error {}

export const MAX_ROWS = 5000;
const AGG_LABEL: Record<Aggregate['fn'], string> = { count: 'Count', sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest' };

export function datasetFor(key: string): ReportDataset {
  const ds = DATASETS.find((d) => d.key === key);
  if (!ds) throw new ReportError('Unknown dataset');
  return ds;
}

const fieldOf = (ds: ReportDataset, key: string) => {
  const f = ds.fields.find((x) => x.key === key);
  if (!f) throw new ReportError(`Unknown field "${key}" for ${ds.label}`);
  return f;
};
const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');
const isDate = (s: string | null | undefined) => Boolean(s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)));

/** Turns a definition into parameterised SQL; every identifier comes from the dataset catalogue. */
export function buildReportQuery(def: ReportDefinition): BuiltQuery {
  const ds = datasetFor(def.dataset);
  const where: string[] = ds.where ? [ds.where] : [];
  const params: unknown[] = [];
  if (def.from) { if (!isDate(def.from)) throw new ReportError('From date is not valid'); where.push(`${ds.dateSql} >= ?`); params.push(`${def.from} 00:00:00`); }
  if (def.to) { if (!isDate(def.to)) throw new ReportError('To date is not valid'); where.push(`${ds.dateSql} < DATE_ADD(?, INTERVAL 1 DAY)`); params.push(def.to); }
  if (def.from && def.to && def.from > def.to) throw new ReportError('From date is after To date');
  if (def.filters.length > 10) throw new ReportError('At most 10 filters');
  for (const f of def.filters) {
    const field = fieldOf(ds, f.field);
    const value = String(f.value ?? '').trim().slice(0, 200);
    if (!value) continue;
    const numeric = field.type === 'number' || field.type === 'money';
    if ((f.op === 'gte' || f.op === 'lte') && numeric && !Number.isFinite(Number(value))) throw new ReportError(`${field.label}: enter a number`);
    switch (f.op) {
      case 'eq': where.push(`${field.sql} = ?`); params.push(numeric ? Number(value) : value); break;
      case 'neq': where.push(`(${field.sql} IS NULL OR ${field.sql} <> ?)`); params.push(numeric ? Number(value) : value); break;
      case 'contains': where.push(`${field.sql} LIKE ?`); params.push(`%${escapeLike(value)}%`); break;
      case 'gte': where.push(`${field.sql} >= ?`); params.push(numeric ? Number(value) : value); break;
      case 'lte': where.push(`${field.sql} <= ?`); params.push(numeric ? Number(value) : value); break;
      default: throw new ReportError('Unknown filter');
    }
  }
  const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(MAX_ROWS, Math.floor(def.limit ?? 1000)));

  const aggregates = def.aggregates.slice(0, 6).map((a, i) => {
    if (a.fn === 'count') return { alias: `a${i}`, sql: 'COUNT(*)', col: { key: `a${i}`, label: 'Count', type: 'number' as FieldType } };
    const field = fieldOf(ds, a.field ?? '');
    if (field.type !== 'number' && field.type !== 'money') throw new ReportError(`${AGG_LABEL[a.fn]} needs a number field (${field.label} is not)`);
    if (!(['sum', 'avg', 'min', 'max'] as const).includes(a.fn as 'sum')) throw new ReportError('Unknown calculation');
    return { alias: `a${i}`, sql: `${a.fn.toUpperCase()}(${field.sql})`, col: { key: `a${i}`, label: `${AGG_LABEL[a.fn]} ${field.label.toLowerCase()}`, type: (a.fn === 'avg' && field.type === 'number' ? 'number' : field.type) as FieldType } };
  });

  let select: string; let tail: string; let columns: OutputColumn[];
  if (def.groupBy.length) {
    if (def.groupBy.length > 2) throw new ReportError('Group by at most two fields');
    const groups = def.groupBy.map((k) => { const f = fieldOf(ds, k); if (!f.group) throw new ReportError(`Cannot group by ${f.label}`); return f; });
    const aggs = aggregates.length ? aggregates : [{ alias: 'a0', sql: 'COUNT(*)', col: { key: 'a0', label: 'Count', type: 'number' as FieldType } }];
    select = [...groups.map((g, i) => `${g.sql} AS g${i}`), ...aggs.map((a) => `${a.sql} AS ${a.alias}`)].join(', ');
    columns = [...groups.map((g, i) => ({ key: `g${i}`, label: g.label, type: g.type })), ...aggs.map((a) => a.col)];
    tail = ` GROUP BY ${groups.map((_, i) => `g${i}`).join(', ')}`;
  } else {
    if (!def.columns.length) throw new ReportError('Choose at least one column');
    if (def.columns.length > 25) throw new ReportError('At most 25 columns');
    const cols = def.columns.map((k) => fieldOf(ds, k));
    select = cols.map((c, i) => `${c.sql} AS c${i}`).join(', ');
    columns = cols.map((c, i) => ({ key: `c${i}`, label: c.label, type: c.type }));
    tail = '';
  }
  let order = '';
  if (def.sort) {
    if (!columns.some((c) => c.key === def.sort!.key)) throw new ReportError('Sort by one of the report columns');
    order = ` ORDER BY ${def.sort.key} ${def.sort.dir === 'asc' ? 'ASC' : 'DESC'}`;
  } else if (!def.groupBy.length) {
    order = ` ORDER BY ${ds.dateSql} DESC`;
  } else {
    order = ` ORDER BY ${columns.length > def.groupBy.length ? `${columns[def.groupBy.length].key} DESC` : 'g0'}`;
  }
  const sql = `SELECT ${select} FROM ${ds.from}${whereSql}${tail}${order} LIMIT ${limit}`;

  // Grand totals for money/number columns of a detail report (over all matching rows, not just the first page).
  let totalsSql: string | null = null; let totalsColumns: OutputColumn[] = [];
  if (!def.groupBy.length) {
    const summable = def.columns.map((k, i) => ({ f: fieldOf(ds, k), i })).filter(({ f }) => f.type === 'money');
    if (summable.length) {
      totalsSql = `SELECT COUNT(*) AS n, ${summable.map(({ f, i }) => `SUM(${f.sql}) AS c${i}`).join(', ')} FROM ${ds.from}${whereSql}`;
      totalsColumns = summable.map(({ i }) => columns[i]);
    } else {
      totalsSql = `SELECT COUNT(*) AS n FROM ${ds.from}${whereSql}`;
    }
  }
  return { sql, params, columns, totalsSql, totalsColumns };
}

/** CSV with a UTF-8 BOM so Excel opens ₹ and Indian names correctly; cells that look like formulas are neutralised. */
export function toCsv(columns: OutputColumn[], rows: Array<Record<string, unknown>>): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${[columns.map((c) => cell(c.label)).join(','), ...rows.map((r) => columns.map((c) => cell(r[c.key])).join(','))].join('\r\n')}\r\n`;
}
