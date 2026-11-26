#!/usr/bin/env node
// Issues a licence for one hospital computer.
// Usage: node deploy/office/issue-license.mjs --hospital "VRSI Hospital" --machine 7F3A-91C2-0B5D-E4A8-36F1 [--expires 2027-12-31] [--out license.key]
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { repoRoot, signText } from './signing.mjs';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const hospital = arg('hospital')?.trim();
const machineRaw = arg('machine') ?? '';
const expires = arg('expires');
const machine = machineRaw.toUpperCase().replace(/[^0-9A-F]/g, '').match(/.{1,4}/g)?.join('-') ?? '';
if (!hospital || hospital.length < 2) { console.error('Give --hospital "Hospital name"'); process.exit(1); }
if (!/^([0-9A-F]{4}-){4}[0-9A-F]{4}$/.test(machine)) { console.error('Give --machine with the 20-character machine code shown on the hospital computer'); process.exit(1); }
if (expires !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(expires) || Number.isNaN(Date.parse(expires)))) { console.error('--expires must be a date like 2027-12-31 (leave it out for no end date)'); process.exit(1); }

const payload = { v: 1, product: 'medora', licenseId: randomUUID(), hospital, machine, issuedAt: new Date().toISOString(), expiresAt: expires ?? null };
const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
const licence = `${body}.${signText(body)}\n`;

const safe = hospital.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
const out = path.resolve(arg('out') ?? path.join(repoRoot, 'releases', 'licences', `${safe}-${machine}.key`));
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, licence);
console.log(`Licence for ${hospital} (${machine}), ${expires ? `valid to ${expires}` : 'no end date'}:`);
console.log(`  ${out}`);
console.log('Copy it to the hospital computer as C:\\Medora\\data\\license.key (or run install-license.ps1 there).');
