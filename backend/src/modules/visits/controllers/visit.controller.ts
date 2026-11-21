import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../../shared/utils/response.js';
import { visitService } from '../services/visit.service.js';

export const visitController = {
  async list(req: Request, res: Response) {
    return sendSuccess(
      res,
      await visitService.list({
        date: typeof req.query.date === 'string' ? req.query.date : undefined,
        fromDate: typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined,
        toDate: typeof req.query.toDate === 'string' ? req.query.toDate : undefined,
        doctorId: req.query.doctorId ? Number(req.query.doctorId) : undefined,
        patientId: req.query.patientId ? Number(req.query.patientId) : undefined,
        status:
          typeof req.query.status === 'string'
            ? (req.query.status as 'inside' | 'done' | 'all' | 'waiting' | 'consulting')
            : undefined,
      }),
      'Check-in list fetched',
    );
  },

  async patientAppointments(req: Request, res: Response) {
    return sendSuccess(
      res,
      await visitService.patientAppointments(Number(req.params.patientId)),
      'Patient appointments fetched',
    );
  },

  async checkin(req: Request, res: Response) {
    return sendCreated(
      res,
      await visitService.checkin(req.body, req.user?.id ?? null),
      'Patient checked in',
    );
  },

  async doctorQueue(req: Request, res: Response) {
    const user = req.user!;
    const canViewOthers = user.isSuperAdmin || user.permissions.includes('visits.view');
    return sendSuccess(res, await visitService.doctorQueue(user.id, {
      date: typeof req.query.date === 'string' ? req.query.date : undefined,
      doctorId: req.query.doctorId ? Number(req.query.doctorId) : undefined,
    }, canViewOthers), 'Doctor queue fetched');
  },

  async get(req: Request, res: Response) {
    return sendSuccess(res, await visitService.get(Number(req.params.id)), 'Visit fetched');
  },

  async updateVitals(req: Request, res: Response) {
    return sendSuccess(res, await visitService.updateVitals(Number(req.params.id), req.body, req.user?.id ?? null), 'Vitals saved');
  },

  async completeConsultation(req: Request, res: Response) {
    return sendSuccess(res, await visitService.completeConsultation(Number(req.params.id), req.user?.id ?? null), 'Consultation completed');
  },

  async startConsultation(req: Request, res: Response) {
    return sendSuccess(res, await visitService.startConsultation(Number(req.params.id), req.user?.id ?? null), 'Consultation started');
  },

  async checkout(req: Request, res: Response) {
    return sendSuccess(
      res,
      await visitService.checkout(Number(req.params.id), req.user?.id ?? null),
      'Patient checked out',
    );
  },
};
