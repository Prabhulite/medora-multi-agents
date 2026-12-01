import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { AppDataSource } from './config/data-source.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { licenseGuard, licenseStatusHandler, releaseVersion } from './licensing/license.guard.js';
import appointmentRoutes from './modules/appointments/routes/appointment.routes.js';
import visitRoutes from './modules/visits/routes/visit.routes.js';
import clinicalRoutes from './modules/clinical/routes/clinical.routes.js';
import authRoutes from './modules/auth/routes/auth.routes.js';
import departmentRoutes from './modules/departments/routes/department.routes.js';
import serviceCategoryRoutes from './modules/service-categories/routes/service-category.routes.js';
import serviceRoutes from './modules/services/routes/service.routes.js';
import doctorRoutes from './modules/doctors/routes/doctor.routes.js';
import hospitalProfileRoutes, { publicHospitalRouter } from './modules/hospital-profile/routes/hospital-profile.routes.js';
import opPrescriptionRoutes from './modules/op-prescriptions/op-prescriptions.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import menuRoutes from './modules/menus/routes/menu.routes.js';
import patientRoutes from './modules/patients/routes/patient.routes.js';
import patientDocumentRoutes from './modules/patients/routes/patient-document.routes.js';
import prescriptionRoutes from './modules/pharmacy/routes/prescription.routes.js';
import inventoryRoutes from './modules/pharmacy/routes/inventory.routes.js';
import procurementRoutes from './modules/pharmacy/routes/procurement.routes.js';
import laboratoryRoutes from './modules/laboratory/routes/laboratory.routes.js';
import radiologyRoutes from './modules/radiology/routes/radiology.routes.js';
import operationsRoutes from './modules/operations/routes/operations.routes.js';
import auditRoutes from './modules/audit/routes/audit.routes.js';
import inpatientRoutes from './modules/inpatient/routes/inpatient.routes.js';
import billingRoutes from './modules/billing/routes/billing.routes.js';
import emergencyRoutes from './modules/emergency/routes/emergency.routes.js';
import surgeryRoutes from './modules/surgery/routes/surgery.routes.js';
import rosterRoutes from './modules/roster/routes/roster.routes.js';
import ambulanceRoutes from './modules/ambulance/routes/ambulance.routes.js';
import roleRoutes from './modules/roles/routes/role.routes.js';
import specializationRoutes from './modules/specializations/routes/specialization.routes.js';
import userRoutes from './modules/users/routes/user.routes.js';
import { auditRequest } from './middleware/auditRequest.js';
import { loginName, rateLimit, sessionOrIp } from './middleware/rateLimit.js';
import { notifyQueueOnWrite } from './modules/visits/queue-events.js';
import fhirRoutes from './modules/interoperability/routes/fhir.routes.js';
import bloodBankRoutes from './modules/blood-bank/routes/blood-bank.routes.js';
import notificationRoutes from './modules/notifications/routes/notification.routes.js';
import expenseRoutes from './modules/expenses/routes/expense.routes.js';
import supportTicketRoutes from './modules/support-tickets/support-ticket.routes.js';
import chatRoutes from './modules/chat/chat.routes.js';
import vaccinationRoutes from './modules/vaccination/vaccination.routes.js';
import intakeOutputRoutes from './modules/intake-output/intake-output.routes.js';
import glucoseRoutes from './modules/glucose-monitoring/glucose.routes.js';
import fixedAssetsRoutes from './modules/fixed-assets/fixed-assets.routes.js';
import { automationRoutes } from './modules/automation/automation.routes.js';

