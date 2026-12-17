
import config from '../config.js';

import { runCommands } from '../cisco/sshClient.js';
import { CONFIG_COMMANDS } from '../cisco/commands.js';

import { getSwitchInventory } from './switch.service.js';
import * as journal from './journal.service.js';

import {
  ValidationError,
  ForbiddenError,
  ConflictError,
} from '../errors.js';

const PROTECTED_PORTS = new Set(['Fa0/1', 'Fa0/2']);
const MANAGEMENT_VLAN = 99;

function normalizePort(value) {
  if (typeof value !== 'string') {
    throw new ValidationError('Port invalide');
  }

  const input = value.trim();

  const match = input.match(
    /^(?:FastEthernet|Fa|GigabitEthernet|Gi)(0\/(?:[1-9]|1[0-9]|2[0-4]))$/i
  );

  if (!match) {
    throw new ValidationError('Format de port invalide');
  }

  const [, number] = match;
  const prefix = /^(?:FastEthernet|Fa)/i.test(input) ? 'Fa' : 'Gi';

  return `${prefix}${number}`;
}

function iosPort(port) {
  return port.startsWith('Fa')
    ? `FastEthernet${port.slice(2)}`
    : `GigabitEthernet${port.slice(2)}`;
}

/**
 * Vérifie si un port peut être modifié.
 *
 * - Fa0/1 et Fa0/2 restent toujours protégés.
 * - Les trunks restent protégés.
 * - Les dynamic auto connectés restent protégés.
 * - Les dynamic auto déconnectés peuvent être convertis en access.
 * - Les static access peuvent être administrés.
 */
async function getPortForModification(
  portName,
  { allowDisconnectedDynamicAuto = false } = {}
) {
  const inventory = await getSwitchInventory();

  const port = inventory.interfaces.find(
    (item) => item.name === portName
  );

  if (!port) {
    throw new ValidationError('Port introuvable sur le switch');
  }

  if (PROTECTED_PORTS.has(portName)) {
    throw new ForbiddenError(
      `Le port ${portName} est réservé à la gestion`
    );
  }

  const isTrunk = inventory.trunks.some(
    (trunk) => trunk.name === portName
  );

  const adminMode = String(port.administrativeMode ?? '').toLowerCase();
  const operationalMode = String(port.operationalMode ?? '').toLowerCase();
  const status = String(port.status ?? '').toLowerCase();

  if (
    isTrunk ||
    operationalMode === 'trunk' ||
    adminMode === 'trunk' ||
    adminMode === 'dynamic desirable'
  ) {
    throw new ForbiddenError(
      `Le port ${portName} est un trunk ou peut négocier un trunk`
    );
  }

  if (adminMode === 'static access') {
    return { port, inventory };
  }

  if (adminMode === 'dynamic auto') {
    if (!allowDisconnectedDynamicAuto) {
      throw new ForbiddenError(
        'Le port dynamic auto doit être converti en mode access avant cette opération'
      );
    }

    if (!['notconnect', 'disabled'].includes(status)) {
      throw new ForbiddenError(
        `Le port ${portName} doit être déconnecté avant sa conversion`
      );
    }

    return { port, inventory };
  }

  throw new ForbiddenError(
    `Mode administratif non autorisé : ${adminMode || 'inconnu'}`
  );
}

async function applyInterfaceCommands(portName, commands) {
  const interfaceName = iosPort(portName);

  const iosCommands = [
    CONFIG_COMMANDS.CONFIGURE,
    CONFIG_COMMANDS.INTERFACE(interfaceName),
    ...commands,
    CONFIG_COMMANDS.END,
  ];

  await runCommands(config.sw1, iosCommands);
}

/**
 * Affecte un port à un VLAN.
 * Un port dynamic auto déconnecté est converti en static access.
 */
export async function setPortVlan(portInput, vlanInput, username) {
  const portName = normalizePort(portInput);

  if (
    !Number.isInteger(vlanInput) ||
    vlanInput < 2 ||
    vlanInput > 4094 ||
    (vlanInput >= 1002 && vlanInput <= 1005)
  ) {
    throw new ValidationError('Identifiant VLAN invalide');
  }

  if (vlanInput === MANAGEMENT_VLAN) {
    throw new ForbiddenError(
      'Le VLAN de gestion ne peut pas être affecté depuis cette opération'
    );
  }

  const { port, inventory } = await getPortForModification(
    portName,
    { allowDisconnectedDynamicAuto: true }
  );

  const vlan = inventory.vlans.find(
    (item) => item.id === vlanInput
  );

  if (!vlan || vlan.status.toLowerCase() !== 'active') {
    throw new ValidationError(
      'Le VLAN demandé est inexistant ou inactif'
    );
  }

  const previousVlan = port.accessVlan;

  await applyInterfaceCommands(portName, [
    CONFIG_COMMANDS.ACCESS_MODE,
    CONFIG_COMMANDS.NO_NEGOTIATE,
    CONFIG_COMMANDS.ACCESS_VLAN(vlanInput),
  ]);

  const updatedInventory = await getSwitchInventory();

  const updatedPort = updatedInventory.interfaces.find(
    (item) => item.name === portName
  );

  if (
    !updatedPort ||
    updatedPort.administrativeMode !== 'static access' ||
    updatedPort.accessVlan !== vlanInput
  ) {
    throw new ConflictError(
      'La modification du VLAN n’a pas pu être confirmée'
    );
  }

  await journal.log('port_vlan_changed', {
    user: username,
    port: portName,
    previousVlan,
    newVlan: vlanInput,
    host: config.sw1.host,
  });

  return {
    port: portName,
    previousVlan,
    vlan: vlanInput,
    administrativeMode: updatedPort.administrativeMode,
    verified: true,
  };
}

/**
 * Active ou désactive un port déjà configuré en mode access.
 */
export async function setPortState(portInput, enabled, username) {
  const portName = normalizePort(portInput);

  if (typeof enabled !== 'boolean') {
    throw new ValidationError(
      'Le champ enabled doit être un booléen'
    );
  }

  const { port } = await getPortForModification(portName);

  if (port.administrativeMode !== 'static access') {
    throw new ConflictError(
      'Le port doit être en mode static access avant cette opération'
    );
  }

  const command = enabled
    ? CONFIG_COMMANDS.ENABLE_PORT
    : CONFIG_COMMANDS.DISABLE_PORT;

  await applyInterfaceCommands(portName, [command]);

  const updatedInventory = await getSwitchInventory();

  const updatedPort = updatedInventory.interfaces.find(
    (item) => item.name === portName
  );

  if (!updatedPort) {
    throw new ConflictError(
      'Impossible de vérifier le port après modification'
    );
  }

  const status = String(updatedPort.status).toLowerCase();

  const verified = enabled
    ? !['disabled', 'err-disabled'].includes(status)
    : status === 'disabled';

  if (!verified) {
    throw new ConflictError(
      'Le nouvel état du port n’a pas pu être confirmé'
    );
  }

  await journal.log(
    enabled ? 'port_enabled' : 'port_disabled',
    {
      user: username,
      port: portName,
      host: config.sw1.host,
    }
  );

  return {
    port: portName,
    enabled,
    status: updatedPort.status,
    verified: true,
  };
}
