import path from 'node:path';
import config from '../config.js';
import JsonStore from './jsonStore.js';
import { ConflictError } from '../errors.js';

const seed = {
  id: 'SW1',
  name: 'Switch principal',
  host: config.sw1.host,
  port: config.sw1.port,
  fingerprint: config.sw1.fingerprint,
};

const store = new JsonStore(path.join(config.dataDir, 'switches.json'), [seed]);
const norm = (id) => String(id).toUpperCase();

export const list = () => store.read();

export async function findById(id) {
  const all = await store.read();
  return all.find((s) => s.id === norm(id)) ?? null;
}

export function create(sw) {
  return store.update((all) => {
    if (all.some((s) => s.id === sw.id)) throw new ConflictError('Ce switch existe déjà');
    return { data: [...all, sw], result: sw };
  });
}

export function update(id, patch) {
  return store.update((all) => {
    const i = all.findIndex((s) => s.id === norm(id));
    if (i === -1) return { data: undefined, result: null };
    const next = all.slice();
    next[i] = { ...all[i], ...patch, id: all[i].id };
    return { data: next, result: next[i] };
  });
}

export function remove(id) {
  return store.update((all) => {
    const next = all.filter((s) => s.id !== norm(id));
    const removed = next.length !== all.length;
    return { data: removed ? next : undefined, result: removed };
  });
}