import port0Routes from './modules/hr/hr.routes.js';
import port1Routes from './modules/stores/stores.routes.js';
import port2Routes from './modules/credit-companies/credit-companies.routes.js';
import tpaRoutes from './modules/tpa/tpa.routes.js';
import reportBuilderRoutes from './modules/report-builder/report-builder.routes.js';
import port3Routes from './modules/referral-partners/referral-partners.routes.js';
import port4Routes from './modules/memberships/memberships.routes.js';
import port5Routes from './modules/supplier-payments/supplier-payments.routes.js';
import port6Routes from './modules/cash-management/cash-management.routes.js';
import port7Routes from './modules/channelling/channelling.routes.js';
import port8Routes from './modules/queue-tokens/queue-tokens.routes.js';
import port9Routes from './modules/optician/optician.routes.js';
import port10Routes from './modules/medical-certificates/medical-certificates.routes.js';
import port11Routes from './modules/inpatient-billing/inpatient-billing.routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: env.FRONTEND_URL,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  morgan.token('request-path', (req) => (req as Request).path);
  app.use(morgan(':method :request-path :status :res[content-length] - :response-time ms request=:res[x-request-id]'));
  app.use(auditRequest);
  // Per signed-in person (not per network: a whole hospital can share one router or proxy), with a high per-address
  // ceiling against floods.
  app.use('/api', rateLimit({ windowMs: 60_000, max: env.NODE_ENV === 'test' ? 10000 : 600, keyPrefix: 'api', key: sessionOrIp }));
  app.use('/api', rateLimit({ windowMs: 60_000, max: env.NODE_ENV === 'test' ? 100000 : 6000, keyPrefix: 'net' }));

  app.get('/health', (_req, res) => {
    res.json({
      success: true,
      message: 'Medora API is healthy',
      data: {
        service: 'medora-backend',
        env: env.NODE_ENV,
        version: releaseVersion(),
      },
    });
  });
  app.get('/health/ready', async (_req, res) => {
    try {
      await AppDataSource.query('SELECT 1');
      res.json({ success: true, data: { service: 'medora-backend', database: 'ready' } });
    } catch {
      res.status(503).json({ success: false, message: 'Database is unavailable' });
    }
  });

  app.get('/api/license/status', licenseStatusHandler);
  app.use('/api', licenseGuard);

  // Strict limit only for password attempts. Session checks (/api/auth/me) run on every page load and
  // fall under the general API limit; limiting them here logged busy staff out.
  // 10 tries a minute per username (stops password guessing) and 120 per address (a whole shift signing in at once).
  const perName = rateLimit({ windowMs: 60_000, max: 10, keyPrefix: 'auth-user', key: loginName });
  const perAddress = rateLimit({ windowMs: 60_000, max: 120, keyPrefix: 'auth' });
  const credentialLimiter = (req: Request, res: Response, next: NextFunction) => perAddress(req, res, (err?: unknown) => (err ? next(err) : perName(req, res, next)));
  app.use(
    '/api/auth',
    (req, res, next) => {
      if (req.method !== 'POST') return next();
      if (req.path === '/login' || req.path === '/change-password') return credentialLimiter(req, res, next);
      // The code step and two-step settings carry no username: limit per address. Each challenge also allows only
      // 5 wrong codes, and every new challenge needs the password (limited per username above).
      if (req.path === '/login/two-step' || req.path.startsWith('/two-step/')) return perAddress(req, res, next);
      return next();
    },
    authRoutes,
  );
  // Writes that change the OP queue push a live update to doctor tablets (see visits/queue-events.ts).
  app.use(['/api/visits', '/api/op-prescriptions', '/api/appointments', '/api/patients'], notifyQueueOnWrite);
  app.use('/api/users', userRoutes);
  app.use('/api/departments', departmentRoutes);
  app.use('/api/service-categories', serviceCategoryRoutes);
  app.use('/api/services', serviceRoutes);
  app.use('/api/specializations', specializationRoutes);
  app.use('/api/doctors', doctorRoutes);
  app.use('/api/patients', patientRoutes);
  app.use('/api/patients', patientDocumentRoutes);
  app.use('/api/appointments', appointmentRoutes);
  app.use('/api/visits', visitRoutes);
  app.use('/api/clinical', clinicalRoutes);
  app.use('/api/fhir', fhirRoutes);
  app.use('/api/pharmacy', prescriptionRoutes);
  app.use('/api/pharmacy', inventoryRoutes);
  app.use('/api/pharmacy', procurementRoutes);
  app.use('/api/laboratory', laboratoryRoutes);
  app.use('/api/radiology', radiologyRoutes);
  app.use('/api/operations', operationsRoutes);
  app.use('/api/audit-logs', auditRoutes);
  app.use('/api/inpatient', inpatientRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/emergency', emergencyRoutes);
  app.use('/api/surgery', surgeryRoutes);
  app.use('/api/roster', rosterRoutes);
  app.use('/api/ambulance', ambulanceRoutes);
  app.use('/api/blood-bank', bloodBankRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/expenses', expenseRoutes);
  app.use('/api/support-tickets', supportTicketRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/vaccination', vaccinationRoutes);
  app.use('/api/intake-output', intakeOutputRoutes);
  app.use('/api/glucose-monitoring', glucoseRoutes);
  app.use('/api/fixed-assets', fixedAssetsRoutes);
  app.use('/api/automation', automationRoutes);
  app.use('/api/hospital-profile', hospitalProfileRoutes);
  app.use('/api/public/hospital', publicHospitalRouter);
  app.use('/api/op-prescriptions', opPrescriptionRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/roles', roleRoutes);
  app.use('/api/menus', menuRoutes);

  app.use('/api/hr', port0Routes);
  app.use('/api/stores', port1Routes);
  app.use('/api/credit-companies', port2Routes);
  app.use('/api/tpa', tpaRoutes);
  app.use('/api/report-builder', reportBuilderRoutes);
  app.use('/api/referral-partners', port3Routes);
  app.use('/api/memberships', port4Routes);
  app.use('/api/supplier-payments', port5Routes);
  app.use('/api/cash-management', port6Routes);
  app.use('/api/channelling', port7Routes);
  app.use('/api/queue-tokens', port8Routes);
  app.use('/api/optician', port9Routes);
  app.use('/api/medical-certificates', port10Routes);
  app.use('/api/inpatient-billing', port11Routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
