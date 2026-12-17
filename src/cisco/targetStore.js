import { AsyncLocalStorage } from 'node:async_hooks';

// Switch visé par la requête en cours (voir runWithTarget dans context.js).
export const storage = new AsyncLocalStorage();
