import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { membershipsService as service } from './memberships.service.js';
import {
  addMemberSchema, bulkMembersSchema, cancelSchema, discountQuery, discountReportQuery, expiringQuery, idParams, memberListQuery, memberParams,
  membershipListQuery, membershipSchema, patientParams, removeMemberSchema, renewSchema, reverseUsageSchema, schemeListQuery, schemeSchema,
  updateMembershipSchema, updateSchemeSchema, usageListQuery, usageSchema,
  type DiscountQuery, type DiscountReportQuery, type MemberListQuery, type MembershipListQuery, type SchemeListQuery, type UsageListQuery,
} from './memberships.validators.js';

const VIEW = 'memberships.view';
const MANAGE = 'memberships.manage';
const router = Router();
router.use(authenticate);

// Schemes and discount rules
router.get('/schemes', authorize(VIEW), validate(schemeListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listSchemes(req.query as unknown as SchemeListQuery))));
router.post('/schemes', authorize(MANAGE), validate(schemeSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createScheme(req.body, req.user!.id))));
router.get('/schemes/:id', authorize(VIEW), validate(idParams, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getScheme(Number(req.params.id)))));
router.patch('/schemes/:id', authorize(MANAGE), validate(idParams, 'params'), validate(updateSchemeSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateScheme(Number(req.params.id), req.body))));
router.get('/service-categories', authorize(VIEW), asyncHandler(async (_req, res) => sendSuccess(res, await service.serviceCategories())));

// Discount lookup (for billing) and utilisation log
router.get('/discount', authorize(VIEW), validate(discountQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.discount(req.query as unknown as DiscountQuery))));
router.get('/usages', authorize(VIEW), validate(usageListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listUsages(req.query as unknown as UsageListQuery))));
router.post('/usages', authorize(MANAGE), validate(usageSchema), asyncHandler(async (req, res) => sendCreated(res, await service.recordUsage(req.body, req.user!.id))));
router.post('/usages/:id/reverse', authorize(MANAGE), validate(idParams, 'params'), validate(reverseUsageSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.reverseUsage(Number(req.params.id), req.body.reason, req.user!.id))));

// Reports
router.get('/reports/active-members', authorize(VIEW), asyncHandler(async (_req, res) => sendSuccess(res, await service.activeMembersReport())));
router.get('/reports/expiring', authorize(VIEW), validate(expiringQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.expiringReport(Number(req.query.days)))));
router.get('/reports/discounts', authorize(VIEW), validate(discountReportQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.discountReport(req.query as unknown as DiscountReportQuery))));

// Members and patient lookup
router.get('/members', authorize(VIEW), validate(memberListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listMembers(req.query as unknown as MemberListQuery))));
router.get('/patients/:patientId', authorize(VIEW), validate(patientParams, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.forPatient(Number(req.params.patientId)))));

// Memberships
router.get('/', authorize(VIEW), validate(membershipListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.list(req.query as unknown as MembershipListQuery))));
router.post('/', authorize(MANAGE), validate(membershipSchema), asyncHandler(async (req, res) => sendCreated(res, await service.create(req.body, req.user!.id))));
router.get('/:id', authorize(VIEW), validate(idParams, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.get(Number(req.params.id)))));
router.patch('/:id', authorize(MANAGE), validate(idParams, 'params'), validate(updateMembershipSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.update(Number(req.params.id), req.body))));
router.post('/:id/members', authorize(MANAGE), validate(idParams, 'params'), validate(addMemberSchema), asyncHandler(async (req, res) => sendCreated(res, await service.addMember(Number(req.params.id), req.body, req.user!.id))));
router.post('/:id/members/bulk', authorize(MANAGE), validate(idParams, 'params'), validate(bulkMembersSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.bulkAddMembers(Number(req.params.id), req.body, req.user!.id))));
router.post('/:id/members/:memberId/remove', authorize(MANAGE), validate(memberParams, 'params'), validate(removeMemberSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.removeMember(Number(req.params.id), Number(req.params.memberId), req.body.reason, req.user!.id))));
router.post('/:id/renew', authorize(MANAGE), validate(idParams, 'params'), validate(renewSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.renew(Number(req.params.id), req.body, req.user!.id))));
router.post('/:id/cancel', authorize(MANAGE), validate(idParams, 'params'), validate(cancelSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancel(Number(req.params.id), req.body.reason, req.user!.id))));

export default router;
