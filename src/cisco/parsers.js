
function cleanOutput(output) {
  return String(output ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, ''));
}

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

    if (currentVlan && /^\s+(?:Fa|Gi|Te|Eth|Po)\S/.test(line)) {
      currentVlan.ports.push(
        ...line.split(',').map((port) => port.trim()).filter(Boolean)
      );
    }
  }

  return vlans;
}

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

    if (!trimmed || trimmed.startsWith('Port ')) continue;

    const columns = trimmed.split(/\s{2,}/);
    if (columns.length < 5) continue;

    const name = columns[0];
    if (!/^(Fa|Gi|Te|Eth|Po)\d/i.test(name)) continue;

    const statusIndex = columns.findIndex(
      (column, index) =>
        index > 0 && validStatuses.has(column.toLowerCase())
    );

    if (statusIndex === -1) continue;

    interfaces.push({
      name,
      description: columns.slice(1, statusIndex).join(' '),
      status: columns[statusIndex],
      vlan: columns[statusIndex + 1] ?? '',
      duplex: columns[statusIndex + 2] ?? '',
      speed: columns[statusIndex + 3] ?? '',
      type: columns.slice(statusIndex + 4).join(' '),
    });
  }

  return interfaces;
}

export function parseSwitchports(output) {
  const lines = cleanOutput(output);
  const ports = [];
  let current = null;

  for (const line of lines) {
    const nameMatch = line.match(/^Name:\s*(\S+)/i);

    if (nameMatch) {
      if (current) ports.push(current);

      current = {
        name: nameMatch[1],
        administrativeMode: '',
        operationalMode: '',
        accessVlan: null,
        protected: false,
      };

      continue;
    }

    if (!current) continue;

    let match;

    if ((match = line.match(/^Administrative Mode:\s*(.+)$/i))) {
      current.administrativeMode = match[1].trim().toLowerCase();
    } else if ((match = line.match(/^Operational Mode:\s*(.+)$/i))) {
      current.operationalMode = match[1].trim().toLowerCase();
    } else if ((match = line.match(/^Access Mode VLAN:\s*(\d+)/i))) {
      current.accessVlan = Number(match[1]);
    } else if ((match = line.match(/^Protected:\s*(true|false)/i))) {
      current.protected = match[1].toLowerCase() === 'true';
    }
  }

  if (current) ports.push(current);

  return ports;
}

export function parseTrunks(output) {
  const lines = cleanOutput(output);
  const trunks = [];

  for (const line of lines) {
    const trimmed = line.trim();

    if (
      !trimmed ||
      /^Port\s+Mode/i.test(trimmed) ||
      /^Port\s+Vlans/i.test(trimmed) ||
      /^Port\s+Vlans allowed/i.test(trimmed) ||
      /^Port\s+Vlans allowed and active/i.test(trimmed) ||
      /^Port\s+Vlans in spanning tree/i.test(trimmed)
    ) {
      continue;
    }

    const columns = trimmed.split(/\s+/);

    if (
      columns.length >= 5 &&
      /^(Fa|Gi|Te|Eth|Po)\d/i.test(columns[0]) &&
      columns[3].toLowerCase() === 'trunking'
    ) {
      trunks.push({
        name: columns[0],
        mode: columns[1],
        encapsulation: columns[2],
        status: columns[3],
        nativeVlan: Number(columns[4]),
      });
    }
  }

  return trunks;
}

export function parseInventory(
  vlanOutput,
  interfaceOutput,
  switchportOutput,
  trunkOutput
) {
  return {
    vlans: parseVlans(vlanOutput),
    interfaces: parseInterfaces(interfaceOutput),
    switchports: parseSwitchports(switchportOutput),
    trunks: parseTrunks(trunkOutput),
  };
}
// Découpe une sortie "show" en colonnes à partir des positions de l'en-tête.
export function parseTable(output) {
  const lines = output.split('\n').filter((l) => l.trim() && !/^[-\s]+$/.test(l));
  if (lines.length === 0) return { headers: [], rows: [] };

  const cols = [...lines[0].matchAll(/\S+/g)].map((m) => ({ name: m[0], start: m.index }));
  const headers = cols.map((c) => c.name);

  const rows = [];
  for (const line of lines.slice(1)) {
    const cells = cols.map((c, i) =>
      line.slice(c.start, i + 1 < cols.length ? cols[i + 1].start : undefined).trim()
    );
    // Ligne de continuation (ports d'un VLAN sur plusieurs lignes)
    if (cells[0] === '' && rows.length) {
      const last = rows.at(-1);
      const idx = cells.findIndex((c, i) => i > 0 && c !== '');
      if (idx !== -1) last[idx] = `${last[idx]} ${cells[idx]}`.trim();
      continue;
    }
    rows.push(cells);
  }
  return { headers, rows };
}