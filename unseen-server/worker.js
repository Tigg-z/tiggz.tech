/* Unseen server (Cloudflare Worker + D1 database).
   A person has one Unseen account with linked services. Any linked service signs them in on any device.
   We read history, favorites and watchlist from the links, and other signed-in people can add
   them by name if they allowed it. Read-only scope. */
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

/* ---------- services that can be linked ----------
   To add one, give it the same functions. Nothing else on the server knows which services exist. */
export const services = {
  mdblist: {
    label: 'MDBList',
    async start(env) {
      const r = await form(env, '/oauth/device-authorization/', { scope: 'read' }), d = r.body;
      if (!r.ok || !d.device_code || !d.user_code) throw new Fail(502, 'mdblist', 'MDBList could not start the approval. Try again later.');
      return { device: d.device_code, code: d.user_code, link: d.verification_uri_complete || d.verification_uri, interval: Number(d.interval) || 5, expires: Number(d.expires_in) || 600 };
    },
    // Gives { waiting } until the person has approved, then the tokens.
    async finish(env, device) {
      const r = await form(env, '/oauth/token/', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device }), t = r.body;
      if (t.error === 'authorization_pending' || t.error === 'slow_down') return { waiting: true, slower: t.error === 'slow_down' };
      if (!r.ok || !t.access_token) throw new Fail(400, 'denied', t.error === 'access_denied' ? 'The approval was refused on MDBList.' : 'The code has expired. Start again.');
      return t;
    },
    async who(token) {
      const { body: u } = await get(token, '/user');
      return { sid: String(u.user_id ?? u.id ?? ''), name: String(u.username || u.name || '') };
    },
    renew: (env, refresh) => form(env, '/oauth/token/', { grant_type: 'refresh_token', refresh_token: refresh }),
    revoke: async (env, token) => (await form(env, '/oauth/revoke_token/', { token })).ok,
    snapshot: buildSnapshot,
  },
};
const serviceOf = (id) => {
  if (typeof id !== 'string' || !Object.hasOwn(services, id)) throw new Fail(400, 'bad', 'Unseen cannot link that service.');
  return services[id];
};

/* ---------- accounts and their links ---------- */
const until = (t) => Date.now() + (Number(t.expires_in) || 3600) * 1000;
const linksOf = async (env, account) => (await env.DB.prepare('SELECT * FROM links WHERE account=? ORDER BY service').bind(account).all()).results;

async function tokenFor(env, link) {
  if (link.expires - Date.now() > DAY) return open(env, 'access', link.access);
  const service = services[link.service], ended = () => new Fail(401, 'reconnect', `The ${service.label} approval has ended. Connect again.`);
  if (!link.refresh) throw ended();
  const r = await service.renew(env, await open(env, 'refresh', link.refresh)), t = r.body;
  if (!r.ok || !t.access_token) throw r.status >= 500 || r.status === 429 ? new Fail(502, link.service, service.label + ' is not answering. Try again later.') : ended();
  await env.DB.prepare('UPDATE links SET access=?, refresh=?, expires=? WHERE service=? AND sid=?')
    .bind(await seal(env, 'access', t.access_token), t.refresh_token ? await seal(env, 'refresh', t.refresh_token) : link.refresh, until(t), link.service, link.sid).run();
  return t.access_token;
}
async function refreshLink(env, link) {
  const snapshot = JSON.stringify(await services[link.service].snapshot(await tokenFor(env, link))), updated = Date.now();
  await env.DB.prepare('UPDATE links SET snapshot=?, updated=? WHERE service=? AND sid=?').bind(snapshot, updated, link.service, link.sid).run();
  return { ...link, snapshot, updated };
}
// One person from all their links. A title is seen if any link says so, and "seen" beats "part".
export function view(account, links) {
  const out = { name: account.name, history: 'full', updated: Math.min(...links.map((l) => l.updated)), on: Object.fromEntries(links.map((l) => [l.service, l.name])), seen: {}, genres: {}, favorites: [], watchlist: [], titles: [] };
  const titles = new Map();
  for (const l of links) {
    const s = JSON.parse(l.snapshot);
    for (const [k, v] of Object.entries(s.seen)) if (out.seen[k] !== 'seen') out.seen[k] = v;
    for (const [g, n] of Object.entries(s.genres)) out.genres[g] = Math.max(out.genres[g] || 0, n);
    for (const k of ['favorites', 'watchlist']) out[k] = [...new Set([...out[k], ...s[k]])];
    for (const t of s.titles) if (!titles.has(t.key)) titles.set(t.key, t);
  }
  out.titles = [...titles.values()];
  return out;
}
const own = (account, links) => ({
  shared: !!account.shared, person: view(account, links),
  links: links.map((l) => ({ service: l.service, name: l.name, updated: l.updated })),
  services: Object.entries(services).map(([id, s]) => ({ id, label: s.label })),
});

