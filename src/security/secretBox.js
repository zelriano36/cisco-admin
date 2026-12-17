import crypto from 'node:crypto';

const VERSION = 'v2';

function loadKey(hex = process.env.DATA_KEY) {
  if (!/^[0-9a-f]{64}$/i.test(hex ?? '')) {
    throw new Error('DATA_KEY manquante ou invalide (64 caractères hexadécimaux)');
  }
  return Buffer.from(hex, 'hex');
}

// À appeler au démarrage : échoue tout de suite si la clé est absente.
export function assertKey() {
  loadKey();
}

export function encrypt(plain, aad = '', keyHex) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(keyHex), iv);
  cipher.setAAD(Buffer.from(String(aad)));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function decrypt(payload, aad = '', keyHex) {
  const [version, iv, tag, data] = String(payload).split(':');
  if (version !== VERSION) throw new Error('Format de secret inconnu');
  const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(keyHex), Buffer.from(iv, 'base64'));
  decipher.setAAD(Buffer.from(String(aad)));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}