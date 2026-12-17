import { runCommands } from '../cisco/sshClient.js';

const TTL = 4000;
const cache = new Map();
const inflight = new Map();

export function parseInterfacesStatus(output) {
  const lines = output.split('\n').filter((l) => l.trim());
  const at = lines.findIndex((l) => /^Port\s+/.test(l) && /Status/.test(l));
  if (at === -1) return [];

  const header = lines[at];
  const cols = ['Port', 'Name', 'Status', 'Vlan', 'Duplex', 'Speed', 'Type'];
  const starts = cols.map((c) => header.indexOf(c));

  return lines
    .slice(at + 1)
    .map((line) => {
      const cell = (i) =>
        starts[i] < 0
          ? ''
          : line.slice(starts[i], i + 1 < cols.length ? starts[i + 1] : undefined).trim();
      return {
        port: cell(0),
        name: cell(1),
        status: cell(2),
        vlan: cell(3),
        duplex: cell(4),
        speed: cell(5),
        type: cell(6),
      };
    })
    .filter((p) => p.port);
}

export function parseVlanBrief(output) {
  const vlans = [];
  const split = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

  for (const line of output.split('\n')) {
    const m = line.match(/^(\d{1,4})\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (m) {
      vlans.push({ id: Number(m[1]), name: m[2], status: m[3], ports: split(m[4]) });
      continue;
    }
    const cont = line.match(/^\s{10,}(\S.*)$/);
    if (cont && vlans.length) vlans.at(-1).ports.push(...split(cont[1]));
  }
  return vlans;
}

export function getOverview(target) {
  const key = target.id ?? target.host;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.data);

  if (!inflight.has(key)) {
    const p = runCommands(target, ['show interfaces status', 'show vlan brief'])
      .then(([status, vlan]) => {
        const data = {
          fetchedAt: new Date().toISOString(),
          ports: parseInterfacesStatus(status.output),
          vlans: parseVlanBrief(vlan.output),
        };
        cache.set(key, { at: Date.now(), data });
        return data;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return inflight.get(key);
}

export const invalidateOverview = (id) => cache.delete(id);