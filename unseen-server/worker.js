/* Unseen server (Cloudflare Worker + D1 database).
   Each person approves once on MDBList. We then read their history, favorites and watchlist,
   and other signed-in people can add them by username if they allowed it. Read-only scope. */
const API = 'https://api.mdblist.com';
const DAY = 86400000;
const STALE = DAY / 2;
const SESSION_LIFE = 180 * DAY;
const MAX_PAGES = 60;

class Fail extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

/* ---------- encryption and session codes ---------- */
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function aes(env) {
  if (!env.TOKEN_SECRET || env.TOKEN_SECRET.length < 32) throw new Fail(500, 'setup', 'The server is missing TOKEN_SECRET.');
  return crypto.subtle.importKey('raw', await sha(env.TOKEN_SECRET), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
// "use" is mixed in, so a value sealed for one purpose cannot be used for another.
async function seal(env, use, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(use) }, await aes(env), enc.encode(text));
  return b64(iv) + '.' + b64(new Uint8Array(body));
}
async function open(env, use, sealed) {
  const [iv, body] = String(sealed).split('.');
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: enc.encode(use) }, await aes(env), unb64(body)));
}

/* ---------- MDBList calls ---------- */
async function form(env, path, fields) {
  if (!env.MDBLIST_CLIENT_ID) throw new Fail(500, 'setup', 'The server is missing MDBLIST_CLIENT_ID.');
  // MDBList refuses the "; charset=UTF-8" that fetch adds by default, so the type is set by hand.
  const r = await fetch(API + path, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.MDBLIST_CLIENT_ID, ...fields }) });
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
}
async function get(token, path, params = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '' && v !== null) url.searchParams.set(k, v);
  const r = await fetch(url, { headers: { accept: 'application/json', authorization: 'Bearer ' + token } });
  if (r.status === 401) throw new Fail(401, 'reconnect', 'MDBList says the approval has ended. Connect again.');
  if (r.status === 404) throw new Fail(404, 'not_found', 'MDBList could not find that, or it is private.');
  if (r.status === 429) throw new Fail(429, 'busy', 'The MDBList request limit is reached. Try again later.');
  if (!r.ok) throw new Fail(502, 'mdblist', 'MDBList did not answer correctly (' + r.status + ').');
  return { body: await r.json(), next: r.headers.get('x-next-cursor') };
}
async function pages(token, path, params, limit = MAX_PAGES) {
  const all = { movies: [], shows: [] };
  let cursor;
  for (let i = 0; i < limit; i++) {
    const { body, next } = await get(token, path, { ...params, cursor });
    for (const k of ['movies', 'shows']) if (Array.isArray(body[k])) all[k].push(...body[k]);
    const following = body.pagination?.next_cursor || next;
    if (!following) {
      // A missing cursor while more pages exist would silently lose history.
      if (body.pagination?.has_more && limit === MAX_PAGES) throw new Fail(502, 'mdblist', 'MDBList did not send the full list.');
      return all;
    }
    if (following === cursor) throw new Fail(502, 'mdblist', 'MDBList repeated a page.');
    cursor = following;
  }
  if (limit === MAX_PAGES) throw new Fail(502, 'mdblist', 'This history is too long to read.');
  return all;
}

/* ---------- turn MDBList rows into our format ---------- */
export function keyOf(type, item) {
  const tmdb = item.ids?.tmdb ?? item.tmdb_id, imdb = item.ids?.imdb ?? item.imdb_id;
  return tmdb ? `${type}:${tmdb}` : imdb ? `${type}:${imdb}` : null;
}
const genresOf = (item) => (Array.isArray(item.genres) ? item.genres : Array.isArray(item.genre) ? item.genre : [])
  .map((g) => String(g?.title ?? g?.name ?? g).trim().toLowerCase()).filter(Boolean);
