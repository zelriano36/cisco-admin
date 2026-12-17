import { api, getUser, setCsrf, initPage } from '/common.js';

const $ = (id) => document.getElementById(id);
const enc = encodeURIComponent;
const view = () => $('view');

let isAdmin = false;
const S = {
  id: null, sw: null, tab: 'overview', overview: null, config: null, badge: null,
  selected: [], anchor: null, order: [], btns: new Map(), panel: null, panelToken: 0,
};
const base = () => `/api/switches/${enc(S.id)}`;

// Ports de gestion : le serveur refuse de les configurer.
const MGMT = new Set(['fa0/1', 'fa0/2']);
const isMgmt = (p) => MGMT.has(String(p).toLowerCase());

/* ---------- Utilitaires DOM ---------- */

function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return n;
}
const opt = (value, label, selected) => h('option', { value, selected: Boolean(selected) }, label);
const field = (label, control) => h('label', { class: 'f' }, h('span', {}, label), control);
const sel = (name, options) => h('select', { name }, ...options);
const statusClass = (s) => ({ connected: 'ok', notconnect: 'idle', disabled: 'off', 'err-disabled': 'bad' })[s] ?? 'idle';

let toastTimer;
function toast(msg, kind = 'ok') {
  const t = $('toast');
  t.textContent = msg;
  t.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 7000);
}

async function run(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r ?? true;
  } catch (e) {
    toast(e.message || 'Erreur', 'err');
    return null;
  }
}

function afterWrite() {
  S.config = null;
  route();
}

/* ---------- Aide (F1) ---------- */

function helpDialog() {
  const dlg = $('dlg');
  const sec = (title, ...lines) => h('section', { class: 'help-sec' },
    h('h3', {}, title),
    ...lines.map((l) => h('p', {}, l)));
  const kbd = (t) => h('kbd', {}, t);

  dlg.replaceChildren(
    h('h2', {}, 'Aide : utiliser cisco-admin'),
    h('div', { class: 'help' },
      sec('1. Se repérer',
        'La page d’un switch le dessine comme le vrai boîtier : les ports impairs sont en haut, les ports pairs en bas.',
        'Vert = port connecté · Gris clair = libre · Gris foncé = désactivé · Rouge = en erreur. Survolez un port pour voir ses informations.'),
      sec('2. Choisir des ports',
        h('span', {}, kbd('Clic'), ' : sélectionne un seul port.'),
        h('span', {}, kbd('Ctrl'), ' + ', kbd('Clic'), ' (', kbd('Cmd'), ' sur Mac) : ajoute ou retire un port de la sélection.'),
        h('span', {}, kbd('Maj'), ' + ', kbd('Clic'), ' : sélectionne tous les ports entre le dernier clic et celui-ci.'),
        h('span', {}, kbd('Échap'), ' : vide la sélection.')),
      sec('3. Configurer',
        'Sous le switch, le panneau « Interface » affiche les réglages des ports choisis.',
        'Un seul port : les valeurs actuelles sont préremplies, modifiez ce que vous voulez puis cliquez sur « Appliquer ».',
        'Plusieurs ports : tous les champs sont sur « Inchangé ». Seuls les champs que vous modifiez sont appliqués, à tous les ports sélectionnés, un par un.'),
      sec('4. Enregistrer',
        'Les changements sont actifs tout de suite mais perdus au redémarrage du switch tant qu’ils ne sont pas enregistrés.',
        'Ouvrez l’onglet « Configuration », vérifiez les différences, puis cliquez sur « Enregistrer (write memory) ».'),
      sec('5. Limites',
        'Les ports Fa0/1 et Fa0/2 sont réservés à la gestion : ils sont hachurés et ne sont pas modifiables.',
        'Un compte « lecteur » peut tout consulter mais ne peut rien modifier.'),
      sec('6. Raccourcis',
        h('span', {}, kbd('F1'), ' : ouvre ou ferme cette aide.'),
        h('span', {}, kbd('Échap'), ' : ferme l’aide ou vide la sélection de ports.'))),
    h('div', { class: 'row end' }, h('button', { class: 'primary', onclick: () => dlg.close() }, 'Fermer')),
  );
  dlg.showModal();
}

function setupKeys() {
  document.addEventListener('keydown', (e) => {
    const dlg = $('dlg');
    if (e.key === 'F1') {
      e.preventDefault();
      if (dlg.open) dlg.close();
      else helpDialog();
      return;
    }
    if (e.key === 'Escape' && !dlg.open && S.id && S.selected.length) {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return;
      S.selected = [];
      S.anchor = null;
      refreshSelection();
    }
  });
}

