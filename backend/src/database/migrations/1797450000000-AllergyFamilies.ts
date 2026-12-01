import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Drug families used by the allergy check (allergic to one member or the family name = all members blocked).
 * Starts with the seven families that were built in; admins and doctors can add families and medicines.
 */
const FAMILIES: Array<[string, string, string]> = [
  ['Penicillins', 'penicillin, penicillins', 'penicillin, amoxicillin, ampicillin, cloxacillin, dicloxacillin, flucloxacillin, piperacillin, benzylpenicillin, phenoxymethylpenicillin, benzathine'],
  ['Cephalosporins', 'cephalosporin, cephalosporins', 'cefalexin, cefadroxil, cefaclor, cefuroxime, cefixime, cefpodoxime, cefdinir, ceftriaxone, cefotaxime, ceftazidime, cefoperazone, cefepime, cefazolin'],
  ['Sulfa drugs', 'sulfa, sulfa drugs, sulfonamide, sulfonamides', 'sulfamethoxazole, cotrimoxazole, sulfasalazine, sulfadiazine, sulfacetamide'],
  ['NSAIDs', 'nsaid, nsaids', 'aspirin, ibuprofen, diclofenac, aceclofenac, naproxen, ketorolac, mefenamic, piroxicam, etoricoxib, celecoxib, indomethacin, nimesulide'],
  ['Macrolides', 'macrolide, macrolides', 'azithromycin, erythromycin, clarithromycin, roxithromycin'],
  ['Quinolones', 'quinolone, quinolones, fluoroquinolone, fluoroquinolones', 'ciprofloxacin, levofloxacin, ofloxacin, norfloxacin, moxifloxacin'],
  ['Tetracyclines', 'tetracyclines', 'tetracycline, doxycycline, minocycline'],
];
export class AllergyFamilies1797450000000 implements MigrationInterface {
  name = 'AllergyFamilies1797450000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE \`allergy_families\` (
      \`id\` int unsigned NOT NULL AUTO_INCREMENT, \`name\` varchar(80) NOT NULL, \`aliases\` varchar(500) NOT NULL DEFAULT '',
      \`members\` text NOT NULL, \`is_active\` tinyint(1) NOT NULL DEFAULT 1,
      \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updated_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      PRIMARY KEY (\`id\`), UNIQUE KEY \`UQ_allergy_families_name\` (\`name\`)) ENGINE=InnoDB`);
    for (const [name, aliases, members] of FAMILIES) await q.query('INSERT INTO `allergy_families` (`name`, `aliases`, `members`) VALUES (?, ?, ?)', [name, aliases, members]);
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `allergy_families`');
  }
}
