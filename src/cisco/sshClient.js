import ssh2 from 'ssh2';
import config from '../config.js';
import { logCommands } from '../services/iosJournal.service.js';

import {
  TimeoutError,
  SshError,
  HostKeyError,
  IosCommandError,
} from '../errors.js';

const { Client } = ssh2;

// Invites IOS : SW1>  SW1#  SW1(config)#  SW1(config-if)#
const PROMPT_RE = /^[\w.-]+(?:\([\w./:-]+\))?[>#]\s*$/;

const IOS_ERROR_RE = /^% .+/m;

// Algorithmes historiques nécessaires à certains équipements Cisco.
export const legacyAlgorithms = {
  kex: { append: ['diffie-hellman-group14-sha1'] },
  cipher: { append: ['aes128-cbc', 'aes192-cbc', 'aes256-cbc', '3des-cbc'] },
  serverHostKey: { append: ['ssh-rsa'] },
  hmac: { append: ['hmac-sha1'] },
};

// Conversion du hash SSH en empreinte SHA256.
export function toFingerprint(hexHash) {
  return (
    'SHA256:' +
    Buffer.from(hexHash, 'hex').toString('base64').replace(/=+$/, '')
  );
}

// Suppression des séquences ANSI et caractères de contrôle.
function clean(raw) {
  return raw
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '');
}

// Dernière ligne non vide.
function getLastLine(raw) {
  const lines = clean(raw)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return lines.at(-1) ?? '';
}

function hasPrompt(raw) {
  return PROMPT_RE.test(getLastLine(raw));
}

// Retire l'écho de la commande et l'invite finale.
function stripEchoAndPrompt(raw, command) {
  const lines = clean(raw).split('\n');

  while (lines.length && !lines.at(-1).trim()) {
    lines.pop();
  }

  if (lines.length && PROMPT_RE.test(lines.at(-1).trim())) {
    lines.pop();
  }

  if (lines.length && lines[0].trim() === command) {
    lines.shift();
  }

  return lines.join('\n').trim();
}

// Les commandes doivent être construites côté backend.
function validateCommands(commands) {
  if (!Array.isArray(commands) || commands.length === 0) {
    throw new TypeError('Une liste de commandes IOS est obligatoire');
  }

  for (const command of commands) {
    if (
      typeof command !== 'string' ||
      !command.trim() ||
      /[\r\n\x00]/.test(command)
    ) {
      throw new TypeError('Commande IOS invalide');
    }
  }
}

/**
 * Exécute plusieurs commandes IOS dans une seule session SSH.
 *
 * @param {object} target  { host, port, fingerprint?, username?, password? }
 * @param {string[]} commands
 * @param {object} options
 * @returns {Promise<Array<{command: string, output: string}>>}
 */
function runCommandsRaw(
  target,
  commands,
  { timeoutMs = config.ssh.timeoutMs } = {},
) {
  validateCommands(commands);

  // L'empreinte est facultative ; si elle est fournie, elle doit être valide.
  if (
    !target?.host ||
    (target.fingerprint &&
      !/^SHA256:[A-Za-z0-9+/]+$/.test(target.fingerprint))
  ) {
    return Promise.reject(
      new SshError('Configuration SSH ou empreinte invalide'),
    );
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(new TypeError('Délai SSH invalide'));
  }

  return new Promise((resolve, reject) => {
    const conn = new Client();

    let settled = false;
    let hostKeyRejected = false;
    let buffer = '';
    let pending = null;

    const timer = setTimeout(() => {
      finish(new TimeoutError());
    }, timeoutMs);

    function finish(error, value) {
      if (settled) return;

      settled = true;
      clearTimeout(timer);
      pending = null;

      conn.end();

      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    }

    conn.on('error', (err) => {
      if (hostKeyRejected) {
        return finish(new HostKeyError());
      }

      if (err.level === 'client-timeout') {
        return finish(new TimeoutError());
      }

      if (err.level === 'client-authentication') {
        return finish(new SshError('Authentification SSH refusée'));
      }

      finish(new SshError(`Connexion SSH impossible : ${err.message}`));
    });

    conn.on('close', () => {
      finish(new SshError('Connexion fermée par le switch'));
    });

    conn.on('ready', () => {
      conn.shell(
        { term: 'vt100', cols: 200, rows: 50 },
        (err, stream) => {
          if (err) {
            return finish(
              new SshError(`Ouverture du shell impossible : ${err.message}`),
            );
          }

          function checkPrompt() {
            if (!pending || !hasPrompt(buffer)) return;

            const output = buffer;
            const callback = pending;

            buffer = '';
            pending = null;

            callback(output);
          }

          function waitForPrompt() {
            return new Promise((res) => {
              pending = res;
              checkPrompt();
            });
          }

          stream.on('data', (chunk) => {
            buffer += chunk.toString('utf8');

            // Protection contre une sortie anormalement volumineuse.
            if (buffer.length > 2 * 1024 * 1024) {
              finish(new SshError('Sortie IOS trop volumineuse'));
              return;
            }

            checkPrompt();
          });

          stream.on('error', (e) => {
            finish(new SshError(`Erreur du shell SSH : ${e.message}`));
          });

          stream.on('close', () => {
            finish(new SshError('Session fermée par le switch'));
          });

          (async () => {
            try {
              const banner = await waitForPrompt();
              const prompt = getLastLine(banner);

              // Le compte doit déjà disposer du privilège 15.
              if (!prompt.endsWith('#')) {
                throw new SshError(
                  "Le compte de service n'a pas le niveau de privilège 15",
                );
              }

              const results = [];

              // Désactivation de la pagination IOS.
              const allCommands = ['terminal length 0', ...commands];

              for (const command of allCommands) {
                stream.write(command + '\n');

                const raw = await waitForPrompt();
                const output = stripEchoAndPrompt(raw, command);

                const iosError = output.match(IOS_ERROR_RE);

                if (iosError) {
                  throw new IosCommandError(command, iosError[0]);
                }

                results.push({ command, output });
              }

              stream.write('exit\n');

              // On retire le résultat de "terminal length 0".
              finish(null, results.slice(1));
            } catch (error) {
              finish(error);
            }
          })();
        },
      );
    });

    const connectOptions = {
      host: target.host,
      port: target.port ?? 22,

      // Identifiants propres au switch, sinon ceux du .env.
      username: target.username ?? config.ssh.user,
      password: target.password ?? config.ssh.password,

      readyTimeout: timeoutMs,

      algorithms: config.ssh.legacyAlgorithms ? legacyAlgorithms : undefined,
    };

    // Vérification de la clé hôte uniquement si une empreinte est renseignée.
    if (target.fingerprint) {
      connectOptions.hostHash = 'sha256';
      connectOptions.hostVerifier = (hash) => {
        const valid = toFingerprint(hash) === target.fingerprint;

        if (!valid) {
          hostKeyRejected = true;
        }

        return valid;
      };
    }

    conn.connect(connectOptions);
  });
}

// Point d'entrée de l'application : exécute les commandes et les inscrit au journal IOS.
export async function runCommands(target, commands, options) {
  const started = Date.now();
  const entry = { host: target?.host, name: target?.name, commands: Array.isArray(commands) ? commands : [], source: 'app' };

  try {
    const results = await runCommandsRaw(target, commands, options);
    logCommands({ ...entry, ok: true, ms: Date.now() - started });
    return results;
  } catch (error) {
    logCommands({ ...entry, ok: false, error: error.message, ms: Date.now() - started });
    throw error;
  }
}
