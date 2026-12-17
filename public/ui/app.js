import { api, getUser, setCsrf, initPage } from '/common.js';

const $ = (id) => document.getElementById(id);
const enc = encodeURIComponent;
const view = () => $('view');

let isAdmin = false;
const S = { id: null, sw: null, tab: 'overview', overview: null, config: null, badge: null };
const base = () => `/api/switches/${enc(S.id)}`;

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
const check = (name, label, checked) =>
  h('label', { class: 'chk' }, h('input', { type: 'checkbox', name, checked: Boolean(checked) }), label);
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
    h('h1', {}, 'Switchs'),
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
  }
  S.tab = tab;
  S.overview = (await api(`${base()}/overview`)).data;
  S.badge = h('span', { class: 'badge idle' }, '');

  const tabs = [['overview', 'Vue d’ensemble'], ['ports', 'Ports'], ['vlans', 'VLAN'], ['config', 'Configuration']];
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
      h('button', { onclick: () => afterWrite() }, 'Actualiser'),
    ),
    h('nav', { class: 'tabs' },
      ...tabs.map(([k, label]) => h('a', { href: `#/s/${enc(S.id)}/${k}`, class: k === tab ? 'tab on' : 'tab' }, label))),
    body,
  );

  if (tab !== 'config' && !S.config) loadConfig();
  else setBadge();
}

/* ---------- Onglet : vue d'ensemble ---------- */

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
  return h('div', {},
    h('div', { class: 'tiles' }, ...tiles.map(([label, n]) => h('div', { class: 'tile' }, h('b', {}, String(n)), label))),
    h('h3', {}, 'Ports'),
    h('div', { class: 'pgrid' },
      ...o.ports.map((p) => h('button', {
        class: `pt ${statusClass(p.status)}`,
        title: `${p.port} · ${p.status} · VLAN ${p.vlan}${p.name ? ` · ${p.name}` : ''}`,
        onclick: () => portDialog(p.port),
      }, p.port.replace(/^[A-Za-z]+/, '')))),
  );
}

/* ---------- Onglet : ports ---------- */

