import express from 'express';
import * as journal from '../services/journal.service.js';
import * as iosJournal from '../services/iosJournal.service.js';

const router = express.Router();

const clampLimit = (raw, fallback = 100) =>
  Math.min(Math.max(Number.parseInt(raw, 10) || fallback, 1), 500);

router.get('/', async (req, res, next) => {
  try {
    res.json({ entries: await journal.readLast(clampLimit(req.query.limit)) });
  } catch (e) { next(e); }
});

// Commandes IOS envoyées aux switchs. Filtres : host, kind (read|write), q.
router.get('/ios', async (req, res, next) => {
  try {
    const kind = ['read', 'write'].includes(req.query.kind) ? req.query.kind : undefined;
    const host = typeof req.query.host === 'string' && req.query.host ? req.query.host : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : undefined;
    res.json({ entries: await iosJournal.readLast(clampLimit(req.query.limit, 200), { host, kind, q }) });
  } catch (e) { next(e); }
});

export default router;
