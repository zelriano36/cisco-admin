import { api, getUser } from '/common.js';

// Guide interactif : affiché à la première connexion, rouvert par F1 ou le bouton « Aide ».
const enc = encodeURIComponent;
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seenKey = (u) => `cisco-admin.tour.v1.${u}`;

function el(tag, cls, ...kids) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  n.append(...kids.filter((k) => k != null));
  return n;
}

const home = () => '#/';
const page = (tab) => (id) => `#/s/${enc(id)}/${tab}`;

// sel : sélecteur(s) de l'élément éclairé ; hash : page à ouvrir ; admin : réservé aux admins ; sw : nécessite un switch.
const STEPS = [
  {
    t: 'Bienvenue dans Cisco admin',
    p: [
      'Cette application sert à surveiller et configurer vos switchs Cisco depuis une page web, sans taper de commandes.',
      'Ce guide dure environ trois minutes. Avancez avec « Suivant » ou la flèche droite, quittez avec Échap. Vous pourrez le rouvrir à tout moment avec la touche F1.',
    ],
  },
  {
    t: 'La barre du haut',
    sel: '#nav',
    hash: home,
    p: (a) => [
      a
        ? 'Elle donne accès à l’accueil, au Journal et à l’Administration. À droite : votre nom, votre rôle et le bouton Déconnexion.'
        : 'Elle donne accès à l’accueil. À droite : votre nom, votre rôle et le bouton Déconnexion.',
      'Il y a deux rôles : le lecteur consulte tout sans rien modifier ; l’administrateur peut aussi modifier, enregistrer et utiliser la console.',
    ],
  },
  {
    t: 'La baie',
    sel: '.unit',
    hash: home,
    p: ['Chaque switch enregistré est une unité de la baie, numérotée en U sur les rails. Les prises et le voyant PWR sont décoratifs : l’état réel des ports se voit sur la page du switch.'],
  },
  {
    t: 'Actions sur un switch',
    sel: '.unit .acts',
    hash: home,
    p: (a) => [
      a
        ? '« Ouvrir » affiche la page du switch. « Tester » vérifie la connexion SSH et allume le voyant SYS en vert ou en rouge. « Modifier » et « Supprimer » gèrent la fiche de l’équipement.'
        : '« Ouvrir » affiche la page du switch, en lecture seule pour un lecteur.',
    ],
  },
  {
    t: 'Le port console',
    admin: true,
    sel: '.unit .console-port',
    hash: home,
    p: ['Le port bleu CONSOLE ouvre directement la console SSH du switch, comme un câble console branché sur le matériel. Nous y reviendrons.'],
  },
  {
    t: 'Ajouter un switch',
    admin: true,
    sel: 'button.blank',
    hash: home,
    p: [
      'Un emplacement libre mène à la fiche équipement, sous la baie : identifiant, nom, adresse IP, port SSH, compte et mot de passe.',
      'L’empreinte SSH est facultative : sans elle, la clé du switch n’est pas vérifiée.',
    ],
  },
  {
    t: 'La page d’un switch',
    sw: true,
    sel: '.sw-head',
    hash: page('overview'),
    p: ['En haut : le nom, l’adresse et un badge qui indique si la configuration courante est sauvegardée. « Actualiser » relit le switch.'],
  },
  {
    t: 'Les onglets',
    sw: true,
    sel: '.tabs',
    p: (a) => [
      'Switch : la face avant et le réglage des ports. Liste des ports et VLAN : des tableaux filtrables. Configuration : l’écart avec la configuration sauvegardée.',
      a ? 'Commandes IOS : le journal de tout ce qui est envoyé au switch.' : null,
    ],
  },
  {
    t: 'La face avant',
    sw: true,
    sel: '.faceplate',
    p: [
      'Le switch est dessiné comme le vrai boîtier : ports impairs en haut, pairs en bas. Vert : connecté. Gris clair : libre. Gris foncé : désactivé. Rouge : en erreur.',
      'Un câble coloré sort de chaque port connecté ; sa couleur dépend du VLAN. Fa0/1 et Fa0/2, hachurés, sont réservés à la gestion et verrouillés.',
    ],
  },
  {
    t: 'Sélectionner des ports',
    sw: true,
    sel: ['.faceplate .pt.ok', '.faceplate .pt'],
    p: ['Clic : un port. Ctrl (ou Cmd) + clic : ajoute ou retire un port. Maj + clic : toute une plage. Échap vide la sélection.'],
  },
  {
    t: 'La console SSH',
    sw: true,
    admin: true,
    sel: '.faceplate .console-port',
    p: [
      'Ce port bleu ouvre une fenêtre : le switch, ses câbles, un câble console animé vers le poste d’administration et un terminal connecté en SSH.',
      'Tab complète les commandes (abréviations acceptées, ports et VLAN du switch proposés). Le bouton Plein écran agrandit le terminal. Quelques commandes dangereuses sont bloquées, toutes sont journalisées, et la session se ferme après 5 minutes d’inactivité.',
    ],
  },
  {
    t: 'Le panneau Interface',
    sw: true,
    sel: '.panel',
    p: (a) => [
      'Il affiche les réglages du port sélectionné. Pour plusieurs ports, tous les champs sont sur « Inchangé » : seuls ceux que vous modifiez sont appliqués.',
      a
        ? '« Appliquer » envoie les commandes, puis le port est relu pour vérifier le résultat. Une confirmation est demandée quand plusieurs ports sont concernés.'
        : 'En tant que lecteur, vous voyez les réglages mais ne pouvez pas les modifier.',
    ],
  },
  {
    t: 'Les compteurs',
    sw: true,
    sel: '.tiles',
    p: ['Nombre de ports, connectés, libres, désactivés, en erreur, et nombre de VLAN, d’un coup d’œil.'],
  },
  {
    t: 'La liste des ports',
    sw: true,
    sel: '.list-view .toolbar2',
    hash: page('ports'),
    p: (a) => [
      'Recherchez, filtrez par état et triez en cliquant sur les en-têtes du tableau.',
      a ? 'Cochez des ports pour une barre d’actions groupées : changer le VLAN, activer, désactiver ou configurer en détail. Le VLAN d’un port se change aussi directement dans sa ligne.' : null,
    ],
  },
  {
    t: 'Les VLAN',
    sw: true,
    sel: '.vtable',
    hash: page('vlans'),
    p: (a) => [
      'Chaque VLAN affiche ses ports ; un clic sur un port l’ouvre sur la face avant.',
      a ? 'Vous pouvez créer, renommer et supprimer des VLAN. Le VLAN 1 et les VLAN système sont protégés.' : null,
    ],
  },
  {
    t: 'La configuration',
    sw: true,
    sel: '#view > div > .row',
    hash: page('config'),
    p: (a) => [
      'Les changements sont actifs tout de suite mais perdus au redémarrage tant qu’ils ne sont pas enregistrés. Cette page montre les différences entre la configuration courante et la sauvegardée.',
      a ? '« Enregistrer (write memory) » les rend permanents.' : null,
    ],
  },
  {
    t: 'Les commandes IOS',
    sw: true,
    admin: true,
    sel: '.list-view .toolbar2',
    hash: page('ioslog'),
    p: ['Chaque commande envoyée au switch est notée : date, utilisateur, origine (application ou console), commandes et résultat. Les mots de passe sont masqués. « Modifications » masque les simples lectures.'],
  },
  {
    t: 'Journal et Administration',
    admin: true,
    sel: '#nav',
    hash: home,
    p: ['Le Journal retrace les actions de l’application (connexions, modifications, refus, ouvertures de console). L’Administration sert à gérer les comptes.'],
  },
  {
    t: 'Raccourcis à retenir',
    p: [
      'F1 : rouvrir ce guide. Ctrl + clic et Maj + clic : choisir plusieurs ports. Échap : fermer une fenêtre ou vider la sélection. Tab : compléter une commande dans la console.',
      'Bonne administration !',
    ],
  },
];

