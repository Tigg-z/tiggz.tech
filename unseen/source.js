/* Where people and titles come from. Both versions have the same functions, so the page does not care which one runs. */
(function () {
  'use strict';
  const nice = (g) => g.replace(/(^|[\s-])\w/g, (c) => c.toUpperCase());

  const sample = {
    live: false, connected: true,
    // A made-up account, so that the account page can be seen in the preview. Changes last until the page is closed.
    account: { shared: true, links: [{ service: 'mdblist', name: 'maya_sample', updated: Date.now() - 7200000 }], services: [{ id: 'mdblist', label: 'MDBList' }] },
    async me() { return { ...this.account, person: await this.person('maya_sample') }; },
    async update(change) { if ('share' in change) this.account.shared = change.share; if (change.refresh) this.account.links[0].updated = Date.now(); if (change.name) throw new Error('This preview cannot change the name.'); return this.me(); },
    async person(name) {
      const p = Sample.people.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!p) throw new Error('This preview has sample people only. Try ' + Sample.people.map((x) => x.name).join(', ') + '.');
      return structuredClone(p);
    },
    async titles(row) {
      let t = Sample.titles.filter((x) => (!row.type || x.type === row.type) && (!row.maxRuntime || x.runtime <= row.maxRuntime) && (!row.minScore || x.score >= row.minScore) && (!row.fromYear || x.year >= row.fromYear));
      const g = (row.genre || '').split(',').filter(Boolean);
      if (g.length) t = t.filter((x) => (row.mode === 'and' ? g.every((y) => x.genres.includes(y)) : g.some((y) => x.genres.includes(y))));
      if (row.list) t = [...t].sort((a, b) => b.score - a.score);
      return t;
    },
    search: async (q) => Sample.titles.filter((t) => t.title.toLowerCase().includes(q.toLowerCase())),
  };

  function live(base) {
    const KEY = 'unseen-session';
    let session = null;
    try { session = localStorage.getItem(KEY); } catch { /* storage blocked: stay connected until the tab closes */ }
    const keep = (s) => { session = s; try { if (s) localStorage.setItem(KEY, s); else localStorage.removeItem(KEY); } catch { /* same */ } };
    const call = async (method, path, body) => {
      let r;
      try {
        r = await fetch(base + path, { method, headers: { ...(session && { authorization: 'Bearer ' + session }), ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
      } catch { throw new Error('Could not reach the server. Check your connection.'); }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (d.error === 'connect') keep(null);
        throw Object.assign(new Error(d.message || 'Something went wrong.'), { code: d.error });
      }
      return d;
    };
    const cache = new Map();
    const titles = (path) => {
      if (!cache.has(path)) cache.set(path, call('GET', path).then((d) => d.titles).catch((e) => { cache.delete(path); throw e; }));
      return cache.get(path);
    };
    return {
      live: true,
      get connected() { return !!session; },
      start: (service, link) => call('POST', '/api/connect', { service, link }),
      async finish(handle) { const d = await call('POST', '/api/connect/finish', { handle }); if (d.session) keep(d.session); return d; },
      me: () => call('GET', '/api/me'),
      update: (change) => call('POST', '/api/me', change),
      async forget() { const d = await call('DELETE', '/api/me'); keep(null); return d; },
      unlink: (service) => call('DELETE', '/api/link?service=' + encodeURIComponent(service)),
      async signOut(everywhere) { await call('POST', '/api/signout', { everywhere }); keep(null); },
      person: (name, from) => call('GET', '/api/person?name=' + encodeURIComponent(name) + (from ? '&from=' + encodeURIComponent(from) : '')),
      titles(row) {
        const q = new URLSearchParams();
        for (const k of ['list', 'type', 'genre', 'mode', 'minScore', 'maxRuntime', 'fromYear', 'sort', 'deep']) if (row[k]) q.set(k, row[k]);
        return titles('/api/titles?' + q);
      },
      search: (q) => titles('/api/search?q=' + encodeURIComponent(q)),
    };
  }

  self.nice = nice;
  self.source = self.WATCH_SERVER ? live(self.WATCH_SERVER.replace(/\/$/, '')) : sample;
})();
