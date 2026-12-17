import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export default class JsonStore {
  constructor(file, defaultValue) {
    this.file = file;
    this.defaultValue = defaultValue;
    this.queue = Promise.resolve();
  }

  async #read() {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      // Un fichier vide est traité comme un fichier absent.
      if (!raw.trim()) return structuredClone(this.defaultValue);
      return JSON.parse(raw);
    } catch (e) {
      if (e.code === 'ENOENT') return structuredClone(this.defaultValue);
      throw e;
    }
  }

  async #write(data) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const fh = await fs.open(tmp, 'w', 0o600);
    try {
      await fh.writeFile(JSON.stringify(data, null, 2));
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.rename(tmp, this.file);
  }

  #enqueue(task) {
    const run = this.queue.then(task);
    this.queue = run.catch(() => {});
    return run;
  }

  read() {
    return this.#enqueue(() => this.#read());
  }

  // fn(data) renvoie { data, result }. Si data est undefined, rien n’est écrit.
  update(fn) {
    return this.#enqueue(async () => {
      const current = await this.#read();
      const { data, result } = await fn(current);
      if (data !== undefined) await this.#write(data);
      return result;
    });
  }
}
