
import { AppError } from '../errors.js';
import * as journal from '../services/journal.service.js';

export default async function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof AppError) {
    if (err.status === 401 || err.status === 403) {
      try {
        await journal.log('access_denied', {
          status: err.status,
          method: req.method,
          path: req.originalUrl.split('?')[0],
          user: req.user?.username,
          ip: req.ip,
        });
      } catch (journalError) {
        console.error('[JOURNAL_ERROR]', journalError);
      }
    }

    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }

  console.error('[INTERNAL_ERROR]', err);

  return res.status(500).json({
    error: {
      code: 'INTERNAL',
      message: 'Erreur interne',
    },
  });
}
