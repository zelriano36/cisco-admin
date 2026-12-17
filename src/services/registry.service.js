import * as store from '../store/switches.store.js';
import * as journal from './journal.service.js';
import { encrypt, decrypt } from '../security/secretBox.js';
import { AppError, ValidationError } from '../errors.js';

const ID_RE = /^[A-Z0-9_-]{2,16}$/;
const HOST_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$/;
const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;
const USER_RE = /^[A-Za-z0-9._@-]{1,64}$/;
const ALLOWED = ['name', 'host', 'port', 'fingerprint', 'username', 'password'];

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
  const parts = v.split('.');
  if (parts.length === 4 && parts.every((p) => /^[0-9]+$/.test(p)) && parts.some((p) => Number(p) > 255)) {
    throw new ValidationError('Adresse IP invalide');
  }
  return v;
};
const vPort = (v) => {
  const n = Number(v ?? 22);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new ValidationError('Port SSH invalide');
  return n;
};
// Facultative : vide = aucune vérification de la clé hôte.
const vFingerprint = (v) => {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null;
  if (typeof v !== 'string' || !FINGERPRINT_RE.test(v.trim())) {
    throw new ValidationError('Empreinte invalide (format SHA256:xxxxxxxx…, 43 caractères) ou laisser vide');
  }
  return v.trim();
};
const vUser = (v) => {
  if (typeof v !== 'string' || !USER_RE.test(v)) {
    throw new ValidationError('Utilisateur SSH : 1 à 64 caractères (lettres, chiffres, . _ @ -)');
  }
  return v;
};
const vPassword = (v) => {
  if (typeof v !== 'string' || v.length < 1 || v.length > 128 || [...v].some((c) => c.charCodeAt(0) < 32)) {
    throw new ValidationError('Mot de passe SSH : 1 à 128 caractères, sans retour à la ligne');
  }
  return v;
};

const publicView = ({ passwordEnc, ...sw }) => ({ ...sw, hasPassword: Boolean(passwordEnc) });

// Cible passée à runCommands : identifiants propres au switch, sinon ceux du .env (voir sshClient).
export function toTarget(rec) {
  const target = {
    id: rec.id,
    name: rec.name,
    host: rec.host,
    port: rec.port,
    fingerprint: rec.fingerprint || undefined,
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

export async function listSwitches() {
  return (await store.list()).map(publicView);
}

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
  const current = await store.findById(id);
  if (!current) throw new AppError('Switch introuvable', 404, 'SWITCH_NOT_FOUND');

  const keys = Object.keys(body);
  if (!keys.length || keys.some((k) => !ALLOWED.includes(k))) {
    throw new ValidationError(`Champs autorisés : ${ALLOWED.join(', ')}`);
  }

  const patch = {};
  if ('name' in body) patch.name = vName(body.name);
  if ('host' in body) patch.host = vHost(body.host);
  if ('port' in body) patch.port = vPort(body.port);
  if ('fingerprint' in body) patch.fingerprint = vFingerprint(body.fingerprint);
  if ('username' in body) patch.username = vUser(body.username);
  if (typeof body.password === 'string' && body.password !== '') {
    patch.passwordEnc = encrypt(vPassword(body.password), current.id);
  }

  const moved =
    (patch.host !== undefined && patch.host !== current.host) ||
    (patch.port !== undefined && patch.port !== current.port);
  if (moved && !patch.passwordEnc) {
    throw new ValidationError('Ressaisir le mot de passe quand l’adresse ou le port change');
  }

  const updated = await store.update(id, patch);
  await journal.log('switch_updated', {
    by: actor.username,
    switch: updated.id,
    fields: Object.keys(patch).map((k) => (k === 'passwordEnc' ? 'password' : k)),
  });
  return publicView(updated);
}

export async function deleteSwitch(actor, id) {
  const removed = await store.remove(id);
  if (!removed) throw new AppError('Switch introuvable', 404, 'SWITCH_NOT_FOUND');
  await journal.log('switch_deleted', { by: actor.username, switch: String(id).toUpperCase() });
}