/* ---------- Accueil : liste et gestion des switchs ---------- */

async function homeView() {
  const grid = h('div', { class: 'grid' });
  let editing = null;

  const input = (name, placeholder, extra = {}) => h('input', { name, placeholder, ...extra });
  const form = h('form', { class: 'row card' },
    input('id', 'ID (ex. SW2)', { maxlength: 16, required: true }),
    input('name', 'Nom', { maxlength: 50, required: true }),
    input('host', 'Adresse IP ou nom', { required: true }),
    input('port', 'Port', { type: 'number', value: 22, min: 1, max: 65535 }),
    input('username', 'Utilisateur SSH', { autocomplete: 'off', required: true }),
    input('password', 'Mot de passe SSH', { type: 'password', autocomplete: 'new-password', required: true }),
    input('fingerprint', 'SHA256:… (facultatif)', { size: 48 }),
    h('button', { class: 'primary', id: 'swSubmit' }, 'Ajouter'),
    h('button', { type: 'button', class: 'hidden', id: 'swCancel' }, 'Annuler'),
  );
  const f = form.elements;

  function reset() {
    editing = null;
    form.reset();
    f.id.disabled = false;
    f.password.required = true;
    f.password.placeholder = 'Mot de passe SSH';
    $('swSubmit').textContent = 'Ajouter';
    $('swCancel').classList.add('hidden');
  }

  function startEdit(sw) {
    editing = sw.id;
    f.id.value = sw.id;
    f.id.disabled = true;
    f.name.value = sw.name;
    f.host.value = sw.host;
    f.port.value = sw.port;
    f.username.value = sw.username ?? '';
    f.password.value = '';
    f.password.required = false;
    f.password.placeholder = 'Vide = conserver l’actuel';
    f.fingerprint.value = sw.fingerprint ?? '';
    $('swSubmit').textContent = 'Enregistrer';
    $('swCancel').classList.remove('hidden');
    form.scrollIntoView({ behavior: 'smooth' });
  }

  const card = (sw) =>
    h('div', { class: 'card' },
      h('h3', {}, sw.name),
      h('p', { class: 'muted' }, `${sw.id} · ${sw.username ?? 'identifiants .env'}@${sw.host}:${sw.port}`),
      h('a', { class: 'btn', href: `#/s/${enc(sw.id)}` }, 'Ouvrir'),
      isAdmin ? h('div', { class: 'row' },
        h('button', {
          onclick: async () => {
            const r = await run(() => api(`/api/switches/${enc(sw.id)}/probe`, { method: 'POST' }));
            if (r && r !== true) toast(`${sw.id} joignable : ${r.data?.clock ?? 'OK'}`);
          },
        }, 'Tester'),
        h('button', { onclick: () => startEdit(sw) }, 'Modifier'),
        h('button', {
          class: 'danger',
          onclick: async () => {
            if (!confirm(`Retirer ${sw.id} (${sw.name}) de la liste ?`)) return;
            if (await run(() => api(`/api/switches/${enc(sw.id)}`, { method: 'DELETE' }), `${sw.id} retiré`)) reload();
          },
        }, 'Supprimer'),
      ) : null,
    );

  async function reload() {
    const { data } = await api('/api/switches');
    grid.replaceChildren(...data.map(card));
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      name: f.name.value.trim(),
      host: f.host.value.trim(),
      port: Number(f.port.value || 22),
      fingerprint: f.fingerprint.value.trim(),
      username: f.username.value.trim(),
    };
    if (f.password.value) body.password = f.password.value;
    const ok = await run(
      () => (editing
        ? api(`/api/switches/${enc(editing)}`, { method: 'PATCH', body })
        : api('/api/switches', { method: 'POST', body: { id: f.id.value.trim(), ...body } })),
      editing ? 'Switch mis à jour' : 'Switch ajouté',
    );
    if (ok) {
      reset();
      await reload();
    }
  });
  $('swCancel')?.addEventListener('click', reset);

  view().replaceChildren(
    h('div', { class: 'sw-head' },
      h('h1', {}, 'Switchs'),
      h('span', { class: 'spacer' }),
      h('button', { onclick: helpDialog }, 'Aide (F1)'),
    ),
    grid,
    isAdmin ? h('h2', {}, 'Ajouter ou modifier un switch') : null,
    isAdmin ? form : null,
    isAdmin ? h('p', { class: 'muted' }, 'Empreinte facultative (vide = clé du switch non vérifiée). Pour l’obtenir : ssh-keyscan -t rsa ADRESSE | ssh-keygen -lf -') : null,
  );
  $('swCancel')?.addEventListener('click', reset);
  await reload();
}

