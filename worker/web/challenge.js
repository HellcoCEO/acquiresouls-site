// Souls & Acquisitions: community challenges (0.100). Floors 5 to 3 of the lobby directory:
//   Skirmish (daily, one battle, three attempts), Special Projects (weekly campaign with house rules, one attempt a day)
//   and Endless Audit (weekly career seed, harder every campaign, ends at the first campaign without a promotion).
// Pure rules: periods, seeds, the fixed loadouts, house rules and scores. The UI keeps each floor's save apart.
// Mirrored by scripts/rules/challenge.gd (tests/challenge_case.json checks both give the same answers).
(function (root) {
  const ENGINE = () => (typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.HellcoEngine);
  const HQ = () => (typeof module !== 'undefined' && module.exports ? require('./hq.js') : root.HellcoHQ);
  const C = (data) => data.challenges;
  const MODES = ['skirmish', 'project', 'audit'];

  // ---------- seeds and periods ----------
  // FNV-1a over the UTF-16 code units, then the usual 0 → 1 guard.
  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return (h >>> 0) || 1;
  }
  // A small deterministic generator for picking loadouts and rules (mulberry32).
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const pad = (n) => (n < 10 ? '0' : '') + n;
  const DAY = 86400000;
  // Day: 'D2026-12-22'. Week: ISO week, 'W2026-52' (Monday 00:00 UTC to Sunday 24:00 UTC).
  function period(data, mode, ms) {
    const F = C(data).floors[mode], d = new Date(ms);
    const day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (F.period === 'day') { const t = new Date(day0); return { id: `D${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`, opens: day0, closes: day0 + DAY }; }
    const wd = (new Date(day0).getUTCDay() + 6) % 7;   // Monday = 0
    const monday = day0 - wd * DAY, thursday = monday + 3 * DAY, ty = new Date(thursday).getUTCFullYear();
    const week = Math.floor((thursday - Date.UTC(ty, 0, 1)) / (7 * DAY)) + 1;
    return { id: `W${ty}-${pad(week)}`, opens: monday, closes: monday + 7 * DAY };
  }
  // The day inside a week (for Special Projects' one attempt a day).
  function dayOf(ms) { const d = new Date(ms); return `D${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  function seedOf(data, mode, periodId, salt) { return hash(`${mode}|${periodId}|${salt || C(data).salt}`); }

  // ---------- unlocks ----------
  // prog: { promoted: a promotion in any career, upper: a career won through the Final Project }.
  function unlocked(data, mode, prog) {
    const u = C(data).floors[mode].unlock;
    return !!(prog && (prog.all || (u === 'promotion' ? prog.promoted || prog.upper : prog.upper)));
  }

  // ---------- the fixed loadout: everyone gets the same Hell HQ ----------
  function loadoutFor(data, seed) { const L = C(data).loadouts; return L[seed % L.length]; }
  function fixedHq(data, L, profile) {
    const E = ENGINE(), H = HQ();
    const hq = H.ensure(data, E.newHq(data));
    hq.unlocked = L.factions.slice();
    Object.keys(data.factions).forEach((f) => (hq.standing[f] = L.factions.includes(f) ? Math.max(hq.standing[f] || 0, L.standing || 0) : hq.standing[f] || 0));
    hq.buildings = { ...hq.buildings, ...L.buildings };
    hq.research = L.research.slice();
    hq.budget = 0;
    if (profile && profile.company) H.setupCareer(data, hq, profile.company, profile.manager || null);
    hq.nextDevil = 'devil';
    return hq;
  }

  // ---------- house rules (Special Projects) ----------
  const RACE_NAME = (data, r) => (data.battle.races[r] || {}).name || r;
  function rulesFor(data, seed, L) {
    const X = C(data), r = rng(seed ^ 0x5bd1e995), R = X.rules;
    const [lo, hi] = X.rulesPerProject;
    const n = lo + Math.floor(r() * (hi - lo + 1));
    const ids = R.map((x) => x.id), out = [];
    while (out.length < n) {
      const id = ids[Math.floor(r() * ids.length)];
      if (out.some((x) => x.id === id)) continue;
      // Sworn Rivals and the Two-Party System together could leave one division to hire.
      if ((id === 'sworn_rivals' && out.some((x) => x.id === 'two_party')) || (id === 'two_party' && out.some((x) => x.id === 'sworn_rivals'))) continue;
      const def = R.find((x) => x.id === id), rule = { id, name: def.name, text: def.text };
      const races = L.factions.map((f) => data.factions[f].race);
      if (id === 'two_party') {   // 0.101: always two races, picked by the seed (was one or two: Single-Source Supplier)
        const pool = races.slice(), pickd = [];
        while (pickd.length < 2 && pool.length) pickd.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
        rule.races = pickd; rule.text = def.text.replace('{races}', pickd.map((x) => RACE_NAME(data, x)).join(' and '));
      } else if (id === 'regional_focus') {
        rule.terrain = X.focusTerrains[Math.floor(r() * X.focusTerrains.length)];
        rule.text = def.text.replace('{terrain}', ((data.battle.terrains[rule.terrain] || {}).name || rule.terrain).toLowerCase());
      } else if (id === 'headcount') { rule.max = def.max; rule.text = def.text.replace('{max}', def.max); }
      else if (id === 'budget') rule.mult = def.mult;
      else if (id === 'role_ban') {
        const race = races[Math.floor(r() * races.length)], types = Object.keys((data.units.find((u) => u.id === race) || {}).support || { infantry: 1, archers: 1, cavalry: 1 });
        const type = types[Math.floor(r() * types.length)];
        rule.ban = [race, type];
        rule.text = def.text.replace('{race}', (data.units.find((u) => u.id === race) || {}).single || RACE_NAME(data, race)).replace('{type}', ((data.unitTypes || []).find((t) => t.id === type) || {}).name || type);
      }
      out.push(rule);
    }
    return out;
  }
  // The rules as campaign mods (the engine reads them; see engine.js houseRuleBreach).
  function applyRules(data, mods, rules) {
    const H = data.hq;
    rules.forEach((x) => {
      if (x.id === 'two_party') { const all = Object.values(data.factions).map((f) => f.race); mods.restrictions = { ...(mods.restrictions || { items: [] }), races: [...new Set([...((mods.restrictions || {}).races || []), ...all.filter((r) => !x.races.includes(r))])] }; }
      else if (x.id === 'travel_freeze') { mods.noRecon = 1; mods.noIntel = 1; }
      else if (x.id === 'overtime_3') {
        const ot = H.overtime[3];
        mods.overtime = 3; mods.overtimeName = ot.name; mods.overtimeMult = ot.mult;
        mods.enemyScale = (mods.enemyScale || 1) * (1 + (ot.enemyWeight || 0)); mods.overtimeWeightCap = ot.weightCap || 0;
        if (!((mods.restrictions || {}).items || []).length && (mods.items || []).length) {
          const pool = mods.items.filter((i) => !H.startItems.weapons.includes(i) && !H.startItems.armors.includes(i) && !H.startItems.offhands.includes(i));
          const it = (pool.length ? pool : mods.items)[(x.seed || 0) % (pool.length || mods.items.length)];
          mods.restrictions = { races: (mods.restrictions || {}).races || [], items: [it] };
        }
      } else if (x.id === 'coerced') mods.coerceAll = 1;
      else if (x.id === 'regional_focus') mods.terrain = x.terrain;
      else if (x.id === 'headcount') mods.maxCompanies = x.max;
      else if (x.id === 'budget') mods.startBrimstoneMult = x.mult;
      else if (x.id === 'sworn_rivals') mods.swornRivals = 1;
      else if (x.id === 'role_ban') mods.bannedTypes = [...(mods.bannedTypes || []), x.ban];
    });
    mods.houseRules = rules.map((x) => ({ id: x.id, name: x.name, text: x.text }));
    return mods;
  }

  // ---------- the period's challenge: what everyone gets ----------
  function brief(data, mode, seed) {
    const X = C(data), L = loadoutFor(data, seed), r = rng(seed ^ 0x27d4eb2f), out = { mode, seed, loadout: L.id, loadoutName: L.name, level: L.level };
    if (mode === 'skirmish') {
      const pool = data.regions.filter((g) => String(g.level) === String(L.level));
      const reg = pool[Math.floor(r() * pool.length)];
      out.regionId = reg.id; out.regionName = reg.name; out.terrain = reg.battle.terrain;
      out.title = X.skirmishNames[Math.floor(r() * X.skirmishNames.length)];
      out.brimstone = L.skirmishBrimstone;
    } else if (mode === 'project') {
      out.title = X.projectNames[Math.floor(r() * X.projectNames.length)];
      out.rules = rulesFor(data, seed, L).map((x, i) => ({ ...x, seed: (seed >>> (i + 3)) & 0xffff }));
    } else out.title = 'Terms of audit';
    return out;
  }
  // A campaign state for Skirmish or Special Projects, built exactly the same way for every player.
  function startGame(data, mode, seed, profile) {
    const H = HQ(), B = brief(data, mode, seed), L = loadoutFor(data, seed);
    const hq = fixedHq(data, L, profile);
    hq.challenge = { mode, seed };
    const mods = H.campaignMods(data, hq, { seed, overtime: 0 });
    const lv = data.levels.find((l) => String(l.id) === String(L.level)) || data.levels[0];
    mods.level = lv.id; mods.levelName = lv.name; mods.levelMult = lv.scoreMult || 1; mods.topLevel = false;
    mods.standingMult = (mods.standingMult || 1) * (lv.standingMult || 1);
    mods.challenge = mode;
    if (mode === 'skirmish') {
      mods.skirmish = 1; mods.noRecon = 1; mods.noIntel = 1; mods.regionIds = [B.regionId];
      mods.startBrimstoneBonus = (mods.startBrimstoneBonus || 0) + B.brimstone - data.economy.startBrimstone;
    } else applyRules(data, mods, B.rules);
    const state = ENGINE().newGame(data, seed, hq, mods);
    state.challenge = { mode, seed, title: B.title };
    return state;
  }
  // A new Endless Audit career: the week's seed, your company and manager, Hell HQ from scratch.
  function startAudit(data, seed, profile, periodId) {
    const H = HQ(), hq = H.ensure(data, null);
    hq.seed = seed;
    if (profile && profile.company) H.setupCareer(data, hq, profile.company, profile.manager || null);
    hq.challenge = { mode: 'audit', seed, period: periodId || '' };
    hq.audit = { n: 0 };
    return hq;
  }

  // ---------- scores ----------
  // Skirmish: the attempt's battle Commendations (the normal battle score). Special Projects: the campaign's settled
  // Commendations (a resignation counts with what it earned). Endless Audit: fiscal years (promotions), then Commendations.
  function skirmishScore(state) { const r = (state.reports || []).filter((x) => x.kind === 'battle' && !x.earlier).pop(); return r && r.score ? r.score.total : 0; }
  function projectScore(settlement) { return (settlement && settlement.commendations) || 0; }
  function auditScore(hq) { return { years: hq.promotions || 0, score: (hq.lifetime && hq.lifetime.commendations) || 0, escalation: (hq.audit && hq.audit.n) || 0, over: !!hq.ended }; }
  // Board order: higher score first; Skirmish ties go to the lighter army, then less Brimstone spent, then the earlier filing.
  function compare(mode, a, b) {
    if (mode === 'audit') return (b.years - a.years) || (b.score - a.score) || (a.at - b.at);
    if (mode === 'skirmish') return (b.score - a.score) || ((a.weight || 0) - (b.weight || 0)) || ((a.spent || 0) - (b.spent || 0)) || (a.at - b.at);
    return (b.score - a.score) || (a.at - b.at);
  }
  function escalationPct(data, n) { return Math.round((Math.pow(1 + C(data).audit.escalation, n) - 1) * 100); }

  // ---------- attempts (local bookkeeping; the server keeps its own count when it is live) ----------
  // rec = { period, attempts: [{ at, day, score, ... }], live: null | { started, day } }
  function attemptsLeft(data, mode, rec, ms) {
    const F = C(data).floors[mode], p = period(data, mode, ms);
    if (!rec || rec.period !== p.id) return mode === 'audit' ? 1 : F.attempts;
    if (mode === 'audit') return rec.attempts.length || rec.live ? 0 : 1;
    if (mode === 'project') { const today = dayOf(ms); return rec.live || rec.attempts.some((a) => a.day === today) ? 0 : 1; }
    return Math.max(0, F.attempts - rec.attempts.length - (rec.live ? 1 : 0));
  }
  // What happens to an unfinished attempt when its period closes (decided 2026-12-22): a Skirmish attempt lapses and
  // scores nothing; a Special Project attempt may be finished until the week closes; an Endless Audit run may be
  // finished after the week, and scores on the week it started.
  function lapsed(data, mode, rec, ms) {
    if (!rec || !rec.live) return false;
    if (mode === 'skirmish') return rec.period !== period(data, mode, ms).id;
    if (mode === 'project') return rec.period !== period(data, mode, ms).id;
    return false;
  }

  const api = { MODES, hash, rng, period, dayOf, seedOf, unlocked, loadoutFor, fixedHq, rulesFor, applyRules, brief, startGame, startAudit, skirmishScore, projectScore, auditScore, compare, escalationPct, attemptsLeft, lapsed };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HellcoChallenge = api;
})(typeof window !== 'undefined' ? window : globalThis);
