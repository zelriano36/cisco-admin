
/**
 * Nettoie une sortie IOS.
 */
function cleanOutput(output) {
  return String(output ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, ''));
}

/**
 * Analyse la sortie de "show vlan brief".
 */
export function parseVlans(output) {
  const lines = cleanOutput(output);
  const vlans = [];
  let currentVlan = null;

  for (const line of lines) {
    const match = line.match(
      /^\s*(\d+)\s+(\S.*?)\s{2,}(active|act\/unsup|suspended)\s*(.*)$/i
    );

    if (match) {
      currentVlan = {
        id: Number(match[1]),
        name: match[2].trim(),
        status: match[3].trim(),
        ports: [],
      };

      vlans.push(currentVlan);

      if (match[4]) {
        currentVlan.ports.push(
          ...match[4].split(',').map((port) => port.trim()).filter(Boolean)
        );
      }

      continue;
    }

    // Récupère les ports répartis sur plusieurs lignes.
    if (currentVlan && /^\s+(?:Fa|Gi|Te|Eth|Po)\S/.test(line)) {
      currentVlan.ports.push(
        ...line.split(',').map((port) => port.trim()).filter(Boolean)
      );
    }
  }

  return vlans;
}

/**
 * Analyse la sortie de "show interfaces status".
 * Fonctionne même si la colonne Name est vide.
 */
export function parseInterfaces(output) {
  const lines = cleanOutput(output);
  const interfaces = [];

  const validStatuses = new Set([
    'connected',
    'notconnect',
    'disabled',
    'err-disabled',
    'inactive',
    'monitoring',
    'suspended',
    'link-flap',
  ]);

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith('Port ')) {
      continue;
    }

    const columns = trimmed.split(/\s{2,}/);

    if (columns.length < 5) {
      continue;
    }

    const name = columns[0];

    // Vérifie que la première colonne est bien une interface.
    if (!/^(Fa|Gi|Te|Eth|Po)\d/i.test(name)) {
      continue;
    }

    // Recherche la colonne Status sans supposer que Name est renseigné.
    const statusIndex = columns.findIndex(
      (column, index) =>
        index > 0 && validStatuses.has(column.toLowerCase())
    );

    if (statusIndex === -1) {
      continue;
    }

    const description = columns
      .slice(1, statusIndex)
      .join(' ');

    const status = columns[statusIndex];
    const vlan = columns[statusIndex + 1] ?? '';
    const duplex = columns[statusIndex + 2] ?? '';
    const speed = columns[statusIndex + 3] ?? '';
    const type = columns.slice(statusIndex + 4).join(' ');

    interfaces.push({
      name,
      description,
      status,
      vlan,
      duplex,
      speed,
      type,
    });
  }

  return interfaces;
}

/**
 * Combine les sorties VLAN et interfaces.
 */
export function parseInventory(vlanOutput, interfaceOutput) {
  return {
    vlans: parseVlans(vlanOutput),
    interfaces: parseInterfaces(interfaceOutput),
  };
}
