import express from 'express';
import session from 'express-session';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import config from './config.js';
import { AppError, ValidationError } from './errors.js';

import { csrf } from './middlewares/csrf.js';
import requireAuth from './middlewares/requireAuth.js';
import requireRole from './middlewares/requireRole.js';
import errorHandler from './middlewares/errorHandler.js';
import { actorMiddleware } from './cisco/actor.js';

import authRoutes from './routes/auth.routes.js';
import switchesRoutes from './routes/switches.routes.js';
import consoleRoutes from './routes/console.routes.js';
import usersRoutes from './routes/users.routes.js';
import journalRoutes from './routes/journal.routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();

app.disable('x-powered-by');

app.use(express.json({ limit: '10kb' }));

// 1. Sessions (doivent venir avant toute route qui lit req.session)
app.use(
  session({
    name: 'sid',
    secret: config.session.secret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: false, // HTTP local : un cookie secure ne serait pas envoyé
      sameSite: 'strict',
      maxAge: config.session.ttlMs,
    },
  })
);

// 2. CSRF sur l’API
app.use('/api', csrf);

// 3. Routes API (actorMiddleware : l'utilisateur est retrouvé par le journal des commandes IOS)
app.use('/api/auth', authRoutes);
app.use('/api/switches', requireAuth, actorMiddleware, switchesRoutes);
app.use('/api/console', requireAuth, requireRole('admin'), actorMiddleware, consoleRoutes);
app.use('/api/users', requireAuth, requireRole('admin'), usersRoutes);
app.use('/api/journal', requireAuth, requireRole('admin'), journalRoutes);

// API inconnue : réponse JSON plutôt que la page HTML par défaut
app.use('/api', (req, res, next) => {
  next(new AppError('Route API introuvable', 404, 'NOT_FOUND'));
});

// 4. Front
const page = (file) => (req, res) =>
  res.sendFile(path.join(__dirname, '..', 'public', file));

app.get(['/', '/index'], page('index.html'));
// Ancienne URL d’un switch : redirige vers la nouvelle interface
app.get('/switch/:id', (req, res) => {
  res.redirect(`/#/s/${encodeURIComponent(req.params.id)}`);
});
app.get('/journal', page('journal.html'));
app.get('/admin', page('admin.html'));

app.use(express.static(path.join(__dirname, '..', 'public')));

// 5. Erreurs (toujours en dernier)
// JSON mal formé ou trop volumineux : erreur claire au lieu d’un 500
app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') {
    return next(new ValidationError('Corps JSON invalide'));
  }
  if (err?.type === 'entity.too.large') {
    return next(new AppError('Corps de requête trop volumineux', 413, 'TOO_LARGE'));
  }
  return next(err);
});
app.use(errorHandler);

export default app;
