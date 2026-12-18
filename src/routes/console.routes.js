import express from 'express';

import * as switchesStore from '../store/switches.store.js';
import { toTarget } from '../services/registry.service.js';
import { openSession, execCommand, closeSession, checkCommand } from '../cisco/consoleSession.js';
import { logCommands } from '../services/iosJournal.service.js';
import * as journal from '../services/journal.service.js';
import { AppError } from '../errors.js';

// Console SSH (administrateurs uniquement, voir app.js).
const router = express.Router();

async function resolve(rawId) {
  const record = await switchesStore.findById(rawId);
  if (!record) throw new AppError('Switch introuvable', 404, 'SWITCH_NOT_FOUND');
  return { id: record.id, target: toTarget(record) };
}

const keyOf = (req, id) => `${req.user.username}|${id}`;

router.post('/:id/open', async (req, res, next) => {
  try {
    const { id, target } = await resolve(req.params.id);
    const data = await openSession(keyOf(req, id), target);
    await journal.log('console_open', { user: req.user.username, host: target.host, ip: req.ip });
    res.json({ success: true, data });
  } catch (e) { next(e); }
});

router.post('/:id/exec', async (req, res, next) => {
  try {
    const { id, target } = await resolve(req.params.id);

    let command;
    try {
      command = checkCommand(req.body?.command);
    } catch (e) {
      await journal.log('console_blocked', { user: req.user.username, host: target.host, reason: e.message });
      throw e;
    }

    const started = Date.now();
    const meta = { source: 'console', host: target.host, name: target.name, commands: [command] };
    try {
      const data = await execCommand(keyOf(req, id), command);
      logCommands({ ...meta, ok: !data.error, error: data.error ? data.output.split('\n')[0] : undefined, ms: Date.now() - started });
      res.json({ success: true, data });
    } catch (e) {
      logCommands({ ...meta, ok: false, error: e.message, ms: Date.now() - started });
      throw e;
    }
  } catch (e) { next(e); }
});

router.post('/:id/close', async (req, res, next) => {
  try {
    const { id } = await resolve(req.params.id);
    closeSession(keyOf(req, id));
    res.json({ success: true });
  } catch (e) { next(e); }
});

export default router;
