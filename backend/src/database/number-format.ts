/**
 * One-time conversion of numbers created before the current format:
 *   documents  LAB-26-000001 -> LAB/26/0001,  SURG/26/000001 -> SURG/26/0001,  IP-2611-2 -> IP/2611/2
 *   patients   MRD-26-0002   -> 26110006 (numeric UHID: year, month of registration, running number)
 * Only exact values whose prefix is one of the hospital's own number sequences are touched, in every
 * varchar column (so copies of a number stored in other tables change too). Each change is recorded in
 * `number_format_changes` so it can be reversed.
 */
type Runner = { query: (sql: string, params?: unknown[]) => Promise<any> };

const DOC = /^([A-Z]{2,6})[-/](\d{2}|\d{4})[-/](\d+)$/;
const SKIP_TABLES = new Set(['migrations', 'number_sequences', 'number_format_changes']);

export function newDocumentNumber(value: string, prefixes: Set<string>): string | null {
  const m = DOC.exec(value);
  if (!m || !prefixes.has(m[1]) || m[1] === 'MRD') return null;
  const [, prefix, period, num] = m;
  const n = String(Number(num));
  // Yearly numbers (2-digit year) use 4 digits; monthly ones (YYMM) keep the plain running number.
  const next = `${prefix}/${period}/${period.length === 2 ? n.padStart(4, '0') : n}`;
  return next === value ? null : next;
}

export async function convertDocumentNumbers(q: Runner) {
  await q.query('CREATE TABLE IF NOT EXISTS `number_format_changes` (`id` int UNSIGNED NOT NULL AUTO_INCREMENT, `table_name` varchar(64) NOT NULL, `column_name` varchar(64) NOT NULL, `old_value` varchar(191) NOT NULL, `new_value` varchar(191) NOT NULL, `changed_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (`id`)) ENGINE=InnoDB');
  const prefixes = new Set<string>((await q.query("SELECT DISTINCT prefix FROM number_sequences WHERE prefix <> ''")).map((r: { prefix: string }) => r.prefix));

  // Old patient numbers -> numeric UHID in the month the patient was registered.
  const uhidMap = new Map<string, string>();
  const oldPatients: Array<{ mrd: string; month: string }> = await q.query(
    "SELECT mrd_number AS mrd, DATE_FORMAT(COALESCE(registration_at, created_at), '%y%m') AS month FROM patients WHERE mrd_number NOT REGEXP '^[0-9]+$' AND mrd_number REGEXP '^MRD[-/]' ORDER BY id ASC");
  for (const p of oldPatients) {
    await q.query("INSERT INTO number_sequences (sequence_key, prefix, year_code, last_number, pad_length) VALUES ('UHID', '', ?, 1, 4) ON DUPLICATE KEY UPDATE last_number = last_number + 1", [p.month]);
    const [seq] = await q.query("SELECT last_number AS n FROM number_sequences WHERE sequence_key = 'UHID' AND year_code = ?", [p.month]);
    uhidMap.set(p.mrd, `${p.month}${String(seq.n).padStart(4, '0')}`);
  }

  const columns: Array<{ t: string; c: string }> = await q.query(
    "SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND DATA_TYPE IN ('varchar', 'char') AND CHARACTER_MAXIMUM_LENGTH BETWEEN 6 AND 191");
  let changed = 0;
  for (const { t, c } of columns) {
    if (SKIP_TABLES.has(t)) continue;
    const values: Array<{ v: string }> = await q.query(`SELECT DISTINCT \`${c}\` AS v FROM \`${t}\` WHERE \`${c}\` REGEXP '^[A-Z]{2,6}[-/][0-9]{2,4}[-/][0-9]+$'`);
    for (const { v } of values) {
      const next = uhidMap.get(v) ?? newDocumentNumber(v, prefixes);
      if (!next) continue;
      await q.query(`UPDATE \`${t}\` SET \`${c}\` = ? WHERE \`${c}\` = BINARY ?`, [next, v]);
      await q.query('INSERT INTO number_format_changes (table_name, column_name, old_value, new_value) VALUES (?, ?, ?, ?)', [t, c, v, next]);
      changed += 1;
    }
  }
  return changed;
}

export async function revertDocumentNumbers(q: Runner) {
  const rows: Array<{ t: string; c: string; o: string; n: string }> = await q.query('SELECT table_name AS t, column_name AS c, old_value AS o, new_value AS n FROM number_format_changes ORDER BY id DESC');
  for (const r of rows) await q.query(`UPDATE \`${r.t}\` SET \`${r.c}\` = ? WHERE \`${r.c}\` = BINARY ?`, [r.o, r.n]);
  await q.query('DELETE FROM number_format_changes');
  return rows.length;
}
