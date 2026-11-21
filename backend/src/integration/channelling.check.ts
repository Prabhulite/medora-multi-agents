import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Channelling sessions, bookings, transfer, cancellation cascade and doctor fee payouts. */
export default async function check(ctx: CheckContext) {
  const { ok, request, dataSource } = ctx;
  // Unique far-future dates so repeated runs never clash with an existing session slot.
  const base = new Date(Date.UTC(2091 + Math.floor(Math.random() * 60), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 20)));
  const day = (offset: number) => new Date(base.getTime() + offset * 86400000).toISOString().slice(0, 10);
  const [d1, d2, leaveDay] = [day(0), day(1), day(3)];

  // Session creation + validation + leave rule.
  const session = await ok('POST', '/api/channelling/sessions', { doctorId: 1, sessionDate: d1, startTime: '09:00', endTime: '12:00', room: 'CHN-R1', maxPatients: 2, doctorFee: 1500, hospitalFee: 500.5 }, 201);
  assert.equal(session.status, 'scheduled');
  assert.equal(session.totalFee, 2000.5);
  assert.equal((await request('POST', '/api/channelling/sessions', { doctorId: 1, sessionDate: d1, startTime: '25:00', maxPatients: 0, doctorFee: 1.234, hospitalFee: 0 })).status, 422);
  assert.equal((await request('POST', '/api/channelling/sessions', { doctorId: 1, sessionDate: d1, startTime: '09:00', maxPatients: 5, doctorFee: 100, hospitalFee: 0 })).status, 409);
  await dataSource.query("INSERT INTO doctor_leave (doctor_id, leave_from, leave_to, reason, status) VALUES (1, ?, ?, 'CHN integration leave', 'scheduled')", [leaveDay, leaveDay]);
  assert.equal((await request('POST', '/api/channelling/sessions', { doctorId: 1, sessionDate: leaveDay, startTime: '09:00', maxPatients: 5, doctorFee: 100, hospitalFee: 0 })).status, 409);
  const later = await ok('POST', '/api/channelling/sessions', { doctorId: 1, sessionDate: d2, startTime: '17:30', maxPatients: 3, doctorFee: 1500, hospitalFee: 500 }, 201);
  const otherDoctor = await ok('POST', '/api/channelling/sessions', { doctorId: 2, sessionDate: d1, startTime: '10:00', maxPatients: 3, doctorFee: 900, hospitalFee: 300 }, 201);
  await ok('POST', `/api/channelling/sessions/${session.id}/status`, { status: 'open' });

  // Bookings: sequential numbers, duplicate patient, full session, agent rule.
  const b1 = await ok('POST', '/api/channelling/bookings', { sessionId: session.id, patientId: 1, source: 'walk_in', paymentStatus: 'paid', paymentMethod: 'cash' }, 201);
  assert.equal(b1.bookingNumber, 1);
  assert.equal(b1.totalFee, 2000.5);
  assert.equal(b1.doctorFeeEntry.status, 'due');
  assert.equal((await request('POST', '/api/channelling/bookings', { sessionId: session.id, patientId: 1, paymentStatus: 'unpaid' })).status, 409);
  assert.equal((await request('POST', '/api/channelling/bookings', { sessionId: session.id, patientId: 2, source: 'agent', paymentStatus: 'credit' })).status, 422);
  const b2 = await ok('POST', '/api/channelling/bookings', { sessionId: session.id, patientId: 2, source: 'agent', agentName: 'CHN Agent', agentRef: 'CHN-REF-1', paymentStatus: 'credit' }, 201);
  assert.equal(b2.bookingNumber, 2);
  assert.equal(b2.doctorFeeEntry, null);
  const fullRes = await request('POST', '/api/channelling/bookings', { sessionId: session.id, patientId: 2, paymentStatus: 'unpaid' });
  assert.equal(fullRes.status, 409);

  // Settle credit booking accrues fee; mark statuses.
  const settled = await ok('POST', `/api/channelling/bookings/${b2.id}/settle`, { paymentMethod: 'card' });
  assert.equal(settled.paymentStatus, 'paid');
  assert.equal(settled.doctorFeeEntry.status, 'due');
  assert.equal((await ok('POST', `/api/channelling/bookings/${b1.id}/mark`, { status: 'arrived' })).status, 'arrived');
  assert.equal((await ok('POST', `/api/channelling/bookings/${b1.id}/mark`, { status: 'consulted' })).status, 'consulted');
  assert.equal((await request('POST', `/api/channelling/bookings/${b1.id}/cancel`, { reason: 'Too late to cancel' })).status, 409);

  // Transfer b2 to later session of same doctor (new number, history kept); other doctor rejected.
  assert.equal((await request('POST', `/api/channelling/bookings/${b2.id}/transfer`, { targetSessionId: otherDoctor.id })).status, 422);
  const moved = await ok('POST', `/api/channelling/bookings/${b2.id}/transfer`, { targetSessionId: later.id, reason: 'Patient request' });
  assert.equal(moved.sessionId, later.id);
  assert.equal(moved.bookingNumber, 1);
  assert.equal(moved.transfers.length, 1);
  assert.equal(moved.transfers[0].fromBookingNumber, 2);

  // Payout settles due entries for doctor 1; double pay rejected; cancel reverses.
  const due = await ok('GET', '/api/channelling/doctor-fees?doctorId=1&status=due&source=channelling');
  const entryIds = due.filter((e: { bookingId: number }) => e.bookingId === b1.id || e.bookingId === b2.id).map((e: { id: number }) => e.id);
  assert.equal(entryIds.length, 2);
  const manual = await ok('POST', '/api/channelling/doctor-fees', { doctorId: 1, source: 'surgery', reference: 'CHN surgery professional fee', serviceDate: d1, amount: 2500 }, 201);
  const payout = await ok('POST', '/api/channelling/payouts', { doctorId: 1, entryIds: [...entryIds, manual.id], payoutDate: d1, paymentMethod: 'bank_transfer' }, 201);
  assert.equal(payout.totalAmount, 5500);
  assert.equal(payout.lines.length, 3);
  assert.equal((await request('POST', '/api/channelling/payouts', { doctorId: 1, entryIds: [manual.id], payoutDate: d1, paymentMethod: 'cash' })).status, 409);
  assert.equal((await request('POST', `/api/channelling/bookings/${b2.id}/cancel`, { reason: 'Patient cannot attend', refundAmount: 100, refundMethod: 'cash' })).status, 409);
  const report = await ok('GET', `/api/channelling/doctor-fees/report?from=${d1}&to=${d2}&doctorId=1`);
  assert.equal(report.doctors[0].payoutsInPeriod, 5500);
  const cancelledPayout = await ok('POST', `/api/channelling/payouts/${payout.id}/cancel`, { reason: 'Wrong bank account' });
  assert.equal(cancelledPayout.status, 'cancelled');
  const afterCancel = await ok('GET', `/api/channelling/doctor-fees?doctorId=1&status=due&from=${d1}&to=${d2}`);
  assert.equal(afterCancel.filter((e: { id: number }) => [...entryIds, manual.id].includes(e.id)).length, 3);

  // Booking cancel with refund cancels due fee entry.
  const refunded = await ok('POST', `/api/channelling/bookings/${b2.id}/cancel`, { reason: 'Patient cannot attend', refundAmount: 2000.5, refundMethod: 'cash' });
  assert.equal(refunded.status, 'refunded');
  assert.equal(refunded.doctorFeeEntry.status, 'cancelled');

  // Session cancellation cascades with refund-due flag.
  const ob = await ok('POST', '/api/channelling/bookings', { sessionId: otherDoctor.id, patientId: 1, paymentStatus: 'paid', paymentMethod: 'upi' }, 201);
  const cancelled = await ok('POST', `/api/channelling/sessions/${otherDoctor.id}/cancel`, { reason: 'Doctor unavailable' });
  assert.equal(cancelled.cancelledBookings, 1);
  const flagged = await ok('GET', `/api/channelling/bookings/${ob.id}`);
  assert.equal(flagged.status, 'cancelled');
  assert.equal(flagged.refundDue, true);
  assert.equal(flagged.doctorFeeEntry.status, 'cancelled');
  assert.equal((await request('POST', '/api/channelling/bookings', { sessionId: otherDoctor.id, patientId: 2, paymentStatus: 'unpaid' })).status, 409);
  assert.equal((await ok('POST', `/api/channelling/bookings/${ob.id}/refund`, { refundAmount: 1200, refundMethod: 'upi' })).status, 'refunded');

  // Reports.
  const summary = await ok('GET', `/api/channelling/reports/daily-summary?date=${d1}`);
  const mine = summary.sessions.find((s: { id: number }) => s.id === session.id);
  assert.equal(mine.summary.consulted, 1);
  assert.equal(mine.summary.doctorShare, 1500);
  assert.equal(mine.summary.hospitalShare, 500.5);
  assert.equal((await ok('GET', `/api/channelling/sessions/${session.id}`)).bookings.length, 1);

  // Permissions.
  ctx.asLimitedUser();
  assert.equal((await request('GET', '/api/channelling/sessions')).status, 403);
  assert.equal((await request('POST', '/api/channelling/payouts', { doctorId: 1, entryIds: [manual.id], payoutDate: d1, paymentMethod: 'cash' })).status, 403);
  ctx.asAdmin();
  assert.equal((await request('GET', '/api/channelling/sessions')).status, 200);
}
