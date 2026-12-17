import { ValidationError } from './errors.js';

export const ROLES = ['admin', 'viewer'];

export function validateUsername(u) {
  if (typeof u !== 'string' || !/^[a-zA-Z0-9._-]{3,32}$/.test(u)) {
    throw new ValidationError(
      'Nom d’utilisateur : 3 à 32 caractères (lettres, chiffres, . _ -)'
    );
  }
  return u.toLowerCase();
}

export function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 12 || p.length > 256) {
    throw new ValidationError('Mot de passe : 12 à 256 caractères');
  }
  return p;
}

export function validateRole(r) {
  if (!ROLES.includes(r)) {
    throw new ValidationError(`Rôle invalide (${ROLES.join(' | ')})`);
  }
  return r;
}