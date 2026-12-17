import { runCommands } from '../cisco/sshClient.js';
import { getTarget } from '../cisco/context.js';
import { getInventoryCommands, SHOW_COMMANDS } from '../cisco/commands.js';
import { parseInventory } from '../cisco/parsers.js';

const PROTECTED_PORTS = new Set(['Fa0/1', 'Fa0/2']);

export async function getSwitchInventory() {
  const target = getTarget();
  const commands = getInventoryCommands();
  const results = await runCommands(target, commands);

  function getOutput(command) {
    const result = results.find((item) => item.command === command);

    if (!result) {
      throw new Error(`Résultat manquant pour : ${command}`);
    }

    return result.output;
  }

  const inventory = parseInventory(
    getOutput(SHOW_COMMANDS.VLANS),
    getOutput(SHOW_COMMANDS.INTERFACES),
    getOutput(SHOW_COMMANDS.SWITCHPORTS),
    getOutput(SHOW_COMMANDS.TRUNKS)
  );

  const switchportByName = new Map(
    inventory.switchports.map((port) => [port.name, port])
  );

  const trunkNames = new Set(
    inventory.trunks.map((trunk) => trunk.name)
  );

  const interfaces = inventory.interfaces.map((port) => {
    const switchport = switchportByName.get(port.name);

    const isProtected =
      PROTECTED_PORTS.has(port.name) ||
      switchport?.protected === true ||
      trunkNames.has(port.name) ||
      switchport?.operationalMode === 'trunk' ||
      switchport?.administrativeMode !== 'static access';

    return {
      ...port,
      administrativeMode: switchport?.administrativeMode ?? null,
      operationalMode: switchport?.operationalMode ?? null,
      accessVlan: switchport?.accessVlan ?? null,
      protected: isProtected,
      canModify: !isProtected,
    };
  });

  return {
    switch: {
      id: target.id ?? 'SW1',
      host: target.host,
    },
    retrievedAt: new Date().toISOString(),
    vlans: inventory.vlans,
    interfaces,
    trunks: inventory.trunks,
  };
}
