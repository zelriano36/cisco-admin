// Éléments « datacenter » : baie, câbles et scène de la console.
const NS = 'http://www.w3.org/2000/svg';

export function s(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null && v !== false) n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((k) => k != null && k !== false));
  return n;
}

const PALETTE = ['#3b82f6', '#f59e0b', '#22c55e', '#ef4444', '#a855f7', '#06b6d4', '#ec4899', '#eab308'];
export function cableColor(vlan) {
  const n = Number(vlan);
  return Number.isFinite(n) ? PALETTE[n % PALETTE.length] : '#8b93a1';
}

const nums = (name) => (/\d+(?:\/\d+)+$/.exec(name)?.[0] ?? '0').split('/').map(Number);
const cmp = (a, b) => {
  const x = nums(a.port);
  const y = nums(b.port);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

/* ---------- Accueil : la baie ---------- */

const ear = (h) => h('div', { class: 'ear' }, h('i'), h('i'));

function cableMgr(h, i) {
  const colors = ['#3b82f6', '#f59e0b', '#22c55e', '#ef4444', '#a855f7', '#06b6d4'];
  const paths = colors.map((c, k) => {
    const y = 8 + k * 6;
    const sway = ((i + k) % 3) * 8;
    return s('path', { d: `M0 ${y} C150 ${y - 10 + sway}, 330 ${y + 22 - sway}, 600 ${y + 2}`, stroke: c, class: 'wire' });
  });
  return h('div', { class: 'cable-mgr' }, s('svg', { viewBox: '0 0 600 48', preserveAspectRatio: 'none' }, ...paths));
}

function unit({ h, enc, sw, isAdmin, onProbe, onEdit, onDelete }) {
  const lamp = h('i', { class: 'lamp idle' });
  const href = `#/s/${enc(sw.id)}`;
  return h('article', { class: 'unit' },
    ear(h),
    h('div', { class: 'unit-body' },
      h('div', { class: 'unit-id' },
        h('strong', {}, sw.name),
        h('span', { class: 'mono' }, `${sw.id} · ${sw.username ?? 'identifiants .env'}@${sw.host}:${sw.port}`),
        h('div', { class: 'leds' },
          h('span', {}, h('i', { class: 'lamp ok' }), 'PWR'),
          h('span', {}, lamp, 'SYS'))),
      h('div', { class: 'jacks' }, ...Array.from({ length: 24 }, () => h('i'))),
      h('div', { class: 'unit-side' },
        isAdmin ? h('a', { class: 'console-port', href: `${href}/console`, title: 'Ouvrir la console SSH (port console)' }, h('span', { class: 'rj45' }), h('small', {}, 'CONSOLE')) : null,
        h('div', { class: 'acts' },
          h('a', { class: 'btn', href }, 'Ouvrir'),
          isAdmin ? h('button', {
            type: 'button',
            onclick: async () => {
              lamp.className = 'lamp warn';
              const ok = await onProbe(sw);
              lamp.className = `lamp ${ok ? 'ok' : 'bad'}`;
            },
          }, 'Tester') : null,
          isAdmin ? h('button', { type: 'button', onclick: () => onEdit(sw) }, 'Modifier') : null,
          isAdmin ? h('button', { type: 'button', class: 'danger', onclick: () => onDelete(sw) }, 'Supprimer') : null))),
    ear(h));
}

export function rackHome({ h, enc, switches, isAdmin, onProbe, onEdit, onDelete, onAdd }) {
  const parts = [];
  let u = 0;
  switches.forEach((sw, i) => {
    parts.push(unit({ h, enc, sw, isAdmin, onProbe, onEdit, onDelete }), cableMgr(h, i));
    u += 3;
  });
  const free = Math.max(2, 9 - u);
  for (let i = 0; i < free; i++) {
    const addable = i === 0 && isAdmin;
    parts.push(h(addable ? 'button' : 'div', {
      class: 'blank',
      type: addable ? 'button' : null,
      onclick: addable ? onAdd : null,
    }, addable ? '+ Emplacement libre : ajouter un switch' : 'Emplacement libre'));
    u += 1;
  }
  const rail = () => h('div', { class: 'rail' }, ...Array.from({ length: u }, (_, k) => h('div', { class: 'u' }, String(k + 1))));
  return h('div', { class: 'rack' }, rail(), h('div', { class: 'rack-units' }, ...parts), rail());
}

/* ---------- Console : le switch, ses câbles et le poste d'administration ---------- */

export function consoleScene(ports, sw) {
  const list = [...ports].sort(cmp);
  const rowLen = Math.max(1, Math.ceil(list.length / 2));
  const pitch = Math.min(18, 340 / rowLen);
  const jw = Math.max(5, pitch - 4);
  const X0 = 112;
  const up = list.filter((p) => p.status === 'connected').length;

  const root = s('svg', { viewBox: '0 0 760 200', class: 'scene', role: 'img', 'aria-label': `Console SSH de ${sw.name}` });
  root.append(
    s('rect', { x: 8, y: 14, width: 484, height: 78, rx: 4, class: 'chassis' }),
    s('rect', { x: 8, y: 14, width: 14, height: 78, rx: 3, class: 'ear-r' }),
    s('rect', { x: 478, y: 14, width: 14, height: 78, rx: 3, class: 'ear-r' }),
    s('text', { x: X0, y: 28, class: 't-name' }, `${sw.name} · ${sw.host}`),
    s('text', { x: X0, y: 86, class: 't-dim' }, `${list.length} ports · ${up} connectés`),
    s('text', { x: 58, y: 42, class: 't-console', 'text-anchor': 'middle' }, 'CONSOLE'),
    s('rect', { x: 36, y: 46, width: 44, height: 26, rx: 3, class: 'cport' }),
    s('rect', { x: 44, y: 52, width: 28, height: 14, rx: 2, class: 'cport-in' }));

  const jacks = s('g');
  const cables = s('g');
  list.forEach((p, i) => {
    const top = i % 2 === 0;
    const x = X0 + Math.floor(i / 2) * pitch;
    const y = top ? 36 : 56;
    const on = p.status === 'connected';
    jacks.append(s('rect', { x, y, width: jw, height: 12, rx: 1.5, class: on ? 'jack up' : 'jack' }));
    if (!on) return;
    const cx = x + jw / 2;
    const d = (((i * 7) % 11) - 5) * 3;
    cables.append(s('path', {
      d: top ? `M${cx} 36 L${cx} 30` : `M${cx} 68 C${cx} 100, ${cx + d} 110, ${cx + d} 148`,
      stroke: cableColor(p.vlan),
      class: 'wire',
    }));
  });

  root.append(
    jacks, cables,
    s('path', { d: 'M58 72 C58 196, 650 196, 650 150', class: 'ccable' }),
    s('text', { x: 350, y: 180, class: 't-cable', 'text-anchor': 'middle' }, 'câble console · session SSH'),
    s('text', { x: 640, y: 20, class: 't-dim', 'text-anchor': 'middle' }, 'Poste d\'administration'),
    s('rect', { x: 540, y: 30, width: 200, height: 104, rx: 6, class: 'bezel' }),
    s('rect', { x: 548, y: 38, width: 184, height: 88, rx: 3, class: 'screen' }),
    s('text', { x: 558, y: 58, class: 't-scr' }, `$ ssh ${sw.host}`),
    s('text', { x: 558, y: 78, class: 't-scr' }, `${sw.name}#`),
    s('rect', { x: 640, y: 134, width: 20, height: 10, class: 'bezel' }),
    s('rect', { x: 618, y: 144, width: 64, height: 6, rx: 2, class: 'bezel' }));

  return { el: root, setOpen: (v) => root.classList.toggle('on', Boolean(v)) };
}
