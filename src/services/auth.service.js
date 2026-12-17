import argon2 from 'argon2';
import config from '../config.js';
import * as usersStore from '../store/users.store.js';
import * as journal from './journal.service.js';
import { AuthError, RateLimitError } from '../errors.js';

let dummyHashPromise;
const getDummyHash = () =>
  (dummyHashPromise ??= argon2.hash('dummy-password-for-timing', {
    type: argon2.argon2id,
  }));

// Verrouillage par compte, en mémoire (remis à zéro au redémarrage)
const failures = new Map();

function checkLock(username) {
  const f = failures.get(username);
  if (f && f.lockedUntil > Date.now()) throw new RateLimitError();
}

function recordFailure(username) {
  const f = failures.get(username) ?? { count: 0, lockedUntil: 0 };
  if (f.lockedUntil && f.lockedUntil <= Date.now()) {
    f.count = 0;
    f.lockedUntil = 0;
  }
  f.count += 1;
  if (f.count >= config.login.maxFailures) {
    f.lockedUntil = Date.now() + config.login.lockMs;
  }
    if (failures.size > 1000) {
    const now = Date.now();
    for (const [k, v] of failures) {
      if (v.lockedUntil <= now && v.count < config.login.maxFailures) failures.delete(k);
    }
    if (failures.size > 5000) failures.clear();
  }
  failures.set(username, f);
}

export const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role });

export async function login(rawUsername, password, ip) {
  const username =
    typeof rawUsername === 'string' ? rawUsername.toLowerCase().trim() : '';

  if (!username || typeof password !== 'string' || password.length > 256) {
    await journal.log('login_failed', { username, ip, reason: 'bad_input' });
    throw new AuthError();
  }

  try {
    checkLock(username);
  } catch (e) {
    await journal.log('login_locked', { username, ip });
    throw e;
  }

  const user = await usersStore.findByUsername(username);
  const hash = user ? user.passwordHash : await getDummyHash();

  let ok = false;
  try {
    ok = await argon2.verify(hash, password);
  } catch {
    ok = false;
  }

  if (!user || !ok || user.disabled) {
    recordFailure(username);
    await journal.log('login_failed', { username, ip });
    throw new AuthError();
  }

  failures.delete(username);
  await journal.log('login_ok', { username, userId: user.id, ip });
  return publicUser(user);
}

export async function logout(user, ip) {
  await journal.log('logout', { username: user?.username, ip });
}