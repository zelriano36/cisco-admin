import express from 'express';
import session from 'express-session';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import config from './config.js';

import { csrf } from './middlewares/csrf.js';
import requireAuth from './middlewares/requireAuth.js';
import errorHandler from './middlewares/errorHandler.js';

import authRoutes from './routes/auth.routes.js';
import switchesRoutes from './routes/switches.routes.js';
import requireRole from './middlewares/requireRole.js';
import usersRoutes from './routes/users.routes.js';
import journalRoutes from './routes/journal.routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();

app.disable('x-powered-by');

app.use(express.json({ limit: '10kb' }));

// 1. Sessions (doit venir avant toute route qui lit req.session)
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

// 2. CSRF sur l'API
app.use('/api', csrf);

// 3. Routes
app.use('/api/auth', authRoutes);
app.use('/api/switches', requireAuth, switchesRoutes);
app.use('/api/users', requireAuth, requireRole('admin'), usersRoutes);
app.use('/api/journal', requireAuth, requireRole('admin'), journalRoutes);
// 4. Front
const page = (file) => (req, res) =>
  res.sendFile(path.join(__dirname, '..', 'public', file));

app.get(['/', '/index'], page('index.html'));
app.get('/switch/:id', page('switch.html'));
app.get('/journal', page('journal.html'));
app.get('/admin', page('admin.html'));

app.use(express.static(path.join(__dirname, '..', 'public')));
// 5. Erreurs (toujours en dernier)
app.use(errorHandler);

export default app;