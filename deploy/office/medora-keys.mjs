#!/usr/bin/env node
// Creates the office signing key (once). Usage: node deploy/office/medora-keys.mjs [--show-public]
import { createKeys, publicKeyPem, privateKeyFile, writePublicKeyModule } from './signing.mjs';

if (process.argv.includes('--show-public')) {
  console.log(publicKeyPem());
} else if (process.argv.includes('--rewrite-public')) {
  writePublicKeyModule(publicKeyPem());
  console.log('backend/src/licensing/public-key.ts rewritten from the existing key.');
} else {
  const file = createKeys();
  console.log(`Signing key created: ${file}`);
  console.log('backend/src/licensing/public-key.ts updated (commit it).');
  console.log('');
  console.log('IMPORTANT: copy that key file to a safe place (USB drive kept locked away, password manager).');
  console.log('Without it you cannot issue licences or updates; anyone who has it can.');
}
void privateKeyFile;
