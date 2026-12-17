// Listes « Ports » et « VLAN » de la page d'un switch.
export function createLists({ S, h, opt, api, base, enc, run, toast, afterWrite, isAdmin }) {
  const MGMT = new Set(['fa0/1', 'fa0/2']);
  const isMgmt = (p) => MGMT.has(String(p).toLowerCase());
  const statusClass = (s) => ({ connected: 'ok', notconnect: 'idle', disabled: 'off', 'err-disabled': 'bad' })[s] ?? 'idle';
  const STATUS_LABEL = { connected: 'Connecté', notconnect: 'Libre', disabled: 'Désactivé', 'err-disabled': 'En erreur' };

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

  const led = (cls, text) => h('span', { class: 'status' }, h('i', { class: `led ${cls}` }), text);

  // Ouvre l'onglet « Switch » avec ces ports déjà sélectionnés.
  const goPorts = (ports) => {
    S.selected = ports;
    S.anchor = ports[0] ?? null;
    location.hash = `#/s/${enc(S.id)}/overview`;
  };

  /* ---------- Liste des ports ---------- */

  function portsTab(o) {
    const admin = isAdmin();
    const picked = new Set();
    const state = { q: '', st: '', key: 'port', dir: 1 };
    const userVlans = o.vlans.filter((v) => v.id < 1002 || v.id > 1005);
    const count = (s) => (s ? o.ports.filter((p) => p.status === s).length : o.ports.length);

    const search = h('input', { type: 'search', class: 'search', placeholder: 'Filtrer : port, description, VLAN…' });
    search.addEventListener('input', () => {
      state.q = search.value;
      render();
    });

    const chips = [['', 'Tous'], ['connected', 'Connectés'], ['notconnect', 'Libres'], ['disabled', 'Désactivés'], ['err-disabled', 'En erreur']]
      .map(([value, label]) => {
        const b = h('button', { type: 'button', class: 'chip' }, label, h('b', {}, String(count(value))));
        b.dataset.v = value;
        b.addEventListener('click', () => {
          state.st = value;
          render();
        });
        return b;
      });

    const bulkCount = h('strong', {}, '0');
    const bulkVlan = h('select', {}, ...userVlans.map((v) => opt(v.id, `${v.id} — ${v.name}`)));
    const bulk = h('div', { class: 'bulk hidden' },
      h('span', {}, bulkCount, ' port(s) sélectionné(s)'),
      bulkVlan,
      h('button', { type: 'button', class: 'primary', onclick: () => applyBulk('vlan') }, 'Changer le VLAN'),
      h('button', { type: 'button', onclick: () => applyBulk('on') }, 'Activer'),
      h('button', { type: 'button', onclick: () => applyBulk('off') }, 'Désactiver'),
      h('button', { type: 'button', onclick: () => goPorts([...picked]) }, 'Configurer en détail'),
      h('button', { type: 'button', onclick: () => { picked.clear(); render(); } }, 'Vider'),
    );

    async function applyBulk(kind) {
      const targets = [...picked].filter((p) => !isMgmt(p));
      if (!targets.length) {
        toast('Aucun port modifiable dans la sélection', 'err');
        return;
      }
      const vlan = Number(bulkVlan.value);
      const what = kind === 'vlan' ? `mettre ${targets.length} port(s) dans le VLAN ${vlan}`
        : kind === 'on' ? `activer ${targets.length} port(s)` : `désactiver ${targets.length} port(s)`;
      if (!confirm(`Confirmer : ${what} ?\n${targets.join(', ')}`)) return;

      const failed = [];
      for (const port of targets) {
        toast(`${port}…`);
        const body = kind === 'vlan' ? { port, vlan } : { port, enabled: kind === 'on' };
        try {
          await api(`${base()}/port`, { method: 'PATCH', body });
        } catch (e) {
          failed.push(`${port} (${e.message})`);
        }
      }
      if (failed.length) toast(`Échec : ${failed.join(' ; ')}`, 'err');
      else toast(`${targets.length} port(s) mis à jour`);
      afterWrite();
    }

    const visible = () => {
      const term = state.q.trim().toLowerCase();
      const list = o.ports.filter((p) => (!state.st || p.status === state.st)
        && (!term || `${p.port} ${p.name} ${p.vlan} ${p.status}`.toLowerCase().includes(term)));
      const by = {
        port: cmpPorts,
        name: (a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')),
        status: (a, b) => String(a.status).localeCompare(String(b.status)),
        vlan: (a, b) => (Number(a.vlan) || 99999) - (Number(b.vlan) || 99999),
        speed: (a, b) => String(a.speed).localeCompare(String(b.speed), undefined, { numeric: true }),
      }[state.key];
      return list.sort((a, b) => state.dir * by(a, b));
    };

    const all = h('input', { type: 'checkbox', title: 'Tout sélectionner (liste filtrée)' });
    all.addEventListener('change', () => {
      for (const p of visible()) {
        if (isMgmt(p.port)) continue;
        if (all.checked) picked.add(p.port);
        else picked.delete(p.port);
      }
      render();
    });

    const cols = [['port', 'Port'], ['name', 'Description'], ['status', 'État'], ['vlan', 'VLAN'], ['speed', 'Vitesse / duplex']];
    const thead = h('thead', {}, h('tr', {},
      admin ? h('th', { class: 'ck' }, all) : null,
      ...cols.map(([k, label]) => {
        const th = h('th', { class: 'sortable' }, label);
        th.dataset.k = k;
        th.addEventListener('click', () => {
          if (state.key === k) state.dir *= -1;
          else {
            state.key = k;
            state.dir = 1;
          }
          render();
        });
        return th;
      }),
      h('th', {}, 'Actions')));
    const tbody = h('tbody');

    const row = (p) => {
      const lock = isMgmt(p.port);
      const numeric = /^\d+$/.test(p.vlan);
      const tr = h('tr', { class: picked.has(p.port) ? 'picked' : null });

      const box = h('input', { type: 'checkbox', checked: picked.has(p.port), disabled: lock });
      box.addEventListener('change', () => {
        if (box.checked) picked.add(p.port);
        else picked.delete(p.port);
        tr.classList.toggle('picked', box.checked);
        syncBulk();
      });

      const vlanCell = admin && numeric && !lock
        ? h('select', {
            class: 'vsel',
            onchange: async (e) => {
              await run(
                () => api(`${base()}/port`, { method: 'PATCH', body: { port: p.port, vlan: Number(e.target.value) } }),
                `${p.port} → VLAN ${e.target.value}`,
              );
              afterWrite();
            },
          }, ...userVlans.map((v) => opt(v.id, String(v.id), String(v.id) === p.vlan)))
        : h('span', { class: 'vtag' }, p.vlan);

      tr.append(...[
        admin ? h('td', { class: 'ck' }, box) : null,
        h('td', { class: 'mono strong' }, p.port, lock ? h('span', { class: 'tag' }, 'gestion') : null),
        h('td', {}, p.name || h('span', { class: 'muted' }, '—')),
        h('td', {}, led(statusClass(p.status), STATUS_LABEL[p.status] ?? p.status)),
        h('td', {}, vlanCell),
        h('td', { class: 'mono' }, `${p.speed} / ${p.duplex}`),
        h('td', {}, h('div', { class: 'acts' },
          admin ? h('button', {
            disabled: lock,
            onclick: async () => {
              const enable = p.status === 'disabled';
              await run(
                () => api(`${base()}/port`, { method: 'PATCH', body: { port: p.port, enabled: enable } }),
                `${p.port} ${enable ? 'activé' : 'désactivé'}`,
              );
              afterWrite();
            },
          }, p.status === 'disabled' ? 'Activer' : 'Désactiver') : null,
          h('button', { onclick: () => goPorts([p.port]) }, admin ? 'Configurer' : 'Détails'))),
      ].filter(Boolean));
      return tr;
    };

    function syncBulk() {
      bulk.classList.toggle('hidden', !picked.size || !admin);
      bulkCount.textContent = String(picked.size);
    }

    function render() {
      const list = visible();
      tbody.replaceChildren(...list.map(row));
      if (!list.length) {
        tbody.append(h('tr', {}, h('td', { colspan: admin ? 7 : 6, class: 'empty' }, 'Aucun port ne correspond au filtre.')));
      }
      chips.forEach((c) => c.classList.toggle('on', c.dataset.v === state.st));
      thead.querySelectorAll('th.sortable').forEach((th) => {
        th.classList.toggle('sorted', th.dataset.k === state.key);
        th.dataset.dir = state.dir > 0 ? '▲' : '▼';
      });
      const editable = list.filter((p) => !isMgmt(p.port));
      all.checked = editable.length > 0 && editable.every((p) => picked.has(p.port));
      syncBulk();
    }

    render();
    return h('div', { class: 'list-view' },
      h('div', { class: 'toolbar2' }, search, h('div', { class: 'chips' }, ...chips)),
      admin ? bulk : null,
      h('div', { class: 'tablewrap' }, h('table', { class: 'ptable' }, thead, tbody)));
  }

  /* ---------- Liste des VLAN ---------- */

  function vlansTab(o) {
    const admin = isAdmin();
    const statusOf = new Map(o.ports.map((p) => [p.port, p.status]));
    const open = new Set();
    const LIMIT = 8;

    const search = h('input', { type: 'search', class: 'search', placeholder: 'Filtrer : numéro ou nom de VLAN…' });
    search.addEventListener('input', render);
    const summary = h('span', { class: 'muted' }, '');
    const tbody = h('tbody');

    const create = admin
      ? h('form', {
          class: 'newvlan',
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
        h('h3', {}, 'Nouveau VLAN'),
        h('input', { name: 'id', type: 'number', min: 2, max: 4094, placeholder: 'Numéro (2 à 4094)', required: true }),
        h('input', { name: 'name', placeholder: 'Nom', maxlength: 32, required: true }),
        h('button', { class: 'primary' }, 'Créer'))
      : null;

    const chip = (port) => h('button', {
      type: 'button',
      class: `pchip ${statusClass(statusOf.get(port))}`,
      title: `${port} · ouvrir sur le switch`,
      onclick: () => goPorts([port]),
    }, port);

    const row = (v) => {
      const builtin = v.id === 1 || (v.id >= 1002 && v.id <= 1005);
      const folded = v.ports.length > LIMIT && !open.has(v.id);
      const shown = folded ? v.ports.slice(0, LIMIT) : v.ports;
      const ports = h('div', { class: 'pchips' },
        ...shown.map(chip),
        folded ? h('button', { type: 'button', class: 'more', onclick: () => { open.add(v.id); render(); } }, `+${v.ports.length - LIMIT}`) : null,
        !folded && v.ports.length > LIMIT ? h('button', { type: 'button', class: 'more', onclick: () => { open.delete(v.id); render(); } }, 'réduire') : null,
        v.ports.length ? null : h('span', { class: 'muted' }, 'Aucun port'));

      return h('tr', {},
        h('td', { class: 'vid' }, String(v.id)),
        h('td', {}, h('strong', {}, v.name), builtin ? h('span', { class: 'tag' }, 'système') : null),
        h('td', {}, led(v.status === 'active' ? 'ok' : 'off', v.status)),
        h('td', { class: 'num' }, String(v.ports.length)),
        h('td', {}, ports),
        h('td', {}, h('div', { class: 'acts' },
          admin && !builtin ? h('button', {
            onclick: async () => {
              const name = prompt(`Nouveau nom pour le VLAN ${v.id}`, v.name);
              if (!name || name === v.name) return;
              if (await run(() => api(`${base()}/vlans/${v.id}`, { method: 'PATCH', body: { name: name.trim() } }), `VLAN ${v.id} renommé`)) afterWrite();
            },
          }, 'Renommer') : null,
          admin && !builtin ? h('button', {
            class: 'danger',
            onclick: async () => {
              if (!confirm(`Supprimer le VLAN ${v.id} (${v.name}) ?`)) return;
              if (await run(() => api(`${base()}/vlans/${v.id}`, { method: 'DELETE' }), `VLAN ${v.id} supprimé`)) afterWrite();
            },
          }, 'Supprimer') : null)),
      );
    };

    function render() {
      const term = search.value.trim().toLowerCase();
      const list = o.vlans.filter((v) => !term || `${v.id} ${v.name}`.toLowerCase().includes(term));
      tbody.replaceChildren(...list.map(row));
      if (!list.length) tbody.append(h('tr', {}, h('td', { colspan: 6, class: 'empty' }, 'Aucun VLAN ne correspond.')));
      summary.textContent = `${list.length} VLAN affiché(s) sur ${o.vlans.length}`;
    }

    render();
    return h('div', { class: 'list-view' },
      create,
      h('div', { class: 'toolbar2' }, search, summary),
      h('div', { class: 'tablewrap' }, h('table', { class: 'vtable' },
        h('thead', {}, h('tr', {}, ...['N°', 'Nom', 'État', 'Ports', 'Affectation', 'Actions'].map((t) => h('th', {}, t)))),
        tbody)));
  }

  return { portsTab, vlansTab };
}