/* ---------- Page d'un switch ---------- */

async function loadConfig() {
  S.config = null;
  setBadge();
  try {
    S.config = (await api(`${base()}/config`)).data;
  } catch (e) {
    S.config = { error: e.message };
  }
  setBadge();
}

function setBadge() {
  const b = S.badge;
  if (!b) return;
  const c = S.config;
  b.className = `badge ${!c ? 'idle' : c.error ? 'bad' : c.dirty ? 'warn' : 'ok'}`;
  b.textContent = !c
    ? 'Configuration : vérification…'
    : c.error
      ? 'Configuration : état inconnu'
      : c.dirty
        ? `Non sauvegardée (${c.changes.length} ligne(s))`
        : 'Configuration sauvegardée';
}

async function saveConfig() {
  if (!confirm('Enregistrer la configuration courante dans la startup-config (write memory) ?')) return;
  const ok = await run(() => api(`${base()}/config/save`, { method: 'POST' }), 'Configuration enregistrée');
  if (ok) afterWrite();
}

async function switchView(id, tab) {
  if (S.id !== id.toUpperCase()) {
    const { data } = await api('/api/switches');
    S.sw = data.find((s) => s.id === id.toUpperCase());
    if (!S.sw) {
      view().replaceChildren(h('p', { class: 'err' }, 'Switch introuvable'), h('a', { href: '#/' }, '← Switchs'));
      return;
    }
    S.id = S.sw.id;
    S.config = null;
    S.selected = [];
    S.anchor = null;
  }
  S.tab = tab;
  S.overview = (await api(`${base()}/overview`)).data;
  S.badge = h('span', { class: 'badge idle' }, '');

  const tabs = [['overview', 'Switch'], ['ports', 'Liste des ports'], ['vlans', 'VLAN'], ['config', 'Configuration']];
  const body =
    tab === 'ports' ? portsTab(S.overview)
    : tab === 'vlans' ? vlansTab(S.overview)
    : tab === 'config' ? await configTab()
    : overviewTab(S.overview);

  view().replaceChildren(
    h('div', { class: 'sw-head' },
      h('a', { href: '#/' }, '← Switchs'),
      h('h1', {}, S.sw.name),
      h('span', { class: 'muted' }, `${S.sw.id} · ${S.sw.host}`),
      S.badge,
      h('span', { class: 'spacer' }),
      h('button', { onclick: () => afterWrite() }, 'Actualiser'),
      h('button', { onclick: helpDialog }, 'Aide (F1)'),
    ),
    h('nav', { class: 'tabs' },
      ...tabs.map(([k, label]) => h('a', { href: `#/s/${enc(S.id)}/${k}`, class: k === tab ? 'tab on' : 'tab' }, label))),
    body,
  );

  if (tab !== 'config' && !S.config) loadConfig();
  else setBadge();
}

/* ---------- Onglet : le switch (face avant + interface) ---------- */

