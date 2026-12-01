import 'reflect-metadata';
import type { DataSource } from 'typeorm';
import { closeDataSource, initializeDataSource } from '../config/data-source.js';
import { LaboratoryTest } from './entities/index.js';
import { LAB_CATALOG, type CatalogTest } from './lab-catalog.js';

/** Checks the catalog against the same limits the app enforces, so a bad entry never reaches the database. */
export function checkLabCatalog(catalog: CatalogTest[]): string[] {
  const problems: string[] = [];
  const codes = new Set<string>();
  for (const item of catalog) {
    if (codes.has(item.code.toLowerCase())) problems.push(`${item.code}: code used twice`);
    codes.add(item.code.toLowerCase());
    if (item.code.length > 40 || item.name.length > 180 || item.category.length > 80) problems.push(`${item.code}: code / name / category too long`);
    if (item.parameters.length > 40) problems.push(`${item.code}: more than 40 parameters`);
    const names = new Set<string>();
    for (const param of item.parameters) {
      if (names.has(param.name.toLowerCase())) problems.push(`${item.code}: parameter "${param.name}" listed twice`);
      names.add(param.name.toLowerCase());
      if (param.name.length > 80 || (param.unit ?? '').length > 30 || (param.range ?? '').length > 80) problems.push(`${item.code}: parameter "${param.name}" too long`);
      if (param.low !== null && param.high !== null && param.low > param.high) problems.push(`${item.code}: "${param.name}" low is above high`);
    }
  }
  return problems;
}

/**
 * Adds the ready-made lab tests. A test that already exists (same code) keeps its name and price; only an empty
 * parameter list is filled in. Safe to run again: nothing a hospital changed is overwritten.
 */
export async function seedLabCatalog(dataSource: DataSource) {
  const problems = checkLabCatalog(LAB_CATALOG);
  if (problems.length) throw new Error(`Lab catalog has problems:\n${problems.join('\n')}`);
  const repo = dataSource.getRepository(LaboratoryTest);
  const existing = new Map((await repo.find()).map((row) => [row.testCode.toLowerCase(), row]));
  let added = 0, filled = 0;
  for (const item of LAB_CATALOG) {
    const current = existing.get(item.code.toLowerCase());
    if (current) {
      if (!current.parameters?.length) {
        // An untouched built-in test (no parameters yet) also takes the catalog's department, so groups match.
        current.parameters = item.parameters;
        current.category = item.category;
        await repo.save(current); filled += 1;
      }
      continue;
    }
    await repo.save(repo.create({
      testCode: item.code, testName: item.name, category: item.category, priority: 'routine', turnaroundHours: item.tat,
      price: item.price.toFixed(2), gstRate: null, parameters: item.parameters, isActive: true,
    }));
    added += 1;
  }
  return { added, filled, total: LAB_CATALOG.length };
}

// Run directly: npm run db:seed:lab-catalog
if (process.argv[1] && /seed-lab-catalog\.(t|j)s$/.test(process.argv[1])) {
  try {
    const dataSource = await initializeDataSource();
    const result = await seedLabCatalog(dataSource);
    console.log(`Lab catalog: ${result.added} test(s) added, ${result.filled} existing test(s) given parameters, ${result.total} in the catalog.`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await closeDataSource();
  }
}