async function sessionHash(req) {
  const code = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  return code && b64(await sha(code));
}
async function me(env, req) {
  const hash = await sessionHash(req);
  const account = hash && await env.DB.prepare('SELECT a.* FROM logins s JOIN accounts a ON a.id = s.account WHERE s.hash=? AND s.expires>?').bind(hash, Date.now()).first();
  if (!account) throw new Fail(401, 'connect', 'Sign in first.');
  return account;
}
async function signIn(env, account) {
  const code = b64(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM logins WHERE expires<?').bind(Date.now()),
    env.DB.prepare('INSERT INTO logins (hash,account,expires) VALUES (?,?,?)').bind(b64(await sha(code)), account, Date.now() + SESSION_LIFE),
  ]);
  return code;
}
// Titles come from MDBList, so the viewer needs that link.
async function viewerToken(env, req) {
  const link = (await linksOf(env, (await me(env, req)).id)).find((l) => l.service === 'mdblist');
  if (!link) throw new Fail(409, 'need_mdblist', 'Link MDBList on your account page to load titles.');
  return tokenFor(env, link);
}
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{1,29}$/u;
// The name on the service is the first suggestion. If somebody has it already, add a number.
async function freeName(env, wanted) {
  const clean = wanted.normalize('NFC').replace(/[^\p{L}\p{N}_.-]/gu, '').replace(/^[_.-]+/, '').slice(0, 24), base = NAME.test(clean) ? clean : 'viewer';
  for (let i = 1; i < 50; i++) {
    const name = i === 1 ? base : `${base}-${i < 10 ? i : 1000 + crypto.getRandomValues(new Uint16Array(1))[0]}`;
    if (!(await env.DB.prepare('SELECT 1 FROM accounts WHERE name_lower=?').bind(name.toLowerCase()).first())) return name;
  }
  throw new Fail(500, 'server', 'Could not find a free name. Try again.');
}
// End the approval on the service. Our copy is deleted even if the service does not answer.
async function endApproval(env, link) {
  try { return await services[link.service].revoke(env, await open(env, link.refresh ? 'refresh' : 'access', link.refresh || link.access)); } catch { return false; }
}

