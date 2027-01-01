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
  const HOSTS = { mdblist: /(^|\.)mdblist\.com$/ }; // approval links may only open these sites
  const FILTERS = ['type', 'maxRuntime', 'minScore', 'fromYear'];
  const state = { people: [], mine: '', shared: false, links: [], services: [], genre: '', filters: {}, row: null, text: '' };
  let pool = new Map(), hidden = new Map(), featured = null, turn = 0;

  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state.people.map((p) => [p.name, p.rewatch]))); } catch { /* the page works without it */ } };
  const saved = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : null; } catch { return null; } };
  // MDBList gives the running time of a whole show, not of one episode.
  const length = (t) => (!t.runtime ? '' : t.type === 'show' && t.runtime >= 60 ? Math.round(t.runtime / 60) + ' h in total' : t.runtime < 60 ? t.runtime + ' min' : `${Math.floor(t.runtime / 60)} h ${t.runtime % 60} min`);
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
  // A profile link says which service it is from and who it is.
  function readLink(text) {
    if (!/^https?:\/\/|^(www\.)?[\w-]+\.\w+\//i.test(text)) return null;
    const m = /^(?:https?:\/\/)?(?:www\.)?mdblist\.com\/(?:@|lists\/)([\w.-]+)/i.exec(text);
    if (!m) throw new Error('Unseen can only read MDBList profile links, such as https://mdblist.com/@name');
    return { from: 'mdblist', name: m[1] };
  }
  async function add(name, rewatch = false, from = '') {
    name = name.trim();
    const link = readLink(name);
    if (link) ({ name, from } = link);
    name = name.replace(/^@/, '');
    if (!name) throw new Error('Type a name first.');
    const p = await source.person(name, from);
    if (state.people.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) throw new Error(p.name + ' is already here.');
    state.people.push({ ...p, rewatch });
  }
  function addBox() {
    const input = el('input', { id: 'username', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, maxLength: 40 }), err = el('p', { className: 'err', role: 'status' });
    const more = el('div', { className: 'chips' });
    const from = el('select', { id: 'from' }, el('option', { value: '', textContent: 'Unseen name' }), ...state.services.map((s) => el('option', { value: s.id, textContent: s.label + ' username' })));
    const go = async (name) => {
      err.textContent = ''; more.replaceChildren();
      try { await add(name, false, from.value); $('box').close(); drawPeople(); refresh(); } catch (e) {
        err.textContent = e.message;
        if (e.code === 'not_here') { err.textContent += ' Send them this page so that they can sign in once and turn on sharing.'; more.append(press('Copy link', async (ev) => { try { await navigator.clipboard.writeText(location.href.split('#')[0]); ev.target.textContent = 'Copied'; } catch { ev.target.textContent = location.href.split('#')[0]; } })); }
      }
    };
    const f = el('form', { className: 'line' }, input, el('button', { className: 'main', textContent: 'Add' }));
    f.addEventListener('submit', (e) => { e.preventDefault(); go(input.value); });
    if (!source.live) more.append(...Sample.people.filter((p) => !state.people.some((x) => x.name === p.name)).map((p) => press(p.name, () => go(p.name))));
    show('Add a person', el('label', { htmlFor: 'from', textContent: 'Search by' }, from), el('label', { htmlFor: 'username', textContent: 'Name, or a link to their MDBList profile' }), f, err, more);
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
    const account = view === 'account';
    $('rows').hidden = $('hero').hidden = !home; $('explore').hidden = home || account; $('who').hidden = account; $('me').hidden = !account;
    if (account) { $('hiddenbtn').hidden = true; $('account').setAttribute('aria-current', 'page'); return drawAccount(); }
    $('account').removeAttribute('aria-current');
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
      // A length limit only makes sense for movies.
      const filters = { ...state.filters };
      if (ask.type === 'show') delete filters.maxRuntime;
      if (ask.maxRuntime === Infinity || ask.type === 'show') delete ask.maxRuntime; else ask.type = filters.type = 'movie';
      const found = text ? await source.search(text) : await candidates(ask);
      if (mine !== turn) return;
      const { picks } = judge(found, filters, row && row.ranked);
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
  function gate(message) { $('app').hidden = true; $('account').hidden = true; $('gate').hidden = false; if (location.hash) history.replaceState(null, '', location.pathname); if (message) show('Connect again', el('p', { textContent: message })); }
  const consent = (on) => { const c = el('input', { type: 'checkbox', checked: on, id: 'share' }); return [c, el('label', { className: 'check' }, c, el('span', { textContent: 'Let other signed-in people add me by my Unseen name or my MDBList username. They will see what I have watched, my favorites and my watchlist.' }))]; };
  const nameInput = (id) => el('input', { id, value: state.mine, autocomplete: 'off', autocapitalize: 'none', spellcheck: false, maxLength: 30 });
  // Sign in, or add a service to the account that is signed in. Both use the same approval.
  async function connect(service = { id: 'mdblist', label: 'MDBList' }, link = false) {
    show('Connecting', el('p', { role: 'status', textContent: `Asking ${service.label} for a code` }));
    try {
      const d = await source.start(service.id, link), url = new URL(d.link);
      if (url.protocol !== 'https:' || !(HOSTS[service.id] || /^$/).test(url.hostname)) throw new Error(`The approval link is not from ${service.label}.`);
      const status = el('p', { role: 'status', className: 'soft', textContent: 'Waiting for your approval' });
      show('Approve on ' + service.label, el('p', { textContent: `Open ${service.label} and check that it shows this code. Only approve a code that you started yourself.` }), el('p', { className: 'code', textContent: d.code }), el('p', {}, el('a', { href: url.href, target: '_blank', rel: 'noopener', textContent: 'Open ' + service.label })), status);
      let wait = d.interval * 1000; const end = Date.now() + d.expires * 1000;
      while ($('box').open && status.isConnected && Date.now() < end) {
        await new Promise((r) => setTimeout(r, wait));
        if (!$('box').open || !status.isConnected) return;
        const r = await source.finish(d.handle);
        if (r.waiting) { if (r.slower) wait += 5000; continue; }
        $('box').close(); await enter(r);
        if (r.fresh) welcome();
        return;
      }
      if ($('box').open && status.isConnected) status.textContent = 'The code has expired. Close this and start again.';
    } catch (e) { show('That did not work', el('p', { textContent: e.message })); }
  }
  // Shown once, when a new account is made.
  function welcome() {
    const [box, label] = consent(false), input = nameInput('newname'), err = el('p', { className: 'err', role: 'status' });
    const f = el('form', { className: 'stack' }, el('label', { htmlFor: 'newname', textContent: 'Your Unseen name. Friends use it to add you.' }), input, label, el('button', { className: 'main', textContent: 'Save' }), err);
    f.addEventListener('submit', async (e) => { e.preventDefault(); err.textContent = 'Saving'; try { take(await source.update({ name: input.value, share: box.checked })); $('box').close(); drawPeople(); } catch (x) { err.textContent = x.message; } });
    show('Welcome to Unseen', f, el('p', { className: 'soft', textContent: 'You can change both at any time under My account.' }));
  }
  // Put a fresh answer about my own account on the page.
  function take(d) {
    const i = state.people.findIndex((p) => p.name === state.mine);
    Object.assign(state, { mine: d.person.name, shared: d.shared, links: d.links, services: d.services });
    if (i >= 0) state.people[i] = { ...d.person, rewatch: state.people[i].rewatch };
  }
  const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 2 ? 'just now' : m < 60 ? m + ' minutes ago' : m < 120 ? '1 hour ago' : m < 2880 ? Math.floor(m / 60) + ' hours ago' : Math.floor(m / 1440) + ' days ago'; };
  function drawAccount(message = '') {
    const say = el('p', { className: 'err', role: 'status', textContent: message });
    const run = (f) => async () => { say.textContent = 'Working'; try { await f(); } catch (e) { say.textContent = e.message; if (e.code === 'reconnect') say.append(' ', press('Connect again', () => connect(undefined, true))); if (e.code === 'connect') gate(e.message); } };
    const change = (ask, done) => run(async () => { take(await source.update(ask())); drawPeople(); drawAccount(done); });
    // A button that asks once more before it acts.
    const sure = (text, yes, f, className = '') => { const b = press(text, () => { const y = press(yes, run(f), 'danger'); b.replaceWith(y); y.focus(); }, className); return b; };
    const label = (id) => state.services.find((s) => s.id === id)?.label || id;
    const linked = state.links.map((l) => el('li', {}, el('div', {}, el('b', { textContent: label(l.service) }), el('span', { textContent: `${l.name}. Updated ${ago(l.updated)}.` }), el('span', { className: 'ok', textContent: 'Signs you in on any device' })),
      el('div', { className: 'line' }, press('Update', change(() => ({ refresh: l.service }), label(l.service) + ' is up to date.')),
        state.links.length > 1 ? sure('Unlink', `Yes, unlink ${label(l.service)}`, async () => { take(await source.unlink(l.service)); drawPeople(); drawAccount(label(l.service) + ' is unlinked and its history is deleted.'); }) : null)));
    const more = state.services.filter((s) => !state.links.some((l) => l.service === s.id)).map((s) => el('li', {}, el('div', {}, el('b', { textContent: s.label }), el('span', { textContent: 'Not linked' })), press('Link ' + s.label, () => connect(s, true), 'main')));
    const [box, tick] = consent(state.shared);
    box.addEventListener('change', change(() => ({ share: box.checked }), 'Saved.'));
    const input = nameInput('myname'), f = el('form', { className: 'line' }, input, el('button', { textContent: 'Save name' }));
    f.addEventListener('submit', (e) => { e.preventDefault(); change(() => ({ name: input.value }), 'Saved. Friends now add you as ' + input.value.trim() + '.')(); });
    const left = async (title, text) => { state.people = []; state.mine = ''; save(); gate(); show(title, el('p', { textContent: text })); };
    $('me').replaceChildren(el('h1', { textContent: 'My account' }), say,
      el('section', {}, el('h2', { textContent: 'Linked services' }), el('ul', { className: 'links' }, ...linked, ...more), el('p', { className: 'soft' }, 'Is your history in Trakt, Letterboxd, IMDb, Simkl or TV Time? ', el('a', { href: 'import.html', textContent: 'Bring it in through MDBList' }), '.')),
      el('section', {}, el('h2', {}, el('label', { htmlFor: 'myname', textContent: 'Your Unseen name' })), f),
      el('section', {}, el('h2', { textContent: 'Sharing' }), tick),
      source.live ? el('section', {}, el('h2', { textContent: 'This account' }), el('div', { className: 'line' },
        press('Sign out', run(async () => { await source.signOut(false); await left('Signed out', 'Sign in again with any service you have linked.'); })),
        sure('Sign out everywhere', 'Yes, sign out every device', async () => { await source.signOut(true); await left('Signed out everywhere', 'Sign in again with any service you have linked.'); }),
        sure('Delete my account', 'Yes, delete everything', async () => { const d = await source.forget(); await left('Deleted', d.revoked ? 'Your data is deleted and the approval has ended.' : 'Your data is deleted. Also remove Unseen under your connected apps in MDBList Preferences.'); }))) : null);
  }
  async function enter(d) {
    $('gate').hidden = true; $('app').hidden = false; $('account').hidden = false;
    take(d);
    const old = saved() || [];
    state.people = [{ ...d.person, rewatch: old.some(([n, r]) => n === state.mine && r === true) }];
    const gone = [];
    for (const [n, r] of old) if (n !== state.mine) await add(String(n), r === true).catch(() => gone.push(n));
    drawPeople(); refresh();
    if (gone.length) show('Some people are missing', el('p', { textContent: `Could not add ${Engine.names(gone.map((name) => ({ name })))}. They may have turned off sharing.` }));
  }
  $('connect').addEventListener('click', () => connect());
  $('account').addEventListener('click', () => go('account'));

  (async () => {
    $('banner').hidden = source.live;
    if (source.live) {
      if (!source.connected) return gate();
      try { await enter(await source.me()); } catch (e) { gate(e.message); }
      return;
    }
    $('app').hidden = $('account').hidden = false; take(await source.me());
    for (const [n, r] of saved() || [['maya_sample'], ['leo_sample']]) await add(String(n), r === true).catch(() => {});
    drawPeople(); refresh();
  })();
}
