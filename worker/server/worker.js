// Souls & Acquisitions: the challenge server (0.101). Runs inside the website's Cloudflare Worker under /api, with a D1 database.
// Issues the seeds (so future ones cannot be guessed), counts attempts, files scores, serves the boards and keeps the archive.
// The database sets itself up on first use (SCHEMA below): it makes its own secret seed salt and its own key for Steam ids.
// The game plays every battle on the player's computer. Until its decision log can be replayed here, scores are filed as sent (verified = 0).
//
// Public (JSON):
//   GET  /challenges                  -> {open, challenges: {project, audit, skirmish}}   the challenges running now
//   GET  /board/<mode>/<period>       -> {challenge, rows, me, total}   ?limit=1..100 (10), ?svg=1 adds each logo as SVG
//   GET  /archive/<mode>              -> {rows, more}   closed periods, newest first; ?before=<opens>, ?limit=1..50 (20), ?svg=1
// Signing in (only while CHALLENGES_OPEN = "1"):
//   GET  /auth/link?link=<sha256 of the game's secret>   the page the game opens (web and Windows): shows the game's code, then goes to Steam
//   POST /auth/claim {secret}         -> {token}, or 202 {wait} until that sign-in is done. The game asks every few seconds.
//   POST /auth/steam {ticket}         -> {token}   Windows: a ticket from GetAuthTicketForWebApi("acquiresouls")
//   POST /auth/test {name}            -> {token}   only while TEST_LOGIN is set ("1" locally, the sha256 of a one-time {key} for a short test of the live server); with {link} it stands in for Steam on the page above
//   POST /auth/logout
// Signed in (Authorization: Bearer <token>):
//   GET /me, DELETE /me (deletes the player and everything filed), POST /profile {company, logo, manager}
//   POST /challenge/start {mode}      -> {attempt, seed, period, day}
//   POST /challenge/submit {attempt, score, years?, weight?, spent?, escalation?, platform, version, log?} -> {rank, total}
//   PUT  /challenge/save {mode, period, body} and GET /challenge/save?mode=audit   (Endless Audit runs across machines)
import CH from '../web/challenge.js';
import HQ from '../web/hq.js';
import GAME from '../data/hellco_data.json';
import BATTLE from '../data/battle_data.json';

const DATA = { ...GAME, battle: BATTLE };
const MODES = ['skirmish', 'project', 'audit'];
const DAY = 86400000;
const MAX_LOG = 1500000;   // D1 rows hold 2 MB
const STEAM_OPENID = 'https://steamcommunity.com/openid/login';
const STEAM_IDENTITY = 'acquiresouls';
// Scores far beyond what the game can produce are refused outright (a cheap guard until the replay check runs).
const MAX_SCORE = { skirmish: 5000, project: 200000, audit: 5000000 };
const OPEN = (env) => env.CHALLENGES_OPEN === '1';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  // id: 'steam:<keyed hash of the Steam id>'. The Steam id itself is never stored.
  "CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, company TEXT NOT NULL DEFAULT '', logo TEXT, manager TEXT NOT NULL DEFAULT '', banned INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)",
  'CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, player TEXT NOT NULL, expires INTEGER NOT NULL)',
  // Finished sign-ins waiting for their game: link = the sha256 of a secret only that game knows.
  'CREATE TABLE IF NOT EXISTS links (link TEXT PRIMARY KEY, player TEXT NOT NULL, expires INTEGER NOT NULL)',
  // Each period as it was played: its seed, its brief (kept, so a later version cannot change it) and, once closed, its result.
  'CREATE TABLE IF NOT EXISTS periods (mode TEXT NOT NULL, period TEXT NOT NULL, opens INTEGER NOT NULL, closes INTEGER NOT NULL, seed INTEGER NOT NULL, brief TEXT NOT NULL, result TEXT, PRIMARY KEY (mode, period))',
  'CREATE INDEX IF NOT EXISTS periods_time ON periods (mode, opens)',
  `CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY, player TEXT NOT NULL, mode TEXT NOT NULL, period TEXT NOT NULL, day TEXT NOT NULL, seed INTEGER NOT NULL, started INTEGER NOT NULL,
    filed INTEGER, score REAL, years INTEGER, weight REAL, spent REAL, escalation INTEGER, platform TEXT, version TEXT, verified INTEGER NOT NULL DEFAULT 0, log TEXT)`,
  'CREATE INDEX IF NOT EXISTS attempts_board ON attempts (mode, period, filed)',
  'CREATE INDEX IF NOT EXISTS attempts_player ON attempts (player, mode, period)',
  // One open attempt per player, floor and period, whatever arrives at the same moment.
  'CREATE UNIQUE INDEX IF NOT EXISTS attempts_open ON attempts (player, mode, period) WHERE filed IS NULL',
  'CREATE TABLE IF NOT EXISTS saves (player TEXT NOT NULL, mode TEXT NOT NULL, period TEXT NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (player, mode, period))',
];

