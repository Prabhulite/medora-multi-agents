import type { EntityManager } from 'typeorm';
import { Medication, PatientAllergy } from '../../../database/entities/index.js';
import { ConflictError } from '../../../shared/errors/AppError.js';

/** Lower-case words only: "Penicillin-V 250mg" → "penicillin v 250mg". */
const normalize = (value: string) => value.toLocaleLowerCase('en').replace(/[^a-z0-9]+/g, ' ').trim();

/** Indian / British spellings mapped to one form so they match each other. */
const SPELLINGS: Array<[RegExp, string]> = [
  [/amoxycillin/g, 'amoxicillin'], [/cephalexin/g, 'cefalexin'], [/sulpha/g, 'sulfa'], [/sulphonamide/g, 'sulfonamide'],
  [/sulphamethoxazole/g, 'sulfamethoxazole'], [/acetylsalicylic acid/g, 'aspirin'], [/co trimoxazole/g, 'cotrimoxazole'],
];
const canonical = (value: string) => SPELLINGS.reduce((s, [from, to]) => s.replace(from, to), normalize(value));

/**
 * Drug families: an allergy to the family name, or to any member, blocks every member (allergic to amoxicillin → no
 * ampicillin either). Kept to well-known families; anything else is matched by name only.
 */
const FAMILIES: Record<string, { aliases: string[]; members: string[] }> = {
  penicillins: { aliases: ['penicillin', 'penicillins'], members: ['penicillin', 'amoxicillin', 'ampicillin', 'cloxacillin', 'dicloxacillin', 'flucloxacillin', 'piperacillin', 'benzylpenicillin', 'phenoxymethylpenicillin', 'benzathine'] },
  cephalosporins: { aliases: ['cephalosporin', 'cephalosporins'], members: ['cefalexin', 'cefadroxil', 'cefaclor', 'cefuroxime', 'cefixime', 'cefpodoxime', 'cefdinir', 'ceftriaxone', 'cefotaxime', 'ceftazidime', 'cefoperazone', 'cefepime', 'cefazolin'] },
  sulfa: { aliases: ['sulfa', 'sulfa drugs', 'sulfonamide', 'sulfonamides'], members: ['sulfamethoxazole', 'cotrimoxazole', 'sulfasalazine', 'sulfadiazine', 'sulfacetamide'] },
  nsaids: { aliases: ['nsaid', 'nsaids', 'painkillers nsaid'], members: ['aspirin', 'ibuprofen', 'diclofenac', 'aceclofenac', 'naproxen', 'ketorolac', 'mefenamic', 'piroxicam', 'etoricoxib', 'celecoxib', 'indomethacin', 'nimesulide'] },
  macrolides: { aliases: ['macrolide', 'macrolides'], members: ['azithromycin', 'erythromycin', 'clarithromycin', 'roxithromycin'] },
  quinolones: { aliases: ['quinolone', 'quinolones', 'fluoroquinolone', 'fluoroquinolones'], members: ['ciprofloxacin', 'levofloxacin', 'ofloxacin', 'norfloxacin', 'moxifloxacin'] },
  tetracyclines: { aliases: ['tetracyclines'], members: ['tetracycline', 'doxycycline', 'minocycline'] },
};

type Family = { aliases: string[]; members: string[] };
/** Families from the "Allergy groups" list (admins / doctors keep it); the built-in list is the fallback. */
let cache: { at: number; families: Record<string, Family> } | null = null;
export function forgetAllergyFamilies() { cache = null; }
async function familyList(manager?: EntityManager): Promise<Record<string, Family>> {
  if (cache && Date.now() - cache.at < 60_000) return cache.families;
  try {
    const rows: Array<{ name: string; aliases: string; members: string }> = await (manager ?? (await import('../../../config/data-source.js')).AppDataSource).query('SELECT name, aliases, members FROM allergy_families WHERE is_active = 1');
    const split = (v: string) => v.split(/[,\n]/).map((x) => canonical(x)).filter(Boolean);
    const families = rows.length ? Object.fromEntries(rows.map((r) => [r.name.toLowerCase(), { aliases: [canonical(r.name), ...split(r.aliases)], members: split(r.members) }])) : FAMILIES;
    cache = { at: Date.now(), families };
    return families;
  } catch {
    return FAMILIES; // table not there yet (before the migration): built-in list
  }
}

const hasWord = (text: string, word: string) => new RegExp(`(^| )${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(text);
const familiesOf = (text: string, families: Record<string, Family> = FAMILIES) => Object.entries(families).filter(([, f]) => f.members.some((m) => hasWord(text, m)) || f.aliases.some((a) => hasWord(text, a))).map(([key]) => key);

/**
 * Why `medicine` (name, plus generic when known) clashes with `allergen`, or null when it doesn't.
 * Exported for tests.
 */
export function allergyClash(allergen: string, medicine: string, families: Record<string, Family> = FAMILIES): string | null {
  const a = canonical(allergen);
  const medicineText = canonical(medicine);
  if (!a) return null;
  if (hasWord(medicineText, a)) return 'it is the same medicine';
  const allergyFamilies = familiesOf(a, families);
  const shared = familiesOf(medicineText, families).find((f) => allergyFamilies.includes(f));
  return shared ? `it is in the same drug family (${shared})` : null;
}

/**
 * Refuses a medicine the patient has a recorded allergy to: by name, by the generic name of a brand on the medicine
 * list, or by drug family (penicillins, cephalosporins, sulfa, NSAIDs, macrolides, quinolones, tetracyclines).
 */
export async function assertNoRecordedAllergy(manager: EntityManager, patientId: number, medicineNames: Array<string | null | undefined>) {
  const names = [...new Set(medicineNames.filter((value): value is string => Boolean(value && value.trim())))];
  if (!names.length) return;
  const allergies = await manager.getRepository(PatientAllergy).find({ where: { patientId } });
  if (!allergies.length) return;
  // A brand name typed or picked from the list is also checked by its generic name ("Augmentin 625" → amoxicillin).
  const brands = await manager.getRepository(Medication).createQueryBuilder('m').select(['m.brandName', 'm.genericName'])
    .where('LOWER(m.brand_name) IN (:...names)', { names: names.map((n) => n.trim().toLowerCase()) }).getMany();
  const families = await familyList(manager);
  for (const name of names) {
    const generic = brands.find((b) => b.brandName.trim().toLowerCase() === name.trim().toLowerCase())?.genericName ?? '';
    const text = canonical(`${name} ${generic}`);
    for (const allergy of allergies) {
      const why = allergyClash(allergy.allergen, text, families);
      if (why) throw new ConflictError(`Recorded allergy to ${allergy.allergen}: ${name} cannot be given (${why}). Review the patient's allergy record before proceeding.`);
    }
  }
}
