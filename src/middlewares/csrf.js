
import crypto from 'node:crypto';
import { ForbiddenError } from '../errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function issueToken(req) {
  req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return req.session.csrfToken;
}

export function csrf(req, res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  // La connexion ne possède pas encore de jeton CSRF.
  if (req.path === '/auth/login') {
    return next();
  }

  const expected = req.session?.csrfToken;
  const given = req.get('x-csrf-token');

  if (
    typeof expected !== 'string' ||
    typeof given !== 'string'
  ) {
    return next(new ForbiddenError('Jeton CSRF manquant'));
  }

  const expectedBuffer = Buffer.from(expected);
  const givenBuffer = Buffer.from(given);

  if (
    expectedBuffer.length !== givenBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, givenBuffer)
  ) {
    return next(new ForbiddenError('Jeton CSRF invalide'));
  }

  return next();
}
