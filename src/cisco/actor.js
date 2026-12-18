import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();

// Mémorise l'utilisateur de la requête pour le journal des commandes IOS.
export function actorMiddleware(req, res, next) {
  store.run({ user: req.user?.username ?? null, ip: req.ip }, next);
}

export const getActor = () => store.getStore() ?? {};
