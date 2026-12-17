import argon2 from 'argon2';
import * as usersStore from '../src/store/users.store.js';
import {
  validateUsername,
  validatePassword,
  validateRole,
} from '../src/validators.js';

function askHidden(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      return reject(new Error('Un terminal interactif est requis'));
    }
    process.stdout.write(prompt);
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n' || c === '\u0004') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.removeListener('data', onData);
          process.stdout.write('\n');
          return resolve(value);
        }
        if (c === '\u0003') {
          process.stdout.write('\n');
          process.exit(130);
        }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else value += c;
      }
    };
    process.stdin.on('data', onData);
  });
}

try {
  const [, , usernameArg, roleArg = 'viewer'] = process.argv;
  if (!usernameArg) {
    console.error('Usage : node scripts/create-user.js <username> [admin|viewer]');
    process.exit(1);
  }
  const username = validateUsername(usernameArg);
  const role = validateRole(roleArg);

  const p1 = await askHidden('Mot de passe : ');
  const p2 = await askHidden('Confirmation : ');
  if (p1 !== p2) throw new Error('Les mots de passe ne correspondent pas');
  validatePassword(p1);

  const passwordHash = await argon2.hash(p1, { type: argon2.argon2id });
  const user = await usersStore.create({ username, passwordHash, role });
  console.log(`Utilisateur créé : ${user.username} (${user.role}) id=${user.id}`);
} catch (e) {
  console.error(`Erreur : ${e.message}`);
  process.exit(1);
}