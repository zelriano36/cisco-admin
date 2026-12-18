// Console SSH (fenêtre du port console) et journal des commandes IOS.

/* ---------- Dictionnaire de commandes pour l'auto-complétion ---------- */

const PORT_CMDS = ['interface ', 'show interfaces ', 'show running-config interface ', 'show port-security interface ', 'show mac address-table interface ', 'clear counters '];
const VLAN_CMDS = ['vlan ', 'no vlan ', 'show vlan id ', 'switchport access vlan ', 'switchport trunk native vlan '];

const EXEC = [
  ['show running-config', 'Configuration courante'],
  ['show startup-config', 'Configuration sauvegardée'],
  ['show running-config interface ', 'Configuration d\'un port'],
  ['show version', 'Version et durée de fonctionnement'],
  ['show vlan brief', 'VLAN et ports'],
  ['show vlan id ', 'Détail d\'un VLAN'],
  ['show interfaces status', 'État des ports'],
  ['show interfaces ', 'Détail d\'un port'],
  ['show interfaces trunk', 'Ports en trunk'],
  ['show interfaces description', 'Descriptions des ports'],
  ['show ip interface brief', 'Interfaces IP'],
  ['show mac address-table', 'Table MAC'],
  ['show mac address-table dynamic', 'Adresses MAC apprises'],
  ['show mac address-table interface ', 'MAC d\'un port'],
  ['show spanning-tree', 'Spanning-tree'],
  ['show spanning-tree summary', 'Résumé spanning-tree'],
  ['show cdp neighbors', 'Voisins CDP'],
  ['show cdp neighbors detail', 'Voisins CDP détaillés'],
  ['show lldp neighbors', 'Voisins LLDP'],
  ['show port-security', 'Port-security'],
  ['show port-security interface ', 'Port-security d\'un port'],
  ['show etherchannel summary', 'EtherChannel'],
  ['show power inline', 'Consommation PoE'],
  ['show errdisable recovery', 'Récupération err-disable'],
  ['show clock', 'Heure du switch'],
  ['show logging', 'Journal du switch'],
  ['show inventory', 'Inventaire matériel'],
  ['show environment all', 'Alimentation et ventilation'],
  ['show ip route', 'Table de routage'],
  ['show ip ssh', 'État de SSH'],
  ['show arp', 'Table ARP'],
  ['show users', 'Sessions ouvertes'],
  ['show vtp status', 'État VTP'],
  ['show history', 'Historique des commandes'],
  ['terminal length 0', 'Désactive la pagination'],
  ['ping ', 'Test ICMP'],
  ['traceroute ', 'Trace de route'],
  ['configure terminal', 'Mode configuration'],
  ['clear counters ', 'Remet les compteurs à zéro'],
  ['clear mac address-table dynamic', 'Vide la table MAC dynamique'],
  ['write memory', 'Enregistre la configuration'],
  ['copy running-config startup-config', 'Enregistre la configuration'],
];

const CONFIG = [
  ['interface ', 'Entrer dans un port'],
  ['interface range ', 'Plusieurs ports (ex. Fa0/1 - 12)'],
  ['vlan ', 'Créer ou éditer un VLAN'],
  ['no vlan ', 'Supprimer un VLAN'],
  ['hostname ', 'Nom du switch'],
  ['spanning-tree mode rapid-pvst', 'Rapid PVST+'],
  ['spanning-tree portfast default', 'PortFast par défaut'],
  ['ip default-gateway ', 'Passerelle par défaut'],
  ['ip domain-name ', 'Nom de domaine'],
  ['no ip domain-lookup', 'Désactive la résolution DNS'],
  ['logging host ', 'Serveur syslog'],
  ['ntp server ', 'Serveur NTP'],
  ['banner motd ', 'Bannière d\'accueil'],
  ['errdisable recovery cause all', 'Récupération err-disable'],
  ['service timestamps log datetime msec', 'Horodatage des logs'],
  ['exit', 'Remonter d\'un niveau'],
  ['end', 'Retour au mode privilégié'],
];

