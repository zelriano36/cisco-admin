import { ForbiddenError } from '../errors.js';

export default (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(new ForbiddenError());
  }
  next();
};