// ---------- helpers ----------
class Refuse extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const token = () => hex(crypto.getRandomValues(new Uint8Array(24)));
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
async function hmac(key, s) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(s)));
}
// Any page may ask: nothing here rides on cookies, only on the token the game sends.
function json(env, req, body, status = 200, cache = 'no-store') {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': cache, Vary: 'Authorization', 'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Max-Age': '86400' } });
}
// The sign-in pages, in the website's own look. `inner` is ours: nothing from the request goes in unchecked.
function page(title, inner, status = 200) {
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} — Souls &amp; Acquisitions</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/css/site.css"></head>
<body class="si"><main class="si-card"><p class="si-slip"><span>Hell Co. · Board of Review</span><span>Form 5-S</span></p><h1>${title}</h1>${inner}</main></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
}
const num = (v, max) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0; };
const int = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f<>\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
// The logo is five numbers picking from the game's own shapes and colours: nothing else is kept.
function cleanLogo(l) {
  if (!l || typeof l !== 'object') return null;
  const C = DATA.hq.company, i = (v, list) => int(v, 0, (list || [1]).length - 1, 0);
  return { shape: i(l.shape, C.shapes), emblem: i(l.emblem, C.emblems), primary: i(l.primary, C.colors), secondary: i(l.secondary, C.colors), trim: i(l.trim, C.trims) };
}
// Names with a blocked word (BLOCKED_WORDS, comma separated) are redacted, as Hell Co. would.
function decent(env, s, other) {
  const flat = s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return String(env.BLOCKED_WORDS || '').toLowerCase().split(',').map((w) => w.trim()).filter(Boolean).some((w) => flat.includes(w)) ? other : s;
}

// ---------- the database: made on first use ----------
const ready = new WeakMap();
async function setup(env) {
  if (!env.DB) return null;
  if (!ready.has(env.DB)) ready.set(env.DB, (async () => {
    for (const s of SCHEMA) await env.DB.prepare(s).run();
    for (const k of ['seed_salt', 'player_key']) await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(k, token()).run();
    const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
    return Object.fromEntries(results.map((r) => [r.key, r.value]));
  })().catch((e) => { ready.delete(env.DB); throw e; }));
  return ready.get(env.DB);
}

