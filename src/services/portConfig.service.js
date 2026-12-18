import { runCommands } from '../cisco/sshClient.js';
import { getTarget } from '../cisco/context.js';
import * as journal from './journal.service.js';
import { AppError, ValidationError } from '../errors.js';
import { parseVlanBrief } from './overview.service.js';

const PORT_RE = /^(Fa|Gi|Te|Fo|Twe)(\d+(?:\/\d+){1,2})$/i;
export const ALLOWED = [
  'description', 'mode', 'accessVlan', 'trunkNative', 'trunkAllowed', 'speed',
  'duplex', 'portfast', 'bpduguard', 'poe', 'portSecurity',
];
// Ports qu'on ne doit pas toucher (lien montant, port de gestion), ex. PROTECTED_PORTS=Gi0/1,Gi0/2
export const PROTECTED = new Set(
  (process.env.PROTECTED_PORTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
);

export function normalizePort(raw) {
  const m = PORT_RE.exec(String(raw ?? '').trim());
  if (!m) throw new ValidationError('Nom de port invalide (ex. Fa0/3, Gi1/0/1)');
  return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + m[2];
}

function expandVlans(text) {
  const set = new Set();
  for (const part of String(text).split(',')) {
    const t = part.trim();
    if (!t) continue;
    const m = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(t);
    const a = Number(m?.[1]);
    const b = Number(m?.[2] ?? m?.[1]);
    if (!m || a < 1 || b > 4094 || a > b) {
      throw new ValidationError('Liste de VLAN invalide (ex. 10,20,30-40)');
    }
    for (let v = a; v <= b; v++) set.add(v);
  }
  return set;
}

function compressVlans(set) {
  const a = [...set].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i < a.length; ) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j > i ? `${a[i]}-${a[j]}` : `${a[i]}`);
    i = j + 1;
  }
  return out.join(',');
}

const any = (L, re) => [...L].some((l) => re.test(l));
const pick = (v, list, label) => {
  if (!list.includes(v)) throw new ValidationError(`${label} : ${list.join(', ')}`);
  return v;
};
const vlanNum = (v, label) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 4094 || (n >= 1002 && n <= 1005)) {
    throw new ValidationError(`${label} invalide`);
  }
  return n;
};
const bool = (v, label) => {
  if (typeof v !== 'boolean') throw new ValidationError(`${label} : booléen attendu`);
  return v;
};

