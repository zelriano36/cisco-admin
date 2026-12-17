import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../config.js';

const file = path.join(config.dataDir, 'journal.jsonl');
const { maxBytes, maxFiles } = config.journal;
const TAIL_BYTES = 1024 * 1024;

let queue = Promise.resolve();
let size = null;

const clip = (v) => (typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}…` : v);

function sanitize(details) {
  const out = {};
  for (const [k, v] of Object.entries(details)) {
    if (k === 'password') continue;
    out[k] = Array.isArray(v) ? v.map(clip) : clip(v);
  }
  return out;
}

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

export function log(event, details = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), event, ...sanitize(details) }) + '\n';
  queue = queue
    .then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      if ((await currentSize()) + line.length > maxBytes) await rotate();
      await fs.appendFile(file, line, { mode: 0o600 });
      size += Buffer.byteLength(line);
    })
    .catch((e) => console.error('Journal indisponible :', e.message));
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
    if (start > 0) lines.shift(); // première ligne probablement coupée
    return lines.filter(Boolean);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  } finally {
    await fh?.close();
  }
}

export async function readLast(limit = 100) {
  await queue;
  let lines = await readTail(file);
  if (lines.length < limit) lines = [...(await readTail(`${file}.1`)), ...lines];

  const entries = [];
  for (const l of lines.slice(-limit)) {
    try { entries.push(JSON.parse(l)); } catch { /* ligne corrompue ignorée */ }
  }
  return entries.reverse();
}