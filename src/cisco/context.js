import { AsyncLocalStorage } from 'node:async_hooks';
import config from '../config.js';

const storage = new AsyncLocalStorage();

export const runWithTarget = (target, fn) => storage.run(target, fn);

// Hors contexte, on retombe sur le switch du .env.
export const getTarget = () => storage.getStore() ?? config.sw1;