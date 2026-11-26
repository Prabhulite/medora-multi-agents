#!/usr/bin/env node
// Builds a signed Medora release package for hospital computers.
//   node deploy/office/build-release.mjs [--version 1.2.0] [--notes "What changed"] [--allow-dirty]
// Output (releases/<version>/):
//   medora-<version>.zip   program files: compiled + obfuscated server (no source code), built portals, Node runtime,
//                          the hospital scripts. Licence checking is switched ON in this copy.
//   release.json           version, build number, SHA-256 of the zip, signed with the office key
//   latest.json            same as release.json: upload both files to the update address (UPDATE_URL)
import { execSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JavaScriptObfuscator from 'javascript-obfuscator';
import { loadPrivateKey, publicKeyPem, repoRoot, signText } from './signing.mjs';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const flag = (name) => process.argv.includes(`--${name}`);
const rootPkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const version = arg('version') ?? rootPkg.version;
const notes = arg('notes') ?? '';
if (!/^\d+\.\d+\.\d+([-.][A-Za-z0-9.]+)?$/.test(version)) throw new Error(`Version must look like 1.2.0 (got ${version})`);
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
// Increases with every build; hospitals only install a package whose build is higher than theirs.
const build = Number(`${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}`);

const backend = path.join(repoRoot, 'backend');
const frontend = path.join(repoRoot, 'frontend');
const outDir = path.join(repoRoot, 'releases', version);
const stage = path.join(repoRoot, 'releases', '.staging', version);
const zipName = `medora-${version}.zip`;

function run(cmd, cwd) {
  console.log(`  $ ${cmd}`);
  const r = spawnSync(cmd, { cwd, shell: true, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Failed: ${cmd}`);
}
function step(text) { console.log(`\n== ${text}`); }
function walk(dir) { return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]); }

// --- checks ---
loadPrivateKey(); // fails early without the office key
const embedded = readFileSync(path.join(backend, 'src', 'licensing', 'public-key.ts'), 'utf8');
if (!embedded.includes(JSON.stringify(publicKeyPem()).slice(1, 40))) throw new Error('backend/src/licensing/public-key.ts does not match the office signing key. Run: node deploy/office/medora-keys.mjs --rewrite-public');
let commit = 'unknown';
try {
  commit = execSync('git rev-parse --short HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
  const dirty = execSync('git status --porcelain', { cwd: repoRoot, encoding: 'utf8' }).trim();
  if (dirty && !flag('allow-dirty')) throw new Error('There are uncommitted changes. Commit first (so every release matches a commit), or pass --allow-dirty.');
} catch (e) { if (String(e.message).includes('uncommitted')) throw e; }
if (existsSync(path.join(outDir, zipName))) throw new Error(`${path.join(outDir, zipName)} already exists. Use a new --version.`);

console.log(`Medora ${version} (build ${build}, commit ${commit})`);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

step('Server: type-check, licence tests, compile');
run('npx tsc -p tsconfig.json --noEmit', backend);
run('npx tsx --test src/licensing/license.test.ts', backend);
rmSync(path.join(backend, 'dist'), { recursive: true, force: true });
run('npm run build', backend);

step('Server: copy compiled files (no source, no maps, no test tools)');
const devOnly = [/\.map$/, /\.d\.ts$/, /\.test\.js$/, /[\\/]integration[\\/]/, /[\\/]integration-check\.js$/, /[\\/]smoke\.js$/, /[\\/]backup-restore-check\.js$/, /[\\/]generate-migration\.js$/];
const distSrc = path.join(backend, 'dist');
const distOut = path.join(stage, 'backend', 'dist');
let fileCount = 0;
for (const file of walk(distSrc)) {
  if (devOnly.some((re) => re.test(file))) continue;
  const dest = path.join(distOut, path.relative(distSrc, file));
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(file, dest);
  fileCount += 1;
}
console.log(`  ${fileCount} files`);

// Licence checking is off by default (hospitals supplied on trust; the server disk is BitLocker-encrypted instead).
// --with-licence switches it on for this package: every install then needs a licence from issue-license.mjs.
if (flag('with-licence')) {
  step('Server: switch licence checking on');
  const enforceFile = path.join(distOut, 'licensing', 'enforce.js');
  const enforceText = readFileSync(enforceFile, 'utf8');
  const enforced = enforceText.replace(/export const LICENSE_ENFORCED = false;/, 'export const LICENSE_ENFORCED = true;');
  if (enforced === enforceText) throw new Error('Could not switch licence checking on (enforce.js changed shape)');
  writeFileSync(enforceFile, enforced);
}

step('Server: obfuscate');
const base = {
  target: 'node', compact: true, sourceMap: false, ignoreImports: true, simplify: true,
  identifierNamesGenerator: 'hexadecimal', renameGlobals: false, renameProperties: false, transformObjectKeys: false,
  stringArray: true, stringArrayEncoding: ['base64'], stringArrayThreshold: 0.75, stringArrayRotate: true, stringArrayShuffle: true,
  splitStrings: false, numbersToExpressions: false, unicodeEscapeSequence: false, selfDefending: false,
  controlFlowFlattening: false, deadCodeInjection: false,
};
// The licence code gets the heavy treatment; everything else stays fast.
const heavy = { ...base, controlFlowFlattening: true, controlFlowFlatteningThreshold: 1, deadCodeInjection: true, deadCodeInjectionThreshold: 0.4, stringArrayEncoding: ['rc4'], stringArrayThreshold: 1, splitStrings: true, splitStringsChunkLength: 6 };
let done = 0;
for (const file of walk(distOut).filter((f) => f.endsWith('.js'))) {
  const isLicence = /[\\/]licensing[\\/]/.test(file) || /[\\/](app|server|site)\.js$/.test(file);
  const code = readFileSync(file, 'utf8');
  writeFileSync(file, JavaScriptObfuscator.obfuscate(code, isLicence ? heavy : base).getObfuscatedCode());
  done += 1;
  if (done % 100 === 0) console.log(`  ${done} files`);
}
console.log(`  ${done} files obfuscated`);

step('Server: production libraries');
const pkg = JSON.parse(readFileSync(path.join(backend, 'package.json'), 'utf8'));
writeFileSync(path.join(stage, 'backend', 'package.json'), JSON.stringify({ name: 'medora-server', version, private: true, type: pkg.type, dependencies: pkg.dependencies }, null, 2));
if (existsSync(path.join(backend, 'package-lock.json'))) cpSync(path.join(backend, 'package-lock.json'), path.join(stage, 'backend', 'package-lock.json'));
run(existsSync(path.join(stage, 'backend', 'package-lock.json')) ? 'npm ci --omit=dev --ignore-scripts --no-audit --no-fund' : 'npm install --omit=dev --ignore-scripts --no-audit --no-fund', path.join(stage, 'backend'));
for (const f of walk(path.join(stage, 'backend', 'node_modules')).filter((f) => /\.(map|md|ts)$/i.test(f) && !f.endsWith('.d.ts'))) rmSync(f, { force: true });

step('Portals: build');
run('npm run build', frontend);
for (const [name, dir] of [['admin', 'admin-frontend'], ['doctor', 'doctor-frontend']]) {
  const built = path.join(repoRoot, dir, 'dist');
  if (!existsSync(path.join(built, 'index.html'))) throw new Error(`${dir}/dist/index.html missing after build`);
  cpSync(built, path.join(stage, 'web', name), { recursive: true, filter: (src) => !src.endsWith('.map') });
}

step('Runtime and hospital scripts');
mkdirSync(path.join(stage, 'runtime'), { recursive: true });
cpSync(process.execPath, path.join(stage, 'runtime', 'node.exe'));
cpSync(path.join(repoRoot, 'deploy', 'client'), stage, { recursive: true });
writeFileSync(path.join(stage, 'version.json'), JSON.stringify({ product: 'medora', version, build, commit, node: process.version, createdAt: now.toISOString(), notes }, null, 2));

step('Package');
mkdirSync(outDir, { recursive: true });
const zipPath = path.join(outDir, zipName);
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'zip';
const entries = readdirSync(stage);
const r = spawnSync(tar, ['-a', '-c', '-f', zipPath, '-C', stage, ...entries], { stdio: 'inherit' });
if (r.status !== 0) throw new Error('Packing failed');

step('Sign');
const sha256 = await new Promise((resolve, reject) => { const h = createHash('sha256'); createReadStream(zipPath).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex'))); });
const manifest = { product: 'medora', version, build, file: zipName, sha256, bytes: statSync(zipPath).size, createdAt: now.toISOString(), notes };
// Same field order as backend/src/licensing/cli.ts manifestText().
const signature = signText(JSON.stringify({ product: manifest.product, version: manifest.version, build: manifest.build, file: manifest.file, sha256: manifest.sha256, bytes: manifest.bytes, createdAt: manifest.createdAt, notes: manifest.notes ?? '' }));
const signed = JSON.stringify({ ...manifest, signature }, null, 2) + '\n';
writeFileSync(path.join(outDir, 'release.json'), signed);
writeFileSync(path.join(outDir, 'latest.json'), signed);
rmSync(stage, { recursive: true, force: true });

console.log(`\nRelease ready: ${outDir}`);
console.log(`  ${zipName}  ${(manifest.bytes / 1048576).toFixed(1)} MB  sha256 ${sha256.slice(0, 16)}...`);
console.log('  New hospital: copy the zip there, unpack, run Install-Medora.ps1 as Administrator.');
console.log('  Update by hand: copy the zip + release.json, run C:\\Medora\\current\\scripts\\update.ps1 -Package <zip>.');
console.log('  Update online: upload the zip + latest.json to your update address (UPDATE_URL).');
