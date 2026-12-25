#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { writeFile } from 'node:fs/promises';
import { enrollDevice } from './muse-enroll.mjs';

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('Run this interactive command in your own local terminal.');
  process.exit(1);
}
let hidden = false;
const output = new Writable({ write(chunk, encoding, callback) {
  if (!hidden) process.stdout.write(chunk, encoding);
  callback();
}});
const rl = createInterface({ input: process.stdin, output, terminal: true });
async function secret(label) {
  process.stdout.write(`${label}: `);
  hidden = true;
  try { return (await rl.question('')).trim(); }
  finally { hidden = false; process.stdout.write('\n'); }
}
try {
  console.log('Experimental Muse Gadget enrollment. Run only for your own account.\nAccount login and codes go directly to Meta, not to your Render deployment.\nIf Meta requires a password or account checkpoint, stop and use the official app.');
  if ((await rl.question('Continue? (yes/no) ')).trim().toLowerCase() !== 'yes') throw new Error('Canceled');
  const sdkToken = await secret('Gadget SDK token from gadgets.muse.ai');
  if (!sdkToken.startsWith('mgst_')) throw new Error('Expected a Gadget SDK token');
  const contact = (await rl.question('Muse login email or phone: ')).trim();
  const region = (await rl.question('Phone country code (e.g. US, leave blank for email): ')).trim().toUpperCase();
  if (!contact || (region && !/^[A-Z]{2}$/.test(region))) throw new Error('Invalid contact or region');
  const file = `muse-pairing-${Date.now()}.json`;
  const pairing = await enrollDevice({ contact, region, sdkToken, promptCode: secret,
    selectMethod: async methods => {
      methods.forEach((m, i) => console.log(`${i+1}. ${m}`));
      return Number(await rl.question('Choose second factor: ')) - 1;
    },
  });
  await writeFile(file, JSON.stringify(pairing), { flag: 'wx', mode: 0o600 });
  console.log(`Gadget credential saved locally to ${file}. Import it into your own Render setup page or MUSE_PAIRING_JSON. Delete the file after successful import; do not share it.`);
} catch (error) {
  // No upstream payloads, tokens or stack traces printed.
  console.error(error instanceof Error ? error.message : 'Enrollment failed');
  process.exitCode = 1;
} finally { rl.close(); }
