
import { AuthError } from '../errors.js';
import * as usersStore from '../store/users.store.js';

export default async function requireAuth(req, res, next) {
  try {
    // Vérifie la présence d'une session.
    const userId = req.session?.userId;

    if (!userId) {
      throw new AuthError('Authentification requise');
    }

    // Recharge l'utilisateur depuis le stockage.
    const user = await usersStore.findById(userId);

    // Vérifie que le compte existe et est actif.
    if (!user || user.disabled) {
      throw new AuthError('Session invalide');
    }

    // Met à disposition les informations utiles aux routes.
    req.user = {
      id: user.id,
      username: user.username,
      role: user.role,
    };

    return next();
  } catch (error) {
    return next(error);
  }
}
