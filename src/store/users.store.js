import path from 'node:path';
import crypto from 'node:crypto';
import JsonStore from './jsonStore.js';
import config from '../config.js';
import { ConflictError } from '../errors.js';

const store = new JsonStore(path.join(config.dataDir, 'users.json'), []);
const norm = (u) => String(u).toLowerCase();

export async function list() {
  return store.read();
}

export async function findByUsername(username) {
  const users = await store.read();
  return users.find((u) => u.username === norm(username)) ?? null;
}

export async function findById(id) {
  const users = await store.read();
  return users.find((u) => u.id === id) ?? null;
}

export function create({ username, passwordHash, role }) {
  return store.update((users) => {
    if (users.some((u) => u.username === norm(username))) {
      throw new ConflictError('Cet utilisateur existe déjà');
    }
    const user = {
      id: `u_${crypto.randomBytes(8).toString('hex')}`,
      username: norm(username),
      passwordHash,
      role,
      createdAt: new Date().toISOString(),
      disabled: false,
    };
    return { data: [...users, user], result: user };
  });
}

export function update(id, patch) {
  return store.update((users) => {
    const i = users.findIndex((u) => u.id === id);
    if (i === -1) return { data: undefined, result: null };
    const updated = { ...users[i], ...patch, id: users[i].id };
    const next = users.slice();
    next[i] = updated;
    return { data: next, result: updated };
  });
}

export function remove(id) {
  return store.update((users) => {
    const next = users.filter((u) => u.id !== id);
    const removed = next.length !== users.length;
    return { data: removed ? next : undefined, result: removed };
  });
}