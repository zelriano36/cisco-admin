import config from '../src/config.js';
import { runCommands } from '../src/cisco/sshClient.js';

try {
  const results = await runCommands(config.sw1, [
    'show vlan brief',
    'show interfaces status',
  ]);
  for (const { command, output } of results) {
    console.log(`\n=== ${command} ===\n${output}`);
  }
} catch (err) {
  console.error(`[${err.name}] ${err.message}`);
  process.exitCode = 1;
}