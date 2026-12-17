import express from 'express';

import { runCommands } from '../cisco/sshClient.js';
import { runWithTarget } from '../cisco/context.js';
import { parseTable } from '../cisco/parsers.js';

import { getSwitchInventory } from '../services/switch.service.js';
import { setPortVlan, setPortState } from '../services/port.service.js';
import { createVlan, renameVlan, deleteVlan } from '../services/vlan.service.js';
import {
  listSwitches,
  createSwitch,
  updateSwitch,
  deleteSwitch,
} from '../services/registry.service.js';
import * as switchesStore from '../store/switches.store.js';
import * as journal from '../services/journal.service.js';

import requireRole from '../middlewares/requireRole.js';
import { AppError, ValidationError } from '../errors.js';

const router = express.Router();

const COMMANDS = ['show vlan brief', 'show interfaces status'];

const cache = new Map();
const inflight = new Map();
const locks = new Map();

async function resolveSwitch(rawId) {
  const target = await switchesStore.findById(rawId);
  if (!target) throw new AppError('Switch introuvable', 404, 'SWITCH_NOT_FOUND');
  return { id: target.id, target };
}

async function fetchTables(id, target) {
  const cached = cache.get(id);
  if (cached && Date.now() - cached.at < 5000) return cached.data;

  if (!inflight.has(id)) {
    const p = runCommands(target, COMMANDS)
      .then((results) => {
        const data = results.map(({ command, output }) => ({ command, ...parseTable(output) }));
        cache.set(id, { at: Date.now(), data });
        return data;
      })
      .finally(() => inflight.delete(id));
    inflight.set(id, p);
  }
  return inflight.get(id);
}

// Une seule écriture à la fois, par switch.
function exclusive(id, target, task) {
  const previous = locks.get(id) ?? Promise.resolve();
  const run = previous.then(() => runWithTarget(target, task));
  locks.set(id, run.catch(() => {}));
  return run;
}

function parseVlanId(raw) {
  if (!/^\d{1,4}$/.test(String(raw))) throw new ValidationError('Identifiant VLAN invalide');
  return Number(raw);
}

/* ---------- Registre des switchs ---------- */

router.get('/', async (req, res, next) => {
  try {
    res.json({ success: true, data: await listSwitches() });
  } catch (e) { next(e); }
});

router.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    res.status(201).json({ success: true, data: await createSwitch(req.user, req.body) });
  } catch (e) { next(e); }
});

router.patch('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const data = await updateSwitch(req.user, req.params.id, req.body);
    cache.delete(data.id);
    res.json({ success: true, data });
  } catch (e) { next(e); }
});

router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    await deleteSwitch(req.user, req.params.id);
    cache.delete(String(req.params.id).toUpperCase());
    res.status(204).end();
  } catch (e) { next(e); }
});

/* ---------- Opérations sur un switch ---------- */

router.post('/:id/probe', requireRole('admin'), async (req, res, next) => {
  try {
    const { target } = await resolveSwitch(req.params.id);
    const [{ output }] = await runCommands(target, ['show clock']);
    res.json({ success: true, data: { reachable: true, clock: output } });
  } catch (e) { next(e); }
});

router.get('/:id/tables', async (req, res, next) => {
  try {
    const { id, target } = await resolveSwitch(req.params.id);
    const tables = await fetchTables(id, target);

    await journal.log('switch_read', { user: req.user?.username, host: target.host, ip: req.ip });

    res.json({ host: target.host, name: target.name, fetchedAt: new Date().toISOString(), tables });
  } catch (e) { next(e); }
});

router.patch('/:id/port', requireRole('admin'), async (req, res, next) => {
  try {
    const { id, target } = await resolveSwitch(req.params.id);
    const { port, vlan, enabled } = req.body ?? {};

    const hasVlan = vlan !== undefined;
    if (hasVlan === (enabled !== undefined)) {
      throw new ValidationError('Fournir soit "vlan", soit "enabled"');
    }

    const result = await exclusive(id, target, () =>
      hasVlan
        ? setPortVlan(port, vlan, req.user.username)
        : setPortState(port, enabled, req.user.username)
    );
    cache.delete(id);
    res.json({ success: true, data: result });
  } catch (e) { next(e); }
});

router.post('/:id/vlans', requireRole('admin'), async (req, res, next) => {
  try {
    const { id, target } = await resolveSwitch(req.params.id);
    const { id: vlanId, name } = req.body ?? {};

    if (!Number.isInteger(vlanId) || typeof name !== 'string') {
      throw new ValidationError('Fournir un identifiant VLAN numérique et un nom');
    }

    const result = await exclusive(id, target, () => createVlan(vlanId, name, req.user.username));
    cache.delete(id);
    res.status(201).json({ success: true, data: result });
  } catch (e) { next(e); }
});

router.patch('/:id/vlans/:vlanId', requireRole('admin'), async (req, res, next) => {
  try {
    const { id, target } = await resolveSwitch(req.params.id);
    const vlanId = parseVlanId(req.params.vlanId);
    const { name } = req.body ?? {};

    if (typeof name !== 'string') {
      throw new ValidationError('Le champ name doit être une chaîne de caractères');
    }

    const result = await exclusive(id, target, () => renameVlan(vlanId, name, req.user.username));
    cache.delete(id);
    res.json({ success: true, data: result });
  } catch (e) { next(e); }
});

router.delete('/:id/vlans/:vlanId', requireRole('admin'), async (req, res, next) => {
  try {
    const { id, target } = await resolveSwitch(req.params.id);
    const vlanId = parseVlanId(req.params.vlanId);

    const result = await exclusive(id, target, () => deleteVlan(vlanId, req.user.username));
    cache.delete(id);
    res.json({ success: true, data: result });
  } catch (e) { next(e); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const { target } = await resolveSwitch(req.params.id);
    const inventory = await runWithTarget(target, () => getSwitchInventory());

    await journal.log('switch_read', { user: req.user?.username, host: target.host, ip: req.ip });

    res.json({ success: true, data: inventory });
  } catch (e) { next(e); }
});

export default router;