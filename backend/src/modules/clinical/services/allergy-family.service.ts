import { AppDataSource } from '../../../config/data-source.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/AppError.js';
import { forgetAllergyFamilies } from './allergy-check.js';

export interface AllergyFamilyInput { name?: string; aliases?: string; members?: string; isActive?: boolean }
const clean = (v: string) => v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean).join(', ');
const row = (r: Record<string, unknown>) => ({ id: Number(r.id), name: String(r.name), aliases: String(r.aliases ?? ''), members: String(r.members ?? ''), isActive: Boolean(Number(r.is_active)) });

/** The drug families the allergy check uses: allergic to one member (or the family) blocks the whole family. */
export const allergyFamilyService = {
  async list() {
    return (await AppDataSource.query('SELECT id, name, aliases, members, is_active FROM allergy_families ORDER BY is_active DESC, name ASC')).map(row);
  },
  async create(input: Required<Pick<AllergyFamilyInput, 'name' | 'members'>> & AllergyFamilyInput) {
    const [dup] = await AppDataSource.query('SELECT id FROM allergy_families WHERE LOWER(name) = LOWER(?)', [input.name.trim()]);
    if (dup) throw new ConflictError(`${input.name.trim()} already exists`);
    const r = await AppDataSource.query('INSERT INTO allergy_families (name, aliases, members) VALUES (?, ?, ?)', [input.name.trim(), clean(input.aliases ?? ''), clean(input.members)]);
    forgetAllergyFamilies();
    return row((await AppDataSource.query('SELECT id, name, aliases, members, is_active FROM allergy_families WHERE id = ?', [r.insertId]))[0]);
  },
  async update(id: number, input: AllergyFamilyInput) {
    const [current] = await AppDataSource.query('SELECT id FROM allergy_families WHERE id = ?', [id]);
    if (!current) throw new NotFoundError('Allergy group not found');
    if (input.name !== undefined) {
      const [dup] = await AppDataSource.query('SELECT id FROM allergy_families WHERE LOWER(name) = LOWER(?) AND id <> ?', [input.name.trim(), id]);
      if (dup) throw new ConflictError(`${input.name.trim()} already exists`);
      await AppDataSource.query('UPDATE allergy_families SET name = ? WHERE id = ?', [input.name.trim(), id]);
    }
    if (input.aliases !== undefined) await AppDataSource.query('UPDATE allergy_families SET aliases = ? WHERE id = ?', [clean(input.aliases), id]);
    if (input.members !== undefined) await AppDataSource.query('UPDATE allergy_families SET members = ? WHERE id = ?', [clean(input.members), id]);
    if (input.isActive !== undefined) await AppDataSource.query('UPDATE allergy_families SET is_active = ? WHERE id = ?', [input.isActive ? 1 : 0, id]);
    forgetAllergyFamilies();
    return row((await AppDataSource.query('SELECT id, name, aliases, members, is_active FROM allergy_families WHERE id = ?', [id]))[0]);
  },
};
