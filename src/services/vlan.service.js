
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

const PROTECTED_VLANS = new Set([1, 99]);
const RESERVED_VLANS = new Set([1002, 1003, 1004, 1005]);

function validateVlanId(value) {
  if (
    !Number.isInteger(value) ||
    value < 2 ||
    value > 4094 ||
    RESERVED_VLANS.has(value)
  ) {
    throw new ValidationError('Identifiant VLAN invalide ou réservé');
  }

  return value;
}

function validateVlanName(value) {
  if (
    typeof value !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,32}$/.test(value)
  ) {
    throw new ValidationError(
      'Nom VLAN invalide : utilisez 1 à 32 lettres, chiffres, tirets ou underscores'
    );
  }

  return value;
}

async function applyVlanCommands(commands) {
  await runCommands(config.sw1, [
    CONFIG_COMMANDS.CONFIGURE,
    ...commands,
    CONFIG_COMMANDS.END,
  ]);
}

function findVlan(inventory, vlanId) {
  return inventory.vlans.find((vlan) => vlan.id === vlanId);
}

function isVlanAssigned(inventory, vlanId) {
  // Vérifie les ports d'accès recensés dans l'inventaire.
  const assignedToAccessPort = inventory.interfaces.some(
    (port) => port.accessVlan === vlanId
  );

  // Vérifie également les ports listés par "show vlan brief".
  const assignedInVlanTable = inventory.vlans.some(
    (vlan) => vlan.id === vlanId && vlan.ports.length > 0
  );

  // En présence d'un trunk, on refuse prudemment la suppression :
  // son autorisation de VLAN peut nécessiter une vérification dédiée.
  return (
    assignedToAccessPort ||
    assignedInVlanTable ||
    inventory.trunks.length > 0
  );
}

/**
 * Crée un VLAN.
 */
export async function createVlan(idInput, nameInput, username) {
  const vlanId = validateVlanId(idInput);
  const vlanName = validateVlanName(nameInput);

  const inventory = await getSwitchInventory();

  if (findVlan(inventory, vlanId)) {
    throw new ConflictError(`Le VLAN ${vlanId} existe déjà`);
  }

  await applyVlanCommands([
    `vlan ${vlanId}`,
    `name ${vlanName}`,
    CONFIG_COMMANDS.EXIT,
  ]);

  const updatedInventory = await getSwitchInventory();
  const createdVlan = findVlan(updatedInventory, vlanId);

  if (
    !createdVlan ||
    createdVlan.name !== vlanName ||
    createdVlan.status.toLowerCase() !== 'active'
  ) {
    throw new ConflictError(
      'La création du VLAN n’a pas pu être confirmée'
    );
  }

  await journal.log('vlan_created', {
    user: username,
    vlanId,
    name: vlanName,
    host: config.sw1.host,
  });

  return {
    id: vlanId,
    name: vlanName,
    status: createdVlan.status,
    verified: true,
  };
}

/**
 * Modifie le nom d'un VLAN existant.
 */
export async function renameVlan(idInput, nameInput, username) {
  const vlanId = validateVlanId(idInput);
  const vlanName = validateVlanName(nameInput);

  if (PROTECTED_VLANS.has(vlanId)) {
    throw new ForbiddenError(
      `Le nom du VLAN ${vlanId} est protégé`
    );
  }

  const inventory = await getSwitchInventory();
  const vlan = findVlan(inventory, vlanId);

  if (!vlan) {
    throw new ValidationError(`Le VLAN ${vlanId} n'existe pas`);
  }

  const previousName = vlan.name;

  if (previousName === vlanName) {
    throw new ConflictError('Le VLAN possède déjà ce nom');
  }

  await applyVlanCommands([
    `vlan ${vlanId}`,
    `name ${vlanName}`,
    CONFIG_COMMANDS.EXIT,
  ]);

  const updatedInventory = await getSwitchInventory();
  const updatedVlan = findVlan(updatedInventory, vlanId);

  if (!updatedVlan || updatedVlan.name !== vlanName) {
    throw new ConflictError(
      'La modification du nom du VLAN n’a pas pu être confirmée'
    );
  }

  await journal.log('vlan_renamed', {
    user: username,
    vlanId,
    previousName,
    newName: vlanName,
    host: config.sw1.host,
  });

  return {
    id: vlanId,
    previousName,
    name: vlanName,
    verified: true,
  };
}

/**
 * Supprime un VLAN inutilisé.
 */
export async function deleteVlan(idInput, username) {
  const vlanId = validateVlanId(idInput);

  if (PROTECTED_VLANS.has(vlanId)) {
    throw new ForbiddenError(
      `Le VLAN ${vlanId} est protégé et ne peut pas être supprimé`
    );
  }

  const inventory = await getSwitchInventory();
  const vlan = findVlan(inventory, vlanId);

  if (!vlan) {
    throw new ValidationError(`Le VLAN ${vlanId} n'existe pas`);
  }

  if (isVlanAssigned(inventory, vlanId)) {
    throw new ConflictError(
      'Suppression refusée : des ports ou des trunks peuvent utiliser ce VLAN'
    );
  }

  await applyVlanCommands([
    `no vlan ${vlanId}`,
  ]);

  const updatedInventory = await getSwitchInventory();

  if (findVlan(updatedInventory, vlanId)) {
    throw new ConflictError(
      'La suppression du VLAN n’a pas pu être confirmée'
    );
  }

  await journal.log('vlan_deleted', {
    user: username,
    vlanId,
    previousName: vlan.name,
    host: config.sw1.host,
  });

  return {
    id: vlanId,
    deleted: true,
    verified: true,
  };
}
