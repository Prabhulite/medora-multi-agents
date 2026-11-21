import { Router, type Request } from 'express';
import { AppDataSource } from '../../config/data-source.js';
import { authenticate } from '../../middleware/authenticate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendSuccess } from '../../shared/utils/response.js';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const can = (req: Request, permission: string) => Boolean(req.user?.isSuperAdmin || req.user?.permissions.includes(permission));
const n = (value: unknown) => Number(value ?? 0);

/**
 * Home dashboard: one call, each section included only when the user may see that data.
 * Every query is a small aggregate over indexed date columns, so this stays fast as data grows.
 */
async function summary(req: Request) {
  const now = new Date();
  const today = iso(now);
  const tomorrow = iso(addDays(now, 1));
  const weekStart = iso(addDays(now, -6));
  const monthStart = `${today.slice(0, 8)}01`;
  const q = (sql: string, params: unknown[] = []) => AppDataSource.query(sql, params) as Promise<Array<Record<string, unknown>>>;
  const result: Record<string, unknown> = { today, generatedAt: now.toISOString() };

  const tasks: Array<Promise<void>> = [];
  if (can(req, 'patients.view')) {
    tasks.push(q(`SELECT COUNT(*) AS total,
        SUM(registration_at >= ? AND registration_at < ?) AS today,
        SUM(registration_at >= ? AND registration_at < ?) AS month
      FROM patients WHERE is_active = 1 AND merged_into_patient_id IS NULL`, [today, tomorrow, monthStart, tomorrow])
      .then(([r]) => { result.patients = { total: n(r.total), today: n(r.today), month: n(r.month) }; }));
    tasks.push(q(`SELECT l.id, l.action, l.change_summary AS summary, l.created_at AS at, u.full_name AS byName, l.patient_id AS patientId
      FROM patient_audit_logs l LEFT JOIN users u ON u.id = l.changed_by_id ORDER BY l.id DESC LIMIT 8`)
      .then((rows) => { result.recentActivity = rows.map((r) => ({ id: n(r.id), action: r.action, summary: r.summary, at: r.at, byName: r.byName ?? null, patientId: n(r.patientId) })); }));
  }
  if (can(req, 'visits.view') || can(req, 'visits.consult') || can(req, 'visits.checkin')) {
    tasks.push(q(`SELECT
        COUNT(*) AS total,
        SUM(status = 'in_progress' AND checked_out_at IS NULL) AS waiting,
        SUM(status = 'consulting' AND consultation_completed_at IS NULL AND checked_out_at IS NULL) AS withDoctor,
        SUM(consultation_completed_at IS NOT NULL AND checked_out_at IS NULL AND status <> 'completed') AS seen,
        SUM(checked_out_at IS NOT NULL OR status = 'completed') AS checkedOut,
        SUM(status = 'cancelled') AS cancelled
      FROM patient_visits WHERE visit_type = 'OP' AND visit_at >= ? AND visit_at < ?`, [today, tomorrow])
      .then(([r]) => { result.opToday = { total: n(r.total), waiting: n(r.waiting), withDoctor: n(r.withDoctor), seen: n(r.seen), checkedOut: n(r.checkedOut), cancelled: n(r.cancelled) }; }));
    tasks.push(q(`SELECT DATE_FORMAT(visit_at, '%Y-%m-%d') AS day, COUNT(*) AS visits
      FROM patient_visits WHERE visit_type = 'OP' AND status <> 'cancelled' AND visit_at >= ? AND visit_at < ? GROUP BY day`, [weekStart, tomorrow])
      .then((rows) => {
        const byDay = new Map(rows.map((r) => [String(r.day), n(r.visits)]));
        result.weeklyOp = Array.from({ length: 7 }, (_, i) => { const d = iso(addDays(now, i - 6)); return { day: d, visits: byDay.get(d) ?? 0 }; });
      }));
    tasks.push(q(`SELECT d.id, d.name, COUNT(*) AS total,
        SUM(v.status = 'in_progress' AND v.checked_out_at IS NULL) AS waiting,
        SUM(v.consultation_completed_at IS NOT NULL OR v.checked_out_at IS NOT NULL OR v.status = 'completed') AS seen
      FROM patient_visits v JOIN doctor_master d ON d.id = v.doctor_id
      WHERE v.visit_type = 'OP' AND v.status <> 'cancelled' AND v.visit_at >= ? AND v.visit_at < ?
      GROUP BY d.id, d.name ORDER BY waiting DESC, total DESC LIMIT 8`, [today, tomorrow])
      .then((rows) => { result.doctorsToday = rows.map((r) => ({ id: n(r.id), name: r.name, total: n(r.total), waiting: n(r.waiting), seen: n(r.seen) })); }));
    tasks.push(q(`SELECT d.id, d.name, s.name AS specialization, COUNT(*) AS visits
      FROM patient_visits v JOIN doctor_master d ON d.id = v.doctor_id LEFT JOIN specializations s ON s.id = d.specialization_id
      WHERE v.visit_type = 'OP' AND v.status <> 'cancelled' AND v.visit_at >= ? AND v.visit_at < ?
      GROUP BY d.id, d.name, s.name ORDER BY visits DESC LIMIT 3`, [monthStart, tomorrow])
      .then((rows) => { result.topDoctors = rows.map((r) => ({ id: n(r.id), name: r.name, specialization: r.specialization ?? null, visits: n(r.visits) })); }));
  }
  if (can(req, 'inpatient.view')) {
    tasks.push(q(`SELECT
        (SELECT COUNT(*) FROM admissions WHERE status = 'admitted') AS admitted,
        (SELECT COUNT(*) FROM admissions WHERE admitted_at >= ? AND admitted_at < ?) AS admittedToday,
        (SELECT COUNT(*) FROM admissions WHERE discharged_at >= ? AND discharged_at < ?) AS dischargedToday,
        (SELECT COUNT(*) FROM beds WHERE is_active = 1) AS beds,
        (SELECT COUNT(*) FROM beds WHERE is_active = 1 AND status = 'available') AS bedsFree`, [today, tomorrow, today, tomorrow])
      .then(([r]) => { result.inpatient = { admitted: n(r.admitted), admittedToday: n(r.admittedToday), dischargedToday: n(r.dischargedToday), beds: n(r.beds), bedsFree: n(r.bedsFree) }; }));
  }
  if (can(req, 'pharmacy.view') || can(req, 'pharmacy.create') || can(req, 'visits.consult')) {
    tasks.push(q("SELECT COUNT(*) AS c FROM op_prescriptions WHERE status = 'active' AND created_at >= ? AND created_at < ?", [today, tomorrow])
      .then(([r]) => { result.prescriptionsToday = n(r.c); }));
  }
  if (can(req, 'appointments.view')) {
    tasks.push(q(`SELECT a.id, TIME_FORMAT(a.appointment_time, '%H:%i') AS time, a.status,
        TRIM(CONCAT_WS(' ', p.first_name, p.last_name)) AS patientName, d.name AS doctorName
      FROM appointments a JOIN patients p ON p.id = a.patient_id LEFT JOIN doctor_master d ON d.id = a.doctor_id
      WHERE a.appointment_date = ? ORDER BY a.appointment_time ASC, a.id ASC LIMIT 50`, [today])
      .then((rows) => { result.appointmentsToday = rows.map((r) => ({ id: n(r.id), time: r.time, status: r.status, patientName: r.patientName, doctorName: r.doctorName ?? null })); }));
  }
  if (can(req, 'billing.view')) {
    tasks.push(q(`SELECT
        COALESCE(SUM(CASE WHEN paid_at >= ? AND paid_at < ? THEN amount END), 0) AS today,
        COALESCE(SUM(CASE WHEN paid_at >= ? AND paid_at < ? THEN amount END), 0) AS month,
        SUM(paid_at >= ? AND paid_at < ?) AS receiptsToday
      FROM payments WHERE paid_at >= ?`, [today, tomorrow, monthStart, tomorrow, today, tomorrow, monthStart])
      .then(([r]) => { result.collections = { today: n(r.today), month: n(r.month), receiptsToday: n(r.receiptsToday) }; }));
    tasks.push(q("SELECT COALESCE(SUM(balance_amount), 0) AS due, COUNT(*) AS invoices FROM invoices WHERE status IN ('open', 'partially_paid') AND balance_amount > 0")
      .then(([r]) => { result.receivables = { due: n(r.due), invoices: n(r.invoices) }; }));
  }
  await Promise.all(tasks);
  return result;
}

const router = Router();
router.use(authenticate);
router.get('/summary', asyncHandler(async (req, res) => sendSuccess(res, await summary(req))));
export default router;
