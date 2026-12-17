
import ssh2 from 'ssh2';
import config from '../config.js';

import {
  TimeoutError,
  SshError,
  HostKeyError,
  IosCommandError,
} from '../errors.js';

const { Client } = ssh2;

// Détection des invites IOS :
// SW1>
// SW1#
// SW1(config)#
// SW1(config-if)#
const PROMPT_RE = /^[\w.-]+(?:\([\w./:-]+\))?[>#]\s*$/;

const IOS_ERROR_RE = /^% .+/m;

// Algorithmes historiques nécessaires à certains équipements Cisco.
const legacyAlgorithms = {
  kex: {
    append: ['diffie-hellman-group14-sha1'],
  },
  serverHostKey: {
    append: ['ssh-rsa'],
  },
  hmac: {
    append: ['hmac-sha1'],
  },
};

// Conversion du hash SSH en empreinte SHA256.
function toFingerprint(hexHash) {
  return (
    'SHA256:' +
    Buffer.from(hexHash, 'hex')
      .toString('base64')
      .replace(/=+$/, '')
  );
}

// Suppression des séquences ANSI et caractères de contrôle.
function clean(raw) {
  return raw
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '');
}

// Récupération de la dernière ligne non vide.
function getLastLine(raw) {
  const lines = clean(raw)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return lines.at(-1) ?? '';
}

// Vérification de l'invite IOS.
function hasPrompt(raw) {
  return PROMPT_RE.test(getLastLine(raw));
}

// Nettoyage de la sortie d'une commande.
function stripEchoAndPrompt(raw, command) {
  const lines = clean(raw).split('\n');

  // Retirer les lignes vides à la fin.
  while (lines.length && !lines.at(-1).trim()) {
    lines.pop();
  }

  // Retirer l'invite IOS.
  if (lines.length && PROMPT_RE.test(lines.at(-1).trim())) {
    lines.pop();
  }

  // Retirer l'écho de la commande.
  if (lines.length && lines[0].trim() === command) {
    lines.shift();
  }

  return lines.join('\n').trim();
}

// Vérification des commandes reçues.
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
 * @param {object} target
 * @param {string[]} commands
 * @param {object} options
 *
 * @returns {Promise<Array<{command: string, output: string}>>}
 */
export function runCommands(
  target,
  commands,
  { timeoutMs = config.ssh.timeoutMs } = {},
) {
  validateCommands(commands);

  if (
    !target?.host ||
    !target?.fingerprint ||
    !/^SHA256:[A-Za-z0-9+/]+$/.test(target.fingerprint)
  ) {
    return Promise.reject(
      new SshError('Configuration SSH ou empreinte invalide'),
    );
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(
      new TypeError('Délai SSH invalide'),
    );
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
        return finish(
          new SshError('Authentification SSH refusée'),
        );
      }

      finish(
        new SshError(`Connexion SSH impossible : ${err.message}`),
      );
    });

    conn.on('close', () => {
      finish(
        new SshError('Connexion fermée par le switch'),
      );
    });

    conn.on('ready', () => {
      conn.shell(
        {
          term: 'vt100',
          cols: 200,
          rows: 50,
        },
        (err, stream) => {
          if (err) {
            return finish(
              new SshError(
                `Ouverture du shell impossible : ${err.message}`,
              ),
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
              finish(
                new SshError('Sortie IOS trop volumineuse'),
              );
              return;
            }

            checkPrompt();
          });

          stream.on('error', (err) => {
            finish(
              new SshError(
                `Erreur du shell SSH : ${err.message}`,
              ),
            );
          });

          stream.on('close', () => {
            finish(
              new SshError('Session fermée par le switch'),
            );
          });

          (async () => {
            try {
              // Attendre l'invite initiale.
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
              const allCommands = [
                'terminal length 0',
                ...commands,
              ];

              for (const command of allCommands) {
                stream.write(command + '\n');

                const raw = await waitForPrompt();

                const output = stripEchoAndPrompt(
                  raw,
                  command,
                );

                // Détection des erreurs IOS.
                const iosError = output.match(IOS_ERROR_RE);

                if (iosError) {
                  throw new IosCommandError(
                    command,
                    iosError[0],
                  );
                }

                results.push({
                  command,
                  output,
                });
              }

              // Fermeture de la session.
              stream.write('exit\n');

              // On retire le résultat de terminal length 0.
              finish(null, results.slice(1));

            } catch (error) {
              finish(error);
            }
          })();
        },
      );
    });

    // Connexion SSH.
    conn.connect({
      host: target.host,
      port: target.port ?? 22,

      username: config.ssh.user,
      password: config.ssh.password,

      readyTimeout: timeoutMs,

      hostHash: 'sha256',

      algorithms: config.ssh.legacyAlgorithms
        ? legacyAlgorithms
        : undefined,

      // Vérification stricte de l'identité du switch.
      hostVerifier: (hash) => {
        const receivedFingerprint = toFingerprint(hash);

        const valid =
          receivedFingerprint === target.fingerprint;

        if (!valid) {
          hostKeyRejected = true;
        }

        return valid;
      },
    });
  });
}