export function buildPlan(s) {
  const commands = [];
  const checks = [];
  const vlans = [];
  const add = (label, command, test) => {
    if (command) commands.push(command);
    checks.push([label, test]);
  };

  if ('description' in s) {
    const d = String(s.description ?? '').trim();
    if (d.length > 80 || /[^\x20-\x7E]/.test(d) || d.includes('?')) {
      throw new ValidationError('Description : 80 caractères ASCII maximum, sans « ? »');
    }
    add('description', d ? `description ${d}` : 'no description', (L) =>
      d ? L.has(`description ${d}`) : !any(L, /^description /));
  }

  if ('mode' in s) {
    const v = pick(s.mode, ['access', 'trunk'], 'Mode');
    add('mode', `switchport mode ${v}`, (L) => L.has(`switchport mode ${v}`));
  }

  if ('accessVlan' in s) {
    const v = vlanNum(s.accessVlan, 'VLAN d’accès');
    vlans.push(v);
    add('VLAN d’accès', `switchport access vlan ${v}`, (L) =>
      v === 1 ? !any(L, /^switchport access vlan /) : L.has(`switchport access vlan ${v}`));
  }

  if ('trunkNative' in s) {
    const v = vlanNum(s.trunkNative, 'VLAN natif');
    vlans.push(v);
    add('VLAN natif', `switchport trunk native vlan ${v}`, (L) =>
      v === 1 ? !any(L, /^switchport trunk native vlan /) : L.has(`switchport trunk native vlan ${v}`));
  }

  if ('trunkAllowed' in s) {
    const raw = String(s.trunkAllowed).trim().toLowerCase();
    if (raw === 'all') {
      add('VLAN autorisés', 'switchport trunk allowed vlan all', (L) =>
        !any(L, /^switchport trunk allowed vlan /));
    } else {
      const want = expandVlans(raw);
      if (!want.size) throw new ValidationError('Au moins un VLAN autorisé');
      add('VLAN autorisés', `switchport trunk allowed vlan ${compressVlans(want)}`, (L) => {
        const got = new Set();
        for (const l of L) {
          const m = /^switchport trunk allowed vlan (?:add )?(\d[\d,-]*)$/.exec(l);
          if (m) expandVlans(m[1]).forEach((v) => got.add(v));
        }
        return got.size === want.size && [...want].every((v) => got.has(v));
      });
    }
  }

  if ('speed' in s) {
    const v = pick(String(s.speed), ['auto', '10', '100', '1000'], 'Vitesse');
    add('vitesse', `speed ${v}`, (L) => (v === 'auto' ? !any(L, /^speed /) : L.has(`speed ${v}`)));
  }

  if ('duplex' in s) {
    const v = pick(s.duplex, ['auto', 'half', 'full'], 'Duplex');
    add('duplex', `duplex ${v}`, (L) => (v === 'auto' ? !any(L, /^duplex /) : L.has(`duplex ${v}`)));
  }

  if ('portfast' in s) {
    const on = bool(s.portfast, 'portfast');
    const trunk = s.mode === 'trunk';
    if (!on && trunk) commands.push('no spanning-tree portfast trunk');
    add(
      'portfast',
      on ? (trunk ? 'spanning-tree portfast trunk' : 'spanning-tree portfast') : 'no spanning-tree portfast',
      (L) => (on ? any(L, /^spanning-tree portfast( trunk)?$/) : !any(L, /^spanning-tree portfast( trunk)?$/)),
    );
  }

  if ('bpduguard' in s) {
    const on = bool(s.bpduguard, 'bpduguard');
    add('BPDU guard', on ? 'spanning-tree bpduguard enable' : 'no spanning-tree bpduguard', (L) =>
      on ? L.has('spanning-tree bpduguard enable') : !any(L, /^spanning-tree bpduguard /));
  }

  if ('poe' in s) {
    const v = pick(s.poe, ['auto', 'never'], 'PoE');
    add('PoE', `power inline ${v}`, (L) =>
      v === 'never' ? L.has('power inline never') : !L.has('power inline never'));
  }

  if ('portSecurity' in s) {
    const p = s.portSecurity ?? {};
    if (!p.enabled) {
      add('port-security', 'no switchport port-security', (L) => !L.has('switchport port-security'));
    } else {
      const max = Number(p.maximum ?? 1);
      if (!Number.isInteger(max) || max < 1 || max > 128) {
        throw new ValidationError('Adresses MAC max : 1 à 128');
      }
      const violation = pick(p.violation ?? 'shutdown', ['shutdown', 'restrict', 'protect'], 'Violation');
      const sticky = Boolean(p.sticky);

      add('port-security', 'switchport port-security', (L) => L.has('switchport port-security'));
      add('MAC max', `switchport port-security maximum ${max}`, (L) =>
        max === 1
          ? !any(L, /^switchport port-security maximum /)
          : L.has(`switchport port-security maximum ${max}`));
      add('violation', `switchport port-security violation ${violation}`, (L) =>
        violation === 'shutdown'
          ? !any(L, /^switchport port-security violation /)
          : L.has(`switchport port-security violation ${violation}`));
      add(
        'MAC sticky',
        sticky
          ? 'switchport port-security mac-address sticky'
          : 'no switchport port-security mac-address sticky',
        (L) => (sticky
          ? L.has('switchport port-security mac-address sticky')
          : !L.has('switchport port-security mac-address sticky')),
      );
    }
  }

  return { commands, checks, vlans };
}

// IOS crée parfois le VLAN en répondant "% Access VLAN does not exist", ce que
// le client SSH traite comme une erreur : on vérifie donc l'existence avant.
export async function assertVlansExist(ids) {
  const need = [...new Set(ids)].filter((v) => v !== 1);
  if (!need.length) return;
  const [{ output }] = await runCommands(getTarget(), ['show vlan brief']);
  const existing = new Set(parseVlanBrief(output).map((v) => v.id));
  const missing = need.filter((v) => !existing.has(v));
  if (missing.length) throw new ValidationError(`VLAN inexistant(s) : ${missing.join(', ')}`);
}

export const configLines = (output) =>
  output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && l !== '!' && l !== 'end'
      && !/^Building configuration/i.test(l)
      && !/^Current configuration/i.test(l));

