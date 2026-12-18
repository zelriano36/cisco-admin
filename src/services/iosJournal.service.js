import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../config.js';
import { getActor } from '../cisco/actor.js';

// Journal des commandes IOS envoyées aux switchs (une ligne JSON par envoi).
const file = path.join(config.dataDir, 'ios-commands.jsonl');
const { maxBytes, maxFiles } = config.journal;
const TAIL_BYTES = 2 * 1024 * 1024;
// Les lectures automatiques de l'application (show …) ne sont gardées que sur demande.
const LOG_READS = process.env.IOS_JOURNAL_READS === 'true';

let queue = Promise.resolve();
let size = null;

const SECRET_RE = /\b(password|secret|key-string|community)\s+(?:\d\s+)?\S+/gi;
const mask = (c) => String(c).replace(SECRET_RE, '$1 ****').slice(0, 300);
const isRead = (c) => /^(?:do\s+)?(?:show|sh)\b/i.test(String(c).trim());

async function rotate() {
  await fs.rm(`${file}.${maxFiles}`, { force: true });
  for (let i = maxFiles - 1; i >= 1; i--) {
    try { await fs.rename(`${file}.${i}`, `${file}.${i + 1}`); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  try { await fs.rename(file, `${file}.1`); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  size = 0;
}

async function currentSize() {
  if (size !== null) return size;
  try { size = (await fs.stat(file)).size; }
  catch (e) { if (e.code !== 'ENOENT') throw e; size = 0; }
  return size;
}

export function logCommands({ source = 'app', host, name, commands = [], ok = true, error, ms }) {
  const kind = commands.every(isRead) ? 'read' : 'write';
  if (kind === 'read' && source !== 'console' && !LOG_READS) return queue;

  const actor = getActor();
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    user: actor.user ?? null,
    ip: actor.ip ?? null,
    source,
    host: host ?? null,
    name: name ?? null,
    kind,
    commands: commands.map(mask),
    ok,
    error: error ? String(error).slice(0, 200) : undefined,
    ms,
  }) + '\n';

  queue = queue
    .then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      if ((await currentSize()) + line.length > maxBytes) await rotate();
      await fs.appendFile(file, line, { mode: 0o600 });
      size += Buffer.byteLength(line);
    })
    .catch((e) => console.error('Journal IOS indisponible :', e.message));
  return queue;
}

async function readTail(f) {
  let fh;
  try {
    fh = await fs.open(f, 'r');
    const { size: total } = await fh.stat();
    const start = Math.max(0, total - TAIL_BYTES);
    const buf = Buffer.alloc(total - start);
    await fh.read(buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    return lines.filter(Boolean);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  } finally {
    await fh?.close();
  }
}

export async function readLast(limit = 100, { host, kind, q } = {}) {
  await queue;
  const lines = [...(await readTail(`${file}.1`)), ...(await readTail(file))];
  const term = q ? String(q).toLowerCase() : '';

  const entries = [];
  for (const l of lines) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (host && e.host !== host) continue;
    if (kind && e.kind !== kind) continue;
    if (term && !`${e.user} ${e.commands?.join(' ')}`.toLowerCase().includes(term)) continue;
    entries.push(e);
  }
  return entries.slice(-limit).reverse();
}
