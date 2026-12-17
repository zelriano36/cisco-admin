import argon2 from 'argon2';
import * as usersStore from '../store/users.store.js';
import * as journal from './journal.service.js';
import { AppError, ConflictError, ForbiddenError, ValidationError } from '../errors.js';
import { validateUsername, validatePassword, validateRole } from '../validators.js';

const ALLOWED_PATCH = ['role', 'disabled', 'password'];

const toDto = (u) => ({
  id: u.id,
  username: u.username,
  role: u.role,
  disabled: u.disabled,
  createdAt: u.createdAt,
});

async function requireUser(id) {
  const user = await usersStore.findById(id);
  if (!user) throw new AppError('Utilisateur introuvable', 404, 'NOT_FOUND');
  return user;
}

// Vérifie qu'il restera un autre admin actif si on retire celui-ci.
async function assertOtherActiveAdmin(id) {
  const users = await usersStore.list();
  const others = users.filter((u) => u.id !== id && u.role === 'admin' && !u.disabled);
  if (others.length === 0) {
    throw new ConflictError('Impossible : ce serait le dernier administrateur actif');
  }
}

const isActiveAdmin = (u) => u.role === 'admin' && !u.disabled;

export async function listUsers() {
  return (await usersStore.list()).map(toDto);
}

export async function createUser(actor, body = {}) {
  const username = validateUsername(body.username);
  const password = validatePassword(body.password);
  const role = validateRole(body.role ?? 'viewer');

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const user = await usersStore.create({ username, passwordHash, role });

  await journal.log('user_created', { by: actor.username, target: user.username, role });
  return toDto(user);
}

export async function updateUser(actor, id, body = {}) {
  const keys = Object.keys(body);
  if (keys.length === 0 || keys.some((k) => !ALLOWED_PATCH.includes(k))) {
    throw new ValidationError(`Champs autorisés : ${ALLOWED_PATCH.join(', ')}`);
  }

  const target = await requireUser(id);
  const patch = {};

  if ('role' in body) {
    const role = validateRole(body.role);
    if (role !== target.role && isActiveAdmin(target)) {
      if (id === actor.id) throw new ForbiddenError('Vous ne pouvez pas changer votre propre rôle');
      await assertOtherActiveAdmin(id);
    }
    patch.role = role;
  }

  if ('disabled' in body) {
    if (typeof body.disabled !== 'boolean') throw new ValidationError('disabled doit être un booléen');
    if (body.disabled && isActiveAdmin(target)) {
      if (id === actor.id) throw new ForbiddenError('Vous ne pouvez pas désactiver votre propre compte');
      await assertOtherActiveAdmin(id);
    }
    patch.disabled = body.disabled;
  }

  if ('password' in body) {
    const password = validatePassword(body.password);
    patch.passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  }

  const updated = await usersStore.update(id, patch);
  if (!updated) throw new AppError('Utilisateur introuvable', 404, 'NOT_FOUND');

  await journal.log('user_updated', {
    by: actor.username,
    target: target.username,
    fields: Object.keys(patch).map((k) => (k === 'passwordHash' ? 'password' : k)),
  });
  return toDto(updated);
}

export async function deleteUser(actor, id) {
  if (id === actor.id) throw new ForbiddenError('Vous ne pouvez pas supprimer votre propre compte');
  const target = await requireUser(id);
  if (isActiveAdmin(target)) await assertOtherActiveAdmin(id);

  await usersStore.remove(id);
  await journal.log('user_deleted', { by: actor.username, target: target.username });
}