/* ---------- routes ---------- */
const routes = {
  // Step 1: ask the service for a code. The secret half goes to the browser encrypted.
  // "link" means: add this service to the account that is signed in.
  async 'POST /api/connect'(env, req) {
    const { service = 'mdblist', link } = await req.json().catch(() => ({}));
    const s = serviceOf(service), account = link === true ? (await me(env, req)).id : null;
    const { device, ...shown } = await s.start(env);
    return { ...shown, handle: await seal(env, 'device', JSON.stringify({ service, account, device })) };
  },
  // Step 2: the browser asks every few seconds if the person has approved.
  async 'POST /api/connect/finish'(env, req) {
    const { handle } = await req.json().catch(() => ({}));
    const h = await open(env, 'device', handle).then(JSON.parse).catch(() => { throw new Fail(400, 'bad', 'That approval is not valid. Start again.'); });
    const s = serviceOf(h.service);
    // The approval for a link only works in the account that asked for it.
    let account = h.account ? await me(env, req) : null;
    if (account && account.id !== h.account) throw new Fail(403, 'bad', 'You have switched accounts. Start again.');
    const t = await s.finish(env, h.device);
    if (t.waiting) return t;
    const { sid, name } = await s.who(t.access_token);
    if (!sid || !name) throw new Fail(502, h.service, s.label + ' did not say who you are.');
    const old = await env.DB.prepare('SELECT * FROM links WHERE service=? AND sid=?').bind(h.service, sid).first();
    if (account) {
      if (old && old.account !== account.id) throw new Fail(409, 'taken', `${name} on ${s.label} already belongs to another Unseen account. Nothing has changed.`);
      const mine = (await linksOf(env, account.id)).find((l) => l.service === h.service);
      if (mine && mine.sid !== sid) throw new Fail(409, 'taken', `Your account already has ${mine.name} on ${s.label}. Nothing has changed.`);
    } else if (old) account = await env.DB.prepare('SELECT * FROM accounts WHERE id=?').bind(old.account).first();
    const snapshot = JSON.stringify(await s.snapshot(t.access_token)), fresh = !account;
    if (fresh) {
      const free = await freeName(env, name);
      account = { id: crypto.randomUUID(), name: free, name_lower: free.toLowerCase(), shared: 0 };
    }
    await env.DB.batch([
      ...(fresh ? [env.DB.prepare('INSERT INTO accounts (id,name,name_lower,shared,created) VALUES (?,?,?,0,?)').bind(account.id, account.name, account.name_lower, Date.now())] : []),
      // A name on a service can move to another person. The newest owner is the one that a search finds.
      env.DB.prepare("UPDATE links SET name_lower='' WHERE service=? AND name_lower=? AND sid<>?").bind(h.service, name.toLowerCase(), sid),
      env.DB.prepare('INSERT INTO links (service,sid,account,name,name_lower,access,refresh,expires,snapshot,updated) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(service,sid) DO UPDATE SET name=excluded.name,name_lower=excluded.name_lower,access=excluded.access,refresh=excluded.refresh,expires=excluded.expires,snapshot=excluded.snapshot,updated=excluded.updated')
        .bind(h.service, sid, account.id, name, name.toLowerCase(), await seal(env, 'access', t.access_token), t.refresh_token ? await seal(env, 'refresh', t.refresh_token) : null, until(t), snapshot, Date.now()),
    ]);
    return { ...own(account, await linksOf(env, account.id)), fresh, ...(!h.account && { session: await signIn(env, account.id) }) };
  },
  async 'GET /api/me'(env, req) {
    const account = await me(env, req);
    return own(account, await linksOf(env, account.id));
  },
  async 'POST /api/me'(env, req) {
    const account = await me(env, req), body = await req.json().catch(() => ({}));
    if (typeof body.name === 'string' && body.name.trim() !== account.name) {
      const name = body.name.trim().normalize('NFC');
      if (!NAME.test(name)) throw new Fail(400, 'name', 'Use 2 to 30 letters or numbers. You can also use . _ and -');
      const taken = () => new Fail(409, 'name', 'Somebody already uses that name.');
      if (await env.DB.prepare('SELECT 1 FROM accounts WHERE name_lower=? AND id<>?').bind(name.toLowerCase(), account.id).first()) throw taken();
      // The database also refuses a double name, if two people ask at the same moment.
      await env.DB.prepare('UPDATE accounts SET name=?, name_lower=? WHERE id=?').bind(name, name.toLowerCase(), account.id).run().catch((e) => { throw /UNIQUE/i.test(String(e)) ? taken() : e; });
      account.name = name;
    }
    if (typeof body.share === 'boolean') {
      await env.DB.prepare('UPDATE accounts SET shared=? WHERE id=?').bind(body.share ? 1 : 0, account.id).run();
      account.shared = body.share;
    }
    let links = await linksOf(env, account.id);
    if (body.refresh) links = await Promise.all(links.map((l) => ((body.refresh === true || body.refresh === l.service) && Date.now() - l.updated >= 60000 ? refreshLink(env, l) : l)));
    return own(account, links);
  },
  // Removes one service with its history. The last one stays, because it is the way back in.
  async 'DELETE /api/link'(env, req, url) {
    const account = await me(env, req), links = await linksOf(env, account.id);
    const link = links.find((l) => l.service === url.searchParams.get('service'));
    if (!link) throw new Fail(404, 'not_found', 'That service is not linked.');
    if (links.length < 2) throw new Fail(409, 'last', 'This is your only way to sign in. Link another service first, or delete your account.');
    // Checked again inside the delete, so two requests at once cannot remove both.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM links WHERE service=? AND sid=? AND (SELECT count(*) FROM links WHERE account=?)>1').bind(link.service, link.sid, account.id),
      env.DB.prepare('DELETE FROM logins WHERE account=? AND hash<>?').bind(account.id, await sessionHash(req)),
    ]);
    const left = await linksOf(env, account.id), gone = !left.some((l) => l.service === link.service);
    return { ...own(account, left), revoked: gone && await endApproval(env, link) };
  },
  async 'POST /api/signout'(env, req) {
    const account = await me(env, req), { everywhere } = await req.json().catch(() => ({}));
    await (everywhere === true ? env.DB.prepare('DELETE FROM logins WHERE account=?').bind(account.id) : env.DB.prepare('DELETE FROM logins WHERE hash=?').bind(await sessionHash(req))).run();
    return { signedOut: true };
  },
  // Deletes everything we hold about this person and ends every approval.
  async 'DELETE /api/me'(env, req) {
    const account = await me(env, req), links = await linksOf(env, account.id);
    await env.DB.batch(['DELETE FROM logins WHERE account=?', 'DELETE FROM links WHERE account=?', 'DELETE FROM accounts WHERE id=?'].map((q) => env.DB.prepare(q).bind(account.id)));
    return { deleted: true, revoked: (await Promise.all(links.map((l) => endApproval(env, l)))).every(Boolean) };
  },
  // Find a person by Unseen name, or by their name on a service (from=mdblist).
  async 'GET /api/person'(env, req, url, ctx) {
    const self = await me(env, req), from = url.searchParams.get('from');
    const name = (url.searchParams.get('name') || '').trim().normalize('NFC').toLowerCase();
    if (from) serviceOf(from);
    const found = name && await (from
      ? env.DB.prepare('SELECT a.* FROM links l JOIN accounts a ON a.id=l.account WHERE l.service=? AND l.name_lower=?').bind(from, name)
      : env.DB.prepare('SELECT * FROM accounts WHERE name_lower=?').bind(name)).first();
    // The same answer for "not here" and "does not share", so nobody can test who has an account.
    if (!found || (!found.shared && found.id !== self.id)) throw new Fail(404, 'not_here', 'Nobody with that name shares on Unseen.');
    const links = await linksOf(env, found.id);
    for (const l of links) if (Date.now() - l.updated > STALE) ctx.waitUntil(refreshLink(env, l).catch(() => {}));
    return view(found, links);
  },
  // Titles use the viewer's own approval, so each person uses their own MDBList quota.
  async 'GET /api/titles'(env, req, url) {
    const token = await viewerToken(env, req);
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
    const { body } = await get(await viewerToken(env, req), '/search/any', { query: text, limit: 50 });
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