export async function configurePort(rawPort, settings, username) {
  const port = normalizePort(rawPort);

  if (PROTECTED.has(port.toLowerCase())) {
    throw new AppError(`Le port ${port} est protégé (PROTECTED_PORTS)`, 403, 'PORT_PROTECTED');
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new ValidationError('Paramètres manquants');
  }

  const keys = Object.keys(settings);
  if (!keys.length) throw new ValidationError('Aucun changement demandé');
  const unknown = keys.filter((k) => !ALLOWED.includes(k));
  if (unknown.length) throw new ValidationError(`Champs inconnus : ${unknown.join(', ')}`);

  const plan = buildPlan(settings);
  await assertVlansExist(plan.vlans);

  const target = getTarget();
  await runCommands(target, ['configure terminal', `interface ${port}`, ...plan.commands, 'end']);

  const [{ output }] = await runCommands(target, [`show running-config interface ${port}`]);
  const L = new Set(configLines(output));
  const failed = plan.checks.filter(([, test]) => !test(L)).map(([label]) => label);

  await journal.log(failed.length ? 'port_config_failed' : 'port_configured', {
    user: username,
    host: target.host,
    port,
    changes: keys,
    failed,
  });

  if (failed.length) {
    throw new AppError(
      `Vérification échouée sur ${port} : ${failed.join(', ')}`,
      409,
      'VERIFY_FAILED',
    );
  }
  return { port, applied: keys };
}

/* ---------- Lecture d'un port ---------- */

const num = (text, re) => {
  const m = re.exec(text);
  return m ? Number(m[1]) : null;
};
const txt = (text, re) => re.exec(text)?.[1]?.trim() ?? null;

function parseInterface(text) {
  const head = /^\S+ is (.+?), line protocol is (\S+)/m.exec(text);
  return {
    adminStatus: head?.[1] ?? null,
    protocol: head?.[2] ?? null,
    mac: txt(text, /address is ([0-9a-f.]{14})/i),
    mtu: num(text, /MTU (\d+) bytes/),
    duplex: txt(text, /(Full|Half|Auto)-duplex/i),
    speed: txt(text, /-duplex,\s*([^,\s]+)/i),
    counters: {
      inPackets: num(text, /(\d+) packets input/),
      inBytes: num(text, /packets input, (\d+) bytes/),
      outPackets: num(text, /(\d+) packets output/),
      outBytes: num(text, /packets output, (\d+) bytes/),
      inErrors: num(text, /(\d+) input errors/),
      crc: num(text, /(\d+) CRC/),
      outErrors: num(text, /(\d+) output errors/),
      collisions: num(text, /(\d+) collisions/),
    },
  };
}

const parseSwitchport = (text) => ({
  administrativeMode: txt(text, /Administrative Mode: (.+)/),
  operationalMode: txt(text, /Operational Mode: (.+)/),
  accessVlan: txt(text, /Access Mode VLAN: (.+)/),
  trunkNative: txt(text, /Trunking Native Mode VLAN: (.+)/),
  trunkingVlans: txt(text, /Trunking VLANs Enabled: (.+)/),
});

function parseSettings(lines) {
  const L = new Set(lines);
  const get = (re) => {
    for (const l of lines) {
      const m = re.exec(l);
      if (m) return m[1];
    }
    return null;
  };

  const allowed = new Set();
  let anyAllowed = false;
  for (const l of lines) {
    const m = /^switchport trunk allowed vlan (?:add )?(\d[\d,-]*)$/.exec(l);
    if (m) {
      anyAllowed = true;
      expandVlans(m[1]).forEach((v) => allowed.add(v));
    }
  }

  return {
    description: get(/^description (.*)$/) ?? '',
    mode: L.has('switchport mode access') ? 'access' : L.has('switchport mode trunk') ? 'trunk' : 'dynamic',
    accessVlan: Number(get(/^switchport access vlan (\d+)$/) ?? 1),
    trunkNative: Number(get(/^switchport trunk native vlan (\d+)$/) ?? 1),
    trunkAllowed: anyAllowed ? compressVlans(allowed) : 'all',
    speed: get(/^speed (\S+)$/) ?? 'auto',
    duplex: get(/^duplex (\S+)$/) ?? 'auto',
    portfast: any(L, /^spanning-tree portfast( trunk)?$/),
    bpduguard: L.has('spanning-tree bpduguard enable'),
    poe: L.has('power inline never') ? 'never' : '',
    portSecurity: {
      enabled: L.has('switchport port-security'),
      maximum: Number(get(/^switchport port-security maximum (\d+)$/) ?? 1),
      violation: get(/^switchport port-security violation (\S+)$/) ?? 'shutdown',
      sticky: L.has('switchport port-security mac-address sticky'),
    },
  };
}

export async function getPortDetail(rawPort) {
  const port = normalizePort(rawPort);
  const [iface, running, switchport] = await runCommands(getTarget(), [
    `show interfaces ${port}`,
    `show running-config interface ${port}`,
    `show interfaces ${port} switchport`,
  ]);
  const config = configLines(running.output);

  return {
    port,
    ...parseInterface(iface.output),
    switchport: parseSwitchport(switchport.output),
    settings: parseSettings(config),
    config,
  };
}