const IFACE = [
  ['description ', 'Description du port'],
  ['switchport mode access', 'Port d\'accès'],
  ['switchport mode trunk', 'Port trunk'],
  ['switchport access vlan ', 'VLAN d\'accès'],
  ['switchport trunk native vlan ', 'VLAN natif'],
  ['switchport trunk allowed vlan ', 'VLAN autorisés (ex. 10,20,30-40)'],
  ['switchport port-security', 'Active port-security'],
  ['switchport port-security maximum ', 'Nombre de MAC maximum'],
  ['switchport port-security violation shutdown', 'Violation : shutdown'],
  ['switchport port-security violation restrict', 'Violation : restrict'],
  ['switchport port-security violation protect', 'Violation : protect'],
  ['switchport port-security mac-address sticky', 'MAC sticky'],
  ['spanning-tree portfast', 'PortFast'],
  ['spanning-tree bpduguard enable', 'BPDU guard'],
  ['shutdown', 'Désactive le port'],
  ['no shutdown', 'Active le port'],
  ['speed auto', 'Vitesse automatique'],
  ['speed 10', 'Vitesse 10 Mb/s'],
  ['speed 100', 'Vitesse 100 Mb/s'],
  ['speed 1000', 'Vitesse 1 Gb/s'],
  ['duplex auto', 'Duplex automatique'],
  ['duplex half', 'Half duplex'],
  ['duplex full', 'Full duplex'],
  ['power inline auto', 'PoE automatique'],
  ['power inline never', 'PoE coupé'],
  ['storm-control broadcast level ', 'Seuil de broadcast'],
  ['exit', 'Remonter d\'un niveau'],
  ['end', 'Retour au mode privilégié'],
];

const VLANMODE = [
  ['name ', 'Nom du VLAN'],
  ['state active', 'VLAN actif'],
  ['state suspend', 'VLAN suspendu'],
  ['exit', 'Remonter d\'un niveau'],
  ['end', 'Retour au mode privilégié'],
];

const OTHER = [['exit', 'Remonter d\'un niveau'], ['end', 'Retour au mode privilégié']];

function dictionaryFor(prompt) {
  const m = /\(([^)]*)\)#$/.exec(prompt.trim());
  if (!m) return EXEC;
  if (m[1] === 'config') return CONFIG;
  if (m[1].startsWith('config-if')) return IFACE;
  if (m[1].startsWith('config-vlan')) return VLANMODE;
  return OTHER;
}

const tokens = (s) => s.replace(/^\s+/, '').split(/\s+/);

// Chaque mot saisi doit être le début du mot correspondant (« sh ip int br »).
function matches(candidate, typed) {
  const tt = tokens(typed).map((t) => t.toLowerCase());
  const ct = candidate.trim().split(/\s+/).map((t) => t.toLowerCase());
  return ct.length >= tt.length && tt.every((t, i) => ct[i].startsWith(t));
}

function lcp(list) {
  let p = list[0] ?? '';
  for (const s of list) {
    while (!s.toLowerCase().startsWith(p.toLowerCase())) p = p.slice(0, -1);
  }
  return p;
}

const FULL_KEY = 'cisco-admin.console.full';

