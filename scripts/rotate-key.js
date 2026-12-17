import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../src/config.js';
import { encrypt, decrypt } from '../src/security/secretBox.js';

const oldKey = process.env.OLD_DATA_KEY;
const newKey = process.env.DATA_KEY;

if (!oldKey || !newKey || oldKey === newKey) {
  console.error('Définir OLD_DATA_KEY (ancienne) et DATA_KEY (nouvelle, différente).');
  process.exit(1);
}

const file = path.join(config.dataDir, 'switches.json');
const list = JSON.parse(await fs.readFile(file, 'utf8'));

const rotated = list.map((sw) => {
  if (!sw.passwordEnc) return sw;
  const plain = decrypt(sw.passwordEnc, sw.id, oldKey);
  return { ...sw, passwordEnc: encrypt(plain, sw.id, newKey) };
});

await fs.copyFile(file, `${file}.bak`);
const tmp = `${file}.tmp`;
await fs.writeFile(tmp, JSON.stringify(rotated, null, 2), { mode: 0o600 });
await fs.rename(tmp, file);

console.log(`${rotated.filter((s) => s.passwordEnc).length} mot(s) de passe rechiffré(s).`);