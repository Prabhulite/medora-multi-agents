import type { Request, Response } from 'express';
import { inventoryService } from '../services/inventory.service.js';
import type { InventoryWorklistInput, StockMovementListInput } from '../validators/inventory.validators.js';
export const inventoryController = {
  list: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.list(req.query as { medicationId?: number; lowStock?: boolean }) }),
  worklist: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.worklist(req.query as unknown as InventoryWorklistInput) }),
  patients: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.patients(String(req.query.search)) }),
  medications: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.medications(String(req.query.search)) }),
  medicationBatches: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.medicationBatches(Number(req.params.id)) }),
  movements: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.movements(Number(req.params.id), req.query as unknown as StockMovementListInput) }),
  adjust: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.adjust(Number(req.params.id), req.body, req.user!.id) }),
  quarantine: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.setQuarantine(Number(req.params.id), true, req.body.reason, req.user!.id) }),
  release: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.setQuarantine(Number(req.params.id), false, req.body.reason, req.user!.id) }),
  dispose: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.dispose(Number(req.params.id), req.body, req.user!.id) }),
  receive: async (req: Request, res: Response) => res.status(201).json({ success: true, data: await inventoryService.receive(req.body, req.user?.id ?? null) }),
  importStock: async (req: Request, res: Response) => res.status(req.body.commit ? 201 : 200).json({ success: true, data: await inventoryService.importStock(req.body, req.user?.id ?? null) }),
  medicationTax: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.medicationTaxList(typeof req.query.search === 'string' ? req.query.search : undefined) }),
  updateMedicationTax: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.updateMedicationTax(Number(req.params.id), req.body) }),
  pharmacyBill: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.pharmacyBill(Number(req.params.id)) }),
  dispensePrescriptions: async (req: Request, res: Response) => res.status(201).json({ success: true, data: await inventoryService.dispensePrescriptions(req.body, req.user?.id ?? null) }),
  dispense: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.dispense(req.body, req.user?.id ?? null) }),
  dispenses: async (req: Request, res: Response) => res.json({ success: true, data: await inventoryService.dispenses(Number(req.query.patientId)) }),
};
