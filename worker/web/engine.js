// Hellco campaign engine (prototype v0.5: Hell HQ modifiers, score, side missions)
// Hell HQ (hq.js) turns buildings and research into state.mods at launch; this file only reads state.mods.
// Campaign rules: economy, armies, reports, regions, boss. Battles are fought by the battle engine (battle.js).
// No page code here, so the rules can be ported to Godot/Unity alongside hellco_data.json and battle_data.json.
(function (root) {
  'use strict';
  const BATTLE = () => (typeof module !== 'undefined' && module.exports ? require('./battle.js') : root.HellcoBattle);

  // Campaign modifiers set by Hell HQ at launch. Missing values fall back to the plain rules.
  const MOD = (state, k, dflt) => (state && state.mods && state.mods[k] != null ? state.mods[k] : dflt);
  // Is this item / race / formation allowed in this campaign (researched, and not banned by Overtime)?
  function itemAllowed(state, id) {
    const m = state.mods || {};
    if (m.restrictions && (m.restrictions.items || []).includes(id)) return false;
    return !m.items || m.items.includes(id);
  }
  function raceAllowed(state, race) {
    const m = state.mods || {};
    return !(m.restrictions && (m.restrictions.races || []).includes(race));
  }
  // Placement presets are free since 0.8 (they only arrange companies); battle doctrines need research.
  function formationAllowed() { return true; }
  // Battle doctrines this campaign can use: those granted by its research.
  function doctrinesAvailable(data, state) {
    const R = data.battle.research || {};
    return [...new Set((state.research || []).filter((r) => R[r] && R[r].doctrine).map((r) => R[r].doctrine.id || R[r].doctrine.formation))];
  }
  function setDoctrine(data, state, id) {
    if (id && !doctrinesAvailable(data, state).includes(id)) return { ok: false, msg: 'The War College has not certified that doctrine.' };
    state.doctrine = id || null;
    return { ok: true };
  }
  // A race's unit types: its own, plus its faction's third type once standing reaches the threshold (0.8).
  function supportOf(data, state, race) {
    const rr = raceOf(data, race), out = { ...rr.support };
    const f = factionOfRace(data, race), tt = f && (data.factions[f] || {}).thirdType;
    if (tt && state && state.hq && (state.hq.standing[f] || 0) >= tt.standing) Object.assign(out, rr.unlockSupport || {});
    return out;
  }

  // ---------- seeded random ----------
  function rand(state) {
    let t = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function pick(state, arr) { return arr[Math.floor(rand(state) * arr.length)]; }
  function weighted(state, weights) {
    const entries = Object.entries(weights);
    const total = entries.reduce((s, [, w]) => s + w, 0);
    let r = rand(state) * total;
    for (const [k, w] of entries) { r -= w; if (r <= 0) return k; }
    return entries[entries.length - 1][0];
  }
  function shuffle(state, arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand(state) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // ---------- data: campaign file + battle file ----------
  // Builds the lists the campaign needs from battle_data.json, adding recipes and notes from hellco_data.json.
  function prepare(data, battle) {
    data.battle = battle;
    const list = (obj, extra) => Object.entries(obj).map(([id, v]) => ({ id, ...v, ...(extra ? extra(id, v) : {}) }));
    data.weapons = list(battle.weapons, (id) => ({ recipe: data.recipes.weapons[id] || {}, note: data.itemNotes[id] || '' }));
    data.armors = list(battle.armors, (id) => ({ recipe: data.recipes.armors[id] || {}, note: data.itemNotes[id] || '' }));
    data.offhands = list(battle.offhands, (id) => ({ recipe: data.recipes.offhands[id] || {}, note: data.itemNotes[id] || '' }));
    data.weaponClasses = list(battle.weaponClasses);
    data.armorTypes = list(battle.armorTypes);
    data.unitTypes.forEach((t) => Object.assign(t, { roleStats: battle.roles[t.id] }));
    delete data._ix;
    return data;
  }
  // ---------- campaign levels ----------
  // A campaign plays a level (1, 2, 3 or 'final') and the 3-4 regions drawn from that level's pool.
  // campaignData() returns the game data as that campaign sees it: only its regions, each with the level's weight range,
  // and for the final campaign, Heaven's Board as the boss. The full data keeps every region for Hell HQ and the Codex.
  function levelOf(data, id) { return (data.levels || []).find((l) => String(l.id) === String(id)) || (data.levels || [])[0]; }
  function levelPool(data, id) { return data.regions.filter((r) => String(r.level) === String(id)); }
  function campaignLevel(state) { return state && state.level != null ? state.level : state && state.final ? 'final' : 1; }
  function campaignData(data, state) {
    if (!state || !data.levels) return data;
    const lv = levelOf(data, campaignLevel(state));
    const ids = state.regionIds || Object.keys(state.regions || {});
    const key = lv.id + ':' + ids.join(',');
    const memo = data._campaigns || Object.defineProperty(data, '_campaigns', { value: {}, enumerable: false, writable: true })._campaigns;
    if (memo[key]) return memo[key];
    const all = Object.fromEntries(data.regions.map((r) => [r.id, r]));
    const d = { ...data, regions: ids.filter((id) => all[id]).map((id) => ({ ...all[id], weight: { ...lv.weight } })), level: lv };
    if (lv.id === 'final' && data.finalProject) d.boss = { ...data.boss, ...data.finalProject.boss };
    delete d._ix;
    memo[key] = d;
    return d;
  }
  function index(data) {
    if (data._ix) return data._ix;
    const by = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
    data._ix = {
      unit: by(data.units), type: by(data.unitTypes), wclass: by(data.weaponClasses), weapon: by(data.weapons),
      atype: by(data.armorTypes), armor: by(data.armors), offhand: by(data.offhands), region: by(data.regions), outcome: by(data.outcomes),
    };
    return data._ix;
  }
  const raceOf = (data, id) => data.battle.races[id];
  const twoHanded = (data, weaponId) => !!(weaponId && (data.battle.weapons[weaponId].hands || 1) >= 2);

  // ---------- enemy generation ----------
  const MAIN_CLASSES = ['sword', 'bow', 'spear'];
  // 0.48: economy.enemyItemTier {level: max tier} limits enemy gear to the starting kit (tier 0) and the research
  // tiers up to that level's cap: Level 1 the starting kit, Level 2 adds tier 1, Level 3 and the final campaign all.
  // Absent: every item. Enemies get only their placement preset's doctrine (regions[].battle.research), no drills.
  function enemyItemOk(data, state, id) {
    const cap = (data.economy.enemyItemTier || {})[String(MOD(state, 'level', 1))];
    if (cap == null) return true;
    let t = 0;
    Object.values(data.hq.research || {}).forEach((r) => { if (((r.grants || {}).items || []).includes(id)) t = Math.max(t, r.tier || 1); });
    return t <= cap;
  }
  function makeEnemyCompany(data, state, w, offhandChance) {
    const ix = index(data), B = data.battle;
    const race = weighted(state, w.race);
    const rr = raceOf(data, race);
    let type = weighted(state, w.type);
    // 0.60: a role this race doesn't field is redrawn from the region's roles the race does field (else its first role).
    if (!rr.support[type]) {
      const alt = Object.fromEntries(Object.entries(w.type || {}).filter(([t]) => rr.support[t]));
      type = Object.keys(alt).length ? weighted(state, alt) : Object.keys(rr.support)[0];
    }
    let atype = weighted(state, w.armor);
    if (rr.cannotWear.includes(atype)) atype = pick(state, data.armorTypes.map((a) => a.id).filter((a) => !rr.cannotWear.includes(a)));
    const armorList = data.armors.filter((a) => a.type === atype && enemyItemOk(data, state, a.id));
    const armor = (armorList.length ? pick(state, armorList) : pick(state, data.armors.filter((a) => enemyItemOk(data, state, a.id)))).id;
    const role = B.roles[type];
    // Enemy mages: the region decides which schools its casters study.
    if (type === 'mages') { let st = weighted(state, w.mage || { hex_staff: 1 }); if (!enemyItemOk(data, state, st)) st = 'hex_staff'; return { unit: race, type, weapon: st, armor, offhand: null }; }
    let wclass;
    const r = rand(state);
    if (r < 0.6) wclass = role.prefersWeaponClass;
    else if (r < 0.85) wclass = pick(state, rr.prefersWeaponClasses.filter((c) => MAIN_CLASSES.includes(c)).concat(role.prefersWeaponClass));
    else wclass = pick(state, MAIN_CLASSES);
    // Enemy quartermasters are not idiots: a role never carries a weapon it handles badly.
    if ((role.weaponFit[wclass] || 0) < 0.8) wclass = role.prefersWeaponClass;
    const wl = data.weapons.filter((x) => x.class === wclass && !x.abilities && enemyItemOk(data, state, x.id));
    const weapon = (wl.length ? pick(state, wl) : pick(state, data.weapons.filter((x) => x.class === wclass && !x.abilities))).id;
    let offhand = null;
    if (!twoHanded(data, weapon) && rand(state) < (offhandChance || 0)) offhand = rand(state) < 0.7 ? 'shield' : 'buckler';
    if (offhand && !enemyItemOk(data, state, offhand)) offhand = 'buckler';
    return { unit: race, type, weapon, armor, offhand };
  }
  function placeArmy(data, army, formationId, side) {
    const pos = BATTLE().placeFormation(data.battle, army, formationId, side);
    army.forEach((c, i) => Object.assign(c, pos[i]));
    return army;
  }

  // ---------- army weight ----------
  // A company weighs its unit plus every item it carries (the cost column in battle_data.json).
  // With a state, faction standing changes the weight: Partner/Trusted -10%, Sworn -20%, Aggrieved +10%.
  function companyWeight(data, c, state) {
    const B = data.battle;
    // Items count only part of their weight toward the army (economy.itemWeightMult, 0.5 = half).
    const items = (c.weapon ? B.weapons[c.weapon].cost || 0 : 0) + (c.armor ? B.armors[c.armor].cost || 0 : 0) + (c.offhand ? B.offhands[c.offhand].cost || 0 : 0);
    const raw = (data.economy.companyBaseWeight || 0) + (B.races[c.unit].cost || 0) + items * (data.economy.itemWeightMult == null ? 1 : data.economy.itemWeightMult);
    const f = state && state.hq ? factionOfRace(data, c.unit) : null;
    const hf = c.unit === 'hellforged' ? MOD(state, 'hellforgedWeightMult', 1) : 1;
    // Weights are kept to the nearest half point.
    return Math.round((f ? raw * factionWeightMult(data, state, f) * hf : raw) * 2) / 2;
  }
  function armyWeight(data, companies, state) { return companies.reduce((s, c) => s + companyWeight(data, c, state), 0); }

  // ---------- factions, standing and rivalries (standing lives in state.hq, which persists across campaigns) ----------
  const FACTIONS = (data) => data.factions || {};
  function factionOfRace(data, race) { return Object.keys(FACTIONS(data)).find((f) => FACTIONS(data)[f].race === race) || null; }
  function newHq(data) {
    const hq = { standing: {}, unlocked: [], lifetime: { victories: 0, conquered: 0, coerced: 0, campaigns: 0 } };
    Object.entries(FACTIONS(data)).forEach(([id, f]) => { hq.standing[id] = f.startStanding || 0; if (f.unlocked) hq.unlocked.push(id); });
    return hq;
  }
  function tierOf(data, standing) {
    const tiers = data.standing.tiers;
    return tiers.slice().reverse().find((t) => standing >= t.min) || tiers[0];
  }
  // Rivalry state of a faction: the worst gap between any faction that names it as a rival and itself.
  function grievanceOf(data, state, f) {
    const S = data.standing, st = state.hq.standing;
    const rivals = (data.battle.factions[f] || {}).rivals || [];
    const gap = Math.max(0, ...rivals.map((r) => (state.hq.unlocked.includes(r) ? (st[r] || 0) - (st[f] || 0) : 0)));
    const extra = MOD(state, 'rivalryThresholdBonus', 0);
    let level = gap >= S.grievanceGap + extra ? 'grievance' : gap >= S.aggrievedGap + extra ? 'aggrieved' : 'content';
    // Breakroom mediation: one Grievance per campaign is talked down to Aggrieved.
    if (level === 'grievance' && (MOD(state, 'mediated', []) || []).includes(f)) level = 'aggrieved';
    return { gap, level };
  }
  function factionWeightMult(data, state, f) {
    const g = grievanceOf(data, state, f).level;
    return tierOf(data, state.hq.standing[f] || 0).weight * (g === 'aggrieved' || g === 'grievance' ? data.standing.aggrievedWeight : 1);
  }
  function factionView(data, state) {
    return Object.entries(FACTIONS(data)).map(([id, f]) => {
      const standing = Math.round((state.hq.standing[id] || 0) * 10) / 10;
      return { id, name: f.name, race: f.race, unlocked: state.hq.unlocked.includes(id), standing, tier: tierOf(data, standing).name,
        weightMult: factionWeightMult(data, state, id), grievance: grievanceOf(data, state, id), perk: f.perk, perkName: f.perkName, perkText: f.perkText,
        rivals: (data.battle.factions[id] || {}).rivals || [], unlock: f.unlock || null };
    });
  }
  function unlockedRaces(data, state) { return state.hq.unlocked.map((f) => FACTIONS(data)[f].race); }
  // Field perks working for this army: the faction must be present and must not have filed a Grievance.
  function activePerks(data, state, companies) {
    const out = {};
    new Set(companies.map((c) => factionOfRace(data, c.unit)).filter(Boolean)).forEach((f) => {
      if (grievanceOf(data, state, f).level !== 'grievance') out[FACTIONS(data)[f].perk] = f;
    });
    return out;
  }
  function checkUnlocks(data, state) {
    const L = state.hq.lifetime, out = [];
    Object.entries(FACTIONS(data)).forEach(([id, f]) => {
      if (state.hq.unlocked.includes(id) || !f.unlock) return;
      const u = f.unlock;
      const ok = u.kind === 'campaigns' ? (L.completed || 0) >= u.n : u.kind === 'victories' ? L.victories >= u.n : u.kind === 'conquered' ? L.conquered >= u.n : u.kind === 'coercedOrVictories' ? L.coerced > 0 || L.victories >= u.n : false;
      if (!ok) return;
      state.hq.unlocked.push(id);
      // A faction that joins starts at standing.joinStanding (20), or higher if it somehow has more already.
      state.hq.standing[id] = Math.max(state.hq.standing[id] || 0, data.standing.joinStanding != null ? data.standing.joinStanding : f.startStanding || 0);
      // Your manager's own people: +standingBonus when their faction joins.
      const M = state.hq.manager, MB = (data.hq && data.hq.manager) || {};
      if (M && M.faction === id && MB.standingBonus) state.hq.standing[id] = Math.min(data.standing.max || 100, state.hq.standing[id] + MB.standingBonus);
      out.push(id);
      state.reports.push({ id: state.reports.length + 1, kind: 'memo', turn: state.turn, faction: id, title: f.name + ' joins Hell Co.', text: f.lore });
    });
    return out;
  }
  // Standing: survivors earn it (more for a cleaner win), every fallen company costs a little.
  function updateStanding(data, state, companies, result, outcomeId) {
    const S = data.standing, change = {};
    companies.forEach((c, i) => {
      const f = factionOfRace(data, c.unit); if (!f) return;
      const u = result.units.find((x) => x.id === 'player' + i);
      // Overtime levels may multiply standing earned (overtime[n].standingMult; absent = 1).
      const d = u && u.alive ? (S.gainPerSurvivor[outcomeId] || 0) * MOD(state, 'standingMult', 1) : -S.lossPerFallen * MOD(state, 'standingLossMult', 1);
      change[f] = (change[f] || 0) + d;
    });
    // Standing is tallied during the campaign and only applied to Hell HQ when the campaign ends.
    Object.entries(change).forEach(([f, d]) => { state.pending.standing[f] = (state.pending.standing[f] || 0) + d; });
    return change;
  }
  function newPending() { return { standing: {}, victories: 0, conquered: 0, coerced: 0 }; }
  // End of campaign (promotion, termination or a new campaign): apply standing and lifetime results to Hell HQ,
  // then check unlocks. Unlocks never change during a campaign.
  function endCampaign(data, state) {
    if (state.closed) return state.closedResult || { standing: {}, unlocked: [] };
    const S = data.standing, P = state.pending || newPending(), L = state.hq.lifetime;
    Object.entries(P.standing).forEach(([f, d]) => { state.hq.standing[f] = Math.max(0, Math.min(S.max, (state.hq.standing[f] || 0) + d)); });
    L.victories += P.victories; L.conquered += P.conquered; L.coerced += P.coerced;
    L.completed = (L.completed || 0) + 1;
    const promoted = !!(state.boss && state.boss.result && state.boss.result.won);
    if (promoted) state.hq.promotions = (state.hq.promotions || 0) + 1;
    const contract = finishContract(data, state, promoted);
    const unlocked = checkUnlocks(data, state);
    state.closed = true;
    state.closedResult = { standing: { ...P.standing }, unlocked, promoted, contract, score: { ...state.score } };
    return state.closedResult;
  }
  // Weight cap: campaign base, raised by Logistics research, cut by Overtime III.
  function weightCap(data, state) {
    // The final campaign gives a level bonus (levels[final].weightCapBonus, +5%) on top of research and Overtime.
    const lv = data.levels ? levelOf(data, campaignLevel(state)) : null;
    return Math.round(data.economy.weightCap * (1 + MOD(state, 'weightCapPct', 0) / 100) * (1 + MOD(state, 'overtimeWeightCap', 0)) * (1 + ((state && state.level != null && lv && lv.weightCapBonus) || 0)))
      + (state && state.weightBreak === 'armed' ? data.economy.weightBreak || 10 : 0);
  }
  // 0.77: Break the weight limit: once per campaign, the next deployment (or the final battle's escort) may weigh
  // economy.weightBreak (10) more than the cap. Armed by the emergency button on the Muster page; spent by that deployment.
  function breakWeightLimit(data, state) {
    if (state.closed) return { ok: false, msg: 'This campaign is over.' };
    if (state.weightBreak === 'armed') return { ok: false, msg: 'The weight limit is already broken for the next deployment.' };
    if (state.weightBreak === 'used') return { ok: false, msg: 'The glass has already been broken this campaign. Facilities has been notified.' };
    state.weightBreak = 'armed';
    return { ok: true };
  }
  function spendWeightBreak(state) { if (state.weightBreak === 'armed') state.weightBreak = 'used'; }

  // ---------- Commendation score: the campaign's score, battle by battle ----------
  function battleScore(data, state, o) {
    const S = (data.hq || {}).score;
    if (!S) return null;
    // 0.77: Finance efficiency: the weight gap between the armies, ±25%, multiplies the whole battle score.
    const eff = efficiency(data, state, o.enemyWeight, o.myWeight);
    const parts = {
      outcome: S.outcome[o.outcome] || 0,
      survivors: S.perSurvivor * o.survivors,
      hpLeft: Math.round(S.hpLeft * o.hpLeft),
      damage: Math.round(S.damageDealt * o.damage),
    };
    parts.base = parts.outcome + parts.survivors + parts.hpLeft + parts.damage;
    parts.total = Math.round(parts.base * eff.mult);
    parts.ratio = eff.mult;
    parts.effPct = eff.pct; parts.gapPct = eff.gapPct; parts.enemyW = eff.enemyW; parts.myW = eff.myW; parts.slope = eff.slope; parts.capped = eff.capped; parts.perk = eff.perk; parts.cap = eff.cap;
    return parts;
  }
  function addScore(state, pts, label) {
    state.score = state.score || { battles: 0, boss: 0, total: 0, lines: [] };
    state.score.total += pts; state.score.lines.push({ label, pts });
    if (label === 'final') state.score.boss += pts; else state.score.battles += pts;
  }

  // ---------- side missions (faction contracts) ----------
  // A contract's check: missions share a `kind` (the rule) and differ by tier and numbers. Old contracts have only an id.
  function contractKind(C) { return C.kind || C.id; }
  function contractCheckDeploy(data, state, companies) {
    const C = state.contract;
    if (!C || C.status !== 'active') return null;
    const races = new Set(companies.map((c) => c.unit));
    const k = contractKind(C);
    let broken = null;
    if (k === 'equipMandate' && companies.some((c) => c.weapon && index(data).weapon[c.weapon].class === C.cls && c.unit !== C.race)) broken = 'a company other than ' + C.raceName + ' carried a ' + C.clsName.toLowerCase();
    if (k === 'presence' && !races.has(C.race)) broken = 'a battle was fought without ' + C.raceName;
    if (k === 'exclusion' && races.has(C.race)) broken = C.raceName + ' were deployed';
    if (k === 'lean') { const cap = C.x || 2; C.used = [...new Set([...(C.used || []), ...races])]; if (C.used.length > cap) broken = `more than ${cap} race${cap === 1 ? '' : 's'} ${cap === 1 ? 'was' : 'were'} fielded`; }
    if (k === 'maxCompanies' && companies.length > C.x) broken = `${companies.length} companies were fielded in one battle (the limit is ${C.x})`;
    if (broken) { C.status = 'failed'; C.why = broken; }
    return broken;
  }
  function conqueredCount(state) { return Object.values(state.regions).filter((r) => r.control >= 1).length; }
  function finishContract(data, state, promoted) {
    const C = state.contract;
    if (!C) return null;
    if (C.status === 'active') {
      const st = state.stats || {};
      const minV = ((data.hq || {}).contracts || {}).minVictories || 0;
      const victories = Object.values(state.regions).reduce((n, r) => n + (r.wins || 0), 0);
      if (victories < minV) { C.status = 'failed'; C.why = `only ${victories} victories this campaign (the contract needs ${minV})`; return { ...C }; }
      const k = contractKind(C), q = quartersLeft(data, state);
      const ok = k === 'casualties' ? (st.fallen || 0) <= C.x
        : k === 'efficiency' ? (st.lightWins || 0) >= C.x
        : k === 'needToKnow' ? promoted && !st.boughtIntel
        : k === 'retention' ? !st.coerced
        : k === 'savings' ? state.brimstone >= C.x
        : k === 'promotion' ? promoted
        : k === 'noScouts' ? !st.scouted
        : k === 'cleanWins' ? (st.cleanWins || 0) >= C.x
        : k === 'fullConquest' ? conqueredCount(state) >= C.x
        : k === 'quarters' ? promoted && q >= C.x
        : k === 'noDefeats' ? !(st.defeats || 0)
        : true;
      C.status = ok ? 'done' : 'failed';
      if (!ok) {
        C.why = k === 'casualties' ? `${st.fallen} companies fell` : k === 'efficiency' ? `only ${st.lightWins || 0} light victories`
          : k === 'needToKnow' ? (st.boughtIntel ? 'paid intel was bought' : 'no promotion')
          : k === 'savings' ? `only ${state.brimstone} Brimstone left` : k === 'promotion' ? 'no promotion'
          : k === 'noScouts' ? 'scouts were sent' : k === 'cleanWins' ? `only ${st.cleanWins || 0} victories without losses`
          : k === 'fullConquest' ? `only ${conqueredCount(state)} regions fully conquered`
          : k === 'quarters' ? (promoted ? `only ${q} quarters to spare` : 'no promotion')
          : k === 'noDefeats' ? `${st.defeats} battles were lost` : 'a witness was coerced';
      }
    }
    return { ...C };
  }
  function contractProgress(data, state) {
    const C = state.contract; if (!C) return null;
    const st = state.stats || {}, k = contractKind(C);
    const prog = k === 'casualties' ? `${st.fallen || 0} of ${C.x} allowed losses` : k === 'efficiency' ? `${st.lightWins || 0} of ${C.x} light victories`
      : k === 'lean' ? `races fielded: ${(C.used || []).length} of ${C.x || 2}` : k === 'needToKnow' ? (st.boughtIntel ? 'intel bought' : 'no intel bought yet; promotion needed') : k === 'retention' ? (st.coerced ? 'a witness was coerced' : 'no coercion so far')
      : k === 'savings' ? `${state.brimstone} of ${C.x} Brimstone on hand` : k === 'promotion' ? 'promotion needed'
      : k === 'noScouts' ? (st.scouted ? 'scouts were sent' : 'no scouts so far') : k === 'cleanWins' ? `${st.cleanWins || 0} of ${C.x} victories without losses`
      : k === 'maxCompanies' ? `limit ${C.x} companies per battle` : k === 'fullConquest' ? `${conqueredCount(state)} of ${C.x} regions fully conquered`
      : k === 'quarters' ? `${quartersLeft(data, state)} quarters left; promotion needed with ${C.x} to spare` : k === 'noDefeats' ? (st.defeats ? `${st.defeats} battles lost` : 'no defeats so far') : '';
    return { ...C, progress: prog };
  }
  function bailout(data, state) {
    if (!MOD(state, 'bailout', 0)) return { ok: false, msg: 'Finance has not approved a bailout line.' };
    if (state.bailoutUsed) return { ok: false, msg: 'The bailout has already been used this campaign.' };
    if (state.closed) return { ok: false, msg: 'This campaign is over.' };
    state.bailoutUsed = true; state.brimstone = round2(state.brimstone + 60);
    return { ok: true };
  }
  // Enemy armies are built up to a hidden target weight drawn from the region's range.
  // 0.93: more battle mages as the levels rise. economy.enemyMages.addShare[level] is added to the region's mage share
  // (a share s becomes s + add x (1 - s)); the added casters study the default battle schools, not the region's mending.
  function enemyMageWeights(data, state, r) {
    const E = data.economy.enemyMages, lv = campaignLevel(state);
    const add = E ? (E.addShare || {})[String(lv)] || 0 : 0;
    const type = { ...r.weights.type };
    if (!(add > 0)) return { type, mage: r.mageWeights };
    let T = 0; Object.values(type).forEach((v) => { T += v; });
    const m = type.mages || 0, A = add * T / (1 - add);
    type.mages = m + A;
    const mage = {}, own = r.mageWeights || {}, def = E.schools || { hex_staff: 1 };
    let oT = 0, dT = 0; Object.values(own).forEach((v) => { oT += v; }); Object.values(def).forEach((v) => { dT += v; });
    if (m > 0 && oT > 0) Object.entries(own).forEach(([k, v]) => { mage[k] = v / oT * m; });
    Object.entries(def).forEach(([k, v]) => { mage[k] = (mage[k] || 0) + v / dT * A; });
    return { type, mage };
  }
  function makeEnemyArmy(data, state, r) {
    const mw = enemyMageWeights(data, state, r);
    const target = r.weight.min + Math.floor(rand(state) * (r.weight.max - r.weight.min + 1));
    const g = r.themeGuarantee, max = data.battle.board.maxCompaniesPerSide;
    const army = [];
    let w = 0, misses = 0;
    while (army.length < max && misses < 40) {
      const base = { ...r.weights, type: mw.type, mage: mw.mage };
      const wts = g && army.length < g.count ? { ...base, [g.field]: { [g.value]: 1 } } : base;
      const c = makeEnemyCompany(data, state, wts, r.battle.offhandChance);
      const cw = companyWeight(data, c);
      if (w + cw > target + 3 && army.length >= data.economy.minEnemyCompanies) { misses++; continue; }
      army.push(c); w += cw;
      if (w >= target - 3) break;
    }
    return army;
  }
  // The shown estimate always contains the true weight; scouting and battles narrow it.
  function estimateAround(data, state, truth, width, prev) {
    let lo = truth - Math.floor(rand(state) * (width + 1));
    if (prev) lo = Math.max(lo, prev.lo, truth - width);
    let hi = lo + width;
    if (prev && hi > prev.hi) { hi = Math.max(prev.hi, truth); lo = Math.min(truth, hi - width); }
    return { lo, hi };
  }
  function narrowEstimate(data, state, regionId, factor) {
    const rs = state.regions[regionId], E = data.economy;
    const width = Math.max(E.weightEstimateMinWidth, Math.round((rs.est.hi - rs.est.lo) * (factor || E.weightEstimateNarrow)));
    rs.est = estimateAround(data, state, armyWeight(data, rs.army), width, rs.est);
    return rs.est;
  }
  // What the player sees: the estimate scaled by repeats and held ground, like the enemy itself.
  function enemyWeightView(data, state, regionId) {
    const rs = state.regions[regionId], m = enemyMultiplier(data, state, regionId);
    return { lo: Math.round(rs.est.lo * m), hi: Math.round(rs.est.hi * m), mult: m, exact: rs.est.lo === rs.est.hi };
  }
  function effectiveEnemyWeight(data, state, regionId) {
    return armyWeight(data, state.regions[regionId].army) * enemyMultiplier(data, state, regionId);
  }
  // 0.77: Finance efficiency works both ways. The weight gap (enemy weight ÷ your weight − 1) times the slope, between −25% and
  // +25%, multiplies the battle's Commendations: a lighter army is rewarded, a heavier one is docked. The Finance perk
  // (efficiencyMult) scales the reward side, cap included. Replaces the old victory pay (spoils + Brimstone bonus).
  function efficiency(data, state, enemyWeight, myWeight) {
    const S = ((data.hq || {}).score || {}).efficiency || { slope: 2.5, cap: 0.25 };
    const enemyW = Math.round(enemyWeight * 10) / 10, myW = Math.round(myWeight * 10) / 10;
    const gap = myW > 0 ? enemyW / myW - 1 : 0, m = state ? MOD(state, 'efficiencyMult', 1) : 1;
    let pct = gap * S.slope * 100, capped = false;
    if (pct > 0) { pct *= m; if (pct > S.cap * m * 100) { pct = S.cap * m * 100; capped = true; } }
    else if (pct < -S.cap * 100) { pct = -S.cap * 100; capped = true; }
    pct = Math.round(pct);
    return { pct, mult: Math.round((1 + pct / 100) * 100) / 100, gapPct: Math.round(gap * 1000) / 10, enemyW, myW, slope: S.slope, capped, perk: gap > 0 ? m : 1, cap: Math.round(S.cap * (gap > 0 ? m : 1) * 100) };
  }
  // The campaign page's preview: the efficiency percent if the battle were fought at this enemy weight.
  function efficiencyBonus(data, enemyWeight, myWeight, state) { return efficiency(data, state, enemyWeight, myWeight).pct; }

  // ---------- new game ----------
  function newGame(base, seed, hq, mods) {
    const state = {
      mods: mods ? JSON.parse(JSON.stringify(mods)) : null,
      score: { battles: 0, boss: 0, total: 0, lines: [] }, stats: { fallen: 0, lightWins: 0, boughtIntel: false, coerced: false, scouted: false, cleanWins: 0, defeats: 0 },
      hq: hq ? JSON.parse(JSON.stringify(hq)) : newHq(base),
      version: 4, seed: seed >>> 0, rng: seed >>> 0, turn: 1,
      // 0.100: Budget Freeze (Special Projects) halves the starting Brimstone (mods.startBrimstoneMult).
      brimstone: Math.max(0, Math.round((base.economy.startBrimstone + ((mods && mods.startBrimstoneBonus) || 0)) * ((mods && mods.startBrimstoneMult) || 1))),   // 0.103: never below zero
      materials: Object.fromEntries(base.materials.map((m) => [m.id, 0])),
      inventory: { weapons: {}, armors: {}, offhands: {} },
      companies: [], formation: base.economy.defaultFormation, doctrine: null, research: [],
      regions: {}, boss: null, reports: [], final: !!(mods && mods.final),
      level: mods && mods.level != null ? mods.level : mods && mods.final ? 'final' : 1, regionIds: [],
    };
    // Draw this campaign's regions from the level's pool.
    {
      const C = base.campaign || { regionsMin: 3, regionsMax: 5 };
      const pool = base.levels ? levelPool(base, state.level) : base.regions;
      const n = Math.min(pool.length, C.regionsMin + Math.floor(rand(state) * (C.regionsMax - C.regionsMin + 1)));
      state.regionIds = (mods && mods.regionIds) ? mods.regionIds.filter((id) => pool.some((r) => r.id === id)) : shuffle(state, pool.map((r) => r.id)).slice(0, n);
      // 0.63: a campaign may insist on one region (career seed 18 and Petra); it takes the last drawn place.
      if (mods && mods.ensureRegion && !state.regionIds.includes(mods.ensureRegion) && pool.some((r) => r.id === mods.ensureRegion)) state.regionIds[state.regionIds.length - 1] = mods.ensureRegion;
      const order = pool.map((r) => r.id);
      state.regionIds.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    }
    { const sr = supplyRates(base, state); if (sr) state.matRates = sr; }
    const data = campaignData(base, state);
    data.weapons.forEach((w) => (state.inventory.weapons[w.id] = 0));
    data.armors.forEach((a) => (state.inventory.armors[a.id] = 0));
    data.offhands.forEach((o) => (state.inventory.offhands[o.id] = 0));
    // Starter kit so the first deployment is possible right away.
    // 0.7: a full Level 1 army (72.5 weight), since Level 1 enemies weigh 65-75.
    // 0.77: the starter army lives in data (economy.startArmy: roster [race, type, weapon, armor, offhand?]); its gear is
    // the starter kit.
    const SA = data.economy.startArmy;
    SA.forEach(([, , ...items]) => items.forEach((id, k) => { if (!id) return; const pool = ['weapons', 'armors', 'offhands'][k]; state.inventory[pool][id] = (state.inventory[pool][id] || 0) + 1; }));
    // Hell HQ extras: Logistics kit and companies, Refinery materials, Armory prototype.
    const kit = MOD(state, 'startKit', {});
    Object.entries(kit).forEach(([pool, items]) => Object.entries(items).forEach(([id, n]) => (state.inventory[pool][id] = (state.inventory[pool][id] || 0) + n)));
    data.materials.filter((m) => !m.premium).forEach((m) => (state.materials[m.id] += MOD(state, 'startMaterials', 0)));
    (MOD(state, 'prototypeItems', []) || []).forEach(([pool, id]) => (state.inventory[pool][id] = (state.inventory[pool][id] || 0) + 1));
    // Tested 2026-11-05 against every Level 1 region: this roster wins about 60% of first battles on average.
    const roster = SA.map(([u, t]) => [u, t]);
    const gear = SA.map(([, , w, a, o]) => (o ? [w, a, o] : [w, a]));
    for (let k = 0; k < MOD(state, 'extraCompanies', 0); k++) {
      roster.push(['goblins', 'infantry']); gear.push(['pike', 'jerkin']);
      state.inventory.weapons.pike = (state.inventory.weapons.pike || 0) + 1; state.inventory.armors.jerkin = (state.inventory.armors.jerkin || 0) + 1;
    }
    // Overtime may ban a starting race: the HR temp agency sends whoever is allowed instead.
    const allowedRaces = ['goblins', 'vampires', 'hellforged', 'succubi', 'darkelves'].filter((r) => raceAllowed(state, r) && unlockedRaces(data, state).includes(r));
    roster.forEach(([unit, type]) => {
      const u = raceAllowed(state, unit) ? unit : allowedRaces[0] || unit;
      const rr = raceOf(data, u);
      const sup = supportOf(data, state, u);
      state.companies.push({ unit: u, type: sup[type] ? type : Object.keys(sup)[0], weapon: null, armor: null, offhand: null, col: 0, row: 0 });
    });
    gear.forEach(([w, a, o], i) => { equip(data, state, i, 'weapon', w); equip(data, state, i, 'armor', a); if (o) equip(data, state, i, 'offhand', o); });
    state.research = (MOD(state, 'research', []) || []).slice();
    state.doctrine = doctrinesAvailable(data, state)[0] || null;
    // Extra Logistics companies that would push the starting army over the cap wait in reserve (their gear goes to stores).
    while (state.companies.length > 7 && armyWeight(data, state.companies, state) > weightCap(data, state)) removeCompany(data, state, state.companies.length - 1);
    // 0.100: Headcount Freeze (Special Projects): the extra starting companies wait in reserve.
    while (MOD(state, 'maxCompanies', 0) && state.companies.length > MOD(state, 'maxCompanies', 0)) removeCompany(data, state, state.companies.length - 1);
    setFormation(data, state, state.formation);

    data.regions.forEach((r) => {
      const shuffled = shuffle(state, makeEnemyArmy(data, state, r));
      placeArmy(data, shuffled, r.battle.formation, 'enemy');
      const est = estimateAround(data, state, armyWeight(data, shuffled), data.economy.weightEstimateWidth);
      state.regions[r.id] = { attempts: 0, wins: 0, recons: 0, control: 0, stream: 0, army: shuffled, est, notes: '' };
    });

    // The Champion is of a race these regions actually field.
    const raceW = {};
    data.regions.forEach((r) => Object.entries(r.weights.race).forEach(([k, v]) => (raceW[k] = (raceW[k] || 0) + v)));
    // 0.10: the Champion is always beatable. Rerolled until at least one gear set the Devil's forge may make this
    // campaign wins the duel after a won escort, for this year's vessel. Reading the clues always matters.
    let champ = null;
    for (let k = 0; k < 60; k++) {
      const champRace = weighted(state, raceW);
      // 0.46: the Champion's type comes from his own race's unit types, weighted by its strength in each.
      const cu = (data.units || []).find((x) => x.id === champRace);
      champ = makeEnemyCompany(data, state, { race: { [champRace]: 1 }, type: cu && cu.support ? { ...cu.support } : { infantry: 1, cavalry: 1 }, armor: { plate: 1, chain: 1, leather: 1 } }, 0.5);
      // 0.100: Endless Audit drops the guarantee once its escalation starts (mods.noChampionGuarantee).
      if (MOD(state, 'noChampionGuarantee', 0) || devilCanWin(data, state, champ)) break;
    }
    champ.name = pick(state, data.boss.championNames);
    const hostTarget = hostTargetFor(data, state);
    state.boss = { champion: champ, pool: {}, hostTarget, hostKnown: [], done: false, result: null };
    state.boss.pool = hostPicks(data, state, hostTarget);
    state.hq.lifetime.campaigns += 1;
    state.pending = newPending();
    state.contract = MOD(state, 'contract', null) ? { ...state.mods.contract, status: 'active' } : null;
    // Office of Intelligence: a true Champion clue on file from day one.
    state.dossier = [];
    if (MOD(state, 'championClueStart', 0)) { const c = championStatement(data, state, 0); state.dossier.push({ text: c.text, who: 'Office of Intelligence, campaign briefing', q: 1 }); }
    // Insider trading (Boardroom): one Host company and the Champion's race, on file from day one.
    if (MOD(state, 'insiderStart', 0)) {
      state.dossier.push({ text: `The Champion is one of the ${index(data).unit[state.boss.champion.unit].name}.`, who: 'A friend on the Board', q: 1 });
      hostClue(data, state, pick(state, data.regions).id, 'insider');
    }
    return state;
  }

  // ---------- economy ----------
  const poolOf = (kind) => ({ weapon: 'weapons', armor: 'armors', offhand: 'offhands' }[kind]);
  // 0.57: a material's price in Brimstone (Runestone costs more: materials[].brimstone).
  // 0.87: with a campaign state, the price follows this campaign's supply rate (state.matRates; see supplyRates).
  const round2 = (x) => Math.round(x * 100) / 100;
  const ceil2 = (x) => Math.ceil(Math.round(x * 1e6) / 1e4) / 100;
  const matPrice = (data, m, state) => { const x = (data.materials || []).find((y) => y.id === m); const base = x && x.brimstone != null ? x.brimstone : data.economy.brimstonePerMaterial; const r = state && state.matRates && state.matRates[m] != null ? state.matRates[m] : 1; return round2(base * r); };
  // What smelting n of a material costs right now: fractions kept, rounded up to the hundredth.
  const smeltCost = (data, state, m, n) => ceil2(n * matPrice(data, m, state) * MOD(state, 'forgeCostMult', 1));
  // 0.89: this campaign's exchange rates. Each region is short of one material (regions[].supply.scarce); every material
  // a campaign's regions are short of costs economy.supply.scarceByLevel[level] (no stacking), the rest ×1. If every
  // material in economy.supply.spareOne would cost more, a seeded draw spares one, so one is always at the normal price.
  function supplyRates(data, state) {
    const S = data.economy.supply; if (!S) return null;
    const r = { rng: (state.seed ^ 0x51ab1e5) >>> 0 }, out = {};
    const key = String(campaignLevel(state)), f = (S.scarceByLevel || {})[key] || S.scarce || 1;
    const short = {};
    state.regionIds.forEach((id) => { const sp = ((data.regions || []).find((x) => x.id === id) || {}).supply || {}; if (sp.scarce) short[sp.scarce] = true; });
    data.materials.forEach((m) => { out[m.id] = short[m.id] ? f : 1; });
    // only materials this level's regions can be short of (Level 1 regions never lack runestone)
    const pool = (data.regions || []).filter((x) => String(x.level) === key);
    const spare = (S.spareOne || []).filter((id) => out[id] != null && pool.some((x) => (x.supply || {}).scarce === id));
    if (spare.length && spare.every((id) => out[id] > 1)) out[spare[Math.floor(rand(r) * spare.length)]] = 1;
    return out;
  }
  const valueOf = (data, recipe) => Object.entries(recipe || {}).reduce((a, [m, n]) => a + n * matPrice(data, m), 0);
  function canAfford(state, recipe) { return Object.entries(recipe).every(([m, n]) => (state.materials[m] || 0) >= n); }
  function smelt(data, state, material, n) {
    const cost = smeltCost(data, state, material, n);
    if (state.brimstone < cost) return { ok: false, msg: 'Not enough Brimstone.' };
    state.brimstone = round2(state.brimstone - cost); state.materials[material] += n + Math.floor(n / 5) * MOD(state, 'smeltBonusPer5', 0);
    if (state.stats) state.stats.smelted = round2((state.stats.smelted || 0) + cost);
    // 0.92: for the Supply Chain Savvy achievement: was a scarce (dearer) material ever smelted this campaign?
    if (state.stats && state.matRates && (state.matRates[material] || 1) > 1) state.stats.smeltedScarce = true;
    return { ok: true };
  }
  function forge(data, state, kind, id) {
    const item = index(data)[kind][id];
    if (!itemAllowed(state, id)) return { ok: false, msg: 'Not authorised for this campaign (research it at Hell HQ, or blame Overtime).' };
    if (!canAfford(state, item.recipe)) return { ok: false, msg: 'Not enough materials.' };
    Object.entries(item.recipe).forEach(([m, n]) => (state.materials[m] -= n));
    state.inventory[poolOf(kind)][id] += 1;
    return { ok: true };
  }

  // ---------- army ----------
  function equip(data, state, idx, slot, id) {
    const c = state.companies[idx];
    const pool = state.inventory[poolOf(slot)];
    if (c[slot]) { pool[c[slot]] += 1; c[slot] = null; }
    if (!id) return { ok: true };
    if ((state.mods && state.mods.restrictions && (state.mods.restrictions.items || []).includes(id))) return { ok: false, msg: 'Off limits this campaign (Mandatory Overtime).' };
    if (slot === 'armor' && raceOf(data, c.unit).cannotWear.includes(index(data).armor[id].type)) return { ok: false, msg: 'This race cannot wear that armor.' };
    if (slot === 'offhand' && twoHanded(data, c.weapon)) return { ok: false, msg: 'Two-handed weapon: no off-hand.' };
    if ((pool[id] || 0) < 1) return { ok: false, msg: 'None in stock. Forge one first.' };
    pool[id] -= 1; c[slot] = id;
    // A two-handed weapon sends the off-hand item back to stores.
    if (slot === 'weapon' && twoHanded(data, id) && c.offhand) { state.inventory.offhands[c.offhand] += 1; c.offhand = null; }
    return { ok: true };
  }
  function setUnit(data, state, idx, unitId) {
    if (!raceAllowed(state, unitId)) return { ok: false, msg: 'Off limits this campaign (Mandatory Overtime).' };
    const c = state.companies[idx], rr = raceOf(data, unitId);
    c.unit = unitId;
    const sup = supportOf(data, state, unitId);
    if (!sup[c.type]) c.type = Object.keys(sup)[0];
    if (c.armor && rr.cannotWear.includes(index(data).armor[c.armor].type)) equip(data, state, idx, 'armor', null);
    reapplyFormation(data, state);
  }
  function setType(data, state, idx, typeId) {
    const c = state.companies[idx];
    if (!supportOf(data, state, c.unit)[typeId]) return { ok: false, msg: 'This race cannot fight in that role (yet: some factions train a third type at high standing).' };
    c.type = typeId;
    reapplyFormation(data, state);
    return { ok: true };
  }
  function setFormation(data, state, formationId) {
    if (!formationAllowed(state, formationId)) return { ok: false, msg: 'The War College has not certified that formation.' };
    state.formation = formationId;
    placeArmy(data, state.companies, formationId, 'player');
    return { ok: true };
  }
  // Changing roles re-drills a preset formation; a custom formation keeps its hexes.
  function reapplyFormation(data, state) { if (state.formation !== 'custom') setFormation(data, state, state.formation); }
  function moveCompany(data, state, idx, col, row) {
    if (!data.battle.board.playerRows.includes(row)) return { ok: false, msg: 'Companies deploy in your three rows only.' };
    const me = state.companies[idx];
    const other = state.companies.findIndex((c, i) => i !== idx && c.col === col && c.row === row);
    if (other >= 0) { state.companies[other].col = me.col; state.companies[other].row = me.row; }
    me.col = col; me.row = row;
    state.formation = BATTLE().formationIntact(data.battle, state.companies, state.formation, 'player') ? state.formation : 'custom';
    return { ok: true };
  }
  // The army size is free: add companies up to the board limit, as long as the deployment fits the weight cap.
  function addCompany(data, state, unitId, typeId) {
    if (state.companies.length >= data.battle.board.maxCompaniesPerSide) return { ok: false, msg: 'Your deployment rows are full.' };
    if (!raceAllowed(state, unitId)) return { ok: false, msg: 'Off limits this campaign (Mandatory Overtime).' };
    const sup = supportOf(data, state, unitId);
    const type = sup[typeId] ? typeId : Object.keys(sup)[0];
    const c = { unit: unitId, type, weapon: null, armor: null, offhand: null, col: 0, row: 0 };
    if (state.formation === 'custom') {
      const taken = new Set(state.companies.map((x) => x.col + ',' + x.row));
      const spot = BATTLE().placeFormation(data.battle, [...state.companies, c], null, 'player').find((p) => !taken.has(p.col + ',' + p.row));
      Object.assign(c, spot);
      state.companies.push(c);
    } else { state.companies.push(c); setFormation(data, state, state.formation); }
    return { ok: true };
  }
  // Copy and paste: give a company another company's unit, role and gear (gear from stores; what is missing stays empty).
  function pasteCompany(data, state, idx, spec) {
    const c = state.companies[idx];
    if (!c) return { ok: false, msg: 'No such company.' };
    if (!unlockedRaces(data, state).includes(spec.unit) || !raceAllowed(state, spec.unit)) return { ok: false, msg: `${(data.battle.races[spec.unit] || {}).name || spec.unit} cannot be mustered this campaign.` };
    ['offhand', 'weapon', 'armor'].forEach((k) => equip(data, state, idx, k, null));
    setUnit(data, state, idx, spec.unit);
    setType(data, state, idx, spec.type);
    const missing = [];
    ['weapon', 'armor', 'offhand'].forEach((k) => { if (spec[k]) { const r = equip(data, state, idx, k, spec[k]); if (!r.ok) missing.push(spec[k]); } });
    return { ok: true, missing };
  }
  function addCopy(data, state, spec) {
    if (!unlockedRaces(data, state).includes(spec.unit)) return { ok: false, msg: `${(data.battle.races[spec.unit] || {}).name || spec.unit} cannot be mustered this campaign.` };
    const r = addCompany(data, state, spec.unit, spec.type);
    if (!r.ok) return r;
    return pasteCompany(data, state, state.companies.length - 1, spec);
  }
  function removeCompany(data, state, idx) {
    if (state.companies.length <= 1) return { ok: false, msg: 'Keep at least one company.' };
    ['weapon', 'armor', 'offhand'].forEach((slot) => equip(data, state, idx, slot, null));
    state.companies.splice(idx, 1);
    reapplyFormation(data, state);
    return { ok: true };
  }
  // ---------- dev tool: Optimize (find an army that wins this region, then muster it) ----------
  // Testing aid only. Searches compositions of unlocked races and roles with the best allowed gear, under the
  // weight cap, against the region's real army (battles have no luck, so each simulation is exact).
  // Goal: the cheapest army that reaches at least a plain Victory (Pyrrhic only if nothing better exists).
  function devOptimize(data, state, regionId, opts) {
    const B = data.battle, t0 = Date.now(), budgetMs = (opts && opts.ms) || 4000, tier = { full: 3, victory: 2, pyrrhic: 1 };
    const cap = weightCap(data, state), maxN = B.board.maxCompaniesPerSide;
    const ok = (id) => itemAllowed(state, id) && !(state.mods && state.mods.restrictions && (state.mods.restrictions.items || []).includes(id));
    const W = data.weapons.filter((w) => !w.enemyOnly && ok(w.id)), A = data.armors.filter((a) => ok(a.id)), O = data.offhands.filter((o) => ok(o.id));
    const cost = (it) => valueOf(data, it.recipe);
    const byCost = (a, b) => cost(b) - cost(a);
    const RANGED = ['archers', 'rangers', 'mages'];
    const kinds = [];
    unlockedRaces(data, state).filter((r) => raceAllowed(state, r)).forEach((race) => {
      const rr = raceOf(data, race);
      Object.keys(supportOf(data, state, race)).forEach((role) => {
        const fit = B.roles[role].weaponFit || {};
        const ws = W.filter((w) => (fit[B.weapons[w.id].class] || 0) >= 0.9).sort((a, b) => (fit[B.weapons[b.id].class] - fit[B.weapons[a.id].class]) || byCost(a, b)).slice(0, 2);
        const as = A.filter((a) => !rr.cannotWear.includes(B.armors[a.id].type)).sort(byCost);
        ws.forEach((w, wi) => ['heavy', 'light'].forEach((kit) => {
          const armor = kit === 'heavy' ? (RANGED.includes(role) ? as.find((a) => B.armors[a.id].type !== 'plate') || as[0] : as[0]) : as[as.length - 1];
          const off = !twoHanded(data, w.id) && !RANGED.includes(role) && kit === 'heavy' ? O.filter((o) => ['shield', 'tower_shield', 'buckler', 'spiked_buckler'].includes(o.id)).sort(byCost)[0] : null;
          kinds.push({ unit: race, type: role, weapon: w.id, armor: armor ? armor.id : null, offhand: off ? off.id : null, front: !RANGED.includes(role), alt: wi > 0 });
        }));
      });
    });
    const fronts = kinds.filter((k) => k.front), all = kinds;
    const pats = [[0], [0, 1], [0, 0, 1], [0, 1, 1]];
    const build = (ks, pat) => {
      const army = [];
      for (let i = 0, misses = 0; army.length < maxN && misses < pat.length * 2; i++) {
        const k = ks[pat[i % pat.length]], c = { unit: k.unit, type: k.type, weapon: k.weapon, armor: k.armor, offhand: k.offhand };
        if (armyWeight(data, [...army, c], state) > cap) { misses++; continue; }
        army.push(c);
      }
      return army;
    };
    const stock = {};
    ['weapons', 'armors', 'offhands'].forEach((pool) => Object.entries(state.inventory[pool]).forEach(([id, n]) => (stock[id] = (stock[id] || 0) + n)));
    state.companies.forEach((c) => ['weapon', 'armor', 'offhand'].forEach((k) => { if (c[k]) stock[c[k]] = (stock[c[k]] || 0) + 1; }));
    const ix = index(data);
    const priceOf = (army) => {
      const left = { ...stock }, mats = {};
      army.forEach((c) => [['weapon', c.weapon], ['armor', c.armor], ['offhand', c.offhand]].forEach(([k, id]) => {
        if (!id) return; if (left[id] > 0) { left[id]--; return; }
        Object.entries(ix[k][id].recipe).forEach(([m, n]) => (mats[m] = (mats[m] || 0) + n));
      }));
      const short = Object.entries(mats).reduce((s, [m, n]) => s + Math.max(0, n - (state.materials[m] || 0)) * matPrice(data, m, state), 0);
      return { mats, brimstone: ceil2(short * MOD(state, 'forgeCostMult', 1)) };
    };
    const docs = [null, ...doctrinesAvailable(data, state)], places = Object.keys(B.formations);
    let sims = 0;
    const trial = (army, place, doc) => {
      const s2 = { ...state, companies: army.map((c) => ({ ...c, col: 0, row: 0 })), formation: place, doctrine: doc };
      placeArmy(data, s2.companies, place, 'player');
      const r = BATTLE().simulate(B, battleSetup(data, s2, regionId, 1)); sims++;
      return { tier: tier[r.outcome] || 0, outcome: r.outcome, margin: r.share.player - r.share.enemy };
    };
    const defDoc = (army) => { const want = army.some((c) => c.type === 'mages') ? 'arcane' : army.every((c) => !RANGED.includes(c.type)) ? 'line' : 'bulwark'; return docs.includes(want) ? want : docs[docs.length - 1]; };
    const better = (a, b) => (Math.min(a.tier, 2) - Math.min(b.tier, 2)) || (a.tier >= 2 && b.tier >= 2 ? b.price - a.price : 0) || (a.margin - b.margin);
    // Stage 1: every pairing and pattern, a sensible doctrine and placement.
    // 0.67: the single-kind armies first, then the pairings in a strided order, so every race gets tried before the
    // time runs out (it used to go front by front and stop around the Vampire Board, never reaching later races).
    const jobs = [], singles = [];
    for (const f of fronts) for (const g of all) for (const pat of pats) {
      if (pat.length === 1 && g !== all[0]) continue;
      (pat.length === 1 ? singles : jobs).push([f, g, pat]);
    }
    let P = 7919; while (jobs.length > 1 && jobs.length % P === 0) P += 2;
    const order = [...singles, ...jobs.map((_, i) => jobs[(i * P) % jobs.length])];
    const cands = [];
    for (const [f, g, pat] of order) {
      if (Date.now() - t0 > budgetMs * 0.6) break;
      const army = build([f, g], pat); if (!army.length) continue;
      const place = army.some((c) => RANGED.includes(c.type)) ? 'bulwark' : 'line', doc = defDoc(army);
      cands.push({ army, place, doc, ...trial(army, place, doc), price: priceOf(army).brimstone });
    }
    cands.sort((a, b) => better(b, a));
    // Stage 2: the best few with every doctrine and placement.
    outer2: for (const c of cands.slice(0, 10)) for (const place of places) for (const doc of docs) {
      if (Date.now() - t0 > budgetMs) break outer2;
      if (place === c.place && doc === c.doc) continue;
      cands.push({ ...c, place, doc, ...trial(c.army, place, doc) });
    }
    cands.sort((a, b) => better(b, a));
    const best = cands[0];
    if (!best) return { ok: false, msg: 'No unlocked race can field an army under the weight cap.' };
    return { ok: true, army: best.army, formation: best.place, doctrine: best.doc, outcome: best.outcome, win: best.tier > 0, margin: best.margin, price: best.price, sims, ms: Date.now() - t0, weight: armyWeight(data, best.army, state) };
  }
  // Commit an Optimize plan: strip the army, smelt and forge what is missing (granting dev Brimstone if short), equip, place.
  function devApply(data, state, plan, regionId) {
    let granted = 0;
    const fee = regionId ? deployFee(data, state, regionId) : 0;
    const need = plan.price + fee - state.brimstone;
    if (need > 0) { state.brimstone = round2(state.brimstone + need); granted = round2(need); }
    state.companies.forEach((c, i) => ['offhand', 'weapon', 'armor'].forEach((k) => equip(data, state, i, k, null)));
    state.companies = [];
    const ix = index(data);
    plan.army.forEach((c) => {
      state.companies.push({ unit: c.unit, type: c.type, weapon: null, armor: null, offhand: null, col: 0, row: 0 });
      const i = state.companies.length - 1;
      [['weapon', c.weapon], ['armor', c.armor], ['offhand', c.offhand]].forEach(([slot, id]) => {
        if (!id) return;
        if (!(state.inventory[poolOf(slot)][id] > 0)) {
          Object.entries(ix[slot][id].recipe).forEach(([m, n]) => { const short = n - (state.materials[m] || 0); if (short > 0) { const r = smelt(data, state, m, short); if (!r.ok) { const add = smeltCost(data, state, m, short); state.brimstone = round2(state.brimstone + add); granted = round2(granted + add); smelt(data, state, m, short); } } });
          forge(data, state, slot, id);
        }
        equip(data, state, i, slot, id);
      });
    });
    state.formation = plan.formation;
    placeArmy(data, state.companies, plan.formation, 'player');
    state.doctrine = plan.doctrine || null;
    return { ok: true, granted };
  }

  // ---------- reload last muster ----------
  // The army as it marched in the last deployment (battle or final escort).
  function lastMuster(state) {
    const r = state.reports.slice().reverse().find((x) => x.kind === 'battle' && x._setup);
    return r ? { companies: r._setup.player.map((c) => ({ ...c })), formation: r.formation, doctrine: r.doctrine, from: `${r.regionName}, quarter ${r.turn}` } : null;
  }
  // Plan the reload: which items are missing from stores, which can be forged from materials, and what is short.
  // Never smelts Brimstone. Gear currently issued counts as available (it goes back to stores first).
  function reloadPlan(data, state) {
    const last = lastMuster(state);
    if (!last) return { ok: false, msg: 'No previous deployment on file. Records suggests deploying something first.' };
    return musterPlan(data, state, last);
  }
  // Plan loading any saved muster (the last deployment or a named template): what to forge, what is short.
  function musterPlan(data, state, last) {
    const ix = index(data);
    const have = {}, need = {}, kindOf = {};
    ['weapons', 'armors', 'offhands'].forEach((pool) => Object.entries(state.inventory[pool]).forEach(([id, n]) => { have[id] = (have[id] || 0) + n; kindOf[id] = pool; }));
    state.companies.forEach((c) => ['weapon', 'armor', 'offhand'].forEach((k) => { if (c[k]) have[c[k]] = (have[c[k]] || 0) + 1; }));
    last.companies.forEach((c) => ['weapon', 'armor', 'offhand'].forEach((k) => { if (c[k]) need[c[k]] = (need[c[k]] || 0) + 1; }));
    const forge = {}, mats = {}, blocked = [];
    Object.entries(need).forEach(([id, n]) => {
      const miss = n - (have[id] || 0);
      if (miss <= 0) return;
      if (!itemAllowed(state, id)) { blocked.push(id); return; }
      forge[id] = miss;
      const kind = kindOf[id] === 'weapons' ? 'weapon' : kindOf[id] === 'armors' ? 'armor' : 'offhand';
      Object.entries(ix[kind][id].recipe || {}).forEach(([m, q]) => (mats[m] = (mats[m] || 0) + q * miss));
    });
    const short = {};
    Object.entries(mats).forEach(([m, q]) => { const s = q - (state.materials[m] || 0); if (s > 0) short[m] = s; });
    const brimstone = round2(Object.entries(short).reduce((a, [m, b]) => a + smeltCost(data, state, m, b), 0));
    const races = last.companies.map((c) => c.unit).filter((r, i, a) => a.indexOf(r) === i && !raceAllowed(state, r));
    // 0.103: a third unit type (standing 80) that its division no longer trains cannot be loaded either.
    const types = last.companies.filter((c) => raceAllowed(state, c.unit) && !supportOf(data, state, c.unit)[c.type]).map((c) => `${index(data).unit[c.unit].single} ${index(data).type[c.type].name}`).filter((x, i, a) => a.indexOf(x) === i);
    const weight = armyWeight(data, last.companies, state);
    return { ok: true, last, forge, mats, short, brimstone, blocked, races, types, weight, overCap: weight > weightCap(data, state), ready: !blocked.length && !races.length && !types.length && !Object.keys(short).length };
  }
  function reloadLast(data, state) {
    return loadMuster(data, state, reloadPlan(data, state));
  }
  function loadMuster(data, state, plan) {
    if (!plan.ok) return plan;
    if (!plan.ready) return { ok: false, plan, msg: 'Cannot reload: see the shortfall.' };
    const ix = index(data);
    // Forge only what is missing, from materials in stores.
    Object.entries(plan.forge).forEach(([id, n]) => { const kind = ix.weapon[id] ? 'weapon' : ix.armor[id] ? 'armor' : 'offhand'; for (let k = 0; k < n; k++) forge(data, state, kind, id); });
    // Everything back to stores, then re-issue exactly as it marched.
    state.companies.forEach((c, i) => ['offhand', 'weapon', 'armor'].forEach((k) => equip(data, state, i, k, null)));
    state.companies = plan.last.companies.map((c) => ({ unit: c.unit, type: c.type, weapon: null, armor: null, offhand: null, col: c.col, row: c.row }));
    plan.last.companies.forEach((c, i) => { ['weapon', 'armor', 'offhand'].forEach((k) => { if (c[k]) equip(data, state, i, k, c[k]); }); });
    state.formation = plan.last.formation && formationAllowed(state, plan.last.formation) && (plan.last.formation === 'custom' || BATTLE().formationIntact(data.battle, state.companies, plan.last.formation, 'player')) ? plan.last.formation : 'custom';
    if (plan.last.doctrine !== undefined) setDoctrine(data, state, plan.last.doctrine);
    return { ok: true, plan, forged: Object.values(plan.forge).reduce((a, b) => a + b, 0) };
  }
  // ---------- muster templates: named armies kept at Hell HQ, for every campaign of the career ----------
  function saveTemplate(data, state, name, tags) {
    const nm = String(name || '').trim().slice(0, 40);
    if (!nm) return { ok: false, msg: 'Give the template a name. Records will not file an unnamed army.' };
    if (!state.companies.length) return { ok: false, msg: 'There is no army to save.' };
    const H = state.hq; H.templates = H.templates || [];
    const tagList = (Array.isArray(tags) ? tags : String(tags || '').split(',')).map((t) => String(t).trim().slice(0, 20)).filter((t, i, a) => t && a.indexOf(t) === i).slice(0, 6);
    const tpl = { id: (H.templateSeq = (H.templateSeq || 0) + 1), name: nm, tags: tagList,
      companies: state.companies.map((c) => ({ unit: c.unit, type: c.type, weapon: c.weapon || null, armor: c.armor || null, offhand: c.offhand || null, col: c.col, row: c.row })),
      formation: state.formation, doctrine: state.doctrine || null, from: `${(data.level && data.level.name) || 'Campaign'}, quarter ${state.turn}` };
    const same = H.templates.findIndex((t) => t.name.toLowerCase() === nm.toLowerCase());
    if (same >= 0) { tpl.id = H.templates[same].id; H.templates[same] = tpl; } else H.templates.push(tpl);
    return { ok: true, template: tpl, replaced: same >= 0 };
  }
  function deleteTemplate(state, id) {
    const H = state.hq; const before = (H.templates || []).length;
    H.templates = (H.templates || []).filter((t) => t.id !== id);
    return before === H.templates.length ? { ok: false, msg: 'No such template.' } : { ok: true };
  }
  function templatePlan(data, state, id) {
    const t = ((state.hq && state.hq.templates) || []).find((x) => x.id === id);
    if (!t) return { ok: false, msg: 'No such template.' };
    return musterPlan(data, state, t);
  }
  function loadTemplate(data, state, id) {
    return loadMuster(data, state, templatePlan(data, state, id));
  }
  function companyStats(data, state, idx) {
    return BATTLE().buildCompany(data.battle, state.companies[idx], 'player', idx, {}, state.research);
  }
  function armyReady(state) { return state.companies.some((c) => c.weapon || c.armor); }

  // ---------- reports ----------
  function mode(list) {
    const counts = {};
    list.forEach((v) => (counts[v] = (counts[v] || 0) + 1));
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  }
  function topicDomain(data, topic) {
    switch (topic) {
      case 'armor': return data.armorTypes.map((x) => x.id);
      case 'melee': return MAIN_CLASSES;
      case 'composition': return data.unitTypes.map((x) => x.id);
      case 'race': return data.units.filter((u) => u.side === 'enemy').map((u) => u.id);
      case 'armorItem': return data.armors.map((x) => x.id);
      case 'rangedItem': return data.weapons.filter((w) => w.class === 'bow').map((w) => w.id);
      case 'magic': return Object.keys(data.mageSchools || {});
      default: return [];
    }
  }
  function valueName(data, topic, v) {
    const ix = index(data);
    switch (topic) {
      case 'armor': return ix.atype[v].name;
      case 'melee': return ix.wclass[v].name;
      case 'composition': return ix.type[v].name;
      case 'race': return ix.unit[v].name;
      case 'armorItem': return ix.armor[v].name;
      case 'rangedItem': case 'weapon': return ix.weapon[v].name;
      case 'magic': return (data.mageSchools[v] || {}).name || v;
      default: return v;
    }
  }
  function sentenceValue(data, topic, v) {
    const n = valueName(data, topic, v);
    return ['armor', 'melee', 'armorItem', 'rangedItem', 'weapon'].includes(topic) ? n.toLowerCase() : n;
  }
  function truthFor(data, state, topic, army) {
    const ix = index(data);
    switch (topic) {
      case 'armor': return mode(army.map((c) => ix.armor[c.armor].type));
      case 'melee': {
        const melee = army.filter((c) => c.type !== 'archers' && c.type !== 'mages');
        return mode((melee.length ? melee : army).map((c) => ix.weapon[c.weapon].class));
      }
      case 'composition': return mode(army.map((c) => c.type));
      case 'race': return mode(army.map((c) => c.unit));
      case 'armorItem': return pick(state, army).armor;
      case 'rangedItem': {
        const bows = army.filter((c) => ix.weapon[c.weapon].class === 'bow');
        return bows.length ? pick(state, bows).weapon : null;
      }
      case 'magic': {
        const casters = army.filter((c) => c.type === 'mages' && (data.mageSchools || {})[c.weapon]);
        return casters.length ? mode(casters.map((c) => c.weapon)) : null;
      }
      default: return null;
    }
  }
  function falseValue(state, domain, truth) {
    const others = domain.filter((v) => v !== truth);
    return others.length ? pick(state, others) : truth;
  }
  // The enemy companies a statement is about: the ones the witness met that the true answer describes.
  // (A liar or a mistaken witness still names the companies they met; what they say about them is wrong.)
  function aboutFor(data, topic, truth, view, army) {
    const ix = index(data);
    const match = {
      armor: (c) => ix.armor[c.armor].type === truth,
      melee: (c) => c.type !== 'archers' && c.type !== 'mages' && ix.weapon[c.weapon].class === truth,
      composition: (c) => c.type === truth,
      race: (c) => c.unit === truth,
      armorItem: (c) => c.armor === truth,
      rangedItem: (c) => c.weapon === truth,
      magic: (c) => c.weapon === truth,
    }[topic];
    const hit = match ? view.filter(match) : [];
    return (hit.length ? hit : view).map((c) => army.indexOf(c)).filter((i) => i >= 0).sort((a, b) => a - b).map((i) => data.recon.companyLabels[i]);
  }
  // 0.103: names that are already plural (twin knives, javelins, throwing axes, shadow leathers) keep their form and lose "a".
  const isPlural = (n) => /[^s]s$/.test(n);
  const plural = (n) => (isPlural(n) ? n : n + 's');
  const suits = (n) => (isPlural(n) ? n : /(plate|mail|armor)$/i.test(n) ? 'suits of ' + n : n + 's');
  const fill = (tpl, value) => (isPlural(value) ? tpl.split('{value}s').join('{value}').split(' a {value}').join(' {value}') : tpl).split('{value}').join(value);
  // Honest witnesses never use the same words twice in one report, so identical wording stays a sign of coercion.
  function pickFresh(state, templates, used) {
    const fresh = used ? templates.filter((x) => !used.has(x)) : templates;
    const tpl = pick(state, fresh.length ? fresh : templates);
    if (used) used.add(tpl);
    return tpl;
  }

  // Witnesses describe the enemies they actually fought; they only fall back on the whole army if they met no one.
  function makeStatements(data, state, ctx) {
    const ix = index(data);
    const { witness, seen, army, lost, coercion } = ctx;
    const unit = ix.unit[witness.unit], type = ix.type[witness.type];
    const view = seen.length ? seen : army;
    const out = [];
    // One disposition per witness (decided 2026-11-04): an individual is honest, lying, mistaken or coerced
    // for everything they say. Statements from one person are never mixed.
    const lieP = (unit.report.lie + (lost ? unit.report.lieAfterLoss * (ctx.lieAfterLossMult || 1) : 0) + (lost && witness.type === 'cavalry' ? 0.15 : 0) + (ctx.aggrieved && ctx.aggrieved.includes(witness.unit) ? data.standing.aggrievedLie : 0)) * (ctx.lieMult || 1);
    const mistakeP = unit.report.mistake * (ctx.mistakeMult || 1);
    let disp = 'truth';
    if (coercion && rand(state) < unit.report.coercible) disp = 'coerced';
    else { const r = rand(state); disp = r < lieP ? 'lie' : r < lieP + mistakeP ? 'mistake' : 'truth'; }
    witness.disposition = disp;
    const topics = shuffle(state, type.notices).slice(0, 2);
    // Anyone who faced enemy casters tends to talk about the magic.
    if (!topics.includes('magic') && view.some((c) => c.type === 'mages') && rand(state) < 0.6) topics[1] = 'magic';
    topics.forEach((t0, i) => {
      let topic = t0;
      let truth = truthFor(data, state, topic, view);
      if (truth === null) { topic = 'composition'; truth = truthFor(data, state, topic, view); }
      const domain = topicDomain(data, topic);
      let value = truth, kind = disp, text;
      let about = aboutFor(data, topic, truth, view, army);
      if (i === 0 && disp === 'coerced') {
        topic = 'armor'; value = coercion.value; about = aboutFor(data, 'none', null, view, army);
        text = fill(data.text.coerced, sentenceValue(data, 'armor', value));
      } else {
        if (disp === 'lie' || disp === 'coerced') {
          const wc = witness.weapon ? ix.wclass[ix.weapon[witness.weapon].class] : null;
          if (topic === 'armor' && wc && wc.weakAgainst) value = wc.weakAgainst;
          else if (topic === 'composition') value = (data.unitTypes.find((t) => [].concat(t.beats).includes(witness.type)) || { id: falseValue(state, domain, truth) }).id;
          else value = falseValue(state, domain, truth);
          if (value === truth) value = falseValue(state, domain, truth);
        } else if (disp === 'mistake') {
          value = falseValue(state, domain, truth);
        }
        text = fill(pickFresh(state, data.text.statements[type.style][topic], ctx.used), sentenceValue(data, topic, value));
      }
      out.push({ topic, value, text, kind, about });
    });
    if (rand(state) < data.boss.championClueChance) out.push(championStatement(data, state, disp === 'truth' ? 0 : 1, ctx.used, disp));
    return out;
  }
  function championStatement(data, state, errorRate, used, disp) {
    const champ = state.boss.champion;
    // 0.46: witnesses also say how the Champion fought (his unit type).
    const attr = pick(state, ['weapon', 'armor', 'race', 'type']);
    const types = [...new Set(enemyRaces(data).flatMap((r) => Object.keys(((data.units || []).find((x) => x.id === r) || {}).support || {})))];
    const domain = attr === 'weapon' ? data.weapons.map((w) => w.id) : attr === 'armor' ? data.armors.map((a) => a.id) : attr === 'type' ? types : enemyRaces(data);
    const truth = attr === 'weapon' ? champ.weapon : attr === 'armor' ? champ.armor : attr === 'type' ? champ.type : champ.unit;
    let value = truth, kind = 'truth';
    if (rand(state) < errorRate) { value = falseValue(state, domain, truth); kind = disp && disp !== 'truth' ? disp : 'mistake'; }
    const topicKey = attr === 'weapon' ? 'weapon' : attr === 'armor' ? 'armorItem' : 'race';
    const said = attr === 'type' ? data.text.champion.typePhrase[value] || value : sentenceValue(data, topicKey, value);
    return { topic: 'champion', attr, value, kind, text: fill(pickFresh(state, data.text.champion[attr], used), said) };
  }

  // ---------- quartermaster's inspection: built from the hits this company actually dealt and took ----------
  function band(data, share) {
    const b = data.text.inspection.bands.find(([min]) => share >= min);
    return b ? b[1] : null;
  }
  function inspect(data, company, unitId, log) {
    const ix = index(data), T = data.text.inspection, lines = [];
    const dealt = log.filter((e) => e.attacker === unitId && e.parts && !e.friendly);
    const taken = log.filter((e) => e.target === unitId && e.parts && !e.friendly);
    if (company.weapon && dealt.length) {
      const w = ix.weapon[company.weapon], cls = w.class, name = plural(w.name.toLowerCase());
      const share = (f) => dealt.filter(f).length / dealt.length;
      const magic = share((e) => e.parts.magicResist != null);
      const blocked = share((e) => e.parts.guard < 1);
      const resisted = share((e) => e.parts.weaponVsArmor < 0.999);
      const strong = share((e) => e.parts.weaponVsArmor > 1.001);
      if (magic > 0.5) lines.push({ key: 'weapon', good: true, text: `${w.name}: ${T.magicThrough}.` });
      else if (blocked >= 0.3 && blocked >= resisted) lines.push({ key: 'weapon', good: false, text: `${band(data, blocked)} ${name}: ${T.guardBlocked}.` });
      else if (resisted >= strong && band(data, resisted)) lines.push({ key: 'weapon', good: false, text: `${band(data, resisted)} ${name}: ${T.weaponResisted[cls] || T.weaponResistedGeneric}.` });
      else if (band(data, strong)) lines.push({ key: 'weapon', good: true, text: `${band(data, strong)} ${name}: ${T.weaponStrong[cls] || T.weaponStrongGeneric}.` });
      else lines.push({ key: 'weapon', good: null, text: `${plural(w.name)}: ordinary wear.` });
    }
    if (company.armor && taken.length) {
      const a = ix.armor[company.armor], at = a.type, name = suits(a.name.toLowerCase());
      const share = (f) => taken.filter(f).length / taken.length;
      const pierced = share((e) => e.parts.weaponVsArmor > 1.001);
      const held = share((e) => e.parts.weaponVsArmor < 0.999);
      if (pierced >= held && band(data, pierced)) lines.push({ key: 'armor', good: false, text: `${band(data, pierced)} ${name}: ${T.armorPierced[at]}.` });
      else if (band(data, held)) lines.push({ key: 'armor', good: true, text: `${band(data, held)} ${name}: ${T.armorHeld[at]}.` });
      else lines.push({ key: 'armor', good: null, text: `${a.name}: ordinary damage.` });
    }
    const beaten = taken.filter((e) => e.parts.roleMatchup > 1).length / Math.max(1, taken.length);
    const won = dealt.filter((e) => e.parts.roleMatchup > 1).length / Math.max(1, dealt.length);
    if (beaten >= 0.3 && beaten > won) lines.push({ key: 'role', good: false, text: `Survivors say they were ${T.roleBeaten[company.type]}.` });
    else if (won >= 0.3) lines.push({ key: 'role', good: true, text: `Survivors say they ${T.roleWon[company.type]}.` });
    return lines;
  }

  // ---------- deploy ----------
  function deployFee(data, state, regionId) { return Math.max(1, data.economy.deployFeeBase + MOD(state, 'deployFeeDelta', 0) + data.economy.deployFeeStepPerRepeat * state.regions[regionId].attempts); }
  // Decided 2026-10-21: the enemy's strength never changes with earlier wins, losses or attempts.
  function enemyMultiplier(data, state) { return MOD(state, 'enemyScale', 1); }
  // Every victory, whatever kind, takes the same share of the region: 3 victories conquer it.
  function winsToConquer(data) { return data.economy.victoriesToConquer || 3; }
  // Saves from before this rule stored control as 30/60/100%; turn that into a victory count.
  function migrate(data, state, hq) {
    // 0.4b: standing lives in state.hq; regions added since the save was made are generated now.
    if (!state.hq) state.hq = hq ? JSON.parse(JSON.stringify(hq)) : newHq(data);
    if (!state.pending) state.pending = newPending();
    // 0.57: materials added since the save was made (Runestone) start at 0.
    if (state.materials) (data.materials || []).forEach((m) => { if (state.materials[m.id] == null) state.materials[m.id] = 0; });
    // 0.5: score and side-mission tracking.
    if (!state.score) state.score = { battles: 0, boss: 0, total: 0, lines: [] };
    if (!state.stats) state.stats = { fallen: 0, lightWins: 0, boughtIntel: false, coerced: false };
    ['cleanWins', 'defeats'].forEach((k) => { if (state.stats[k] == null) state.stats[k] = 0; });
    if (state.stats.scouted == null) state.stats.scouted = false;
    // Host size: older saves get a Host weight target like a regional army.
    // 0.7: campaign level and its drawn regions (older saves played every region they hold, at level 1).
    if (state.level == null) state.level = state.final ? 'final' : 1;
    // 0.8: battle doctrine is chosen separately from placement. Older saves keep their formation's doctrine if researched.
    if (state.doctrine === undefined) state.doctrine = doctrinesAvailable(data, state).includes(state.formation) ? state.formation : null;
    if (!state.regionIds || !state.regionIds.length) state.regionIds = Object.keys(state.regions || {});
    if (state.boss && !state.boss.hostTarget) { state.boss.hostTarget = 75; state.boss.hostKnown = state.boss.hostKnown || []; }
    Object.keys(FACTIONS(data)).forEach((f) => { if (state.hq.standing[f] == null) state.hq.standing[f] = FACTIONS(data)[f].startStanding || 0; if (FACTIONS(data)[f].unlocked && !state.hq.unlocked.includes(f)) state.hq.unlocked.push(f); });
    data.regions.forEach((r) => {
      if (state.regions[r.id]) return;
      const army = shuffle(state, makeEnemyArmy(data, state, r));
      placeArmy(data, army, r.battle.formation, 'enemy');
      state.regions[r.id] = { attempts: 0, wins: 0, recons: 0, control: 0, stream: 0, army, est: estimateAround(data, state, armyWeight(data, army), data.economy.weightEstimateWidth), notes: '' };
      state.boss.pool[r.id] = army.map((c, i) => ({ ...c, src: i })).slice(0, data.boss.armyCompaniesPerRegion);
    });
    Object.values(state.regions).forEach((rs) => {
      if (rs.wins == null) rs.wins = Math.min(winsToConquer(data), Math.round((rs.control || 0) * winsToConquer(data)));
      rs.control = rs.wins / winsToConquer(data);
      rs.stream = Math.round(data.economy.streamAtFullControl * rs.control);
    });
    return state;
  }
  // 0.103: out of quarters means no more deployments, scouts or quarters at the office. The deadline is missed only if the
  // final battle never opened: once every region has a victory it can still be fought (winning the last region in
  // quarter 14 used to close the campaign on the spot).
  function outOfQuarters(data, state) { return !state.boss.done && state.turn > data.economy.quarterLimit; }
  function runOver(data, state) { return outOfQuarters(data, state) && !bossUnlocked(state); }
  const lateMsg = (state) => (bossUnlocked(state) ? 'The fiscal year is over. Only the final battle is left.' : 'The campaign deadline has passed.');
  function quartersLeft(data, state) { return Math.max(0, data.economy.quarterLimit - state.turn + 1); }
  function outcomeFor(data, id) { return index(data).outcome[id]; }
  // Bat-Wing Scout Roost (level 1): after a total loss, the bats report roughly how hurt each enemy company is.
  // Approximate: HP is rounded to the nearest 10%.
  function damageReport(data, army, result) {
    const rows = army.map((c, i) => {
      const u = result.units.find((x) => x.id === 'enemy' + i) || {};
      const share = u.maxHp ? Math.max(0, u.hp) / u.maxHp : 0;
      return { label: data.recon.companyLabels[i], alive: !!u.alive, hpPct: u.alive ? Math.max(10, Math.round(share * 10) * 10) : 0 };
    });
    const alive = rows.filter((r) => r.alive);
    return { rows, survivors: alive.length, total: rows.length, avgHpPct: alive.length ? Math.round(alive.reduce((a, r) => a + r.hpPct, 0) / alive.length) : 0 };
  }

  // 0.70 Soul Customer Complaints: the first n of your companies to fall (in order of death) each name the company that
  // killed them: by race or by unit type (alternating by report number), and always the weapon. The dead do not lie.
  function complaints(data, state, setup, result, n) {
    if (!(n > 0)) return [];
    const ix = index(data), C = data.complaints, first = {};
    result.log.forEach((ev, k) => { if (ev.killed && /^player/.test(ev.target || '') && !first[ev.target]) first[ev.target] = { ev, k }; });
    return Object.keys(first).sort((a, b) => first[a].k - first[b].k).slice(0, n).map((pid, j) => {
      const i = +pid.slice(6), c = setup.player[i], ev = first[pid].ev, serial = state.reports.length + j;
      const own = /^player/.test(ev.attacker), K = own ? setup.player[+ev.attacker.slice(6)] : setup.enemy[+String(ev.attacker).slice(5)];
      if (!K) return null;
      const byRace = serial % 2 === 0;
      const who = own ? `${C.friendly} (${ix.unit[K.unit].name} ${ix.type[K.type].name.toLowerCase()})` : byRace ? ix.unit[K.unit].name : ix.type[K.type].name;
      return { company: i + 1, unit: c.unit, type: c.type, killer: own ? 'own' : byRace ? 'race' : 'type', who, killerUnit: K.unit, killerType: K.type,
        weapon: K.weapon ? ix.weapon[K.weapon].name : 'Bare hands', turn: ev.turn, statement: C.statements[serial % C.statements.length] };
    }).filter(Boolean);
  }

  // Everything the battle engine needs for one regional battle. Also used by the dev view to replay or predict.
  function battleSetup(data, state, regionId, seed) {
    const r = index(data).region[regionId], rs = state.regions[regionId];
    const player = state.companies.map((c) => ({ ...c }));
    return {
      player, enemy: rs.army.map((c) => ({ ...c })), terrain: MOD(state, 'terrain', r.battle.terrain), seed,
      research: { player: state.research.slice(), enemy: r.battle.research.slice() },
      formations: {
        player: { id: state.formation, intact: BATTLE().formationIntact(data.battle, player, state.formation, 'player') },
        enemy: { id: r.battle.formation, intact: true },
      },
      doctrines: { player: state.doctrine || null, enemy: r.battle.doctrine || r.battle.formation },
      scale: { enemy: enemyMultiplier(data, state, regionId) },
      sideMult: { player: MOD(state, 'playerMult', null) },
      buffBonus: { player: MOD(state, 'formationBuff', 0) },
    };
  }

  // Survivors keep their gear. Gear of fallen companies is lost, except what is salvaged from the field.
  // Scavenger (Goblin perk): one extra fallen company has all of its gear recovered.
  function settleCompanies(data, state, result, outcome, scavenger) {
    const ix = index(data);
    const salvaged = [], scavenged = [];
    let scavLeft = scavenger ? 1 : 0;
    state.companies.forEach((c, i) => {
      const u = result.units.find((x) => x.id === 'player' + i);
      if (u && u.alive) return;
      const last = { weapon: c.weapon, armor: c.armor, offhand: c.offhand };
      const scav = scavLeft > 0 && (c.weapon || c.armor || c.offhand);
      if (scav) scavLeft -= 1;
      ['weapon', 'armor', 'offhand'].forEach((slot) => {
        if (!c[slot]) return;
        if (scav) { state.inventory[poolOf(slot)][c[slot]] += 1; scavenged.push(ix[slot][c[slot]].name); }
        else if (rand(state) < outcome.salvage + MOD(state, 'salvageBonus', 0)) { state.inventory[poolOf(slot)][c[slot]] += 1; salvaged.push(ix[slot][c[slot]].name); }
        c[slot] = null;
      });
      // A replacement company musters in the same hex; re-issue the same gear where stock allows.
      ['weapon', 'armor', 'offhand'].forEach((slot) => { if (last[slot]) equip(data, state, i, slot, last[slot]); });
    });
    return { salvaged, scavenged };
  }

  function nextTurn(data, state) {
    let income = Math.max(0, data.economy.incomePerTurn + MOD(state, 'incomeDelta', 0)) + Object.values(state.regions).reduce((s, r) => s + r.stream, 0);
    // 0.63 (hidden, a nod to quill18): every desert region you have won in pays a little extra. Experienced managers always settle there.
    if (data.economy.desertBonus) income += Object.entries(state.regions).filter(([id, r]) => r.control > 0 && (((data.regions || []).find((x) => x.id === id) || {}).battle || {}).terrain === 'desert').length * data.economy.desertBonus;
    state.brimstone = round2(state.brimstone + income); state.turn += 1;
    data.materials.filter((m) => !m.premium).forEach((m) => (state.materials[m.id] += MOD(state, 'materialsPerQuarter', 0)));
    return income;
  }

  // 0.86: Collect resources: spend a quarter at home. Pays the quarter's income plus economy.standByBonus Brimstone.
  // For a manager who spent everything and cannot afford the next deployment.
  function standBy(data, state) {
    if (state.closed) return { ok: false, msg: 'This campaign is over. Start a new one.' };
    if (outOfQuarters(data, state)) return { ok: false, msg: lateMsg(state) };
    const turn = state.turn, bonus = data.economy.standByBonus || 0;
    const income = nextTurn(data, state);
    state.brimstone = round2(state.brimstone + bonus);
    state.stats.standBys = (state.stats.standBys || 0) + 1;
    return { ok: true, turn, income, bonus };
  }

  // 0.92: the army's make-up (race, type, gear; not placement), for the one-template achievement: armyOne stays true
  // while every deployment and the final escort field the same companies.
  function noteArmy(state) {
    const sig = state.companies.map((c) => [c.unit, c.type, c.weapon || '', c.armor || '', c.offhand || ''].join('|')).sort().join(';');
    const st = state.stats;
    if (st.armySig == null) { st.armySig = sig; st.armyOne = true; } else if (st.armySig !== sig) st.armyOne = false;
  }
  // 0.100: Special Projects' house rules and Skirmish's one battle. Returns why this army may not march, or ''.
  function houseRuleBreach(data, state, companies, buyIntel) {
    if (MOD(state, 'skirmish', 0) && state.reports.some((r) => r.kind === 'battle' && !r.earlier)) return 'This Skirmish attempt has been fought. File it and start the next one.';
    if (buyIntel && MOD(state, 'noIntel', 0)) return 'Travel Freeze: no paid intel this campaign.';
    const max = MOD(state, 'maxCompanies', 0);
    if (max && companies.length > max) return `Headcount Freeze: at most ${max} companies may march.`;
    const ban = (MOD(state, 'bannedTypes', []) || []).find(([race, type]) => companies.some((c) => c.unit === race && c.type === type));
    if (ban) return `Role Restriction: no ${(index(data).unit[ban[0]] || {}).single || ban[0]} ${(index(data).type[ban[1]] || {}).name || ban[1]}.`;
    if (MOD(state, 'swornRivals', 0)) {
      const fs = [...new Set(companies.map((c) => factionOfRace(data, c.unit)).filter(Boolean))];
      const pair = fs.flatMap((f) => ((data.battle.factions[f] || {}).rivals || []).filter((r) => fs.includes(r)).map((r) => [f, r]))[0];
      if (pair) return `Sworn Rivals: the ${data.factions[pair[0]].name} will not share the field with the ${data.factions[pair[1]].name}.`;
    }
    return '';
  }
  function deploy(data, state, regionId, buyIntel) {
    const ix = index(data), region = ix.region[regionId], rs = state.regions[regionId];
    if (rs.control >= 1) return { ok: false, msg: 'This region is already fully conquered.' };
    if (outOfQuarters(data, state)) return { ok: false, msg: lateMsg(state) };
    if (state.closed) return { ok: false, msg: 'This campaign is over. Start a new one.' };
    const myWeight = armyWeight(data, state.companies, state);
    if (myWeight > weightCap(data, state)) return { ok: false, msg: `Army weight ${myWeight} is over the cap of ${weightCap(data, state)}.` };
    const banned = state.companies.find((c) => !raceAllowed(state, c.unit) || ['weapon', 'armor', 'offhand'].some((k) => c[k] && state.mods && state.mods.restrictions && (state.mods.restrictions.items || []).includes(c[k])));
    if (banned) return { ok: false, msg: 'Your army includes something that is off limits this campaign (Mandatory Overtime).' };
    const house = houseRuleBreach(data, state, state.companies, buyIntel);
    if (house) return { ok: false, msg: house };
    const fee = deployFee(data, state, regionId);
    const intelCost = buyIntel ? intelPrice(data, state) : 0;
    if (state.brimstone < fee + intelCost) return { ok: false, msg: 'Not enough Brimstone for the deployment fee' + (buyIntel ? ' and intel.' : '.') };
    state.brimstone = round2(state.brimstone - (fee + intelCost));
    if (buyIntel) state.stats.boughtIntel = true;
    noteArmy(state);
    const brokeLimit = state.weightBreak === 'armed' && myWeight > weightCap(data, state) - (data.economy.weightBreak || 10);
    spendWeightBreak(state);
    const contractBroken = contractCheckDeploy(data, state, state.companies);

    const seed = Math.floor(rand(state) * 2147483647) + 1;
    const setup = battleSetup(data, state, regionId, seed);
    const result = BATTLE().simulate(data.battle, setup);
    const outcome = ix.outcome[result.outcome];
    const lost = !outcome.win;

    // Field perks of the factions marching in this army (withheld by any faction that filed a Grievance).
    const perks = activePerks(data, state, setup.player);
    const aggrieved = setup.player.map((c) => c.unit).filter((r, k, a) => a.indexOf(r) === k && factionOfRace(data, r) && grievanceOf(data, state, factionOfRace(data, r)).level !== 'content');
    // Witnesses: every company still standing. Each describes the enemies it actually fought.
    // Counter-intelligence (Succubi): the enemy cannot coerce your witnesses.
    // 0.100: Coerced Workforce (Special Projects): every battle's witnesses might be got at, and Counter-intelligence does not help.
    const coerceAll = !!MOD(state, 'coerceAll', 0);
    const coercionRoll = rand(state) < (coerceAll ? 1 : region.coercionChance);
    const coercion = coercionRoll && (coerceAll || (!perks.counterintel && !MOD(state, 'counterintelAll', 0)))
      ? { value: falseValue(state, topicDomain(data, 'armor'), truthFor(data, state, 'armor', rs.army)) } : null;
    const used = new Set();
    const witnesses = [];
    result.units.filter((u) => u.side === 'player' && u.alive).forEach((u) => {
      const i = +u.id.replace('player', '');
      const c = setup.player[i], unit = ix.unit[c.unit];
      const met = new Set([...Object.keys(u.stats.hitBy), ...Object.keys(u.stats.hitTargets)].filter((k) => k.startsWith('enemy')));
      const seen = [...met].map((k) => rs.army[+k.replace('enemy', '')]);
      const w = { company: i + 1, name: unit.names[(state.turn * 7 + i * 3) % unit.names.length], unit: c.unit, type: c.type, weapon: c.weapon, met: [...met].map((k) => data.recon.companyLabels[+k.replace('enemy', '')]) };
      w.statements = makeStatements(data, state, { witness: w, seen, army: rs.army, lost, coercion, used, aggrieved, mistakeMult: MOD(state, 'mistakeMult', 1), lieAfterLossMult: MOD(state, 'lieAfterLossMult', 1), lieMult: MOD(state, 'lieMult', 1) });
      // Quartermaster's report (Imp Foundry): the inspection only comes with an Imp company in the army.
      w.inspection = perks.inspection ? inspect(data, c, u.id, result.log) : [];
      witnesses.push(w);
    });
    // 0.31: the quartermaster also goes over the fallen companies' gear, so a lost battle still has its evidence.
    const recovered = perks.inspection ? result.units.filter((u) => u.side === 'player' && !u.alive).map((u) => {
      const i = +u.id.replace('player', ''), c = setup.player[i];
      return { company: i + 1, unit: c.unit, type: c.type, weapon: c.weapon, fallen: true, inspection: inspect(data, c, u.id, result.log).filter((l) => l.key !== 'role') };
    }).filter((w) => w.inspection.length) : [];

    const intel = [];
    if (buyIntel) {
      const topic = pick(state, ['armor', 'melee', 'composition', 'race', 'armorItem']);
      const truth = truthFor(data, state, topic, rs.army);
      const value = rand(state) < data.intel.accuracy ? truth : falseValue(state, topicDomain(data, topic), truth);
      intel.push({ topic, value, text: data.text.topics[topic] + ': ' + valueName(data, topic, value) + '.' });
      intel.push({ topic: 'formation', value: region.battle.formation, text: 'Enemy formation: ' + data.battle.formations[region.battle.formation].name + '.' });
      if (rand(state) < data.intel.championChance) {
        const s = championStatement(data, state, 1 - data.intel.accuracy);
        const key = s.attr === 'weapon' ? 'weapon' : s.attr === 'armor' ? 'armorItem' : s.attr === 'type' ? 'composition' : 'race';
        intel.push({ topic: 'champion', attr: s.attr, value: s.value, text: 'The Champion’s ' + (s.attr === 'type' ? 'unit type' : s.attr) + ': ' + valueName(data, key, s.value) + '.' });
      }
    }

    // Champion intelligence (Dark Elves): a guaranteed, accurate glimpse of the Champion or the Host.
    if (perks.champion_intel) {
      if (rand(state) < 0.6) {
        const s = championStatement(data, state, 0);
        const key = s.attr === 'weapon' ? 'weapon' : s.attr === 'armor' ? 'armorItem' : s.attr === 'type' ? 'composition' : 'race';
        intel.push({ topic: 'champion', attr: s.attr, value: s.value, source: 'directorate', text: 'Directorate officers report the Champion’s ' + (s.attr === 'type' ? 'unit type' : s.attr) + ': ' + valueName(data, key, s.value) + '.' });
      } else {
        const host = shuffle(state, Object.values(state.boss.pool).flat())[0];
        intel.push({ topic: 'host', source: 'directorate', text: `Directorate officers report a company of the Host: ${ix.unit[host.unit].name}, ${ix.type[host.type].name}, carrying ${ix.weapon[host.weapon].name.toLowerCase()}s.` });
      }
    }
    if (coercion && witnesses.some((w) => w.statements.some((x) => x.kind === 'coerced'))) { state.pending.coerced += 1; state.stats.coerced = true; }

    // Host intelligence: battles sometimes turn up the enemy's reassignment orders (always genuine paperwork).
    if (rand(state) < (data.boss.hostClueChance || 0) * (outcome.win ? 1.5 : 1)) { const t = hostClue(data, state, regionId, 'orders'); if (t) intel.push({ topic: 'host', source: 'orders', text: t }); }

    const enemyWeight = Math.round(effectiveEnemyWeight(data, state, regionId));
    // 0.77: no victory pay any more (spoils and the Brimstone bonus); Finance efficiency now scales the Commendations.
    const standingChange = updateStanding(data, state, setup.player, result, outcome.id);
    const { salvaged, scavenged } = settleCompanies(data, state, result, outcome, !!perks.scavenger);
    // The battle shows how big the enemy really is; the estimate narrows.
    narrowEstimate(data, state, regionId);
    rs.attempts += 1;
    const controlBefore = rs.control;
    if (outcome.win) rs.wins = Math.min(winsToConquer(data), (rs.wins || 0) + 1);
    rs.control = rs.wins / winsToConquer(data);
    rs.stream = Math.round(data.economy.streamAtFullControl * rs.control);
    const streamGained = rs.stream - Math.round(data.economy.streamAtFullControl * controlBefore);
    if (outcome.win) state.pending.victories += 1;
    if (rs.control >= 1 && controlBefore < 1) state.pending.conquered += 1;
    const turn = state.turn;
    const income = nextTurn(data, state);
    const dead = result.units.filter((u) => u.side === 'player' && !u.alive).length;
    state.stats.fallen += dead;
    if (outcome.win && myWeight < enemyWeight) state.stats.lightWins += 1;
    if (outcome.win && dead === 0) state.stats.cleanWins += 1;
    if (!outcome.win) state.stats.defeats += 1;
    // 0.23: for the HR file: battles fought and companies lost, by race.
    state.stats.battles = (state.stats.battles || 0) + 1;
    result.units.forEach((u) => { if (u.side === 'player' && !u.alive) { const L = state.stats.lostByRace || (state.stats.lostByRace = {}); L[u.unit] = (L[u.unit] || 0) + 1; } });
    const score = battleScore(data, state, { outcome: outcome.id, enemyWeight, myWeight, survivors: witnesses.length, hpLeft: result.share.player, damage: 1 - result.share.enemy });
    if (score) addScore(state, score.total, region.name);
    const report = {
      score, contractBroken, brokeLimit,
      id: state.reports.length + 1, kind: 'battle', turn, regionId, regionName: region.name, attempt: rs.attempts,
      outcome: outcome.id, outcomeName: outcome.name, companiesLost: dead, companies: setup.player.length,
      myWeight, enemyWeight, wins: rs.wins, survivors: witnesses.length,
      feePaid: fee, intelPaid: intelCost, enemyStrengthPct: Math.round((setup.scale.enemy - 1) * 100),
      salvaged, scavenged, standingChange, perks: Object.keys(perks), coercionBlocked: coercionRoll && !coerceAll && !!perks.counterintel, streamGained, controlBefore, controlAfter: rs.control, income, witnesses, recovered, intel,
      turns: result.turns, formation: state.formation, formationIntact: setup.formations.player.intact, doctrine: state.doctrine || null,
      damageReport: outcome.id === 'total' && MOD(state, 'totalLossReport', 0) ? damageReport(data, rs.army, result) : null,
      complaints: complaints(data, state, setup, result, MOD(state, 'dyingMessages', 0)),
      // 0.60: how hard each side was hit, for the report's gauges (a total loss still shows the damage dealt).
      damageDealtPct: Math.round((1 - result.share.enemy) * 100), hpKeptPct: Math.round(result.share.player * 100),
      _setup: setup, _share: result.share,
    };
    state.reports.push(report);
    return { ok: true, report };
  }

  // ---------- recon: scouts watch the enemy without fighting. Costs a quarter, raises nothing ----------
  function recon(data, state, regionId) {
    const ix = index(data), rs = state.regions[regionId], R = data.recon;
    if (rs.control >= 1) return { ok: false, msg: 'This region is already fully conquered.' };
    if (outOfQuarters(data, state)) return { ok: false, msg: lateMsg(state) };
    if (state.closed) return { ok: false, msg: 'This campaign is over. Start a new one.' };
    if (MOD(state, 'noRecon', 0)) return { ok: false, msg: 'Travel Freeze: no scouts this campaign. Finance has hidden the horses.' };
    const reconCost = reconPrice(data, state);
    if (state.brimstone < reconCost) return { ok: false, msg: 'Not enough Brimstone to send scouts.' };
    state.brimstone = round2(state.brimstone - reconCost);
    state.stats.scouted = true;
    // 0.61: the scouts watch whole companies (recon.companies, +1 per Scout Roost level 2) and report every trait of
    // each; every trait is right with the accuracy chance. Companies not yet scouted in this region come first.
    const findings = [], ATTRS = ['unit', 'type', 'weapon', 'armor', 'offhand'];
    const before = new Set(state.reports.filter((x) => x.kind === 'recon' && x.regionId === regionId).flatMap((x) => x.findings.map((f) => f.company)).filter(Boolean));
    const fresh = [], old = [];
    rs.army.forEach((c, k) => (before.has(R.companyLabels[k]) ? old : fresh).push(k));
    const watch = [];
    const want = Math.min(rs.army.length, (R.companies || 2) + MOD(state, 'reconFindings', 0));
    while (watch.length < want) { const pool = fresh.length ? fresh : old; watch.push(pool.splice(Math.floor(rand(state) * pool.length), 1)[0]); }
    watch.sort((a, b) => a - b);
    for (const k of watch) {
      const c = rs.army[k];
      for (const attr of ATTRS) {
        const domain = attr === 'unit' ? enemyRaces(data) : attr === 'type' ? data.unitTypes.map((x) => x.id) : attr === 'weapon' ? (c.type === 'mages' ? Object.keys(data.mageSchools) : MAIN_CLASSES.flatMap((cl) => data.weapons.filter((w) => w.class === cl && !w.abilities).map((w) => w.id))) : attr === 'armor' ? data.armors.map((x) => x.id) : ['none', 'shield', 'buckler'];
        const truth = attr === 'offhand' ? (c.offhand || 'none') : c[attr];
        const ok = rand(state) < R.accuracy;
        const value = ok ? truth : falseValue(state, domain, truth);
        const name = attr === 'unit' ? ix.unit[value].name : attr === 'type' ? ix.type[value].name : attr === 'weapon' ? ix.weapon[value].name.toLowerCase() : attr === 'armor' ? ix.armor[value].name.toLowerCase() : value === 'none' ? 'nothing' : ix.offhand[value].name.toLowerCase() + 's';
        const tpl = attr === 'offhand' ? 'Enemy company {label} carry {value} in the off hand.' : data.text.recon[attr];
        findings.push({ company: R.companyLabels[k], attr, value, kind: ok ? 'truth' : 'mistake', name, text: tpl.replace('{label}', R.companyLabels[k]).replace('{value}', name) });
      }
    }
    if (rand(state) < (data.boss.hostReconChance || 0)) { const t = hostClue(data, state, regionId, 'scouts'); if (t) findings.push({ company: null, attr: 'host', value: null, kind: 'truth', text: t }); }
    if (rs.recons === 0) findings.push({ company: null, attr: 'formation', value: ix.region[regionId].battle.formation, kind: 'truth', text: `The enemy camp is drilled in a ${data.battle.formations[ix.region[regionId].battle.formation].name} formation.` });
    rs.recons += 1;
    narrowEstimate(data, state, regionId, MOD(state, 'reconNarrow', null));
    findings.push({ company: null, attr: 'weight', value: null, kind: 'truth', text: `Estimated enemy weight: ${rs.est.lo} to ${rs.est.hi}.` });
    { const cap = (data.economy.enemyItemTier || {})[String(MOD(state, 'level', 1))], T = data.economy.enemyItemTierText || {};
      if (cap != null && T[cap]) findings.push({ company: null, attr: 'gear', value: null, kind: 'truth', text: `Enemy quartermasters at this level issue ${T[cap]}.` }); }
    const turn = state.turn;
    const income = nextTurn(data, state);
    const report = { id: state.reports.length + 1, kind: 'recon', turn, regionId, regionName: ix.region[regionId].name, cost: reconCost, findings, income };
    state.reports.push(report);
    return { ok: true, report };
  }

  // ---------- final battle ----------
  const enemyRaces = (data) => data.units.filter((u) => u.side === 'enemy').map((u) => u.id);
  // The Host's target weight: a regional army of this level, +5% (campaign.hostWeightMult).
  function hostTargetFor(data, state) {
    const w = (data.level || levelOf(data, campaignLevel(state)) || {}).weight || { min: 70, max: 75 };
    const base = w.min + Math.floor(rand(state) * (w.max - w.min + 1));
    return Math.round(base * ((data.campaign || {}).hostWeightMult || 1.05));
  }
  // Every region sends 2 of its own companies (remembering which letter they wore there), conquered or not.
  // Which 2 is chosen so the whole Host lands as close as possible to the target weight.
  function hostPicks(data, state, target) {
    const per = data.boss.armyCompaniesPerRegion || 2;
    const options = data.regions.map((r) => {
      const army = state.regions[r.id].army, idx = army.map((c, i) => i), out = [];
      const combos = (start, chosen) => { if (chosen.length === per || chosen.length === army.length) { out.push(chosen.slice()); return; } for (let i = start; i < idx.length; i++) { chosen.push(i); combos(i + 1, chosen); chosen.pop(); } };
      combos(0, []);
      return { id: r.id, army, picks: shuffle(state, out).map((p) => ({ p, w: p.reduce((a, i) => a + companyWeight(data, army[i]), 0) })) };
    });
    // Reachable totals (in half points), region by region, remembering one way to reach each.
    let reach = new Map([[0, []]]);
    options.forEach((o) => {
      const next = new Map();
      reach.forEach((path, tot) => o.picks.forEach((pk, k) => { const t = tot + Math.round(pk.w * 2); if (!next.has(t)) next.set(t, path.concat(k)); }));
      reach = next;
    });
    const goal = Math.round(target * 2);
    const best = [...reach.keys()].sort((a, b) => Math.abs(a - goal) - Math.abs(b - goal) || a - b)[0];
    const path = reach.get(best);
    const pool = {};
    options.forEach((o, n) => { pool[o.id] = o.picks[path[n]].p.map((i) => ({ ...o.army[i], src: i })); });
    return pool;
  }
  // When 2 companies per region cannot land on the target weight (few or many regions), the Host's strength is
  // adjusted the rest of the way, at most ±25%, so it always fights at about the target weight.
  function hostScale(data, state) {
    const w = armyWeight(data, bossArmy(data, state));
    return w > 0 ? Math.max(0.75, Math.min(1.25, (state.boss.hostTarget || w) / w)) : 1;
  }
  // The Host: both picks from every region, conquered or not.
  function bossArmy(data, state) {
    const army = [];
    data.regions.forEach((r) => (state.boss.pool[r.id] || []).forEach((c) => army.push({ ...c, region: r.id })));
    return placeArmy(data, army, data.boss.formation, 'enemy');
  }
  // Host clues: captured orders and scouts reveal which regional companies have been reassigned to the Host.
  function hostClue(data, state, regionId, source) {
    const known = state.boss.hostKnown || (state.boss.hostKnown = []);
    const cand = (state.boss.pool[regionId] || []).filter((c) => c.src != null && !known.some((k) => k.region === regionId && k.src === c.src));
    if (!cand.length) return null;
    const c = cand[0];
    known.push({ region: regionId, src: c.src, source, turn: state.turn });
    const label = data.recon.companyLabels[c.src], rn = index(data).region[regionId].name;
    return source === 'scouts' ? `Scouts saw enemy company ${label} breaking camp. Their banners point toward the Host.`
      : `Captured orders: enemy company ${label} of ${rn} is reassigned to ${data.boss.name}.`;
  }
  function bossUnlocked(state) { return Object.values(state.regions).every((r) => r.control > 0); }
  // Executive Vessel Program: this fiscal year the Devil wears the body of one division's race (set by Hell HQ).
  function devilRace(state) { return MOD(state, 'devilRace', 'devil'); }
  // 0.40: the Devil fights as his vessel race's main unit type (its highest support; ties keep the listed order),
  // with that type's stats, race support, weapon fit and charge like any company. No vessel: the Sovereign.
  function devilType(data, race) {
    const u = (data.units || []).find((x) => x.id === race), s = u && u.support;
    if (!s) return 'sovereign';
    let best = null;
    Object.keys(s).forEach((k) => { if (best === null || s[k] > s[best]) best = k; });
    return best || 'sovereign';
  }
  // 0.41: the player picks the Devil's type among the vessel race's types (its own two, plus the faction's third type
  // once standing is high enough), like a company. The main type above is the default.
  function devilTypes(data, state) {
    const race = devilRace(state), u = (data.units || []).find((x) => x.id === race);
    return u && u.support ? Object.keys(supportOf(data, state, race)) : ['sovereign'];
  }
  function devilTypeOf(data, state, d) { const ok = devilTypes(data, state); return d && d.type && ok.includes(d.type) ? d.type : devilType(data, devilRace(state)); }
  function devilSpec(data, weapon, armor, offhand, race, type) { return { unit: race || 'devil', type: type || devilType(data, race), sovereign: true, weapon, armor, offhand: offhand || null, col: 3, row: 5 }; }
  // The duel is a real one-on-one battle; how the escort fared scales the Devil.
  // Champion strength in the duel: the campaign level's championScale (0.10: 1.1 / 1.2 / 1.3), else the boss default.
  function championScale(data, state) {
    const lv = data.levels && state && state.level != null ? levelOf(data, campaignLevel(state)) : null;
    // 0.100: Endless Audit's escalation also strengthens the Champion (mods.championMult).
    return (data.level && data.level.id === 'final' ? data.boss.championScale : (lv && lv.championScale) || data.boss.championScale) * MOD(state, 'championMult', 1);
  }
  // Can any gear set the Devil may wear this campaign beat this champion, if the escort wins? (The duel has no luck.)
  function devilCanWin(data, state, champ) {
    const rr = raceOf(data, devilRace(state));
    const W = data.weapons.filter((x) => !x.enemyOnly && itemAllowed(state, x.id)).map((x) => x.id);
    const A = data.armors.filter((x) => itemAllowed(state, x.id) && !rr.cannotWear.includes(data.battle.armors[x.id].type)).map((x) => x.id);
    const O = [null, ...data.offhands.filter((x) => itemAllowed(state, x.id)).map((x) => x.id)];
    const tmp = { ...state, boss: { champion: champ } };
    for (const t of devilTypes(data, state)) for (const w of W) for (const a of A) for (const o of O) {
      if (o && twoHanded(data, w)) continue;
      if (BATTLE().simulate(data.battle, duelSetup(data, tmp, { weapon: w, armor: a, offhand: o, type: t }, true, 1)).winner === 'player') return true;
    }
    return false;
  }
  function duelSetup(data, state, d, escortWon, seed) {
    const ch = state.boss.champion;
    return {
      player: [devilSpec(data, d.weapon, d.armor, d.offhand, devilRace(state), devilTypeOf(data, state, d))],
      enemy: [{ unit: ch.unit, type: ch.type, weapon: ch.weapon, armor: ch.armor, offhand: ch.offhand, col: 3, row: 2, freezeResist: data.boss.championFreezeResist || 0 }],
      terrain: 'none', seed, research: { player: [], enemy: [] },
      scale: { player: (data.boss.devilScale + MOD(state, 'devilScaleBonus', 0)) * (escortWon ? data.boss.escortWinScale : data.boss.escortLossScale), enemy: championScale(data, state) },
    };
  }
  function escortSetup(data, state, seed) {
    const player = state.companies.map((c) => ({ ...c }));
    return {
      player, enemy: bossArmy(data, state), terrain: 'none', seed,
      research: { player: state.research.slice(), enemy: [] },
      formations: { player: { id: state.formation, intact: BATTLE().formationIntact(data.battle, player, state.formation, 'player') }, enemy: { id: data.boss.formation, intact: true } },
      doctrines: { player: state.doctrine || null, enemy: data.boss.formation },
      sideMult: { player: MOD(state, 'playerMult', null) },
      scale: { enemy: (data.economy.bossArmyStrength || 1) * hostScale(data, state) * enemyMultiplier(data, state) * (state.bailoutUsed ? 1.1 : 1) },
      buffBonus: { player: MOD(state, 'formationBuff', 0) },
    };
  }
  function fightBoss(data, state, d) {
    if (state.closed) return { ok: false, msg: 'This campaign is over. Start a new one.' };
    if (!bossUnlocked(state)) return { ok: false, msg: 'Hold at least part of every region first.' };
    if (state.boss.done) return { ok: false, msg: 'The final battle is over.' };
    if (!d.weapon || !d.armor) return { ok: false, msg: 'Choose a weapon and an armor for the Devil.' };
    if (d.type && !devilTypes(data, state).includes(d.type)) return { ok: false, msg: 'The vessel cannot fight in that role (yet: its faction trains a third type at high standing).' };
    if ([d.weapon, d.armor, d.offhand].some((x) => x && !itemAllowed(state, x))) return { ok: false, msg: 'The Devil’s forge only makes what Procurement is authorised to make this campaign. Research it at Hell HQ.' };
    if (raceOf(data, devilRace(state)).cannotWear.includes(index(data).armor[d.armor].type)) return { ok: false, msg: 'The CEO’s current vessel cannot wear that armor. Please consult the Executive Vessel Program.' };
    if (armyWeight(data, state.companies, state) > weightCap(data, state)) return { ok: false, msg: 'The escort is over the weight cap of ' + weightCap(data, state) + '.' };
    { const house = houseRuleBreach(data, state, state.companies, false); if (house) return { ok: false, msg: house }; }
    const forgeCost = devilForgePrice(data, state);
    if (state.brimstone < forgeCost) return { ok: false, msg: 'The Devil’s forge needs ' + forgeCost + ' Brimstone.' };
    state.brimstone = round2(state.brimstone - forgeCost);
    spendWeightBreak(state);
    noteArmy(state);
    contractCheckDeploy(data, state, state.companies);
    const eSeed = Math.floor(rand(state) * 2147483647) + 1, dSeed = Math.floor(rand(state) * 2147483647) + 1;
    const eSetup = escortSetup(data, state, eSeed);
    const escort = BATTLE().simulate(data.battle, eSetup);
    const escortWon = escort.winner === 'player';
    // 0.103: the escort's fallen are in the HR file too (companies lost, by race). Contracts still count region battles only.
    escort.units.forEach((u) => { if (u.side === 'player' && !u.alive) { const L = state.stats.lostByRace || (state.stats.lostByRace = {}); L[u.unit] = (L[u.unit] || 0) + 1; } });
    const dSetup = duelSetup(data, state, d, escortWon, dSeed);
    const duel = BATTLE().simulate(data.battle, dSetup);
    const won = duel.winner === 'player';
    state.boss.done = true;
    // The final battle scores like any battle, plus the duel and every quarter left unused.
    const S = (data.hq || {}).score;
    const esc = battleScore(data, state, { outcome: escort.outcome, enemyWeight: armyWeight(data, eSetup.enemy) * eSetup.scale.enemy, myWeight: armyWeight(data, eSetup.player, state),
      survivors: escort.units.filter((u) => u.side === 'player' && u.alive).length, hpLeft: escort.share.player, damage: 1 - escort.share.enemy });
    const bossScore = esc ? { escort: esc.total, duel: won ? S.duelWin : 0, quarters: S.perUnusedQuarter * quartersLeft(data, state) } : null;
    if (bossScore) addScore(state, bossScore.escort + bossScore.duel + bossScore.quarters, 'final');
    state.boss.result = { score: bossScore, won, devil: { ...d, type: devilTypeOf(data, state, d) }, armyWon: escortWon, escortOutcome: escort.outcome, duelTurns: duel.turns, _escortSetup: eSetup, _duelSetup: dSetup };
    state.reports.push({ id: state.reports.length + 1, kind: 'boss', turn: state.turn, won, armyWon: escortWon });
    state.boss.result.hq = endCampaign(data, state);
    return { ok: true, result: state.boss.result };
  }

  function intelPrice(data, state) { return Math.max(1, data.economy.intelCost + MOD(state, 'intelCostDelta', 0)); }
  function reconPrice(data, state) { return Math.max(1, data.economy.reconCost + MOD(state, 'reconCostDelta', 0)); }
  function devilForgePrice(data, state) { return Math.max(0, data.economy.devilForgeCost + MOD(state, 'devilForgeDelta', 0)); }

  const api = {
    prepare, index, campaignData, levelOf, levelPool, campaignLevel, enemyRaces, hostTargetFor, hostScale, newGame, smelt, forge, equip, setUnit, setType, setFormation, moveCompany, companyStats, canAfford, twoHanded,
    deploy, recon, deployFee, enemyMultiplier, runOver, outOfQuarters, quartersLeft, battleSetup, escortSetup, duelSetup, bossArmy, armyReady,
    bossUnlocked, fightBoss, valueName, outcomeFor, inspect,
    hostClue, lastMuster, devOptimize, devApply, devilCanWin, devilType, devilTypes, devilTypeOf, championScale, reloadPlan, reloadLast, musterPlan, loadMuster, saveTemplate, deleteTemplate, pasteCompany, addCopy, templatePlan, loadTemplate, devilRace, itemAllowed, raceAllowed, formationAllowed, intelPrice, reconPrice, devilForgePrice, bailout, contractProgress, contractCheckDeploy, finishContract, battleScore, championStatement,
    matPrice, smeltCost, supplyRates, valueOf, standBy, makeEnemyArmy, placeArmy, doctrinesAvailable, setDoctrine, supportOf, damageReport, complaints, migrate, winsToConquer, newHq, endCampaign, factionView, factionOfRace, unlockedRaces, activePerks, tierOf, grievanceOf, companyWeight, armyWeight, weightCap, addCompany, removeCompany, enemyWeightView, effectiveEnemyWeight, efficiencyBonus, efficiency, breakWeightLimit,
  };
  api.houseRuleBreach = houseRuleBreach;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HellcoEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
