export const SHOW_COMMANDS = {
  VLANS: 'show vlan brief',
  INTERFACES: 'show interfaces status',
  SWITCHPORTS: 'show interfaces switchport',
  TRUNKS: 'show interfaces trunk',
};

export const CONFIG_COMMANDS = {
  DISABLE_PAGING: 'terminal length 0',
  CONFIGURE: 'configure terminal',
  INTERFACE: (port) => `interface ${port}`,
  ACCESS_MODE: 'switchport mode access',
  ACCESS_VLAN: (vlanId) => `switchport access vlan ${vlanId}`,
  NO_NEGOTIATE: 'switchport nonegotiate',
  ENABLE_PORT: 'no shutdown',
  DISABLE_PORT: 'shutdown',
  EXIT: 'exit',
  END: 'end',
};

export function getInventoryCommands() {
  return [
    SHOW_COMMANDS.VLANS,
    SHOW_COMMANDS.INTERFACES,
    SHOW_COMMANDS.SWITCHPORTS,
    SHOW_COMMANDS.TRUNKS,
  ];
}
