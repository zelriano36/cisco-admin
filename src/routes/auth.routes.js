
import express from 'express';
import { rateLimit } from 'express-rate-limit';

import * as authService from '../services/auth.service.js';
import requireAuth from '../middlewares/requireAuth.js';
import { issueToken } from '../middlewares/csrf.js';

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMIT',
      message: 'Trop de tentatives, réessayez plus tard',
    },
  },
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { username, password } = req.body ?? {};

    const user = await authService.login(
      username,
      password,
      req.ip
    );

    // Régénération de la session après authentification.
    req.session.regenerate((err) => {
      if (err) {
        return next(err);
      }

      req.session.userId = user.id;

      // Création du jeton CSRF.
      const csrfToken = issueToken(req);

      req.session.save((saveError) => {
        if (saveError) {
          return next(saveError);
        }

        return res.json({
          user,
          csrfToken,
        });
      });
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await authService.logout(req.user, req.ip);

    req.session.destroy((err) => {
      if (err) {
        return next(err);
      }

      res.clearCookie('sid', {
        httpOnly: true,
        sameSite: 'strict',
        secure: false,
      });

      return res.status(204).end();
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/me', requireAuth, (req, res) => {
  return res.json({
    user: req.user,
    csrfToken: req.session.csrfToken,
  });
});

export default router;
