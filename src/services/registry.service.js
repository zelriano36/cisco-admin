import * as store from '../store/switches.store.js';
import * as journal from './journal.service.js';
import { AppError, ValidationError } from '../errors.js';

const ID_RE = /^[A-Z0-9_-]{2,16}$/;
const HOST_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$/;
const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;
const ALLOWED = ['name', 'host', 'port', 'fingerprint'];

const vId = (v) => {
  const id = String(v ?? '').toUpperCase();
  if (!ID_RE.test(id)) throw new ValidationError('Identifiant : 2 à 16 caractères (A-Z, 0-9, - _)');
  return id;
};
const vName = (v) => {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > 50) {
    throw new ValidationError('Nom : 1 à 50 caractères');
  }
  return v.trim();
};
const vHost = (v) => {
  if (typeof v !== 'string' || !HOST_RE.test(v)) throw new ValidationError('Adresse ou nom d’hôte invalide');
  if (/^\d+(\.\d+){3}$/.test(v) && v.split('.').some((o) => Number(o) > 255)) {
    throw new ValidationError('Adresse IP invalide');
  }
  return v;
};
const vPort = (v) => {
  const n = Number(v ?? 22);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new ValidationError('Port SSH invalide');
  return n;
};
const vFingerprint = (v) => {
  if (typeof v !== 'string' || !FINGERPRINT_RE.test(v.trim())) {
    throw new ValidationError('Empreinte invalide (format SHA256:xxxxxxxx…, 43 caractères)');
  }
  return v.trim();
};

export const listSwitches = () => store.list();

export async function createSwitch(actor, body = {}) {
  const id = vId(body.id);
  const sw = {
    id,
    name: vName(body.name),
    host: vHost(body.host),
    port: vPort(body.port),
    fingerprint: vFingerprint(body.fingerprint),
    username: vUser(body.username),
    passwordEnc: encrypt(vPassword(body.password), id),
  };
  await store.create(sw);
  await journal.log('switch_added', { by: actor.username, switch: sw.id, host: sw.host });
  return publicView(sw);
}

export async function updateSwitch(actor, id, body = {}) {
  const keys = Object.keys(body);
  if (!keys.length || keys.some((k) => !ALLOWED.includes(k))) {
    throw new ValidationError(`Champs autorisés : ${ALLOWED.join(', ')}`);
  }
  const patch = {};
  if ('name' in body) patch.name = vName(body.name);
  if ('host' in body) patch.host = vHost(body.host);
  if ('port' in body) patch.port = vPort(body.port);
  if ('fingerprint' in body) patch.fingerprint = vFingerprint(body.fingerprint);
  if (typeof body.password === 'string' && body.password !== '') {
    patch.passwordEnc = encrypt(vPassword(body.password), current.id);
  }
  const updated = await store.update(id, patch);
  if (!updated) throw new AppError('Switch introuvable', 404, 'SWITCH_NOT_FOUND');
  await journal.log('switch_updated', { by: actor.username, switch: updated.id, fields: Object.keys(patch) });
  return updated;
}

export async function deleteSwitch(actor, id) {
  const removed = await store.remove(id);
  if (!removed) throw new AppError('Switch introuvable', 404, 'SWITCH_NOT_FOUND');
  await journal.log('switch_deleted', { by: actor.username, switch: String(id).toUpperCase() });
}
export function toTarget(rec) {
  const target = {
    ...config.sw1,
    id: rec.id,
    name: rec.name,
    host: rec.host,
    port: rec.port,
    fingerprint: rec.fingerprint,
  };
  if (rec.username) target.username = rec.username;
  if (rec.passwordEnc) {
    try {
      target.password = decrypt(rec.passwordEnc, rec.id);
    } catch {
      throw new AppError(
        `Mot de passe de ${rec.id} illisible : ressaisissez-le (Modifier)`,
        409,
        'SECRET_UNREADABLE',
      );
    }
  }
  return target;
}