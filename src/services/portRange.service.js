import { runCommands } from '../cisco/sshClient.js';
import { getTarget } from '../cisco/context.js';
import * as journal from './journal.service.js';
import { AppError, ForbiddenError, ValidationError } from '../errors.js';
import {
  normalizePort,
  buildPlan,
  assertVlansExist,
  configLines,
  PROTECTED,
  ALLOWED,
} from './portConfig.service.js';

// Configuration de plusieurs ports en une seule session SSH (« interface range »).
const MAX_PORTS = 48;
const MANAGEMENT = new Set(['fa0/1', 'fa0/2']);
// Fa0/3-12, Gi1/0/1-8 ou un port seul : Fa0/5
const TOKEN_RE = /^([A-Za-z]+)((?:\d+\/)+)(\d+)(?:\s*-\s*(\d+))?$/;

export function parsePorts({ ports, range } = {}) {
  const raw = [];
  if (Array.isArray(ports)) raw.push(...ports.map(String));
  if (typeof range === 'string') raw.push(...range.split(','));
  if (!raw.length) {
    throw new ValidationError('Fournir "ports" (liste) ou "range" (ex. Fa0/3-12)');
  }

  const out = [];
  for (const token of raw.map((t) => t.trim()).filter(Boolean)) {
    const m = TOKEN_RE.exec(token);
    if (!m) throw new ValidationError(`Plage invalide : ${token}`);
    const [, prefix, slot, first, last] = m;
    const a = Number(first);
    const b = Number(last ?? first);
    if (a > b || b - a >= MAX_PORTS) throw new ValidationError(`Plage invalide : ${token}`);
    for (let n = a; n <= b; n++) out.push(normalizePort(`${prefix}${slot}${n}`));
  }

  const unique = [...new Set(out)].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  if (!unique.length || unique.length > MAX_PORTS) {
    throw new ValidationError(`Entre 1 et ${MAX_PORTS} ports`);
  }
  return unique;
}

// Regroupe les ports consécutifs : Fa0/3 - 12 , Fa0/20 , Gi0/1 - 2
function rangeExpression(ports) {
  const groups = [];
  for (const p of ports) {
    const m = /^([A-Za-z]+(?:\d+\/)+)(\d+)$/.exec(p);
    const n = Number(m[2]);
    const last = groups.at(-1);
    if (last && last.stem === m[1] && last.end + 1 === n) last.end = n;
    else groups.push({ stem: m[1], start: n, end: n });
  }
  return groups
    .map((g) => (g.end > g.start ? `${g.stem}${g.start} - ${g.end}` : `${g.stem}${g.start}`))
    .join(' , ');
}

export async function configureRange(input, username) {
  const ports = parsePorts(input);

  const settings = input.settings ?? {};
  if (typeof settings !== 'object' || Array.isArray(settings)) {
    throw new ValidationError('Paramètres invalides');
  }
  const hasEnabled = input.enabled !== undefined;
  if (hasEnabled && typeof input.enabled !== 'boolean') {
    throw new ValidationError('enabled : booléen attendu');
  }

  const keys = Object.keys(settings);
  if (!keys.length && !hasEnabled) throw new ValidationError('Aucun changement demandé');
  const unknown = keys.filter((k) => !ALLOWED.includes(k));
  if (unknown.length) throw new ValidationError(`Champs inconnus : ${unknown.join(', ')}`);

  const forbidden = ports.filter((p) => MANAGEMENT.has(p.toLowerCase()) || PROTECTED.has(p.toLowerCase()));
  if (forbidden.length) {
    throw new ForbiddenError(`Ports réservés ou protégés dans la plage : ${forbidden.join(', ')}`);
  }

  const plan = buildPlan(settings);
  const commands = [...plan.commands];
  const checks = [...plan.checks];
  if (hasEnabled) {
    commands.push(input.enabled ? 'no shutdown' : 'shutdown');
    checks.push(['état', (L) => (input.enabled ? !L.has('shutdown') : L.has('shutdown'))]);
  }
  await assertVlansExist(plan.vlans);

  const target = getTarget();
  await runCommands(target, [
    'configure terminal',
    `interface range ${rangeExpression(ports)}`,
    ...commands,
    'end',
  ]);

  // Vérification port par port (une seule session SSH).
  const reads = await runCommands(target, ports.map((p) => `show running-config interface ${p}`));
  const results = reads.map(({ output }, i) => {
    const L = new Set(configLines(output));
    const failed = checks.filter(([, test]) => !test(L)).map(([label]) => label);
    return { port: ports[i], ok: failed.length === 0, failed };
  });
  const bad = results.filter((r) => !r.ok);
  const applied = hasEnabled ? [...keys, 'enabled'] : keys;

  await journal.log(bad.length ? 'ports_config_failed' : 'ports_configured', {
    user: username,
    host: target.host,
    ports,
    changes: applied,
    failed: bad.map((r) => `${r.port} : ${r.failed.join(', ')}`),
  });

  if (bad.length) {
    const shown = bad.slice(0, 5).map((r) => `${r.port} (${r.failed.join(', ')})`).join(' ; ');
    throw new AppError(
      `Vérification échouée sur ${bad.length}/${ports.length} port(s) : ${shown}${bad.length > 5 ? '…' : ''}`,
      409,
      'VERIFY_FAILED',
    );
  }
  return { count: ports.length, ports, applied, results, verified: true };
}
