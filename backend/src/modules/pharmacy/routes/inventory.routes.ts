import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize, authorizeAny } from '../../../middleware/authorize.js';
import { medicineListService } from '../services/medicine-list.service.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { inventoryController } from '../controllers/inventory.controller.js';
import { inventoryService } from '../services/inventory.service.js';
import { wristbandService } from '../../inpatient/services/wristband.service.js';
import { adjustStockSchema, bulkMedicationTaxSchema, batchHoldSchema,batchIdParamSchema, dispensePrescriptionsSchema, dispenseStockSchema, medicationTaxListSchema, medicationTaxSchema, disposeStockSchema, importStockSchema, inventoryListSchema, inventoryMedicationLookupSchema, inventoryPatientLookupSchema, inventoryWorklistSchema, receiveStockSchema, stockMovementListSchema } from '../validators/inventory.validators.js';
import { z } from 'zod';
import { directPharmacyBillSchema } from '../validators/inventory.validators.js';
const router = Router();
router.use(authenticate);
router.get('/inventory', authorize('pharmacy.inventory.view'), validate(inventoryListSchema, 'query'), asyncHandler(inventoryController.list));
router.get('/inventory/worklist', authorize('pharmacy.inventory.view'), validate(inventoryWorklistSchema, 'query'), asyncHandler(inventoryController.worklist));
router.get('/inventory/catalog-without-stock', authorize('pharmacy.inventory.view'), validate(inventoryMedicationLookupSchema, 'query'), asyncHandler(async (req, res) => { res.json({ success: true, data: await inventoryService.catalogWithoutStock(String(req.query.search)) }); }));
router.get('/inventory/dashboard-activity', authorize('pharmacy.inventory.view'), asyncHandler(async (_req, res) => { res.json({ success: true, data: await inventoryService.dashboardActivity() }); }));
router.get('/bills/summary', authorize('pharmacy.inventory.view'), asyncHandler(async (_req, res) => { res.json({ success: true, data: await inventoryService.dailyBillSummary() }); }));
router.get('/bills/recent', authorize('pharmacy.inventory.view'), validate(z.object({ page: z.coerce.number().int().min(1).max(100000).default(1) }), 'query'), asyncHandler(async (req, res) => { res.json({ success: true, data: await inventoryService.recentBills(Number(req.query.page)) }); }));
router.get('/inventory/patients', authorize('pharmacy.inventory.view'), validate(inventoryPatientLookupSchema, 'query'), asyncHandler(inventoryController.patients));
router.get('/inventory/medications', authorize('pharmacy.inventory.view'), validate(inventoryMedicationLookupSchema, 'query'), asyncHandler(inventoryController.medications));
router.get('/inventory/medications/:id/batches', authorize('pharmacy.inventory.view'), validate(batchIdParamSchema, 'params'), asyncHandler(inventoryController.medicationBatches));
router.get('/inventory/batches/:id/movements', authorize('pharmacy.inventory.view'), validate(batchIdParamSchema, 'params'), validate(stockMovementListSchema, 'query'), asyncHandler(inventoryController.movements));
router.post('/inventory/batches/:id/adjustments', authorize('pharmacy.inventory.adjust'), validate(batchIdParamSchema, 'params'), validate(adjustStockSchema), asyncHandler(inventoryController.adjust));
router.post('/inventory/batches/:id/quarantine', authorize('pharmacy.inventory.adjust'), validate(batchIdParamSchema, 'params'), validate(batchHoldSchema), asyncHandler(inventoryController.quarantine));
router.post('/inventory/batches/:id/release', authorize('pharmacy.inventory.adjust'), validate(batchIdParamSchema, 'params'), validate(batchHoldSchema), asyncHandler(inventoryController.release));
router.post('/inventory/batches/:id/disposals', authorize('pharmacy.inventory.adjust'), validate(batchIdParamSchema, 'params'), validate(disposeStockSchema), asyncHandler(inventoryController.dispose));
router.post('/inventory/receipts', authorize('pharmacy.inventory.create'), validate(receiveStockSchema), asyncHandler(inventoryController.receive));
router.post('/inventory/import', authorize('pharmacy.inventory.create'), validate(importStockSchema), asyncHandler(inventoryController.importStock));
router.get('/medications-tax', authorize('pharmacy.inventory.view'), validate(medicationTaxListSchema, 'query'), asyncHandler(inventoryController.medicationTax));
router.post('/medications-tax/bulk', authorize('pharmacy.inventory.create'), validate(bulkMedicationTaxSchema), asyncHandler(async (req, res) => { res.json({ success: true, data: await inventoryService.bulkUpdateMedicationTax(req.body) }); }));
// Pack barcode for ward scanning (EAN/GS1); null clears it.
router.patch('/medications/:id/barcode', authorize('pharmacy.inventory.create'), validate(batchIdParamSchema, 'params'), validate(z.object({ barcode: z.string().trim().max(64).nullable() })), asyncHandler(async (req, res) => { res.json({ success: true, data: await wristbandService.setMedicineBarcode(Number(req.params.id), req.body.barcode) }); }));
router.patch('/medications-tax/:id',authorize('pharmacy.inventory.create'), validate(batchIdParamSchema, 'params'), validate(medicationTaxSchema), asyncHandler(inventoryController.updateMedicationTax));
// Medicine list for prescribing (no stock): doctors and admins add / rename / switch off medicines, and import the Excel list.
const MEDICINE_EDIT = ['pharmacy.inventory.create', 'pharmacy.create'] as const;
const medicineBody = z.object({
  brandName: z.string().trim().min(1, 'Medicine name is required').max(160),
  genericName: z.string().trim().max(160).nullish(),
  form: z.string().trim().max(40).nullish(),
  strength: z.string().trim().max(80).nullish(),
  medicineCode: z.string().trim().max(40).nullish(),
});
router.get('/medicine-list', authorizeAny(...MEDICINE_EDIT), validate(z.object({ search: z.string().max(100).default(''), all: z.enum(['0', '1']).default('0') }), 'query'), asyncHandler(async (req, res) => { const q = req.query as unknown as { search: string; all: string }; res.json({ success: true, data: await medicineListService.list(q.search, q.all === '1') }); }));
router.post('/medicine-list', authorizeAny(...MEDICINE_EDIT), validate(medicineBody), asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await medicineListService.create(req.body) }); }));
router.patch('/medicine-list/:id', authorizeAny(...MEDICINE_EDIT), validate(batchIdParamSchema, 'params'), validate(medicineBody.omit({ medicineCode: true }).partial().extend({ isActive: z.boolean().optional() })), asyncHandler(async (req, res) => { res.json({ success: true, data: await medicineListService.update(Number(req.params.id), req.body) }); }));
const cell = (max: number) => z.coerce.string().max(max + 200).optional();
router.post('/medicine-list/import', authorizeAny(...MEDICINE_EDIT), validate(z.object({
  commit: z.boolean().default(false),
  rows: z.array(z.object({ row: z.number().int().positive(), brandName: cell(160), genericName: cell(160), form: cell(40), strength: cell(80), medicineCode: cell(40) })).min(1).max(5000),
})), asyncHandler(async (req, res) => { const data = await medicineListService.importNames(req.body.rows, req.body.commit); res.status(req.body.commit ? 201 : 200).json({ success: true, data }); }));
router.get('/bills/:id', authorize('pharmacy.inventory.view'), validate(batchIdParamSchema, 'params'), asyncHandler(inventoryController.pharmacyBill));
router.post('/inventory/dispense-prescriptions', authorize('pharmacy.inventory.update'), validate(dispensePrescriptionsSchema), asyncHandler(inventoryController.dispensePrescriptions));
router.post('/bills/direct', authorize('pharmacy.inventory.update'), validate(directPharmacyBillSchema), asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await inventoryService.createDirectBill(req.body, req.user?.id ?? null) }); }));
router.post('/inventory/dispense', authorize('pharmacy.inventory.update'), validate(dispenseStockSchema), asyncHandler(inventoryController.dispense));
router.get('/inventory/dispenses', authorize('pharmacy.inventory.view'), validate(z.object({ patientId: z.coerce.number().int().positive() }), 'query'), asyncHandler(inventoryController.dispenses));
export default router;