const GROUP_NAMES = { Fa: 'FastEthernet', Gi: 'GigabitEthernet', Te: 'TenGigabitEthernet', Fo: 'FortyGigabitEthernet', Twe: 'TwentyFiveGigE' };
const portNums = (name) => (/\d+(?:\/\d+)+$/.exec(name)?.[0] ?? '0').split('/').map(Number);
const cmpPorts = (a, b) => {
  const x = portNums(a.port);
  const y = portNums(b.port);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

function faceplate(o) {
  const groups = new Map();
  for (const p of o.ports) {
    const prefix = /^[A-Za-z]+/.exec(p.port)?.[0] ?? '?';
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push(p);
  }

  S.btns = new Map();
  S.order = [];

  const groupEls = [...groups].map(([prefix, ports]) => {
    ports.sort(cmpPorts);
    ports.forEach((p) => S.order.push(p.port));
    const grid = h('div', { class: `fgrid ${ports.length > 4 ? 'r2' : 'r1'}` },
      ...ports.map((p) => {
        const b = h('button', {
          type: 'button',
          class: `pt ${statusClass(p.status)}${isMgmt(p.port) ? ' lock' : ''}`,
          title: `${p.port} · ${p.status} · VLAN ${p.vlan}${p.name ? ` · ${p.name}` : ''}${isMgmt(p.port) ? ' · port de gestion' : ''}`,
          onclick: (e) => onPortClick(e, p.port),
        }, p.port.replace(/^[A-Za-z]+/, ''));
        S.btns.set(p.port, b);
        return b;
      }));
    return h('div', { class: 'fgroup' }, h('small', {}, GROUP_NAMES[prefix] ?? prefix), grid);
  });

  return h('div', { class: 'faceplate' },
    h('div', { class: 'fhead' }, h('span', {}, S.sw.name), h('span', {}, `${S.sw.id} · ${S.sw.host}`)),
    ...groupEls,
    h('div', { class: 'legend' },
      h('span', {}, h('i', { class: 'dot ok' }), 'Connecté'),
      h('span', {}, h('i', { class: 'dot idle' }), 'Libre'),
      h('span', {}, h('i', { class: 'dot off' }), 'Désactivé'),
      h('span', {}, h('i', { class: 'dot bad' }), 'Erreur'),
      h('span', { class: 'tip' }, 'Ctrl + clic : plusieurs ports · Maj + clic : une plage · F1 : aide')),
  );
}

function onPortClick(e, name) {
  if (e.ctrlKey || e.metaKey) {
    S.selected = S.selected.includes(name) ? S.selected.filter((x) => x !== name) : [...S.selected, name];
    S.anchor = name;
  } else if (e.shiftKey && S.anchor && S.order.includes(S.anchor)) {
    const a = S.order.indexOf(S.anchor);
    const b = S.order.indexOf(name);
    S.selected = S.order.slice(Math.min(a, b), Math.max(a, b) + 1);
  } else {
    S.selected = [name];
    S.anchor = name;
  }
  refreshSelection();
}

function refreshSelection() {
  for (const [name, btn] of S.btns) btn.classList.toggle('sel', S.selected.includes(name));
  renderPanel();
}

function overviewTab(o) {
  const count = (fn) => o.ports.filter(fn).length;
  const tiles = [
    ['Ports', o.ports.length],
    ['Connectés', count((p) => p.status === 'connected')],
    ['Libres', count((p) => p.status === 'notconnect')],
    ['Désactivés', count((p) => p.status === 'disabled')],
    ['En erreur', count((p) => p.status === 'err-disabled')],
    ['VLAN', o.vlans.length],
  ];
  const face = faceplate(o);
  S.panel = h('section', { class: 'card panel' });
  const wrap = h('div', {},
    face,
    S.panel,
    h('div', { class: 'tiles' }, ...tiles.map(([label, n]) => h('div', { class: 'tile' }, h('b', {}, String(n)), label))),
  );
  S.selected = S.selected.filter((p) => S.btns.has(p));
  refreshSelection();
  return wrap;
}

/* ---------- Panneau « Interface » ---------- */

async function renderPanel() {
  const panel = S.panel;
  if (!panel) return;
  const ports = [...S.selected].sort((a, b) => S.order.indexOf(a) - S.order.indexOf(b));
  const token = ++S.panelToken;

  if (!ports.length) {
    panel.replaceChildren(
      h('h2', {}, 'Interface'),
      h('p', { class: 'muted' }, 'Cliquez sur un port du switch pour afficher ses réglages. Ctrl + clic pour en sélectionner plusieurs, Maj + clic pour une plage. F1 ouvre l’aide.'));
    return;
  }

  if (ports.length > 1) {
    panel.replaceChildren(portForm(ports, null));
    return;
  }

  panel.replaceChildren(h('h2', {}, `Interface ${ports[0]}`), h('p', { class: 'muted' }, 'Chargement…'));
  let d;
  try {
    d = (await api(`${base()}/port?port=${enc(ports[0])}`)).data;
  } catch (e) {
    if (token === S.panelToken) panel.replaceChildren(h('h2', {}, `Interface ${ports[0]}`), h('p', { class: 'err' }, e.message));
    return;
  }
  if (token !== S.panelToken) return;
  panel.replaceChildren(portForm(ports, d));
}

function portForm(ports, d) {
  const multi = !d;
  const s = d?.settings;
  const ps0 = {
    enabled: Boolean(s?.portSecurity?.enabled),
    maximum: s?.portSecurity?.maximum ?? 1,
    violation: s?.portSecurity?.violation ?? 'shutdown',
    sticky: Boolean(s?.portSecurity?.sticky),
  };
  const vlans = S.overview.vlans.filter((v) => v.id < 1002 || v.id > 1005);
  const on = (cond) => !multi && cond;
  const yn = (name, cur) => sel(name, [opt('', 'Inchangé', multi), opt('on', 'Activé', on(cur)), opt('off', 'Désactivé', on(!cur))]);

  const I = {
    description: h('input', { name: 'description', maxlength: 80, value: multi ? null : s.description, placeholder: multi ? 'Inchangé' : null }),
    mode: sel('mode', [
      opt('', multi ? 'Inchangé' : 'Dynamique (inchangé)', multi || s.mode === 'dynamic'),
      opt('access', 'Access', on(s?.mode === 'access')),
      opt('trunk', 'Trunk', on(s?.mode === 'trunk')),
    ]),
    accessVlan: sel('accessVlan', [opt('', 'Inchangé', multi),
      ...vlans.map((v) => opt(v.id, `${v.id} — ${v.name}`, on(v.id === s?.accessVlan)))]),
    trunkNative: h('input', { name: 'trunkNative', type: 'number', min: 1, max: 4094, value: multi ? null : s.trunkNative, placeholder: multi ? 'Inchangé' : null }),
    trunkAllowed: h('input', { name: 'trunkAllowed', value: multi ? null : s.trunkAllowed, placeholder: multi ? 'Inchangé (ex. 10,20,30-40)' : 'all ou 10,20,30-40' }),
    speed: sel('speed', [opt('', 'Inchangé', multi), ...['auto', '10', '100', '1000'].map((v) => opt(v, v, on(v === s?.speed)))]),
    duplex: sel('duplex', [opt('', 'Inchangé', multi), ...['auto', 'half', 'full'].map((v) => opt(v, v, on(v === s?.duplex)))]),
    poe: sel('poe', [opt('', 'Inchangé', multi || !s.poe), opt('auto', 'auto', on(s?.poe === 'auto')), opt('never', 'never', on(s?.poe === 'never'))]),
    portfast: yn('portfast', s?.portfast),
    bpduguard: yn('bpduguard', s?.bpduguard),
    psState: sel('psState', [opt('', 'Inchangé', multi), opt('on', 'Activée', on(ps0.enabled)), opt('off', 'Désactivée', on(!ps0.enabled))]),
    psMax: h('input', { name: 'psMax', type: 'number', min: 1, max: 128, value: multi ? null : ps0.maximum, placeholder: multi ? '1' : null }),
    psViolation: sel('psViolation', [opt('', 'Inchangé', multi),
      ...['shutdown', 'restrict', 'protect'].map((v) => opt(v, v, on(v === ps0.violation)))]),
    psSticky: sel('psSticky', [opt('', 'Inchangé', multi), opt('on', 'Oui', on(ps0.sticky)), opt('off', 'Non', on(!ps0.sticky))]),
  };

  const targets = ports.filter((p) => !isMgmt(p));
  const blocked = ports.filter(isMgmt);

  function collect() {
    const v = (k) => I[k].value;
    const want = {
      description: v('description').trim(),
      mode: v('mode') || undefined,
      accessVlan: v('accessVlan') ? Number(v('accessVlan')) : undefined,
      trunkNative: v('trunkNative') !== '' ? Number(v('trunkNative')) : undefined,
      trunkAllowed: v('trunkAllowed').trim().toLowerCase() || undefined,
      speed: v('speed') || undefined,
      duplex: v('duplex') || undefined,
      poe: v('poe') || undefined,
      portfast: v('portfast') ? v('portfast') === 'on' : undefined,
      bpduguard: v('bpduguard') ? v('bpduguard') === 'on' : undefined,
    };
    const ch = {};

    if (multi) {
      if (want.description) ch.description = want.description;
      for (const k of ['mode', 'accessVlan', 'trunkNative', 'trunkAllowed', 'speed', 'duplex', 'poe', 'portfast', 'bpduguard']) {
        if (want[k] !== undefined) ch[k] = want[k];
      }
      if (v('psState') === 'on') {
        ch.portSecurity = {
          enabled: true,
          maximum: Number(v('psMax') || 1),
          violation: v('psViolation') || 'shutdown',
          sticky: v('psSticky') === 'on',
        };
      } else if (v('psState') === 'off') {
        ch.portSecurity = { enabled: false };
      }
      return ch;
    }

    if (want.description !== s.description) ch.description = want.description;
    if (want.mode && want.mode !== s.mode) ch.mode = want.mode;
    for (const k of ['accessVlan', 'trunkNative', 'trunkAllowed', 'speed', 'duplex', 'portfast', 'bpduguard']) {
      if (want[k] !== undefined && want[k] !== s[k]) ch[k] = want[k];
    }
    if (want.poe && want.poe !== s.poe) ch.poe = want.poe;
    const cur = {
      enabled: v('psState') === 'on',
      maximum: Number(v('psMax') || 1),
      violation: v('psViolation') || ps0.violation,
      sticky: v('psSticky') === 'on',
    };
    if ((cur.enabled || ps0.enabled) && JSON.stringify(cur) !== JSON.stringify(ps0)) {
      ch.portSecurity = cur.enabled ? cur : { enabled: false };
    }
    return ch;
  }

  async function submit(e) {
    e.preventDefault();
    if (!targets.length) {
      toast('Ces ports sont réservés à la gestion et ne sont pas modifiables', 'err');
      return;
    }
    const ch = collect();
    if (!Object.keys(ch).length) {
      toast('Aucun changement', 'err');
      return;
    }
    if (targets.length > 1 && !confirm(`Appliquer ces réglages à ${targets.length} ports ?\n${targets.join(', ')}`)) return;

    const done = [];
    const failed = [];
    for (const port of targets) {
      toast(`Configuration de ${port}… (${done.length + failed.length + 1}/${targets.length})`);
      try {
        await api(`${base()}/port`, { method: 'PUT', body: { port, settings: ch } });
        done.push(port);
      } catch (err) {
        failed.push(`${port} (${err.message})`);
      }
    }
    if (failed.length) toast(`${done.length}/${targets.length} port(s) configuré(s). Échec : ${failed.join(' ; ')}`, 'err');
    else toast(targets.length === 1 ? `${targets[0]} configuré et vérifié` : `${done.length} ports configurés et vérifiés`);
    afterWrite();
  }

  const title = multi ? `Interfaces : ${ports.length} ports sélectionnés` : `Interface ${ports[0]}`;
  const info = multi
    ? h('p', { class: 'muted' }, `${ports.join(', ')}. Seuls les champs que vous modifiez seront appliqués à chaque port.`)
    : h('dl', { class: 'kv' },
      h('dt', {}, 'État'), h('dd', {}, `${d.adminStatus ?? '—'} / ${d.protocol ?? '—'}`),
      h('dt', {}, 'Vitesse / duplex'), h('dd', {}, `${d.speed ?? '—'} / ${d.duplex ?? '—'}`),
      h('dt', {}, 'MAC · MTU'), h('dd', {}, `${d.mac ?? '—'} · ${d.mtu ?? '—'}`),
      h('dt', {}, 'Mode switchport'), h('dd', {}, `${d.switchport?.administrativeMode ?? '—'} → ${d.switchport?.operationalMode ?? '—'}`),
      h('dt', {}, 'Paquets in / out'), h('dd', {}, `${d.counters?.inPackets ?? '—'} / ${d.counters?.outPackets ?? '—'}`),
      h('dt', {}, 'Erreurs in · CRC · out'), h('dd', {}, `${d.counters?.inErrors ?? '—'} · ${d.counters?.crc ?? '—'} · ${d.counters?.outErrors ?? '—'}`));

  const fields = [
    field('Description', I.description),
    h('div', { class: 'cols' }, field('Mode', I.mode), field('VLAN d’accès', I.accessVlan)),
    h('div', { class: 'cols' }, field('VLAN natif (trunk)', I.trunkNative), field('VLAN autorisés (trunk)', I.trunkAllowed)),
    h('div', { class: 'cols' }, field('Vitesse', I.speed), field('Duplex', I.duplex), field('PoE', I.poe)),
    h('div', { class: 'cols' }, field('PortFast', I.portfast), field('BPDU guard', I.bpduguard)),
    h('fieldset', { class: 'sub' },
      h('legend', {}, 'Port-security'),
      h('div', { class: 'cols' }, field('État', I.psState), field('Adresses MAC max', I.psMax)),
      h('div', { class: 'cols' }, field('Violation', I.psViolation), field('MAC sticky', I.psSticky))),
  ];

  const canEdit = isAdmin && targets.length > 0;
  const notes = [
    blocked.length ? h('p', { class: 'warn-note' }, `Port(s) de gestion non modifiable(s) : ${blocked.join(', ')}${targets.length ? ' (ignorés)' : ''}.`) : null,
    !isAdmin ? h('p', { class: 'muted' }, 'Lecture seule : seul un administrateur peut modifier les ports.') : null,
  ];

  const form = h('form', { class: 'pform', onsubmit: submit },
    h('fieldset', { disabled: !canEdit }, ...fields),
    h('div', { class: 'row end' },
      h('button', { type: 'button', onclick: () => { S.selected = []; S.anchor = null; refreshSelection(); } }, 'Désélectionner'),
      canEdit ? h('button', { class: 'primary' }, multi ? `Appliquer à ${targets.length} ports` : 'Appliquer') : null),
  );

  return h('div', {},
    h('h2', {}, title),
    info,
    ...notes,
    form,
    multi ? null : h('details', {}, h('summary', {}, 'Configuration du port'), h('pre', { class: 'cfg' }, (d.config ?? []).join('\n'))),
  );
}

/* ---------- Onglet : ports (liste) ---------- */

function portsTab(o) {
  const q = h('input', { type: 'search', placeholder: 'Filtrer (port, nom, VLAN)…' });
  const st = h('select', {}, opt('', 'Tous les états'),
    ...['connected', 'notconnect', 'disabled', 'err-disabled'].map((s) => opt(s, s)));
  const tbody = h('tbody');
  const userVlans = o.vlans.filter((v) => v.id < 1002 || v.id > 1005);

  const openPort = (port) => {
    S.selected = [port];
    S.anchor = port;
    location.hash = `#/s/${enc(S.id)}/overview`;
  };

  const row = (p) => {
    const isNumeric = /^\d+$/.test(p.vlan);
    const vlanCell = isAdmin && isNumeric
      ? h('select', {
          onchange: async (e) => {
            await run(
              () => api(`${base()}/port`, { method: 'PATCH', body: { port: p.port, vlan: Number(e.target.value) } }),
              `${p.port} → VLAN ${e.target.value}`,
            );
            afterWrite();
          },
        }, ...userVlans.map((v) => opt(v.id, String(v.id), String(v.id) === p.vlan)))
      : p.vlan;

    return h('tr', {},
      h('td', {}, p.port),
      h('td', {}, p.name),
      h('td', {}, h('span', { class: `st ${statusClass(p.status)}` }, p.status)),
      h('td', {}, vlanCell),
      h('td', {}, `${p.speed} / ${p.duplex}`),
      h('td', { class: 'row' },
        isAdmin ? h('button', {
          onclick: async () => {
            const enable = p.status === 'disabled';
            await run(
              () => api(`${base()}/port`, { method: 'PATCH', body: { port: p.port, enabled: enable } }),
              `${p.port} ${enable ? 'activé' : 'désactivé'}`,
            );
            afterWrite();
          },
        }, p.status === 'disabled' ? 'Activer' : 'Désactiver') : null,
        h('button', { onclick: () => openPort(p.port) }, isAdmin ? 'Configurer' : 'Détails'),
      ),
    );
  };

  const render = () => {
    const term = q.value.trim().toLowerCase();
    tbody.replaceChildren(...o.ports
      .filter((p) => (!st.value || p.status === st.value)
        && (!term || `${p.port} ${p.name} ${p.vlan}`.toLowerCase().includes(term)))
      .map(row));
  };
  q.addEventListener('input', render);
  st.addEventListener('change', render);
  render();

  return h('div', {},
    h('div', { class: 'row' }, q, st),
    h('table', {},
      h('thead', {}, h('tr', {}, ...['Port', 'Description', 'État', 'VLAN', 'Vitesse / duplex', 'Actions'].map((t) => h('th', {}, t)))),
      tbody),
  );
}

/* ---------- Onglet : VLAN ---------- */

function vlansTab(o) {
  const create = isAdmin
    ? h('form', {
        class: 'row',
        onsubmit: async (e) => {
          e.preventDefault();
          const f = e.target.elements;
          const ok = await run(
            () => api(`${base()}/vlans`, { method: 'POST', body: { id: Number(f.id.value), name: f.name.value.trim() } }),
            `VLAN ${f.id.value} créé`,
          );
          if (ok) afterWrite();
        },
      },
      h('input', { name: 'id', type: 'number', min: 2, max: 4094, placeholder: 'ID', required: true }),
      h('input', { name: 'name', placeholder: 'Nom', maxlength: 32, required: true }),
      h('button', { class: 'primary' }, 'Créer'))
    : null;

  const row = (v) => {
    const builtin = v.id === 1 || (v.id >= 1002 && v.id <= 1005);
    const ports = v.ports.length > 6 ? `${v.ports.slice(0, 6).join(', ')}… (+${v.ports.length - 6})` : v.ports.join(', ');
    return h('tr', {},
      h('td', {}, String(v.id)),
      h('td', {}, v.name),
      h('td', {}, v.status),
      h('td', {}, ports || '—'),
      h('td', { class: 'row' },
        isAdmin && !builtin ? h('button', {
          onclick: async () => {
            const name = prompt(`Nouveau nom pour le VLAN ${v.id}`, v.name);
            if (!name || name === v.name) return;
            if (await run(() => api(`${base()}/vlans/${v.id}`, { method: 'PATCH', body: { name: name.trim() } }), `VLAN ${v.id} renommé`)) afterWrite();
          },
        }, 'Renommer') : null,
        isAdmin && !builtin ? h('button', {
          class: 'danger',
          onclick: async () => {
            if (!confirm(`Supprimer le VLAN ${v.id} (${v.name}) ?`)) return;
            if (await run(() => api(`${base()}/vlans/${v.id}`, { method: 'DELETE' }), `VLAN ${v.id} supprimé`)) afterWrite();
          },
        }, 'Supprimer') : null,
      ),
    );
  };

  return h('div', {},
    create,
    h('table', {},
      h('thead', {}, h('tr', {}, ...['ID', 'Nom', 'État', 'Ports', 'Actions'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...o.vlans.map(row))),
  );
}

/* ---------- Onglet : configuration ---------- */

function diffView(changes) {
  if (!changes.length) return h('p', { class: 'muted' }, 'Aucune différence : running-config identique à la startup-config.');
  const groups = new Map();
  for (const ch of changes) {
    const key = ch.section || '(global)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ch);
  }
  return h('div', {}, ...[...groups].map(([sec, items]) =>
    h('div', { class: 'dgroup' },
      h('div', { class: 'dsec' }, sec),
      ...items.map((i) => h('div', { class: i.type === '+' ? 'dl add' : 'dl del' }, `${i.type} ${i.text}`)))));
}

async function configTab() {
  await loadConfig();
  const c = S.config;
  const box = h('div', { class: 'card' });
  if (c.error) {
    box.append(h('p', { class: 'err' }, c.error));
  } else {
    box.append(
      h('p', {}, c.dirty
        ? 'Des modifications de la configuration courante ne sont pas dans la configuration sauvegardée.'
        : 'La configuration courante est identique à celle sauvegardée.'),
      h('p', { class: 'muted' }, '+ présent seulement dans la configuration courante (perdu au redémarrage) · − présent seulement dans la configuration sauvegardée'),
      diffView(c.changes),
    );
  }
  return h('div', {},
    h('div', { class: 'row' },
      h('button', { onclick: () => afterWrite() }, 'Vérifier'),
      isAdmin ? h('button', { class: 'primary', onclick: saveConfig }, 'Enregistrer (write memory)') : null),
    box,
  );
}

/* ---------- Routage et démarrage ---------- */

async function route() {
  $('error').textContent = '';
  const [, kind, id, tab] = location.hash.slice(1).split('/');
  const ok = await run(() => {
    if (kind === 's' && id) return switchView(decodeURIComponent(id), tab || 'overview');
    S.id = null;
    S.panel = null;
    return homeView();
  });
  if (!ok) {
    view().replaceChildren(h('div', { class: 'card' },
      h('p', {}, 'Impossible de charger cette page.'),
      h('a', { href: '#/' }, '← Switchs')));
  }
}

function setupLogin() {
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginError').textContent = '';
    const f = new FormData(e.target);
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { username: f.get('username'), password: f.get('password') },
      });
      setCsrf(data.csrfToken);
      location.reload();
    } catch (err) {
      $('loginError').textContent = err.message;
    }
  });
}

const me = await getUser();
if (!me) {
  $('login').classList.remove('hidden');
  setupLogin();
} else {
  const user = await initPage();
  isAdmin = user.role === 'admin';
  $('app').classList.remove('hidden');
  setupKeys();
  window.addEventListener('hashchange', route);
  route();
}
