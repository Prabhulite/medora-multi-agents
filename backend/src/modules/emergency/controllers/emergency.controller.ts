import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../../shared/utils/response.js';
import { ForbiddenError } from '../../../shared/errors/AppError.js';
import { emergencyService } from '../services/emergency.service.js';

export const emergencyController = {
  async list(req: Request, res: Response) { return sendSuccess(res, await emergencyService.list({ status: typeof req.query.status === 'string' ? req.query.status as 'waiting' | 'in_care' | 'admitted' | 'discharged' : undefined, patientId: req.query.patientId ? Number(req.query.patientId) : undefined }), 'Emergency cases fetched'); },
  async create(req: Request, res: Response) { return sendCreated(res, await emergencyService.create(req.body, req.user?.id ?? null), 'Emergency case created'); },
  async updateStatus(req: Request, res: Response) {
    // Admitting from here makes an inpatient admission, so it needs the same right as New admission.
    if (req.body.status === 'admitted' && req.body.bedId && !req.user?.isSuperAdmin && !req.user?.permissions.includes('inpatient.create')) throw new ForbiddenError('You can record the outcome, but admitting to a bed needs admission rights (inpatient.create)');
    return sendSuccess(res, await emergencyService.updateStatus(Number(req.params.id), req.body, req.user?.id ?? null), 'Emergency case updated'); },
};
