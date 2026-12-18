// Onglets « Console SSH » et « Commandes IOS » (administrateurs).
export function createConsoleUi({ S, h, api }) {
  /* ---------- Console SSH ---------- */

  function consoleTab() {
    const switchId = S.id;
    const url = `/api/console/${encodeURIComponent(switchId)}`;
    const out = h('pre', { class: 'term-out' });
    const promptEl = h('span', { class: 'term-prompt' }, '');
    const input = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', disabled: true, placeholder: 'Ouvrez la console pour saisir une commande IOS' });
    const status = h('span', { class: 'term-status' }, 'fermée');
    const toggle = h('button', { type: 'button', class: 'primary' }, 'Ouvrir la console');
    const clear = h('button', { type: 'button' }, 'Effacer');
    const form = h('form', { class: 'term-in' }, promptEl, input);

    const history = [];
    let cursor = 0;
    let open = false;
    let busy = false;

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
      toggle.textContent = value ? 'Fermer la console' : 'Ouvrir la console';
      toggle.className = value ? '' : 'primary';
      if (value) input.focus();
    };

    async function openRemote() {
      toggle.disabled = true;
      write(`Connexion à ${S.sw.host}…`, 'term-info');
      try {
        const { data } = await api(`${url}/open`, { method: 'POST' });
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

    toggle.addEventListener('click', () => (open ? closeRemote(false) : openRemote()));
    clear.addEventListener('click', () => out.replaceChildren());

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' && history.length) {
        e.preventDefault();
        cursor = Math.max(0, cursor - 1);
        input.value = history[cursor];
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        cursor = Math.min(history.length, cursor + 1);
        input.value = history[cursor] ?? '';
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const command = input.value.trim();
      if (!command || !open || busy) return;

      history.push(command);
      cursor = history.length;
      input.value = '';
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

    // Ferme la session côté serveur quand on quitte l'onglet.
    const onLeave = () => {
      if (location.hash.includes('/console')) return;
      closeRemote(true);
      window.removeEventListener('hashchange', onLeave);
    };
    window.addEventListener('hashchange', onLeave);

    return h('div', { class: 'console-view' },
      h('p', { class: 'muted note' }, 'Console réservée aux administrateurs. Chaque commande est enregistrée dans l’onglet « Commandes IOS ». Bloquées : reload, erase, delete, copy (sauf running-config vers startup-config), comptes locaux, mot de passe enable, SSH, lignes VTY et console. Le point d’interrogation n’est pas pris en charge.'),
      h('div', { class: 'term' },
        h('div', { class: 'term-bar' },
          h('span', { class: 'term-host' }, `${S.sw.name} · ${S.sw.host}`),
          status,
          h('span', { class: 'spacer' }),
          clear,
          toggle),
        out,
        form));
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
