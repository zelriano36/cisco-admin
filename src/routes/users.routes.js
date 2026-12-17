import express from 'express';
import * as userService from '../services/user.service.js';

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    res.json({ users: await userService.listUsers() });
  } catch (e) { next(e); }
});

router.post('/', async (req, res, next) => {
  try {
    res.status(201).json({ user: await userService.createUser(req.user, req.body) });
  } catch (e) { next(e); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    res.json({ user: await userService.updateUser(req.user, req.params.id, req.body) });
  } catch (e) { next(e); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await userService.deleteUser(req.user, req.params.id);
    res.status(204).end();
  } catch (e) { next(e); }
});

export default router;