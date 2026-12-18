import ssh2 from 'ssh2';
import config from '../config.js';
import {
  AppError,
  SshError,
  HostKeyError,
  TimeoutError,
  ForbiddenError,
  ValidationError,
} from '../errors.js';
import { legacyAlgorithms, toFingerprint } from './sshClient.js';

// Console SSH : une session IOS persistante par couple (utilisateur, switch).
const { Client } = ssh2;

const PROMPT_RE = /^[\w.-]+(?:\([\w./:-]+\))?[>#]\s*$/;
const IDLE_MS = 5 * 60 * 1000;
const EXEC_MS = 20000;
const MAX_SESSIONS = 5;
const MAX_BUFFER = 512 * 1024;

const sessions = new Map();

const clean = (raw) => raw.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
const lastLine = (raw) => clean(raw).split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';

// Abréviations IOS : kw('reload') accepte rel, relo, reloa, reload.
const kw = (w, min = 3) => {
  let s = '';
  for (let i = w.length - 1; i >= min; i--) s = `(?:${w[i]}${s})?`;
  return w.slice(0, min) + s;
};
const END = '(?![a-z])';

// Garde-fou contre les fausses manipulations (pas une frontière de sécurité :
// la console reste réservée aux administrateurs).
const BLOCKED = [
  [new RegExp(`^${kw('reload')}${END}`, 'i'), 'redémarrage du switch'],
  [new RegExp(`^${kw('erase')}${END}`, 'i'), 'effacement de la configuration'],
  [new RegExp(`^${kw('write', 2)} ${kw('erase', 2)}${END}`, 'i'), 'effacement de la configuration'],
  [new RegExp(`^${kw('delete')}${END}`, 'i'), 'suppression de fichiers'],
  [new RegExp(`^${kw('format')}${END}`, 'i'), 'formatage'],
  [/^(?:no )?username(?![a-z])/i, 'comptes locaux'],
  [/^(?:no )?enable (?:secret|password)/i, 'mot de passe enable'],
  [/^(?:no )?crypto(?![a-z])/i, 'clés cryptographiques'],
  [/^(?:no )?ip ssh(?![a-z])/i, 'configuration SSH'],
  [/^line (?:vty|con)/i, 'lignes d\'accès'],
  [/^(?:no )?transport(?![a-z])/i, 'protocoles d\'accès'],
];

export function checkCommand(command) {
  const c = String(command ?? '').trim();
  if (!c || c.length > 200) {
    throw new ValidationError('Commande vide ou trop longue (200 caractères maximum)');
  }
  if (/[\x00-\x08\x0b-\x1f\x7f?]/.test(c)) {
    throw new ValidationError('Caractères non pris en charge (« ? », tabulation, contrôle)');
  }

  const bare = c.replace(/\s+/g, ' ').replace(/^do /i, '');
  for (const [re, why] of BLOCKED) {
    if (re.test(bare)) throw new ForbiddenError(`Commande bloquée dans la console (${why})`);
  }
  // Seule la copie running-config vers startup-config est permise.
  if (/^cop(?:y)? /i.test(bare) && !/^cop(?:y)? run\S* start\S*$/i.test(bare)) {
    throw new ForbiddenError('Commande bloquée dans la console (copie de fichiers)');
  }
  return c;
}

function touch(key, s) {
  clearTimeout(s.idle);
  s.idle = setTimeout(() => closeSession(key, s), IDLE_MS);
}

export function closeSession(key, ref) {
  const s = ref ?? sessions.get(key);
  if (!s) return;
  if (sessions.get(key) === s) sessions.delete(key);
  clearTimeout(s.idle);
  s.abort?.(new SshError('Session fermée'));
  try { s.conn.end(); } catch { /* déjà fermée */ }
}

export function hasSession(key) {
  return sessions.has(key);
}

function waitPrompt(s, ms) {
  return new Promise((resolve, reject) => {
    const end = () => {
      clearTimeout(timer);
      s.waiter = null;
      s.abort = null;
    };
    const timer = setTimeout(() => {
      end();
      reject(new TimeoutError());
    }, ms);

    s.abort = (e) => {
      end();
      reject(e);
    };
    s.waiter = () => {
      if (!PROMPT_RE.test(lastLine(s.buffer))) return;
      const out = s.buffer;
      s.buffer = '';
      end();
      resolve(out);
    };
    s.waiter();
  });
}

export function openSession(key, target) {
  closeSession(key);

  if (sessions.size >= MAX_SESSIONS) {
    return Promise.reject(new AppError('Trop de consoles ouvertes', 429, 'CONSOLE_LIMIT'));
  }
  if (
    !target?.host ||
    (target.fingerprint && !/^SHA256:[A-Za-z0-9+/]+$/.test(target.fingerprint))
  ) {
    return Promise.reject(new SshError('Configuration SSH ou empreinte invalide'));
  }

  return new Promise((resolve, reject) => {
    const conn = new Client();
    const s = { conn, stream: null, buffer: '', waiter: null, abort: null, busy: false, idle: null };
    let done = false;
    let hostKeyRejected = false;
    let timer = null;

    const fail = (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      closeSession(key, s);
      reject(error);
    };
    timer = setTimeout(() => fail(new TimeoutError()), config.ssh.timeoutMs);

    conn.on('error', (err) => {
      if (done) return closeSession(key, s);
      if (hostKeyRejected) return fail(new HostKeyError());
      if (err.level === 'client-timeout') return fail(new TimeoutError());
      if (err.level === 'client-authentication') return fail(new SshError('Authentification SSH refusée'));
      return fail(new SshError(`Connexion SSH impossible : ${err.message}`));
    });

    conn.on('close', () => {
      if (!done) fail(new SshError('Connexion fermée par le switch'));
      closeSession(key, s);
    });

    conn.on('ready', () => {
      conn.shell({ term: 'vt100', cols: 200, rows: 50 }, async (err, stream) => {
        if (err) return fail(new SshError(`Ouverture du shell impossible : ${err.message}`));

        s.stream = stream;
        stream.on('data', (chunk) => {
          s.buffer += chunk.toString('utf8');
          if (s.buffer.length > MAX_BUFFER) s.buffer = s.buffer.slice(-MAX_BUFFER);
          s.waiter?.();
        });
        stream.on('close', () => closeSession(key, s));
        stream.on('error', () => closeSession(key, s));

        try {
          const banner = await waitPrompt(s, config.ssh.timeoutMs);
          const prompt = lastLine(banner);
          if (!prompt.endsWith('#')) {
            throw new SshError("Le compte de service n'a pas le niveau de privilège 15");
          }

          stream.write('terminal length 0\n');
          const ready = await waitPrompt(s, EXEC_MS);

          done = true;
          clearTimeout(timer);
          sessions.set(key, s);
          touch(key, s);
          resolve({ prompt: lastLine(ready) || prompt, host: target.host });
        } catch (e) {
          fail(e);
        }
      });
    });

    const options = {
      host: target.host,
      port: target.port ?? 22,
      username: target.username ?? config.ssh.user,
      password: target.password ?? config.ssh.password,
      readyTimeout: config.ssh.timeoutMs,
      algorithms: config.ssh.legacyAlgorithms ? legacyAlgorithms : undefined,
    };
    if (target.fingerprint) {
      options.hostHash = 'sha256';
      options.hostVerifier = (hash) => {
        const valid = toFingerprint(hash) === target.fingerprint;
        if (!valid) hostKeyRejected = true;
        return valid;
      };
    }
    conn.connect(options);
  });
}

export async function execCommand(key, command) {
  const s = sessions.get(key);
  if (!s) throw new AppError('Console fermée : rouvrez-la', 409, 'CONSOLE_CLOSED');
  if (s.busy) throw new AppError('Une commande est déjà en cours', 409, 'CONSOLE_BUSY');

  s.busy = true;
  clearTimeout(s.idle);
  try {
    s.buffer = '';
    s.stream.write(`${command}\n`);
    const raw = await waitPrompt(s, EXEC_MS);
    const prompt = lastLine(raw);

    const lines = clean(raw).split('\n');
    while (lines.length && !lines.at(-1).trim()) lines.pop();
    if (lines.length && PROMPT_RE.test(lines.at(-1).trim())) lines.pop();
    if (lines.length && lines[0].trim() === command) lines.shift();

    const output = lines.join('\n').trim();
    return { output, prompt, error: /^% .+/m.test(output) };
  } catch (e) {
    closeSession(key, s);
    if (e instanceof TimeoutError) {
      throw new AppError('Délai de 20 s dépassé ou saisie attendue : console fermée', 504, 'CONSOLE_TIMEOUT');
    }
    throw e;
  } finally {
    s.busy = false;
    if (sessions.get(key) === s) touch(key, s);
  }
}
