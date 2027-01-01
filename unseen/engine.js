/* Matching rules. No network and no screen code, so every rule can be tested alone.
   person: { name, rewatch, history: 'full'|'partial'|'none', seen: {key:'seen'|'part'}, favorites: [key], watchlist: [key], genres: {name: count} }
   title:  { key, type: 'movie'|'show', title, year, runtime, genres: [name], score } */
(function (root) {
  'use strict';

  const names = (people) => {
    const n = people.map((p) => p.name);
    return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
  };
  const has = (n) => (n === 1 ? 'has' : 'have');

  // The rewatch rule. A finished movie stays only if every person who has seen it
  // has rewatch on, or has it in their MDBList favorites. Shows are never hidden.
  function decide(title, people) {
    const seen = people.filter((p) => p.seen[title.key] === 'seen');
    const part = people.filter((p) => p.seen[title.key] === 'part');
    const fans = seen.filter((p) => p.favorites.includes(title.key));
    const blockers = title.type === 'movie' ? seen.filter((p) => !p.rewatch && !fans.includes(p)) : [];
    const labels = [];
    if (seen.length && seen.length === people.length && people.length > 1) labels.push('Rewatch for everyone');
    else if (seen.length) labels.push(names(seen) + ' ' + has(seen.length) + ' seen this');
    if (fans.length) labels.push('A favorite of ' + names(fans));
    if (part.length) labels.push(names(part) + (part.length === 1 ? ' is' : ' are') + ' part way');
    return { show: blockers.length === 0, blockers, seen, labels };
  }

  // 0 to 1: how much one person watches the best matching genre of this title.
  function taste(title, person) {
    const top = Math.max(0, ...Object.values(person.genres));
    if (!top) return null;
    return Math.max(0, ...title.genres.map((g) => person.genres[g] || 0)) / top;
  }

  function score(title, people) {
    const want = people.filter((p) => p.watchlist.includes(title.key));
    const reasons = [];
    let points = 0;
    if (want.length && want.length === people.length) {
      points += 40;
      reasons.push(people.length === 2 ? 'On both watchlists' : people.length === 1 ? 'On the watchlist' : 'On every watchlist');
    } else if (want.length) {
      points += 15;
      reasons.push('On the watchlist of ' + names(want));
    }
    // The lowest person counts, so one person's taste cannot win alone.
    const known = people.map((p) => taste(title, p)).filter((t) => t !== null);
    const shared = known.length ? Math.min(...known) : 0;
    points += 30 * shared;
    if (people.length > 1 && known.length === people.length && shared >= 0.6) {
      const g = title.genres.map((x) => [x, Math.min(...people.map((p) => p.genres[x] || 0))]).sort((a, b) => b[1] - a[1])[0];
      if (g && g[1] > 0) reasons.push((people.length === 2 ? 'You both watch ' : 'You all watch ') + g[0].replace(/(^|-)\w/g, (c) => c.toUpperCase()));
    }
    if (Number.isFinite(title.score)) points += 0.3 * Math.min(100, Math.max(0, title.score));
    return { points, reasons, shared };
  }

  function passes(title, f) {
    return (!f.type || title.type === f.type) &&
      (!f.genre || title.genres.includes(f.genre)) &&
      (!f.maxRuntime || (title.runtime > 0 && title.runtime <= f.maxRuntime)) &&
      (!f.minScore || (Number.isFinite(title.score) && title.score >= f.minScore)) &&
      (!f.fromYear || title.year >= f.fromYear);
  }

  // keepOrder is for ranked lists, such as IMDb top 100.
  function find(titles, people, filters = {}, keepOrder = false) {
    const picks = [], hidden = [], done = new Set();
    for (const t of titles) {
      if (done.has(t.key) || !passes(t, filters)) continue;
      done.add(t.key);
      const d = decide(t, people);
      if (!d.show) { hidden.push({ title: t, blockers: d.blockers }); continue; }
      const s = score(t, people);
      picks.push({ title: t, labels: d.labels, reasons: s.reasons, points: s.points, shared: s.shared });
    }
    if (!keepOrder) picks.sort((a, b) => b.points - a.points || a.title.title.localeCompare(b.title.title));
    return { picks, hidden, unsure: people.filter((p) => p.history !== 'full') };
  }

  const pickOne = (picks, random = Math.random) => {
    const top = picks.slice(0, 20);
    return top.length ? top[Math.min(top.length - 1, Math.floor(random() * top.length))] : null;
  };

  const api = { decide, score, passes, find, pickOne, names };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