let me = null;
let ctx = null;
let card = null;
let spot = null;
let backdrop = null;

const isSeen = (u) => {
  try { return localStorage.getItem(seenKey(u)) === '1'; } catch { return true; }
};
const markSeen = (u) => {
  try { localStorage.setItem(seenKey(u), '1'); } catch { /* stockage indisponible */ }
};

async function waitFor(selectors, ms) {
  const list = [].concat(selectors);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const s of list) {
      const n = $(s);
      if (n && n.getBoundingClientRect().width > 0) return n;
    }
    await sleep(150);
  }
  return null;
}

function place() {
  if (!ctx) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  const t = ctx.target;

  if (!t || !document.contains(t)) {
    spot.style.display = 'none';
    backdrop.classList.add('dim');
    card.style.left = `${Math.max(12, (vw - cw) / 2)}px`;
    card.style.top = `${Math.max(12, (vh - ch) / 2)}px`;
    return;
  }

  const r = t.getBoundingClientRect();
  const pad = 6;
  const top = Math.max(0, r.top - pad);
  const left = Math.max(0, r.left - pad);
  Object.assign(spot.style, {
    display: 'block',
    top: `${top}px`,
    left: `${left}px`,
    width: `${Math.min(vw - left, r.width + pad * 2)}px`,
    height: `${Math.min(vh - top, r.height + pad * 2)}px`,
  });
  backdrop.classList.remove('dim');

  let cardTop;
  let cardLeft = Math.min(Math.max(12, r.left), vw - cw - 12);
  if (r.bottom + 14 + ch <= vh) cardTop = r.bottom + 14;
  else if (r.top - 14 - ch >= 0) cardTop = r.top - 14 - ch;
  else {
    cardTop = vh - ch - 12;
    cardLeft = vw - cw - 12;
  }
  card.style.top = `${Math.max(12, cardTop)}px`;
  card.style.left = `${Math.max(12, cardLeft)}px`;
}