export function toTitle(type, item) {
  const key = keyOf(type, item);
  if (!key || !item.title) return null;
  const imdb = Array.isArray(item.ratings) ? item.ratings.find((r) => r?.source === 'imdb')?.score : undefined;
  const score = Number(item.score ?? item.score_average ?? imdb);
  const poster = typeof item.poster === 'string' && item.poster.startsWith('https://image.tmdb.org/') ? item.poster : undefined;
  return { key, type, title: String(item.title), year: Number(item.release_year ?? item.year) || 0, runtime: Number(item.runtime) || 0, genres: genresOf(item), score: score > 0 ? score : undefined, poster, imdb: /^tt\d+$/.test(item.ids?.imdb ?? item.imdb_id ?? '') ? (item.ids?.imdb ?? item.imdb_id) : undefined };
}
const toTitles = (all) => [...all.movies.map((x) => toTitle('movie', x)), ...all.shows.map((x) => toTitle('show', x))].filter(Boolean);

const EXTRA = 'genres,ratings,poster';
async function buildSnapshot(token) {
  const [m, s, fav, want] = await Promise.all([
    pages(token, '/sync/watched', { mediatype: 'movie', limit: 1000, append_to_response: 'genres' }),
    pages(token, '/sync/watched', { mediatype: 'show', limit: 1000, append_to_response: 'genres' }),
    pages(token, '/favorites/items', { limit: 1000 }),
    pages(token, '/watchlist/items', { limit: 1000, append_to_response: EXTRA }),
  ]);
  const seen = {}, genres = {};
  const note = (type, row, item, state) => {
    const key = keyOf(type, item);
    if (!key || seen[key]) return;
    seen[key] = state;
    for (const g of new Set([...genresOf(item), ...genresOf(row)])) genres[g] = (genres[g] || 0) + 1;
  };
  for (const row of m.movies) note('movie', row, row.movie ?? row, 'seen');
  for (const row of s.shows) {
    const show = row.show ?? row, total = Number(show.total_aired_episodes), done = Number(show.watched_episodes);
    note('show', row, show, total > 0 && done >= total ? 'seen' : 'part');
  }
  return { seen, genres, favorites: toKeys(fav), watchlist: toKeys(want), titles: toTitles(want) };
}
const toKeys = (all) => [...all.movies.map((x) => keyOf('movie', x.movie ?? x)), ...all.shows.map((x) => keyOf('show', x.show ?? x))].filter(Boolean);

/* ---------- stored people ---------- */
async function tokenFor(env, row) {
  if (row.expires - Date.now() > DAY) return open(env, 'access', row.access);
  if (!row.refresh) throw new Fail(401, 'reconnect', 'The MDBList approval has ended. Connect again.');
  const r = await form(env, '/oauth/token/', { grant_type: 'refresh_token', refresh_token: await open(env, 'refresh', row.refresh) });
  if (!r.ok || !r.body.access_token) {
    if (r.status >= 500 || r.status === 429) throw new Fail(502, 'mdblist', 'MDBList is not answering. Try again later.');
    throw new Fail(401, 'reconnect', 'The MDBList approval has ended. Connect again.');
  }
  const t = r.body;
  await env.DB.prepare('UPDATE people SET access=?, refresh=?, expires=? WHERE id=?')
    .bind(await seal(env, 'access', t.access_token), t.refresh_token ? await seal(env, 'refresh', t.refresh_token) : row.refresh, Date.now() + (Number(t.expires_in) || 3600) * 1000, row.id).run();
  return t.access_token;
}
async function refreshPerson(env, row) {
  const snapshot = JSON.stringify(await buildSnapshot(await tokenFor(env, row))), updated = Date.now();
  await env.DB.prepare('UPDATE people SET snapshot=?, updated=? WHERE id=?').bind(snapshot, updated, row.id).run();
  return { ...row, snapshot, updated };
}
const view = (row) => ({ name: row.name, history: 'full', updated: row.updated, ...JSON.parse(row.snapshot) });

async function me(env, req) {
  const code = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  const row = code && await env.DB.prepare('SELECT p.* FROM sessions s JOIN people p ON p.id = s.person WHERE s.hash=? AND s.expires>?').bind(b64(await sha(code)), Date.now()).first();
  if (!row) throw new Fail(401, 'connect', 'Connect your MDBList account first.');
  return row;
}

