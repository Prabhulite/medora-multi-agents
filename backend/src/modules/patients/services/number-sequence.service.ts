import type { EntityManager } from 'typeorm';
import { NumberSequence } from '../../../database/entities/index.js';

function currentYearCode(date = new Date()): string {
  return String(date.getFullYear()).slice(-2);
}

export async function nextSequenceNumber(
  manager: EntityManager,
  sequenceKey: string,
  prefix: string,
  padLength = 6,
): Promise<string> {
  const yearCode = currentYearCode();
  const repo = manager.getRepository(NumberSequence);
  await manager.query(
    'INSERT INTO `number_sequences` (`sequence_key`, `prefix`, `year_code`, `last_number`, `pad_length`) VALUES (?, ?, ?, 1, ?) ON DUPLICATE KEY UPDATE `last_number` = `last_number` + 1, `pad_length` = VALUES(`pad_length`)',
    [sequenceKey, prefix, yearCode, padLength],
  );
  const sequence = await repo
    .createQueryBuilder('seq')
    .setLock('pessimistic_write')
    .where('seq.sequence_key = :sequenceKey', { sequenceKey })
    .andWhere('seq.year_code = :yearCode', { yearCode })
    .getOne();

  if (!sequence) {
    throw new Error(`Unable to allocate sequence for ${sequenceKey}`);
  }

  // Four digits is enough (ER/26/0002); past 9999 in a year the number simply grows. padLength is kept for callers.
  void padLength;
  const padded = String(sequence.lastNumber).padStart(4, '0');
  // Document numbers use '/' between parts, e.g. INV/26/000123 (records created earlier keep their old format).
  return `${sequence.prefix}/${sequence.yearCode}/${padded}`;
}

/**
 * Patient UHID: two-digit year, two-digit month, then a running number that restarts each month,
 * e.g. 26110001 is the first patient registered in November 2026. All digits, so it is easy to read
 * out and key in. Past 9999 registrations in a month the running number simply grows to 5 digits.
 */
export async function nextUhid(manager: EntityManager, date = new Date()): Promise<string> {
  const monthCode = `${String(date.getFullYear()).slice(-2)}${String(date.getMonth() + 1).padStart(2, '0')}`;
  await manager.query(
    'INSERT INTO `number_sequences` (`sequence_key`, `prefix`, `year_code`, `last_number`, `pad_length`) VALUES (?, ?, ?, 1, 4) ON DUPLICATE KEY UPDATE `last_number` = `last_number` + 1',
    ['UHID', '', monthCode],
  );
  const sequence = await manager.getRepository(NumberSequence)
    .createQueryBuilder('seq')
    .setLock('pessimistic_write')
    .where('seq.sequence_key = :sequenceKey', { sequenceKey: 'UHID' })
    .andWhere('seq.year_code = :monthCode', { monthCode })
    .getOne();
  if (!sequence) throw new Error('Unable to allocate a patient UHID');
  return `${monthCode}${String(sequence.lastNumber).padStart(4, '0')}`;
}

export async function nextMonthlyNumber(
  manager: EntityManager,
  sequenceKey: 'OP' | 'IP',
  date = new Date(),
): Promise<string> {
  const monthCode = `${String(date.getFullYear()).slice(-2)}${String(date.getMonth() + 1).padStart(2, '0')}`;
  await manager.query(
    'INSERT INTO `number_sequences` (`sequence_key`, `prefix`, `year_code`, `last_number`, `pad_length`) VALUES (?, ?, ?, 1, 0) ON DUPLICATE KEY UPDATE `last_number` = `last_number` + 1',
    [sequenceKey, sequenceKey, monthCode],
  );
  const sequence = await manager.getRepository(NumberSequence)
    .createQueryBuilder('seq')
    .setLock('pessimistic_write')
    .where('seq.sequence_key = :sequenceKey', { sequenceKey })
    .andWhere('seq.year_code = :monthCode', { monthCode })
    .getOne();
  if (!sequence) throw new Error(`Unable to allocate monthly sequence for ${sequenceKey}`);
  // e.g. IP/2611/2 = second admission of November 2026; OP/2611/10 = tenth OP visit.
  return `${sequenceKey}/${monthCode}/${sequence.lastNumber}`;
}