// ---------- periods ----------
function publicBrief(b, p) {
  const L = DATA.challenges.loadouts.find((l) => l.id === b.loadout), level = DATA.levels.find((l) => String(l.id) === String(b.level));
  const out = { mode: b.mode, period: p.id, opens: p.opens, closes: p.closes, title: b.title };
  if (b.mode === 'audit') return out;
  Object.assign(out, { level: b.level, levelName: level ? level.name.replace(/^.*: /, '') : '', kit: b.loadoutName, divisions: L.factions.map((f) => DATA.factions[f].name) });
  if (b.mode === 'project') out.rules = b.rules.map((r) => ({ name: r.name, text: r.text }));
  else { out.region = b.regionName; out.terrain = (DATA.battle.terrains[b.terrain] || {}).name || b.terrain; }
  return out;
}
async function current(env, mode, now) {
  const p = CH.period(DATA, mode, now), S = await setup(env);
  if (!S) { const seed = CH.seedOf(DATA, mode, p.id); return { ...p, seed, brief: publicBrief(CH.brief(DATA, mode, seed), p) }; }   // no database: the game's own seed
  const get = () => env.DB.prepare('SELECT * FROM periods WHERE mode = ? AND period = ?').bind(mode, p.id).first();
  let row = await get();
  if (!row) {
    const seed = CH.seedOf(DATA, mode, p.id, S.seed_salt);
    await env.DB.prepare('INSERT OR IGNORE INTO periods (mode, period, opens, closes, seed, brief) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(mode, p.id, p.opens, p.closes, seed, JSON.stringify(publicBrief(CH.brief(DATA, mode, seed), p))).run();
    row = await get();
  }
  return { ...p, seed: row.seed, brief: JSON.parse(row.brief) };
}

// ---------- the board: each player's best filed attempt of the period, ranked as the game ranks them (CH.compare) ----------
async function board(env, mode, period, me, limit = 10, svg = false) {
  const { results } = await env.DB.prepare(`SELECT a.player, a.day, a.filed, a.score, a.years, a.weight, a.spent, a.escalation, a.platform, a.version, a.verified, p.company, p.logo, p.manager
    FROM attempts a JOIN players p ON p.id = a.player WHERE a.mode = ? AND a.period = ? AND a.filed IS NOT NULL AND p.banned = 0`).bind(mode, period).all();
  const best = new Map(), tries = new Map();
  results.forEach((x) => {
    tries.set(x.player, (tries.get(x.player) || 0) + 1);
    const e = { player: x.player, company: x.company || 'Unnamed subsidiary', logo: x.logo ? cleanLogo(JSON.parse(x.logo)) : null, manager: x.manager, score: x.score || 0, years: x.years || 0, weight: x.weight, spent: x.spent, escalation: x.escalation || 0,
      at: x.filed, day: x.day, platform: x.platform, version: x.version, verified: !!x.verified };
    const b = best.get(x.player);
    if (!b || CH.compare(mode, e, b) < 0) best.set(x.player, e);
  });
  const rows = [...best.values()].sort((a, b) => CH.compare(mode, a, b)).map((x, i) => ({ ...x, tries: tries.get(x.player), rank: i + 1 }));
  const mine = me ? rows.find((x) => x.player === me) : null;
  const strip = ({ player, ...rest }) => ({ ...rest, ...(svg ? { svg: HQ.logoSvg(DATA, rest.logo) } : {}), me: !!(me && player === me) });
  return { rows: rows.slice(0, limit).map(strip), me: mine ? strip(mine) : null, total: rows.length };
}

// Closed periods, newest first, each with its brief, its winner and how many filed. The result is kept until something changes it.
async function archive(env, mode, now, before, limit, svg) {
  const { results } = await env.DB.prepare('SELECT * FROM periods WHERE mode = ? AND closes <= ? AND opens < ? ORDER BY opens DESC LIMIT ?').bind(mode, now, before, limit + 1).all();
  const rows = [];
  for (const r of results.slice(0, limit)) {
    let res = r.result ? JSON.parse(r.result) : null;
    if (!res) {
      const b = await board(env, mode, r.period, null, 1), w = b.rows[0];
      res = { total: b.total, winner: w ? { company: w.company, manager: w.manager, logo: w.logo, score: w.score, years: w.years } : null };
      await env.DB.prepare('UPDATE periods SET result = ? WHERE mode = ? AND period = ?').bind(JSON.stringify(res), mode, r.period).run();
    }
    if (svg && res.winner) res.winner.svg = HQ.logoSvg(DATA, res.winner.logo);
    rows.push({ ...JSON.parse(r.brief), ...res });
  }
  return { rows, more: results.length > limit };
}

// ---------- players ----------
async function session(env, req) {
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (!t) return null;
  const s = await env.DB.prepare('SELECT player, expires FROM sessions WHERE token = ?').bind(await sha(t)).first();
  if (!s || s.expires < Date.now()) return null;
  const p = await env.DB.prepare('SELECT * FROM players WHERE id = ?').bind(s.player).first();
  return p && !p.banned ? p : null;
}
async function newSession(env, player) {
  await env.DB.prepare('INSERT OR IGNORE INTO players (id, created) VALUES (?, ?)').bind(player, Date.now()).run();
  const t = token();
  await env.DB.prepare('INSERT INTO sessions (token, player, expires) VALUES (?, ?, ?)').bind(await sha(t), player, Date.now() + 30 * DAY).run();   // only the token's hash is kept
  return t;
}
const steamPlayer = async (env, id64) => 'steam:' + (await hmac((await setup(env)).player_key, String(id64))).slice(0, 40);

// Windows: the ticket the Steam client gave the game, checked with Valve.
async function steamTicket(env, ticket) {
  if (!/^[0-9a-f]{20,5000}$/i.test(ticket)) return null;
  const u = new URL('https://partner.steam-api.com/ISteamUserAuth/AuthenticateUserTicket/v1/');
  Object.entries({ key: env.STEAM_WEB_API_KEY, appid: env.STEAM_APP_ID, ticket, identity: STEAM_IDENTITY }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u); if (!r.ok) return null;
  const p = ((await r.json().catch(() => ({}))).response || {}).params;
  return p && p.result === 'OK' && /^\d{17}$/.test(p.steamid || '') ? p.steamid : null;
}

// Web and Windows: "Sign in through Steam" (OpenID 2.0). It needs no Steam app and no key.
// The game makes a secret and opens /auth/link with its hash. The page shows the start of that hash, which the game shows too, so nobody
// signs in for a game that is not theirs. After Steam, the hash is stored with the player, and the game trades its secret for a token.
const LINK = /^[0-9a-f]{64}$/;
const linkOf = (url) => { const l = url.searchParams.get('link') || ''; if (!LINK.test(l)) throw new Refuse(400, 'Unknown sign-in.'); return l; };
const again = '<p>Go back to the game and press <b>Sign in with Steam</b> again.</p>';
function linkPage(url, base) {
  const l = url.searchParams.get('link') || '';
  if (!LINK.test(l)) return page('This link is incomplete', again, 400);
  return page('Sign in to the Board', `<p>Your game shows this code:</p><p class="si-code">${l.slice(0, 6).toUpperCase()}</p><p>If it shows a different one, or you did not start this from the game, close this page.</p>
<p><a class="btn red" href="${new URL(base).pathname}/auth/steam/login?link=${l}">Continue to Steam</a></p>
<p class="si-fine">You sign in on Steam’s own page; we never see your password. We keep a scrambled form of your Steam ID, your company and manager names, and your results. Everyone can see the names and the results. <a href="/privacy" target="_blank" rel="noopener">Privacy</a></p>`);
}
const callback = (base, link) => { const u = new URL(base + '/auth/steam/callback'); u.searchParams.set('link', link); return u.href; };
function steamLogin(url, base) {
  const to = new URL(STEAM_OPENID);
  Object.entries({ 'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'checkid_setup', 'openid.return_to': callback(base, linkOf(url)), 'openid.realm': url.origin,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select', 'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select' }).forEach(([k, v]) => to.searchParams.set(k, v));
  return Response.redirect(to.href, 302);
}
const finishLink = (env, link, player) => env.DB.prepare('INSERT OR REPLACE INTO links (link, player, expires) VALUES (?, ?, ?)').bind(link, player, Date.now() + 600000).run();
async function steamCallback(env, url, base) {
  const link = linkOf(url), q = (k) => url.searchParams.get('openid.' + k) || '';
  if (q('mode') !== 'id_res') return page('Sign-in cancelled', '<p>Nothing was filed.</p>' + again);
  const id = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(q('claimed_id')), signed = q('signed').split(',');
  // The answer must be Steam's, for this sign-in and signed over everything we read; then Steam itself confirms it (once).
  const mine = q('op_endpoint') === STEAM_OPENID && q('return_to') === callback(base, link) && q('identity') === q('claimed_id') && ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce'].every((k) => signed.includes(k));
  if (id && mine) {
    const form = new URLSearchParams(); url.searchParams.forEach((v, k) => { if (k.startsWith('openid.')) form.set(k, v); }); form.set('openid.mode', 'check_authentication');
    const r = await fetch(STEAM_OPENID, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    if (r.ok && /^is_valid:true$/m.test(await r.text())) {
      await finishLink(env, link, await steamPlayer(env, id[1]));
      return page('You are on file', '<p>Go back to the game. It will notice in a few seconds.</p><p class="si-fine">You can close this page.</p>');
    }
  }
  return page('Steam did not confirm that', again, 401);
}

// ---------- requests ----------
// base: where the API lives, e.g. https://acquiresouls.com/api
export async function handle(req, env, base) {
  const url = new URL(req.url), B = base || url.origin, prefix = new URL(B).pathname.replace(/\/+$/, ''), now = Date.now();
  const path = url.pathname.slice(prefix.length).replace(/\/+$/, ''), is = (m, p) => req.method === m && path === p;
  const send = (body, status, cache) => json(env, req, body, status, cache), no = (msg, status = 400) => { throw new Refuse(status, msg); };
  try {
    if (req.method === 'OPTIONS') return send({});
    if (Number(req.headers.get('Content-Length') || 0) > 4000000) no('Too large.', 413);

    if (is('GET', '/challenges')) {
      const out = {};
      for (const m of ['project', 'audit', 'skirmish']) {
        // game: the brief as the game itself builds it, for its rules memo. The seeds stay here until an attempt starts.
        const p = await current(env, m, now), { seed, rules, ...game } = CH.brief(DATA, m, p.seed);
        if (rules) game.rules = rules.map(({ id, name, text }) => ({ id, name, text }));
        out[m] = { ...p.brief, game };
      }
      return send({ open: OPEN(env) && !!env.DB, now, challenges: out }, 200, 'public, max-age=60');
    }
    if (!env.DB) no('The Board has no filing cabinet yet.', 503);
    await setup(env);
    const svg = url.searchParams.get('svg') === '1';
    const bm = /^\/board\/(skirmish|project|audit)\/([DW]\d{4}-\d{2}(?:-\d{2})?)$/.exec(path);
    if (bm && req.method === 'GET') {
      if (CH.period(DATA, bm[1], now).id === bm[2]) await current(env, bm[1], now);
      const p = await env.DB.prepare('SELECT brief FROM periods WHERE mode = ? AND period = ?').bind(bm[1], bm[2]).first();
      if (!p) no('Nothing on file for that period.', 404);
      const me = await session(env, req);
      return send({ challenge: JSON.parse(p.brief), ...(await board(env, bm[1], bm[2], me && me.id, int(url.searchParams.get('limit'), 1, 100, 10), svg)) }, 200, me ? 'no-store' : 'public, max-age=30');
    }
    const am = /^\/archive\/(skirmish|project|audit)$/.exec(path);
    if (am && req.method === 'GET') return send(await archive(env, am[1], now, int(url.searchParams.get('before'), 0, 9e15, 9e15), int(url.searchParams.get('limit'), 1, 50, 20), svg), 200, 'public, max-age=60');

    if (!OPEN(env)) { if (is('GET', '/auth/link')) return page('Not open yet', '<p>The boards open soon after the full game launches.</p>', 503); no('The boards open soon after the full game launches.', 503); }
    if (is('GET', '/auth/link')) return linkPage(url, B);
    if (is('GET', '/auth/steam/login')) return steamLogin(url, B);
    if (is('GET', '/auth/steam/callback')) return await steamCallback(env, url, B);
    const body = (req.method === 'POST' || req.method === 'PUT') ? (await req.json().catch(() => null)) || {} : {};
    if (is('POST', '/auth/claim')) {
      const secret = String(body.secret || '');
      if (secret.length < 32) no('Unknown sign-in.');
      const c = await env.DB.prepare('DELETE FROM links WHERE link = ? RETURNING player, expires').bind(await sha(secret)).first();
      if (!c) return send({ wait: true }, 202);
      if (c.expires < now) no('That sign-in has expired. Try again.', 410);
      return send({ token: await newSession(env, c.player) });
    }
    if (is('POST', '/auth/steam')) {
      if (!env.STEAM_APP_ID || !env.STEAM_WEB_API_KEY) no('Steam sign-in for Windows is not set up yet.', 503);
      const id = await steamTicket(env, String(body.ticket || ''));
      if (!id) no('Steam did not recognise that ticket.', 401);
      return send({ token: await newSession(env, await steamPlayer(env, id)) });
    }
    if (is('POST', '/auth/test')) {
      // '1' for a local server only; on the live one, the sha256 of a one-time key that the caller must send.
      if (env.TEST_LOGIN !== '1' && !(LINK.test(env.TEST_LOGIN || '') && await sha(String(body.key || '')) === env.TEST_LOGIN)) no('Test sign-in is closed.', 403);
      const name = String(body.name || '').replace(/[^\w .-]/g, '').slice(0, 32);
      if (!name) no('A name, please.');
      if (LINK.test(body.link || '')) { await finishLink(env, body.link, 'test:' + name.toLowerCase()); return send({ ok: true }); }
      return send({ token: await newSession(env, 'test:' + name.toLowerCase()) });
    }

    const me = await session(env, req);
    if (!me) no('Sign in first.', 401);
    if (is('POST', '/auth/logout')) {
      await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(await sha(req.headers.get('Authorization').replace(/^Bearer /, ''))).run();
      return send({ ok: true });
    }
    if (is('GET', '/me')) return send({ company: me.company, manager: me.manager, logo: me.logo ? JSON.parse(me.logo) : null });
    if (is('DELETE', '/me')) {
      await env.DB.prepare('UPDATE periods SET result = NULL WHERE EXISTS (SELECT 1 FROM attempts a WHERE a.player = ? AND a.mode = periods.mode AND a.period = periods.period)').bind(me.id).run();
      for (const t of ['attempts', 'saves', 'sessions', 'links']) await env.DB.prepare(`DELETE FROM ${t} WHERE player = ?`).bind(me.id).run();
      await env.DB.prepare('DELETE FROM players WHERE id = ?').bind(me.id).run();
      return send({ ok: true });
    }
    if (is('POST', '/profile')) {
      const logo = cleanLogo(body.logo);
      await env.DB.prepare('UPDATE players SET company = ?, logo = ?, manager = ? WHERE id = ?')
        .bind(decent(env, clean(body.company, 48), 'Redacted Holdings'), logo ? JSON.stringify(logo) : null, decent(env, clean(body.manager, 48), 'Name withheld by HR'), me.id).run();
      return send({ ok: true });
    }
    if (is('POST', '/challenge/start')) {
      const mode = String(body.mode || '');
      if (!MODES.includes(mode)) no('Unknown floor.');
      const p = await current(env, mode, now), day = CH.dayOf(now);
      const load = async () => (await env.DB.prepare('SELECT id, day, seed, filed FROM attempts WHERE player = ? AND mode = ? AND period = ?').bind(me.id, mode, p.id).all()).results;
      const resume = (list) => { const live = list.find((x) => x.filed == null); return live ? send({ attempt: live.id, seed: live.seed, period: p.id, day: live.day, resumed: true }) : null; };
      const list = await load(), live = resume(list);
      if (live) return live;
      if (CH.attemptsLeft(DATA, mode, { period: p.id, attempts: list.map((x) => ({ day: x.day })), live: null }, now) <= 0) no('No attempts left for now.', 409);
      const id = token();
      const ins = await env.DB.prepare('INSERT OR IGNORE INTO attempts (id, player, mode, period, day, seed, started) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id').bind(id, me.id, mode, p.id, day, p.seed, now).first();
      if (!ins) { const again = resume(await load()); if (again) return again; no('Try again.', 409); }
      return send({ attempt: id, seed: p.seed, period: p.id, day });
    }
    if (is('POST', '/challenge/submit')) {
      const a = await env.DB.prepare('SELECT id, mode, period, filed FROM attempts WHERE id = ? AND player = ?').bind(String(body.attempt || ''), me.id).first();
      if (!a) no('No such attempt.', 404);
      if (a.filed != null) no('Already filed.', 409);
      // Skirmish attempts lapse at midnight UTC; Special Projects at the end of their week; Endless Audit never.
      if (a.mode !== 'audit' && CH.period(DATA, a.mode, now).id !== a.period) no('This attempt lapsed when its period closed.', 410);
      const score = Number(body.score);
      if (!Number.isFinite(score) || score < 0 || score > MAX_SCORE[a.mode] || Number(body.years) > 200) no('That score does not add up.', 422);
      const log = body.log ? JSON.stringify(body.log) : null;
      const done = await env.DB.prepare('UPDATE attempts SET filed = ?, score = ?, years = ?, weight = ?, spent = ?, escalation = ?, platform = ?, version = ?, log = ? WHERE id = ? AND filed IS NULL RETURNING id')
        .bind(now, score, Math.floor(num(body.years, 200)), body.weight == null ? null : num(body.weight, 1000), body.spent == null ? null : num(body.spent, 1e6), Math.floor(num(body.escalation, 200)),
          clean(body.platform, 8).toUpperCase(), clean(body.version, 16), log && log.length <= MAX_LOG ? log : null, a.id).first();
      if (!done) no('Already filed.', 409);
      await env.DB.prepare('UPDATE periods SET result = NULL WHERE mode = ? AND period = ?').bind(a.mode, a.period).run();
      const b = await board(env, a.mode, a.period, me.id);
      return send({ rank: b.me ? b.me.rank : null, total: b.total });
    }
    if (path === '/challenge/save') {
      const mode = String((req.method === 'GET' ? url.searchParams.get('mode') : body.mode) || 'audit');
      if (!MODES.includes(mode)) no('Unknown floor.');
      if (req.method === 'PUT') {
        const text = JSON.stringify(body.body || null), period = String(body.period || CH.period(DATA, mode, now).id);
        if (text.length > MAX_LOG) no('Save too large.', 413);
        if (!(await env.DB.prepare('SELECT 1 AS x FROM attempts WHERE player = ? AND mode = ? AND period = ?').bind(me.id, mode, period).first())) no('No attempt to save.', 409);
        await env.DB.prepare('INSERT OR REPLACE INTO saves (player, mode, period, body, updated) VALUES (?, ?, ?, ?, ?)').bind(me.id, mode, period, text, now).run();
        return send({ ok: true });
      }
      const s = await env.DB.prepare('SELECT body, period, updated FROM saves WHERE player = ? AND mode = ? ORDER BY updated DESC').bind(me.id, mode).first();
      return send(s ? { body: JSON.parse(s.body), period: s.period, updated: s.updated } : { body: null });
    }
    no('Not found.', 404);
  } catch (e) {
    if (e instanceof Refuse) return send({ error: e.message }, e.status);
    console.error(e);   // the details stay in the log
    return send({ error: 'The Board is out of office. Try again in a minute.' }, 500);
  }
}

// Every night just after 00:00 UTC: open the new period (so the archive has no gaps) and throw out what has expired.
export async function nightly(env, now = Date.now()) {
  if (!env.DB) return;
  for (const m of MODES) await current(env, m, now);
  await env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now).run();
  await env.DB.prepare('DELETE FROM links WHERE expires < ?').bind(now).run();
  await env.DB.prepare('DELETE FROM saves WHERE updated < ?').bind(now - 90 * DAY).run();
}

export default { fetch: (req, env) => handle(req, env), scheduled: (ev, env) => nightly(env) };