function portsTab(o) {
  const q = h('input', { type: 'search', placeholder: 'Filtrer (port, nom, VLAN)…' });
  const st = h('select', {}, opt('', 'Tous les états'),
    ...['connected', 'notconnect', 'disabled', 'err-disabled'].map((s) => opt(s, s)));
  const tbody = h('tbody');
  const userVlans = o.vlans.filter((v) => v.id < 1002 || v.id > 1005);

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
        h('button', { onclick: () => portDialog(p.port) }, isAdmin ? 'Configurer' : 'Détails'),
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

/* ---------- Fenêtre de configuration d'un port ---------- */

async function portDialog(name) {
  const dlg = $('dlg');
  dlg.replaceChildren(h('p', {}, 'Chargement…'));
  dlg.showModal();

  let d;
  try {
    d = (await api(`${base()}/port?port=${enc(name)}`)).data;
  } catch (e) {
    dlg.close();
    toast(e.message, 'err');
    return;
  }

  const s = d.settings;
  const p = s.portSecurity ?? {};
  const ps = {
    enabled: Boolean(p.enabled),
    maximum: p.maximum ?? 1,
    violation: p.violation ?? 'shutdown',
    sticky: Boolean(p.sticky),
  };
  const vlans = S.overview.vlans.filter((v) => v.id < 1002 || v.id > 1005);
  const n = (v) => v ?? '—';
  const c = d.counters ?? {};
  const sw = d.switchport ?? {};

  const info = h('dl', { class: 'kv' },
    h('dt', {}, 'État'), h('dd', {}, `${n(d.adminStatus)} / ${n(d.protocol)}`),
    h('dt', {}, 'Vitesse / duplex'), h('dd', {}, `${n(d.speed)} / ${n(d.duplex)}`),
    h('dt', {}, 'MAC · MTU'), h('dd', {}, `${n(d.mac)} · ${n(d.mtu)}`),
    h('dt', {}, 'Mode switchport'), h('dd', {}, `${n(sw.administrativeMode)} → ${n(sw.operationalMode)}`),
    h('dt', {}, 'Paquets in / out'), h('dd', {}, `${n(c.inPackets)} / ${n(c.outPackets)}`),
    h('dt', {}, 'Erreurs in · CRC · out'), h('dd', {}, `${n(c.inErrors)} · ${n(c.crc)} · ${n(c.outErrors)}`),
  );

  const fields = [
    field('Description', h('input', { name: 'description', value: s.description, maxlength: 80 })),
    h('div', { class: 'cols' },
      field('Mode', sel('mode', [
        opt('', 'Dynamique (inchangé)', s.mode === 'dynamic'),
        opt('access', 'Access', s.mode === 'access'),
        opt('trunk', 'Trunk', s.mode === 'trunk'),
      ])),
      field('VLAN d’accès', sel('accessVlan', vlans.map((v) => opt(v.id, `${v.id} — ${v.name}`, v.id === s.accessVlan)))),
    ),
    h('div', { class: 'cols' },
      field('VLAN natif (trunk)', h('input', { name: 'trunkNative', type: 'number', min: 1, max: 4094, value: s.trunkNative })),
      field('VLAN autorisés (trunk)', h('input', { name: 'trunkAllowed', value: s.trunkAllowed, placeholder: 'all ou 10,20,30-40' })),
    ),
    h('div', { class: 'cols' },
      field('Vitesse', sel('speed', ['auto', '10', '100', '1000'].map((v) => opt(v, v, v === s.speed)))),
      field('Duplex', sel('duplex', ['auto', 'half', 'full'].map((v) => opt(v, v, v === s.duplex)))),
      field('PoE', sel('poe', [opt('', 'Inchangé', !s.poe), opt('auto', 'auto', s.poe === 'auto'), opt('never', 'never', s.poe === 'never')])),
    ),
    h('div', { class: 'cols' }, check('portfast', 'PortFast', s.portfast), check('bpduguard', 'BPDU guard', s.bpduguard)),
    h('fieldset', { class: 'sub' },
      h('legend', {}, 'Port-security'),
      check('psEnabled', 'Activer', ps.enabled),
      h('div', { class: 'cols' },
        field('Adresses MAC max', h('input', { name: 'psMax', type: 'number', min: 1, max: 128, value: ps.maximum })),
        field('Violation', sel('psViolation', ['shutdown', 'restrict', 'protect'].map((v) => opt(v, v, v === ps.violation)))),
      ),
      check('psSticky', 'MAC sticky', ps.sticky),
    ),
  ];

  const form = h('form', { class: 'pform' },
    h('fieldset', { disabled: !isAdmin }, ...fields),
    h('div', { class: 'row end' },
      h('button', { type: 'button', onclick: () => dlg.close() }, 'Fermer'),
      isAdmin ? h('button', { class: 'primary' }, 'Appliquer') : null,
    ),
  );

  const read = () => {
    const el = form.elements;
    return {
      description: el.description.value.trim(),
      mode: el.mode.value,
      accessVlan: Number(el.accessVlan.value),
      trunkNative: Number(el.trunkNative.value || 1),
      trunkAllowed: el.trunkAllowed.value.trim().toLowerCase() || 'all',
      speed: el.speed.value,
      duplex: el.duplex.value,
      poe: el.poe.value,
      portfast: el.portfast.checked,
      bpduguard: el.bpduguard.checked,
      portSecurity: {
        enabled: el.psEnabled.checked,
        maximum: Number(el.psMax.value || 1),
        violation: el.psViolation.value,
        sticky: el.psSticky.checked,
      },
    };
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = read();
    const ch = {};
    for (const k of ['description', 'accessVlan', 'trunkNative', 'trunkAllowed', 'speed', 'duplex', 'portfast', 'bpduguard']) {
      if (cur[k] !== s[k]) ch[k] = cur[k];
    }
    if (cur.mode && cur.mode !== s.mode) ch.mode = cur.mode;
    if (cur.poe && cur.poe !== s.poe) ch.poe = cur.poe;
    if ((cur.portSecurity.enabled || ps.enabled) && JSON.stringify(cur.portSecurity) !== JSON.stringify(ps)) {
      ch.portSecurity = cur.portSecurity.enabled ? cur.portSecurity : { enabled: false };
    }
    if (!Object.keys(ch).length) {
      toast('Aucun changement', 'err');
      return;
    }
    const ok = await run(
      () => api(`${base()}/port`, { method: 'PUT', body: { port: d.port, settings: ch } }),
      `${d.port} configuré et vérifié`,
    );
    if (ok) {
      dlg.close();
      afterWrite();
    }
  });

  dlg.replaceChildren(
    h('h2', {}, `Port ${d.port}`),
    info,
    form,
    h('details', {}, h('summary', {}, 'Configuration du port'), h('pre', { class: 'cfg' }, (d.config ?? []).join('\n'))),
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
  window.addEventListener('hashchange', route);
  route();
}
