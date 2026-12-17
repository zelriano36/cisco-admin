import app from './app.js';
import config from './config.js';
import { assertKey } from './security/secretBox.js';

assertKey();
app.listen(config.port, config.host, () => {
  console.log(`Serveur démarré sur http://${config.host}:${config.port}`);
});