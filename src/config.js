import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { storage } from './cisco/targetStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const required = [
  'SW1_HOST',
  'SSH_USER',
  'SSH_PASSWORD',
  'SESSION_SECRET',
];

const missing = required.filter((key) => !process.env[key]?.trim());
if (missing.length > 0) {
  throw new Error(`Variables manquantes dans .env : ${missing.join(', ')}`);
}
if (process.env.SESSION_SECRET.length < 32) {
  throw new Error('SESSION_SECRET trop court (min. 32 caractères)');
}

const posInt = (name, def) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} doit être un entier positif`);
  }
  return n;
};

// SW1 du .env : repli quand aucun switch n’est ciblé par la requête.
// L'empreinte est facultative : sans elle, la clé hôte n'est pas vérifiée.
const sw1Env = {
  host: process.env.SW1_HOST,
  port: Number(process.env.SW1_PORT ?? 22),
  fingerprint: process.env.SW1_FINGERPRINT?.trim() || undefined,
};

const config = {
  port: posInt('PORT', 3443),
  host: process.env.HOST || 'localhost',
  tlsKey: process.env.TLS_KEY,
  tlsCert: process.env.TLS_CERT,
  dataDir: process.env.DATA_DIR || path.resolve(__dirname, '../data'),

  session: {
    secret: process.env.SESSION_SECRET,
    ttlMs: posInt('SESSION_TTL_MINUTES', 60) * 60 * 1000,
  },
  login: {
    maxFailures: posInt('LOGIN_MAX_FAILURES', 5),
    lockMs: posInt('LOGIN_LOCK_MINUTES', 15) * 60 * 1000,
  },
  journal: {
    maxBytes: posInt('JOURNAL_MAX_MB', 2) * 1024 * 1024,
    maxFiles: posInt('JOURNAL_MAX_FILES', 3), // archives conservées
  },
  ssh: {
    user: process.env.SSH_USER,
    password: process.env.SSH_PASSWORD,
    timeoutMs: Number(process.env.SSH_TIMEOUT_MS ?? 15000),
    legacyAlgorithms: process.env.SSH_LEGACY_ALGORITHMS === 'true',
  },

  // Switch courant : celui défini par runWithTarget() pour la requête en cours,
  // sinon SW1 du .env. Les services qui lisent config.sw1 suivent donc le switch choisi.
  get sw1() {
    return storage.getStore() ?? sw1Env;
  },
};

export default config;
