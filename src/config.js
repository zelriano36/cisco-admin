
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Chemin absolu vers la racine du projet
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({
  path: path.resolve(__dirname, '../.env'),
});

const required = [
  'SW1_HOST',
  'SW1_FINGERPRINT',
  'SSH_USER',
  'SSH_PASSWORD',
];

const missing = required.filter(
  (key) => !process.env[key]?.trim()
);

if (missing.length > 0) {
  throw new Error(
    `Variables manquantes dans .env : ${missing.join(', ')}`
  );
}

const config = {
  ssh: {
    user: process.env.SSH_USER,
    password: process.env.SSH_PASSWORD,
    timeoutMs: Number(process.env.SSH_TIMEOUT_MS ?? 15000),
    legacyAlgorithms:
      process.env.SSH_LEGACY_ALGORITHMS === 'true',
  },

  // Provisoire : plus tard, les switchs viendront de data/switches.json
  sw1: {
    host: process.env.SW1_HOST,
    port: Number(process.env.SW1_PORT ?? 22),
    fingerprint: process.env.SW1_FINGERPRINT,
  },
};

export default config;
