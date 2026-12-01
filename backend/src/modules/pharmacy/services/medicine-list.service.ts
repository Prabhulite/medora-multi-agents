import { AppDataSource } from '../../../config/data-source.js';
import { Medication } from '../../../database/entities/index.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/AppError.js';
import { guessForm } from './stock-import.js';

export interface ImportNameRow { row: number; brandName?: string; genericName?: string; form?: string; strength?: string; medicineCode?: string }
export interface MedicineInput { brandName: string; genericName?: string | null; form?: string | null; strength?: string | null; medicineCode?: string | null }

const row = (m: Medication) => ({ id: m.id, medicineCode: m.medicineCode, brandName: m.brandName, genericName: m.genericName, form: m.form, strength: m.strength, barcode: m.barcode, isActive: m.isActive, updatedAt: m.updatedAt });

/** Next free code for a medicine added by hand: MED-00001, MED-00002, ... */
async function nextCode(): Promise<string> {
  const [r] = await AppDataSource.query("SELECT MAX(CAST(SUBSTRING(medicine_code, 5) AS UNSIGNED)) AS n FROM medications WHERE medicine_code REGEXP '^MED-[0-9]+$'");
  let n = Number(r?.n ?? 0) + 1;
  let code = `MED-${String(n).padStart(5, '0')}`;
  while (await AppDataSource.getRepository(Medication).exist({ where: { medicineCode: code } })) { n += 1; code = `MED-${String(n).padStart(5, '0')}`; }
  return code;
}

/**
 * The medicine list doctors prescribe from. The hospital's own pharmacy software handles stock and billing, so this
 * is only names: doctors and admins can add a medicine, correct its name / generic / form / strength, or switch it off.
 */
export const medicineListService = {
  async list(search: string, includeInactive: boolean) {
    const q = AppDataSource.getRepository(Medication).createQueryBuilder('m');
    if (!includeInactive) q.where('m.is_active = 1');
    const term = search.trim();
    if (term) q.andWhere('(m.brand_name LIKE :s OR m.generic_name LIKE :s OR m.medicine_code LIKE :s OR m.barcode LIKE :s)', { s: `%${term.replace(/[%_\\]/g, '\\$&')}%` });
    const rows = await q.orderBy('m.is_active', 'DESC').addOrderBy('m.brandName', 'ASC').take(300).getMany();
    const [{ total }] = await AppDataSource.query('SELECT COUNT(*) AS total FROM medications WHERE is_active = 1');
    return { items: rows.map(row), activeTotal: Number(total) };
  },
  async create(input: MedicineInput) {
    const repo = AppDataSource.getRepository(Medication);
    const brandName = input.brandName.trim();
    const strength = input.strength?.trim() || null;
    const twin = await repo.createQueryBuilder('m').where('LOWER(m.brand_name) = LOWER(:name)', { name: brandName }).andWhere(strength ? 'LOWER(m.strength) = LOWER(:strength)' : 'm.strength IS NULL', { strength }).getOne();
    if (twin) throw new ConflictError(`${twin.brandName}${twin.strength ? ` ${twin.strength}` : ''} is already in the list${twin.isActive ? '' : ' (switched off; switch it on again)'}`);
    const code = input.medicineCode?.trim() || await nextCode();
    if (await repo.exist({ where: { medicineCode: code } })) throw new ConflictError(`Code ${code} is already used`);
    const saved = await repo.save(repo.create({ medicineCode: code, brandName, genericName: input.genericName?.trim() || brandName, form: input.form?.trim() || 'other', strength, unit: null, hsnCode: null, gstRate: null, isActive: true }));
    return row(saved);
  },
  /**
   * Names-only Excel import: each row is a medicine (name, optional generic / form / strength / code). New names are
   * added, names already in the list are left as they are (switched-off ones are switched on again). commit=false checks only.
   */
  async importNames(rows: ImportNameRow[], commit: boolean) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Medication);
      const all = await repo.find();
      const key = (name: string, strength: string | null) => `${name.trim().toLowerCase()}|${(strength ?? '').trim().toLowerCase()}`;
      const byKey = new Map(all.map((m) => [key(m.brandName, m.strength), m]));
      const codes = new Set(all.map((m) => m.medicineCode.toLowerCase()));
      let next = Number((await manager.query("SELECT MAX(CAST(SUBSTRING(medicine_code, 5) AS UNSIGNED)) AS n FROM medications WHERE medicine_code REGEXP '^MED-[0-9]+$'"))[0]?.n ?? 0) + 1;
      const takeCode = () => { let c = `MED-${String(next).padStart(5, '0')}`; while (codes.has(c.toLowerCase())) { next += 1; c = `MED-${String(next).padStart(5, '0')}`; } next += 1; codes.add(c.toLowerCase()); return c; };
      const out: Array<{ row: number; brandName: string; strength: string | null; status: 'new' | 'exists' | 'error'; message: string }> = [];
      const toSave: Medication[] = [];
      for (const raw of rows) {
        const brandName = (raw.brandName ?? '').trim();
        const strength = raw.strength?.trim() || null;
        const fail = (message: string) => out.push({ row: raw.row, brandName, strength, status: 'error', message });
        if (!brandName) { fail('Medicine name is missing'); continue; }
        if (brandName.length > 160) { fail('Name is longer than 160 letters'); continue; }
        if ((strength?.length ?? 0) > 80) { fail('Strength is longer than 80 letters'); continue; }
        const existing = byKey.get(key(brandName, strength));
        if (existing) {
          if (!existing.isActive) { existing.isActive = true; toSave.push(existing); out.push({ row: raw.row, brandName, strength, status: 'exists', message: 'Already in the list (was switched off; will be switched on)' }); }
          else out.push({ row: raw.row, brandName, strength, status: 'exists', message: 'Already in the list' });
          continue;
        }
        const ownCode = raw.medicineCode?.trim();
        if (ownCode && (ownCode.length > 40 || codes.has(ownCode.toLowerCase()))) { fail(`Code ${ownCode} is already used by another medicine`); continue; }
        if (ownCode) codes.add(ownCode.toLowerCase());
        const form = (raw.form?.trim() || guessForm(brandName) || 'other').slice(0, 40);
        const med = repo.create({ medicineCode: ownCode || takeCode(), brandName, genericName: (raw.genericName?.trim() || brandName).slice(0, 160), form, strength, unit: null, hsnCode: null, gstRate: null, isActive: true });
        byKey.set(key(brandName, strength), med);
        toSave.push(med);
        out.push({ row: raw.row, brandName, strength, status: 'new', message: 'New, will be added' });
      }
      const summary = { rows: out.length, newMedicines: out.filter((r) => r.status === 'new').length, existing: out.filter((r) => r.status === 'exists').length, errors: out.filter((r) => r.status === 'error').length };
      if (commit) await repo.save(toSave, { chunk: 200 });
      return { committed: commit, summary, rows: out };
    });
  },
  async update(id: number, input: Partial<MedicineInput> & { isActive?: boolean }) {
    const repo = AppDataSource.getRepository(Medication);
    const med = await repo.findOne({ where: { id } });
    if (!med) throw new NotFoundError('Medicine not found');
    if (input.brandName !== undefined) med.brandName = input.brandName.trim();
    if (input.genericName !== undefined) med.genericName = input.genericName?.trim() || med.brandName;
    if (input.form !== undefined) med.form = input.form?.trim() || 'other';
    if (input.strength !== undefined) med.strength = input.strength?.trim() || null;
    if (input.isActive !== undefined) med.isActive = input.isActive;
    return row(await repo.save(med));
  },
};
