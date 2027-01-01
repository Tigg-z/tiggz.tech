{
  'use strict';
  const $ = (id) => document.getElementById(id);
  // Build an element. Text goes in as text, never as HTML, so names from MDBList cannot inject code.
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
    return n;
  };
  const press = (textContent, run, className = '') => { const b = el('button', { type: 'button', textContent, className }); b.addEventListener('click', run); return b; };

  const GENRES = ['action', 'adventure', 'animation', 'comedy', 'crime', 'documentary', 'drama', 'family', 'fantasy', 'history', 'horror', 'music', 'mystery', 'romance', 'sci-fi', 'thriller', 'war', 'western'];
  // Each row is a search. Change a row here and both the preview and the live site follow.
  const ROWS = [
    { id: 'date', name: 'Date night', about: 'Romance and laughs, just over two hours at most', type: 'movie', genre: 'romance,comedy', maxRuntime: 130, minScore: 65 },
    { id: 'movie', name: 'Movie night', about: 'Big, fun and easy to agree on', type: 'movie', genre: 'action,adventure', minScore: 70 },
    { id: 'top', name: 'IMDb top 100', about: 'The best rated that you have left', type: 'movie', list: 'https://mdblist.com/lists/snoak/imdb-top-250-movies', take: 100, ranked: true },
    { id: 'binge', name: 'Start a show together', about: 'Well rated shows', type: 'show', minScore: 75 },
    { id: 'scare', name: 'Scare night', about: 'Lights off', genre: 'horror', minScore: 60 },
    { id: 'mind', name: 'Wait, what?', about: 'Sci-fi and mystery that need a chat afterwards', genre: 'sci-fi,mystery', mode: 'and', minScore: 65 },
    { id: 'quick', name: 'Quick one', about: 'Done in 1 hour 50', type: 'movie', maxRuntime: 110, minScore: 70 },
    { id: 'anime', name: 'Animation night', about: 'Not only for kids', genre: 'animation', minScore: 70 },
  ];
  const COLORS = [['#a8324f', '#4b1230'], ['#1b7a8c', '#0d2f45'], ['#7443b8', '#2a1656'], ['#c25a1f', '#4a1c10'], ['#2f5fc0', '#111f4d'], ['#a03c85', '#3a1238'], ['#b8892b', '#45290c'], ['#4a6b7c', '#16242d']];
  const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const KEY = 'unseen-v1';
  const FILTERS = ['type', 'maxRuntime', 'minScore', 'fromYear'];
  const state = { people: [], mine: '', shared: false, genre: '', filters: {}, row: null, text: '' };
  let pool = new Map(), hidden = new Map(), featured = null, turn = 0;

  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state.people.map((p) => [p.name, p.rewatch]))); } catch { /* the page works without it */ } };
  const saved = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : null; } catch { return null; } };
  const length = (t) => (!t.runtime ? '' : t.type === 'show' ? t.runtime + ' min episodes' : t.runtime < 60 ? t.runtime + ' min' : `${Math.floor(t.runtime / 60)} h ${t.runtime % 60} min`);
  const facts = (t) => [t.type === 'show' ? 'Show' : 'Movie', t.year || '', length(t), t.genres.slice(0, 3).map(nice).join(', ')].filter(Boolean).join(' · ');

  function poster(t) {
    const h = hash(t.key + t.title), [c, d] = COLORS[h % COLORS.length];
    const p = el('span', { className: 'poster' }, el('b', { textContent: t.title }), t.score ? el('i', { textContent: Math.round(t.score), title: 'Score' }) : null, t.rank ? el('em', { textContent: t.rank }) : null);
    p.style.cssText = `--c:${c};--d:${d};--x:${(h >>> 4) % 60 - 20}%`;
    if (t.poster) { const i = el('img', { src: t.poster, alt: '', loading: 'lazy' }); i.addEventListener('error', () => i.remove()); p.append(i); }
    return p;
  }
  const notes = (pick) => [...pick.reasons.map((x) => el('p', { className: 'why', textContent: x })), ...pick.labels.map((x) => el('p', { textContent: x }))];

  function show(title, ...kids) {
    $('boxbody').replaceChildren(el('h2', { id: 'boxtitle', textContent: title }), ...kids.filter(Boolean));
    if (!$('box').open) $('box').showModal();
  }
  function details(pick) {
    const t = pick.title;
    show(t.title, el('div', { className: 'detail' }, poster(t), el('div', { className: 'text' }, el('p', { className: 'meta', textContent: facts(t) }), t.score ? el('p', { textContent: 'Score ' + Math.round(t.score) + ' of 100' }) : null, ...notes(pick),
      t.imdb ? el('a', { href: 'https://www.imdb.com/title/' + t.imdb + '/', target: '_blank', rel: 'noopener', textContent: 'Open on IMDb' }) : null)));
  }
  function tile(pick) {
    const t = pick.title, b = el('button', { type: 'button', className: 'tile' }, poster(t), el('span', { className: 'name', textContent: t.title }), el('span', { className: 'sub', textContent: [t.year || '', length(t)].filter(Boolean).join(' · ') }));
    const note = pick.reasons.find((x) => /watchlist/.test(x)) || pick.labels[0];
    if (note) b.append(el('span', { className: 'why', textContent: note }));
    b.addEventListener('click', () => details(pick));
    return el('li', {}, b);
  }

  /* ---------- people ---------- */
  function drawPeople() {
    $('people').replaceChildren(...state.people.map((p) => {
      const face = el('span', { className: 'face', textContent: [...p.name][0].toUpperCase(), ariaHidden: 'true' });
      face.style.setProperty('--c', COLORS[hash(p.name) % COLORS.length][0]);
      const n = Object.values(p.seen).filter((s) => s === 'seen').length;
      const re = press('Rewatch ' + (p.rewatch ? 'on' : 'off'), () => { p.rewatch = !p.rewatch; drawPeople(); refresh(); document.getElementById('re-' + p.name)?.focus(); }, 're');
      re.id = 're-' + p.name; re.setAttribute('aria-pressed', String(p.rewatch)); re.setAttribute('aria-label', 'Rewatch movies for ' + p.name);
      const x = press('×', () => { state.people = state.people.filter((y) => y !== p); drawPeople(); refresh(); $('add').focus(); }, 'x');
      x.setAttribute('aria-label', 'Remove ' + p.name);
      return el('li', {}, face, el('div', {}, el('strong', { textContent: p.name }), el('small', { className: p.history === 'full' ? '' : 'warn', textContent: p.history === 'full' ? `${n} seen, ${p.favorites.length} favorites` : 'History is private' })), re, x);
    }), el('li', { style: 'all:unset;display:contents' }, Object.assign(press('Add person', addBox), { id: 'add' })));
    save();
  }
  async function add(name, rewatch = false) {
    name = name.trim().replace(/^@/, '');
    if (!name) throw new Error('Type a username first.');
    if (state.people.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new Error(name + ' is already here.');
    const p = await source.person(name);
    state.people.push({ ...p, rewatch });
  }
  function addBox() {
    const input = el('input', { id: 'username', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, maxLength: 40 }), err = el('p', { className: 'err', role: 'status' });
    const more = el('div', { className: 'chips' });
    const go = async (name) => {
      err.textContent = ''; more.replaceChildren();
      try { await add(name); $('box').close(); drawPeople(); refresh(); } catch (e) {
        err.textContent = e.message;
        if (e.code === 'not_here') { err.textContent += ' Send them this page so that they can connect once.'; more.append(press('Copy link', async (ev) => { try { await navigator.clipboard.writeText(location.href.split('#')[0]); ev.target.textContent = 'Copied'; } catch { ev.target.textContent = location.href.split('#')[0]; } })); }
      }
    };
    const f = el('form', { className: 'line' }, input, el('button', { className: 'main', textContent: 'Add' }));
    f.addEventListener('submit', (e) => { e.preventDefault(); go(input.value); });
    if (!source.live) more.append(...Sample.people.filter((p) => !state.people.some((x) => x.name === p.name)).map((p) => press(p.name, () => go(p.name))));
    show('Add a person', el('label', { htmlFor: 'username', textContent: 'MDBList username' }), f, err, more);
    input.focus();
  }

  /* ---------- rows, featured pick and grid ---------- */
  function rowsNow() {
    const view = location.hash.slice(1), type = view === 'movies' ? 'movie' : view === 'shows' ? 'show' : '';
    const rows = [{ id: 'want', name: state.people.length > 1 ? 'From your watchlists' : 'From your watchlist', about: 'Somebody already wants to see these', watchlist: true }, ...ROWS];
    // A row for the genre that the whole group watches most.
    const common = GENRES.map((g) => [g, Math.min(...state.people.map((p) => (Object.keys(p.genres).length ? p.genres[g] || 0 : Infinity)))]).filter((x) => x[1] > 0 && x[1] < Infinity).sort((a, b) => b[1] - a[1])[0];
    if (common && state.people.length > 1) rows.splice(2, 0, { id: 'taste', name: `Because you ${state.people.length === 2 ? 'both' : 'all'} watch ${nice(common[0])}`, about: 'Similar taste', genre: common[0], minScore: 65 });
    return rows.filter((r) => !type || !r.type || r.type === type).map((r) => (type ? { ...r, type } : r));
  }
  async function candidates(row) {
    if (row.watchlist) {
      const all = new Map();
      for (const p of state.people) for (const t of p.titles || (source.live ? [] : Sample.titles.filter((t) => p.watchlist.includes(t.key)))) all.set(t.key, t);
      return [...all.values()];
    }
    const t = await source.titles(row);
    // The rank is the place in the full list, so it stays true when seen movies are hidden.
    return row.take ? t.slice(0, row.take).map((x, i) => ({ ...x, rank: i + 1 })) : t;
  }
  function judge(titles, filters, ranked) {
    const r = Engine.find(titles, state.people, filters, ranked);
    for (const p of r.picks) if (!pool.has(p.title.key)) pool.set(p.title.key, p);
    for (const h of r.hidden) hidden.set(h.title.key, h);
    return r;
  }
  function feature(next) {
    const best = [...pool.values()].sort((a, b) => b.points - a.points);
    const others = best.slice(0, 20).filter((p) => p.title.key !== featured?.title.key);
    featured = next ? Engine.pickOne(others.length ? others : best) : (featured && pool.get(featured.title.key)) || best[0] || null;
    if (!featured) { $('hero').replaceChildren(); return; }
    const pick = featured, pic = poster({ ...pick.title, rank: 0 });
    $('hero').style.setProperty('--c', pic.style.getPropertyValue('--c'));
    $('hero').replaceChildren(el('div', { className: 'text' }, el('h1', { textContent: pick.title.title }), el('p', { className: 'meta', textContent: facts(pick.title) }), ...notes(pick), el('div', { className: 'act' }, Object.assign(press('Pick for us', () => { feature(true); $('choose').focus(); }, 'main'), { id: 'choose' }), press('Details', () => details(pick)))), pic);
  }
  function drawHidden() {
    $('hiddenbtn').hidden = !hidden.size;
    $('hiddenbtn').textContent = `${hidden.size} seen ${hidden.size === 1 ? 'movie is' : 'movies are'} hidden`;
  }
  $('hiddenbtn').addEventListener('click', () => show('Hidden movies', el('p', { className: 'soft', textContent: 'Turn rewatch on for a person, or they can add the movie to their MDBList favorites, to bring it back.' }), el('ul', {}, ...[...hidden.values()].map((h) => el('li', {}, el('b', { textContent: h.title.title }), ` (${h.title.year}): seen by ${Engine.names(h.blockers)}`)))));

  async function refresh() {
    const mine = ++turn, view = location.hash.slice(1) || 'home';
    const home = ['home', 'movies', 'shows'].includes(view);
    for (const a of document.querySelectorAll('nav a')) if (a.hash === '#' + view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    $('rows').hidden = $('hero').hidden = !home; $('explore').hidden = home;
    pool = new Map(); hidden = new Map();
    if (!state.people.length) {
      $('hero').replaceChildren(); $('rows').replaceChildren(el('p', { className: 'wait', textContent: 'Add a person to start.' })); $('grid').replaceChildren(); $('count').textContent = 'Add a person to start.'; drawHidden(); return;
    }
    if (!home) return explore(mine);
    const rows = rowsNow();
    const boxes = rows.map((r) => el('section', { className: 'row', ariaLabel: r.name }, el('div', {}, el('div', {}, el('h2', { textContent: r.name }), el('p', { textContent: r.about })), press('Explore all', () => { state.row = r; state.genre = state.text = $('q').value = ''; go('list'); })), el('p', { className: 'wait', textContent: 'Loading' })));
    if (!$('rows').children.length || source.live) $('rows').replaceChildren(...boxes);
    let failed = null;
    await Promise.all(rows.map(async (r, i) => {
      try {
        const found = await candidates(r);
        if (mine !== turn) return;
        const { picks } = judge(found, r.type ? { type: r.type } : {}, r.ranked);
        if (!picks.length) { boxes[i].hidden = true; return; }
        boxes[i].lastElementChild.replaceWith(el('ul', { className: 'strip' }, ...picks.slice(0, 30).map(tile)));
      } catch (e) { failed = e; boxes[i].lastElementChild.replaceWith(el('p', { className: 'wait', textContent: e.message })); }
    }));
    if (mine !== turn) return;
    $('rows').replaceChildren(...boxes); feature(false); drawHidden();
    if (failed?.code === 'connect' || failed?.code === 'reconnect') gate(failed.message);
  }
  async function explore(mine) {
    const view = location.hash.slice(1), row = view === 'list' && state.row, text = view === 'search' ? state.text : '';
    $('xtitle').textContent = row ? row.name : text ? `Results for "${text}"` : state.genre ? nice(state.genre) : 'Genres';
    $('genres').hidden = !!row;
    $('genres').replaceChildren(...GENRES.map((g) => { const b = press(nice(g), () => { state.genre = state.genre === g ? '' : g; state.text = $('q').value = ''; if (location.hash === '#genres') refresh(); else go('genres'); }); b.setAttribute('aria-pressed', String(!text && state.genre === g)); return b; }));
    $('count').textContent = 'Loading';
    try {
      const base = row || { genre: state.genre, sort: 'tmdbpopular' };
      const ask = { ...base, deep: 1, type: base.type || state.filters.type, minScore: Math.max(base.minScore || 0, state.filters.minScore || 0), maxRuntime: Math.min(base.maxRuntime || Infinity, state.filters.maxRuntime || Infinity), fromYear: state.filters.fromYear };
      if (ask.maxRuntime === Infinity) delete ask.maxRuntime;
      const found = text ? await source.search(text) : await candidates(ask);
      if (mine !== turn) return;
      const { picks } = judge(found, state.filters, row && row.ranked);
      $('count').textContent = picks.length ? `${picks.length} ${picks.length === 1 ? 'title' : 'titles'} for ${state.people.length === 1 ? 'you' : state.people.length === 2 ? 'both of you' : 'all ' + state.people.length + ' of you'}` : 'Nothing fits. Clear a filter, or turn rewatch on for someone.';
      $('grid').replaceChildren(...picks.map(tile));
    } catch (e) { if (mine === turn) { $('count').textContent = e.message; $('grid').replaceChildren(); } }
    if (mine === turn) drawHidden();
  }
  const go = (view) => { if (location.hash === '#' + view) refresh(); else location.hash = view; scrollTo(0, 0); };
  addEventListener('hashchange', () => { if (!$('app').hidden) refresh(); });
  $('find').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('q').value.trim().toLowerCase();
    if (!q) return;
    // "horror" or "scifi" opens the genre. Anything else searches titles.
    const plain = (s) => s.replace(/[^a-z]/g, '');
    const g = GENRES.find((x) => plain(x) === plain(q) || (plain(q) === 'romcom' && x === 'romance') || (plain(q) === 'anime' && x === 'animation') || (plain(q) === 'sciencefiction' && x === 'sci-fi'));
    const r = !g && ROWS.find((x) => x.name.toLowerCase() === q);
    state.genre = g || ''; state.text = g || r ? '' : $('q').value.trim(); state.row = r || null;
    go(g ? 'genres' : r ? 'list' : 'search');
  });
  for (const f of FILTERS) $(f).addEventListener('change', () => { const v = $(f).value; state.filters[f] = f === 'type' ? v : Number(v); refresh(); });

  /* ---------- connect to MDBList (live site only) ---------- */
  function gate(message) { $('app').hidden = true; $('account').hidden = true; $('gate').hidden = false; if (message) show('Connect again', el('p', { textContent: message })); }
  const consent = (on) => { const c = el('input', { type: 'checkbox', checked: on, id: 'share' }); return [c, el('label', { className: 'check' }, c, el('span', { textContent: 'Let other connected people add me by username. They will see what I have watched, my favorites and my watchlist.' }))]; };
  async function connect() {
    const [box, label] = consent(false), err = el('p', { className: 'err', role: 'status' });
    const start = press('Continue to MDBList', async () => {
      start.disabled = true; err.textContent = '';
      try {
        const d = await source.start(), link = new URL(d.link);
        if (link.protocol !== 'https:' || !/(^|\.)mdblist\.com$/.test(link.hostname)) throw new Error('The approval link is not from MDBList.');
        const status = el('p', { role: 'status', className: 'soft', textContent: 'Waiting for your approval' });
        show('Approve on MDBList', el('p', { textContent: 'Open MDBList and check that it shows this code.' }), el('p', { className: 'code', textContent: d.code }), el('p', {}, el('a', { href: link.href, target: '_blank', rel: 'noopener', textContent: 'Open MDBList' })), status);
        let wait = d.interval * 1000; const end = Date.now() + d.expires * 1000;
        while ($('box').open && status.isConnected && Date.now() < end) {
          await new Promise((r) => setTimeout(r, wait));
          if (!$('box').open || !status.isConnected) return;
          const r = await source.finish(d.handle, box.checked);
          if (r.waiting) { if (r.slower) wait += 5000; continue; }
          $('box').close(); return enter(r);
        }
        if ($('box').open && status.isConnected) status.textContent = 'The code has expired. Close this and start again.';
      } catch (e) { show('That did not work', el('p', { textContent: e.message })); }
    }, 'main');
    show('Connect MDBList', label, el('p', { className: 'soft', textContent: 'You can change this or delete your data at any time under My account.' }), start, err);
  }
  function account() {
    const [box, label] = consent(state.shared), err = el('p', { className: 'err', role: 'status' });
    const run = (f) => async () => { err.textContent = 'Working'; try { await f(); } catch (e) { err.textContent = e.message; } };
    box.addEventListener('change', run(async () => { const want = box.checked; try { state.shared = (await source.update({ share: want })).shared; } catch (e) { box.checked = !want; throw e; } err.textContent = 'Saved'; }));
    const sure = press('Delete my data', () => { sure.replaceWith(press('Yes, delete everything', run(async () => { const d = await source.forget(); state.people = []; save(); $('box').close(); gate(); show('Deleted', el('p', { textContent: d.revoked ? 'Your data is deleted and the MDBList approval has ended.' : 'Your data is deleted. Also remove Unseen under your connected apps in MDBList Preferences.' })); }))); });
    show('My account', el('p', { textContent: state.mine }), label, el('div', { className: 'line' }, press('Update my history', run(async () => { const d = await source.update({ refresh: true }); const i = state.people.findIndex((p) => p.name === state.mine); if (i >= 0) state.people[i] = { ...d.person, rewatch: state.people[i].rewatch }; drawPeople(); refresh(); err.textContent = 'Up to date'; })), sure), err);
  }
  async function enter(d) {
    $('gate').hidden = true; $('app').hidden = false; $('account').hidden = false;
    state.mine = d.person.name; state.shared = d.shared;
    const old = saved() || [];
    state.people = [{ ...d.person, rewatch: old.some(([n, r]) => n === state.mine && r === true) }];
    const gone = [];
    for (const [n, r] of old) if (n !== state.mine) await add(String(n), r === true).catch(() => gone.push(n));
    drawPeople(); refresh();
    if (gone.length) show('Some people are missing', el('p', { textContent: `Could not add ${Engine.names(gone.map((name) => ({ name })))}. They may have turned off sharing.` }));
  }
  $('connect').addEventListener('click', connect);
  $('account').addEventListener('click', account);

  (async () => {
    $('banner').hidden = source.live;
    if (source.live) {
      if (!source.connected) return gate();
      try { await enter(await source.me()); } catch (e) { gate(e.message); }
      return;
    }
    $('app').hidden = false;
    for (const [n, r] of saved() || [['maya_sample'], ['leo_sample']]) await add(String(n), r === true).catch(() => {});
    drawPeople(); refresh();
  })();
}
