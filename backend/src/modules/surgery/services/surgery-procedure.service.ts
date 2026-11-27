import { z } from 'zod';
import { AppDataSource } from '../../../config/data-source.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/AppError.js';

const rate = z.number().finite().nonnegative().max(99999999.99).refine((v) => Math.round(v * 100) === Number((v * 100).toFixed(6)), 'Use at most two decimal places');
const notes = z.string().trim().max(500).nullable().optional();
export const procedureCreateSchema = z.object({
  name: z.string().trim().min(2).max(150),
  surgeonFee: rate.default(0), anaesthetistFee: rate.default(0), assistantFee: rate.default(0), theatreCharge: rate.default(0), consumablesCharge: rate.default(0), notes,
}).strict();
export const procedureUpdateSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  surgeonFee: rate.optional(), anaesthetistFee: rate.optional(), assistantFee: rate.optional(), theatreCharge: rate.optional(), consumablesCharge: rate.optional(), notes,
  isActive: z.boolean().optional(),
}).strict();
export const procedureListSchema = z.object({ includeInactive: z.enum(['true', 'false']).optional() }).strict();
type CreateInput = Record<string, unknown>;
type UpdateInput = Record<string, unknown>;

const COLUMNS: Record<string, string> = { name: 'name', surgeonFee: 'surgeon_fee', anaesthetistFee: 'anaesthetist_fee', assistantFee: 'assistant_fee', theatreCharge: 'theatre_charge', consumablesCharge: 'consumables_charge', notes: 'notes', isActive: 'is_active' };
const view = (r: Record<string, unknown>) => {
  const n = (k: string) => Number(r[k] ?? 0);
  const total = Math.round((n('surgeonFee') + n('anaesthetistFee') + n('assistantFee') + n('theatreCharge') + n('consumablesCharge')) * 100) / 100;
  return { id: Number(r.id), name: String(r.name), surgeonFee: n('surgeonFee'), anaesthetistFee: n('anaesthetistFee'), assistantFee: n('assistantFee'), theatreCharge: n('theatreCharge'), consumablesCharge: n('consumablesCharge'), total, notes: (r.notes as string | null) ?? null, isActive: Boolean(Number(r.isActive)) };
};
const SELECT = 'SELECT id, name, surgeon_fee AS surgeonFee, anaesthetist_fee AS anaesthetistFee, assistant_fee AS assistantFee, theatre_charge AS theatreCharge, consumables_charge AS consumablesCharge, notes, is_active AS isActive FROM surgery_procedures';
const isDuplicate = (e: unknown) => (e as { code?: string }).code === 'ER_DUP_ENTRY' || (e as { driverError?: { code?: string } }).driverError?.code === 'ER_DUP_ENTRY';

/** Operation price list (Price List → Surgeries): the five charges of each operation, used to fill the surgery bill. */
export const surgeryProcedureService = {
  async list(includeInactive: boolean) {
    return (await AppDataSource.query(`${SELECT} ${includeInactive ? '' : 'WHERE is_active = 1'} ORDER BY name ASC`)).map(view);
  },
  async get(id: number) {
    const [row] = await AppDataSource.query(`${SELECT} WHERE id = ?`, [id]);
    if (!row) throw new NotFoundError('Operation not found in the price list');
    return view(row);
  },
  async create(input: CreateInput) {
    try {
      const keys = Object.keys(COLUMNS).filter((k) => k !== 'isActive' && input[k] !== undefined);
      const result = await AppDataSource.query(`INSERT INTO surgery_procedures (${keys.map((k) => COLUMNS[k]).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map((k) => input[k] ?? null));
      return this.get(Number(result.insertId));
    } catch (e) { if (isDuplicate(e)) throw new ConflictError('This operation is already in the price list'); throw e; }
  },
  async update(id: number, input: UpdateInput) {
    await this.get(id);
    const keys = Object.keys(COLUMNS).filter((k) => input[k] !== undefined);
    if (keys.length) {
      try { await AppDataSource.query(`UPDATE surgery_procedures SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => (k === 'isActive' ? (input[k] ? 1 : 0) : input[k] ?? null)), id]); }
      catch (e) { if (isDuplicate(e)) throw new ConflictError('Another operation already has this name'); throw e; }
    }
    return this.get(id);
  },
};