export function createConsoleUi({ S, h, api }) {
  function consoleTab({ onState, autoOpen = false } = {}) {
    const url = `/api/console/${encodeURIComponent(S.id)}`;
    const out = h('pre', { class: 'term-out' });
    const promptEl = h('span', { class: 'term-prompt' }, '');
    const input = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', disabled: true, placeholder: 'Saisissez une commande IOS' });
    const status = h('span', { class: 'term-status' }, 'fermée');
    const toggle = h('button', { type: 'button', class: 'primary' }, 'Ouvrir la session');
    const clear = h('button', { type: 'button' }, 'Effacer');
    const full = h('button', { type: 'button', title: 'Afficher la console en plein écran' }, 'Plein écran');
    const acList = h('ul', { class: 'ac hidden' });
    const form = h('form', { class: 'term-in' }, acList, promptEl, input);

    const history = [];
    let cursor = 0;
    let open = false;
    let busy = false;
    let disposed = false;

    /* ----- Auto-complétion ----- */

    let all = [];
    let list = [];
    let active = -1;
    let cycling = false;

    function suggest(typed) {
      if (!typed.trim()) return [];
      const ports = (S.overview?.ports ?? []).map((p) => p.port);
      const vlans = (S.overview?.vlans ?? []).filter((v) => v.id < 1002 || v.id > 1005);
      const prompt = promptEl.textContent;

      let dict = dictionaryFor(prompt);
      if (/^do\s/i.test(typed.trimStart()) && dict !== EXEC) {
        dict = EXEC.map(([c, d]) => [`do ${c}`, d]);
      }

      const pool = [];
      for (const [cmd, desc] of dict) {
        pool.push([cmd, desc]);
        const bare = cmd.replace(/^do /, '');
        if (PORT_CMDS.includes(bare)) ports.forEach((p) => pool.push([cmd + p, desc]));
        else if (VLAN_CMDS.includes(bare)) vlans.forEach((v) => pool.push([cmd + v.id, v.name]));
      }

      const seen = new Set();
      const result = [];
      const add = (cmd, desc) => {
        const key = cmd.trim().toLowerCase();
        if (seen.has(key) || key === typed.trim().toLowerCase() || !matches(cmd, typed)) return;
        seen.add(key);
        result.push([cmd, desc]);
      };
      [...history].reverse().forEach((c) => add(c, 'historique'));
      pool.forEach(([c, d]) => add(c, d));
      return result;
    }

    function renderList() {
      acList.replaceChildren(...list.map(([cmd, desc], i) => {
        const li = h('li', { class: i === active ? 'on' : null },
          h('span', { class: 'ac-cmd' }, cmd), h('span', { class: 'ac-desc' }, desc));
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          input.value = cmd;
          refresh();
          input.focus();
        });
        return li;
      }));
      acList.classList.toggle('hidden', !list.length);
      acList.querySelector('li.on')?.scrollIntoView({ block: 'nearest' });
    }

    function refresh() {
      all = suggest(input.value);
      list = all.slice(0, 12);
      active = -1;
      cycling = false;
      renderList();
    }

    function closeList() {
      all = [];
      list = [];
      active = -1;
      cycling = false;
      renderList();
    }

    /* ----- Console ----- */

    const write = (text, cls) => {
      out.append(h('span', { class: cls }, `${text}\n`));
      out.scrollTop = out.scrollHeight;
    };

    const setOpen = (value, prompt = '') => {
      open = value;
      input.disabled = !value;
      promptEl.textContent = value ? prompt : '';
      status.textContent = value ? 'connectée' : 'fermée';
      status.className = `term-status${value ? ' on' : ''}`;
      toggle.textContent = value ? 'Fermer la session' : 'Ouvrir la session';
      toggle.className = value ? '' : 'primary';
      if (!value) closeList();
      onState?.(value);
      if (value) input.focus();
    };

    async function openRemote() {
      toggle.disabled = true;
      write(`Connexion à ${S.sw.host}…`, 'term-info');
      try {
        const { data } = await api(`${url}/open`, { method: 'POST' });
        if (disposed) {
          await api(`${url}/close`, { method: 'POST' }).catch(() => {});
          return;
        }
        setOpen(true, data.prompt);
        write('Session ouverte. Fermeture automatique après 5 min d’inactivité.', 'term-info');
      } catch (e) {
        write(e.message, 'term-err');
      } finally {
        toggle.disabled = false;
      }
    }

    async function closeRemote(silent) {
      if (!open) return;
      setOpen(false);
      try { await api(`${url}/close`, { method: 'POST' }); } catch { /* déjà fermée */ }
      if (!silent) write('Session fermée.', 'term-info');
    }

    function setFull(on) {
      const dlg = el.closest('dialog');
      if (!dlg) return;
      dlg.classList.toggle('full', on);
      full.textContent = on ? 'Réduire' : 'Plein écran';
      try { localStorage.setItem(FULL_KEY, on ? '1' : '0'); } catch { /* stockage indisponible */ }
      out.scrollTop = out.scrollHeight;
      if (open) input.focus();
    }

    toggle.addEventListener('click', () => (open ? closeRemote(false) : openRemote()));
    clear.addEventListener('click', () => out.replaceChildren());
    full.addEventListener('click', () => setFull(!el.closest('dialog')?.classList.contains('full')));

    const accept = (cmd) => {
      input.value = cmd;
      refresh();
    };

    input.addEventListener('input', refresh);
    input.addEventListener('blur', () => setTimeout(closeList, 120));

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        if (!list.length) return;
        if (cycling) {
          active = (active + (e.shiftKey ? -1 : 1) + list.length) % list.length;
          input.value = list[active][0];
          renderList();
        } else if (active >= 0) {
          accept(list[active][0]);
        } else if (all.length === 1) {
          accept(all[0][0]);
        } else {
          const prefix = lcp(all.map(([c]) => c));
          if (prefix.length > input.value.trimStart().length) {
            accept(prefix);
          } else {
            cycling = true;
            active = e.shiftKey ? list.length - 1 : 0;
            input.value = list[active][0];
            renderList();
          }
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (list.length) {
          cycling = false;
          active = Math.min(list.length - 1, active + 1);
          renderList();
        } else if (history.length) {
          cursor = Math.min(history.length, cursor + 1);
          input.value = history[cursor] ?? '';
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.length && active >= 0) {
          active -= 1;
          renderList();
        } else if (history.length) {
          cursor = Math.max(0, cursor - 1);
          input.value = history[cursor];
          closeList();
        }
      } else if (e.key === 'Enter' && active >= 0 && !cycling) {
        e.preventDefault();
        accept(list[active][0]);
      } else if (e.key === 'Escape' && list.length) {
        e.preventDefault();
        e.stopPropagation();
        closeList();
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const command = input.value.trim();
      if (!command || !open || busy) return;

      history.push(command);
      cursor = history.length;
      input.value = '';
      closeList();
      busy = true;
      input.disabled = true;
      write(`${promptEl.textContent} ${command}`, 'term-cmd');

      try {
        const { data } = await api(`${url}/exec`, { method: 'POST', body: { command } });
        if (data.output) write(data.output, data.error ? 'term-err' : null);
        promptEl.textContent = data.prompt;
      } catch (err) {
        write(err.message, 'term-err');
        if (err.status === 409 || err.status === 504) setOpen(false);
      } finally {
        busy = false;
        if (open) {
          input.disabled = false;
          input.focus();
        }
      }
    });

    const bar = h('div', { class: 'term-bar' },
      h('span', { class: 'term-host' }, `${S.sw.name} · ${S.sw.host}`),
      status,
      h('span', { class: 'spacer' }),
      clear,
      full,
      toggle);
    bar.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      setFull(!el.closest('dialog')?.classList.contains('full'));
    });

    const el = h('div', { class: 'console-view' },
      h('p', { class: 'muted note' }, 'Chaque commande est enregistrée dans l’onglet « Commandes IOS ». Bloquées : reload, erase, delete, copy (sauf running-config vers startup-config), comptes locaux, mot de passe enable, SSH, lignes VTY et console. Le point d’interrogation n’est pas pris en charge : utilisez l’auto-complétion.'),
      h('div', { class: 'term' },
        bar,
        out,
        form,
        h('div', { class: 'term-hint' },
          h('kbd', {}, 'Tab'), ' compléter · ', h('kbd', {}, 'Maj+Tab'), ' précédente · ',
          h('kbd', {}, '↑'), h('kbd', {}, '↓'), ' suggestions et historique · ',
          h('kbd', {}, 'Échap'), ' fermer la liste · abréviations acceptées (sh ip int br)')));

    setTimeout(() => {
      let wantFull = false;
      try { wantFull = localStorage.getItem(FULL_KEY) === '1'; } catch { /* stockage indisponible */ }
      if (wantFull) setFull(true);
    }, 0);

    if (autoOpen) queueMicrotask(openRemote);
    return {
      el,
      dispose: () => {
        disposed = true;
        closeRemote(true);
      },
    };
  }

  /* ---------- Journal des commandes IOS ---------- */

  const fmt = (ts) => new Date(ts).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });

  function ioslogTab() {
    const state = { kind: 'write', q: '' };
    const tbody = h('tbody');
    const info = h('span', { class: 'muted' }, '');
    const search = h('input', { type: 'search', class: 'search', placeholder: 'Filtrer : commande ou utilisateur…' });

    const chips = [['write', 'Modifications'], ['', 'Tout (avec les lectures)']].map(([value, label]) => {
      const b = h('button', { type: 'button', class: 'chip' }, label);
      b.dataset.v = value;
      b.addEventListener('click', () => {
        state.kind = value;
        load();
      });
      return b;
    });

    const row = (e) => h('tr', {},
      h('td', { class: 'mono nowrap' }, fmt(e.ts)),
      h('td', {}, e.user ?? '—'),
      h('td', {}, h('span', { class: `src ${e.source}` }, e.source === 'console' ? 'console' : 'application')),
      h('td', {}, h('pre', { class: 'cmds' }, (e.commands ?? []).join('\n'))),
      h('td', {},
        h('span', { class: 'status' }, h('i', { class: `led ${e.ok ? 'ok' : 'bad'}` }), e.ok ? 'OK' : 'Échec'),
        e.error ? h('div', { class: 'muted small' }, e.error) : null,
        e.ms != null ? h('div', { class: 'muted small' }, `${e.ms} ms`) : null));

    async function load() {
      chips.forEach((c) => c.classList.toggle('on', c.dataset.v === state.kind));
      info.textContent = 'Chargement…';
      try {
        const qs = new URLSearchParams({ limit: '300', host: S.sw.host });
        if (state.kind) qs.set('kind', state.kind);
        if (state.q) qs.set('q', state.q);
        const { entries } = await api(`/api/journal/ios?${qs}`);
        tbody.replaceChildren(...entries.map(row));
        if (!entries.length) {
          tbody.append(h('tr', {}, h('td', { colspan: 5, class: 'empty' }, 'Aucune commande enregistrée.')));
        }
        info.textContent = `${entries.length} entrée(s) pour ${S.sw.host}`;
      } catch (err) {
        info.textContent = err.message;
      }
    }

    let timer;
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        state.q = search.value.trim();
        load();
      }, 300);
    });

    load();
    return h('div', { class: 'list-view' },
      h('div', { class: 'toolbar2' }, search, h('div', { class: 'chips' }, ...chips), info,
        h('button', { type: 'button', onclick: load }, 'Actualiser')),
      h('div', { class: 'tablewrap' }, h('table', { class: 'itable' },
        h('thead', {}, h('tr', {}, ...['Date', 'Utilisateur', 'Origine', 'Commandes IOS', 'Résultat'].map((t) => h('th', {}, t)))),
        tbody)));
  }

  return { consoleTab, ioslogTab };
}