/* ---------- routes ---------- */
const routes = {
  // Step 1: ask MDBList for a code. The secret half goes to the browser encrypted.
  async 'POST /api/connect'(env) {
    const r = await form(env, '/oauth/device-authorization/', { scope: 'read' });
    const d = r.body;
    if (!r.ok || !d.device_code || !d.user_code) throw new Fail(502, 'mdblist', 'MDBList could not start the approval. Try again later.');
    return { code: d.user_code, link: d.verification_uri_complete || d.verification_uri, interval: Number(d.interval) || 5, expires: Number(d.expires_in) || 600, handle: await seal(env, 'device', d.device_code) };
  },
  // Step 2: the browser asks every few seconds if the person has approved.
  async 'POST /api/connect/finish'(env, req) {
    const { handle, share } = await req.json().catch(() => ({}));
    const device = await open(env, 'device', handle).catch(() => { throw new Fail(400, 'bad', 'That approval is not valid. Start again.'); });
    const r = await form(env, '/oauth/token/', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device });
    const t = r.body;
    if (t.error === 'authorization_pending' || t.error === 'slow_down') return { waiting: true, slower: t.error === 'slow_down' };
    if (!r.ok || !t.access_token) throw new Fail(400, 'denied', t.error === 'access_denied' ? 'The approval was refused on MDBList.' : 'The code has expired. Start again.');
    const { body: user } = await get(t.access_token, '/user');
    const id = Number(user.user_id ?? user.id), name = String(user.username || user.name || '');
    if (!id || !name) throw new Fail(502, 'mdblist', 'MDBList did not say who you are.');
    const row = { id, name, snapshot: JSON.stringify(await buildSnapshot(t.access_token)), updated: Date.now() };
    const code = b64(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.batch([
      env.DB.prepare('UPDATE people SET shared=0 WHERE name_lower=? AND id<>?').bind(name.toLowerCase(), id),
      env.DB.prepare('INSERT INTO people (id,name,name_lower,shared,access,refresh,expires,snapshot,updated) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,name_lower=excluded.name_lower,shared=excluded.shared,access=excluded.access,refresh=excluded.refresh,expires=excluded.expires,snapshot=excluded.snapshot,updated=excluded.updated')
        .bind(id, name, name.toLowerCase(), share === true ? 1 : 0, await seal(env, 'access', t.access_token), t.refresh_token ? await seal(env, 'refresh', t.refresh_token) : null, Date.now() + (Number(t.expires_in) || 3600) * 1000, row.snapshot, row.updated),
      env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()),
      env.DB.prepare('INSERT INTO sessions (hash,person,expires) VALUES (?,?,?)').bind(b64(await sha(code)), id, Date.now() + SESSION_LIFE),
    ]);
    return { session: code, shared: share === true, person: view(row) };
  },
  async 'GET /api/me'(env, req) {
    const row = await me(env, req);
    return { shared: !!row.shared, person: view(row) };
  },
  async 'POST /api/me'(env, req) {
    const row = await me(env, req);
    const body = await req.json().catch(() => ({}));
    if (typeof body.share === 'boolean') {
      await env.DB.prepare('UPDATE people SET shared=? WHERE id=?').bind(body.share ? 1 : 0, row.id).run();
      row.shared = body.share;
    }
    if (body.refresh && Date.now() - row.updated < 60000) return { shared: !!row.shared, person: view(row) };
    return { shared: !!row.shared, person: view(body.refresh ? await refreshPerson(env, row) : row) };
  },
  // Deletes everything we hold about this person and ends the approval on MDBList.
  async 'DELETE /api/me'(env, req) {
    const row = await me(env, req);
    let revoked = false;
    try { revoked = (await form(env, '/oauth/revoke_token/', { token: await open(env, row.refresh ? 'refresh' : 'access', row.refresh || row.access) })).ok; } catch { /* still delete our copy */ }
    await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE person=?').bind(row.id), env.DB.prepare('DELETE FROM people WHERE id=?').bind(row.id)]);
    return { deleted: true, revoked };
  },
  async 'GET /api/person'(env, req, url, ctx) {
    const self = await me(env, req);
    const name = (url.searchParams.get('name') || '').trim().toLowerCase();
    const row = name === self.name_lower ? self : await env.DB.prepare('SELECT * FROM people WHERE name_lower=? AND shared=1').bind(name).first();
    if (!row) throw new Fail(404, 'not_here', 'This person has not approved Unseen yet.');
    if (Date.now() - row.updated > STALE) ctx.waitUntil(refreshPerson(env, row).catch(() => {}));
    return view(row);
  },
  // Titles use the viewer's own approval, so each person uses their own MDBList quota.
  async 'GET /api/titles'(env, req, url) {
    const token = await tokenFor(env, await me(env, req));
    const q = (k) => url.searchParams.get(k) || undefined;
    const list = q('list');
    if (list) {
      const m = /^(?:https:\/\/)?(?:www\.)?mdblist\.com\/lists\/([\w.-]+)\/([\w.-]+)\/?$/i.exec(list);
      if (!m || m.slice(1).some((x) => /^\.+$/.test(x))) throw new Fail(400, 'bad', 'Use a link such as https://mdblist.com/lists/username/list-name');
      return { titles: toTitles(await pages(token, `/lists/${m[1]}/${m[2]}/items`, { limit: 1000, append_to_response: EXTRA }, 2)) };
    }
    const sort = ['tmdbpopular', 'imdbpopular', 'score', 'released'].includes(q('sort')) ? q('sort') : 'tmdbpopular';
    const params = { genre: q('genre'), genre_mode: q('mode') === 'and' ? 'and' : 'or', score_min: q('minScore'), runtime_max: q('maxRuntime'), year_min: q('fromYear'), sort, limit: 100, append_to_response: EXTRA };
    const types = ['movie', 'show'].filter((t) => !q('type') || q('type') === t);
    const got = await Promise.all(types.map((t) => pages(token, '/catalog/' + t, params, q('deep') ? 3 : 1)));
    return { titles: got.flatMap(toTitles) };
  },
  async 'GET /api/search'(env, req, url) {
    const text = (url.searchParams.get('q') || '').trim().slice(0, 80);
    if (text.length < 2) throw new Fail(400, 'bad', 'Type at least two letters.');
    const { body } = await get(await tokenFor(env, await me(env, req)), '/search/any', { query: text, limit: 50 });
    const rows = Array.isArray(body.search) ? body.search : [...(body.movies || []), ...(body.shows || [])];
    return { titles: rows.map((x) => toTitle((x.type ?? x.mediatype) === 'show' ? 'show' : 'movie', { ...x, ids: { tmdb: x.ids?.tmdb ?? x.ids?.tmdbid, imdb: x.ids?.imdb ?? x.ids?.imdbid } })).filter(Boolean) };
  },
};

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), origin = req.headers.get('origin');
    const headers = { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'origin', 'x-content-type-options': 'nosniff' };
    if (origin === env.ALLOWED_ORIGIN) Object.assign(headers, { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, DELETE', 'access-control-max-age': '86400' });
    const reply = (status, body) => new Response(body && JSON.stringify(body), { status, headers });
    try {
      if (origin !== env.ALLOWED_ORIGIN) throw new Fail(403, 'origin', 'This server only answers the Unseen website.');
      if (req.method === 'OPTIONS') return reply(204, null);
      if (env.LIMIT && !(await env.LIMIT.limit({ key: req.headers.get('cf-connecting-ip') || 'none' })).success) throw new Fail(429, 'busy', 'Too many requests. Wait a minute.');
      const route = Object.hasOwn(routes, `${req.method} ${url.pathname}`) && routes[`${req.method} ${url.pathname}`];
      if (!route) throw new Fail(404, 'not_found', 'No such address.');
      return reply(200, await route(env, req, url, ctx));
    } catch (e) {
      if (e instanceof Fail) return reply(e.status, { error: e.code, message: e.message });
      console.error(e);
      return reply(500, { error: 'server', message: 'Something broke on our side. Try again.' });
    }
  },
};
