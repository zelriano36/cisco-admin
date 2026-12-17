import config from '../config.js';
import { storage } from './targetStore.js';

export const runWithTarget = (target, fn) => storage.run(target, fn);

// Switch courant : celui de runWithTarget, sinon SW1 du .env (voir config.sw1).
export const getTarget = () => config.sw1;
