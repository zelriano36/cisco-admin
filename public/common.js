let csrfToken = null;

export const $ = (id) => document.getElementById(id);

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (csrfToken && method !== 'GET') headers['X-CSRF-Token'] = csrfToken;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.message || `Erreur ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  n.append(...kids);
  return n;
}

export function badge(value) {
  const v = value.toLowerCase();
  let cls = '';
  if (v === 'connected' || v === 'active') cls = 'ok';
  else if (v === 'notconnect') cls = 'idle';
  else if (v === 'disabled' || v.includes('err') || v.includes('sus')) cls = 'bad';
  else if (v.startsWith('act/')) cls = 'warn';
  return cls ? el('span', { className: `b ${cls}`, textContent: value }) : document.createTextNode(value);
}

export function fillTable(table, headers, rows) {
  table.replaceChildren(
    el('thead', {}, el('tr', {}, ...headers.map((h) => el('th', { textContent: h })))),
    el('tbody', {}, ...rows),
  );
}

export function filterRows(table, text) {
  const q = text.toLowerCase();
  for (const tr of table.tBodies[0]?.rows ?? []) {
    tr.classList.toggle('hidden', q && !tr.textContent.toLowerCase().includes(q));
  }
}

export function showError(msg = '') {
  const e = $('error');
  if (e) e.textContent = msg;
}

// Exécute fn ; redirige vers la connexion si la session a expiré.
export async function guarded(fn) {
  showError();
  try { await fn(); }
  catch (e) {
    if (e.status === 401) { location.href = '/'; return; }
    showError(e.message);
  }
}

export async function getUser() {
  try {
    const data = await api('/api/auth/me');
    csrfToken = data.csrfToken;
    return data.user;
  } catch (e) {
    if (e.status === 401) return null;
    throw e;
  }
}

export function setCsrf(token) { csrfToken = token; }

function renderNav(user) {
  const links = [['/', 'Accueil']];
  if (user.role === 'admin') links.push(['/journal', 'Journal'], ['/admin', 'Administration']);

  const nav = $('nav');
  nav.replaceChildren(
    el('strong', { textContent: 'Cisco admin' }),
    ...links.map(([href, label]) => {
      const active = href === '/' ? ['/', '/index'].includes(location.pathname) : location.pathname.startsWith(href);
      return el('a', { href, textContent: label, className: active ? 'active' : '' });
    }),
    el('span', { className: 'spacer' }),
    el('span', { className: 'muted', textContent: `${user.username} (${user.role})` }),
    el('button', {
      textContent: 'Déconnexion',
      onclick: async () => {
        try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
        location.href = '/';
      },
    }),
  );
}

// À appeler en début de page protégée.
export async function initPage({ admin = false } = {}) {
  const user = await getUser();
  if (!user || (admin && user.role !== 'admin')) {
    location.href = '/';
    return null;
  }
  renderNav(user);
  return user;
}