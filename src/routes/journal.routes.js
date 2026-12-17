import express from 'express';
import * as journal from '../services/journal.service.js';

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 500);
    res.json({ entries: await journal.readLast(limit) });
  } catch (e) { next(e); }
});

export default router;