function render(step, note) {
  const total = ctx.steps.length;
  const last = ctx.i === total - 1;
  const paras = (typeof step.p === 'function' ? step.p(ctx.admin) : step.p).filter(Boolean);

  const skip = el('button', 'tour-skip', last ? '' : 'Passer le guide');
  skip.type = 'button';
  skip.addEventListener('click', () => stop(false));
  const prev = el('button', '', 'Précédent');
  prev.type = 'button';
  prev.disabled = ctx.i === 0;
  prev.addEventListener('click', () => show(ctx.i - 1));
  const next = el('button', 'primary', last ? 'Terminer' : 'Suivant');
  next.type = 'button';
  next.addEventListener('click', () => (last ? stop(true) : show(ctx.i + 1)));

  const fill = el('span', 'tour-fill');
  fill.style.width = `${((ctx.i + 1) / total) * 100}%`;

  card.replaceChildren(
    el('div', 'tour-count', `Étape ${ctx.i + 1} / ${total}`),
    el('h3', 'tour-title', step.t),
    ...paras.map((t) => el('p', 'tour-p', t)),
    note ? el('p', 'tour-note', note) : null,
    el('div', 'tour-prog', fill),
    el('div', 'tour-actions', last ? null : skip, el('span', 'spacer'), prev, next));
  next.focus();
}

async function show(i) {
  if (!ctx) return;
  ctx.i = i;
  const token = ++ctx.token;
  const step = ctx.steps[i];
  ctx.target = null;
  render(step);
  place();

  if (step.hash) {
    const wanted = step.hash(ctx.switchId);
    if ((location.hash || '#/') !== wanted) {
      location.hash = wanted;
      await sleep(350);
    }
  }

  if (step.sel) {
    const target = await waitFor(step.sel, step.hash ? 9000 : 2500);
    if (!ctx || token !== ctx.token) return;
    if (target) {
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
      await sleep(80);
      if (!ctx || token !== ctx.token) return;
      ctx.target = target;
    } else {
      render(step, 'Cet élément n’est pas affiché pour le moment (le switch n’a peut-être pas répondu).');
    }
  }
  place();
}

function onKey(e) {
  if (!ctx) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    stop(false);
  } else if (e.key === 'ArrowRight' && ctx.i < ctx.steps.length - 1) {
    e.preventDefault();
    show(ctx.i + 1);
  } else if (e.key === 'ArrowLeft' && ctx.i > 0) {
    e.preventDefault();
    show(ctx.i - 1);
  }
}

function stop(finished) {
  if (!ctx) return;
  markSeen(me.username);
  ctx = null;
  card?.remove();
  spot?.remove();
  backdrop?.remove();
  card = null;
  spot = null;
  backdrop = null;
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', place);
  window.removeEventListener('scroll', place, true);
  if (finished) location.hash = '#/';
}

async function start() {
  if (ctx || !me) return;
  const admin = me.role === 'admin';

  let switchId = null;
  try {
    const { data } = await api('/api/switches');
    switchId = data[0]?.id ?? null;
  } catch { /* liste indisponible : étapes de la page switch ignorées */ }

  const steps = STEPS.filter((s) => (!s.admin || admin) && (!s.sw || switchId));
  if (!admin || !switchId) {
    // Sans switch, les étapes sont ajustées pour rester utiles.
  }

  backdrop = el('div', 'tour-backdrop dim');
  spot = el('div', 'tour-spot');
  spot.style.display = 'none';
  card = el('div', 'tour-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Guide de découverte');
  document.body.append(backdrop, spot, card);

  ctx = { steps, i: 0, admin, switchId, token: 0, target: null };
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
  show(0);
}

function onF1(e) {
  if (e.key !== 'F1') return;
  if (document.querySelector('dialog[open]')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (ctx) stop(false);
  else start();
}

function onHelpClick(e) {
  const b = e.target.closest?.('button');
  if (!b || !/^Aide/.test(b.textContent.trim())) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  start();
}

async function appVisible() {
  for (let i = 0; i < 40; i++) {
    const a = $('#app');
    if (a && !a.classList.contains('hidden')) return true;
    await sleep(150);
  }
  return false;
}

(async () => {
  try {
    me = await getUser();
  } catch {
    return;
  }
  if (!me) return;

  document.addEventListener('keydown', onF1, true);
  document.addEventListener('click', onHelpClick, true);

  if (!isSeen(me.username) && (await appVisible())) {
    await sleep(800);
    start();
  }
})();
