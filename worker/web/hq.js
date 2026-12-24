// Hellco Hell HQ rules (prototype v0.5): the base-building layer between campaigns.
// Buildings, research, side-mission contracts, Mandatory Overtime and the end-of-campaign settlement.
// No page code here: everything is driven by hellco_data.json -> hq, so it ports to Godot/Unity as is.
(function (root) {
  'use strict';
  const ENGINE = () => (typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.HellcoEngine);
  const BATTLE = () => (typeof module !== 'undefined' && module.exports ? require('./battle.js') : root.HellcoBattle);

  // ---------- small seeded random, separate from the campaign's ----------
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const pick = (r, a) => a[Math.floor(r() * a.length)];

  // ---------- Hell HQ state ----------
  // Adds anything a Hell HQ saved by an older prototype is missing.
  function ensure(data, hq) {
    hq = hq || ENGINE().newHq(data);
    const H = data.hq;
    if (hq.budget == null) hq.budget = H.startBudget;
    hq.buildings = hq.buildings || {};
    Object.entries(H.buildings).forEach(([id, b]) => { if (b.builtAtStart && !hq.buildings[id]) hq.buildings[id] = b.builtAtStart; });
    hq.research = hq.research || [];
    hq.history = hq.history || [];
    hq.promotions = hq.promotions || 0;
    hq.lifetime = hq.lifetime || { victories: 0, conquered: 0, coerced: 0, campaigns: 0 };
    hq.lifetime.completed = hq.lifetime.completed || 0;
    hq.offer = hq.offer || null;
    hq.stock = hq.stock || 0; hq.perks = hq.perks || [];
    hq.portal = !!hq.portal; hq.ended = hq.ended || null;
    hq.templates = hq.templates || []; hq.archive = hq.archive || [];
    // 0.9: research split into upgrade / A / B. Old projects keep everything they used to grant.
    if (!hq.migr09) { Object.entries(H.researchMigration || {}).forEach(([o, adds]) => { if (hq.research.includes(o)) adds.forEach((a) => { if (!hq.research.includes(a)) hq.research.push(a); }); }); hq.migr09 = true; }
    // 0.17: the Brimstone Refinery closed; some departments lost their top level. Refund what no longer exists.
    if (!hq.migr17) {
      Object.keys(hq.buildings).forEach((id) => {
        const b = H.buildings[id], lv = hq.buildings[id], old = (H.removedLevels || {})[id] || [];
        const max = b ? b.levels.length : 0;
        if (lv > max) { old.slice(max, lv).forEach((c) => (hq.budget += c)); if (max) hq.buildings[id] = max; else delete hq.buildings[id]; }
      });
      if (hq.offer && hq.offer.list.some((c) => !c.tier)) hq.offer = null;
      hq.migr17 = true;
    }
    // 0.18: your company (a subsidiary of Hell Co.) and your manager. Older careers get the default company and no manager.
    if (!hq.company) { const D = ((H.company || {}).default) || { name: 'Brimstone & Sons', logo: { shape: 0, emblem: 0, primary: 0, secondary: 1 } }; hq.company = { name: D.name, logo: { ...D.logo } }; }
    if (hq.manager === undefined) hq.manager = null;
    if (hq.lifetime.commendations == null) hq.lifetime.commendations = hq.history.reduce((a, h) => a + (h.commendations || 0), 0);
    if (!hq.nextDevil || !hq.unlocked.includes(factionOfRace(data, hq.nextDevil))) hq.nextDevil = pickDevil(data, hq, (hq.lifetime.completed + 1) * 7919 + 17);
    return hq;
  }
  // ---------- facilitation payments (bribes): Budget for standing, at everyone else's expense ----------
  function bribeQuote(data, hq, f) {
    const P = data.hq.bribe, n = (hq.bribes || {})[f] || 0;
    const cost = Math.round(P.baseCost * Math.pow(P.costGrowth, n) * (execEffects(data, hq).bribeCostMult || 1) * (allFx(data, hq).bribeCostMult || 1));
    const gain = Math.max(P.minGain, Math.round(P.baseGain * Math.pow(P.gainDecay, n) * 10) / 10);
    const rivals = ((data.battle.factions || {})[f] || {}).rivals || [];
    const others = hq.unlocked.filter((x) => x !== f).map((x) => {
      const rival = rivals.includes(x) || (((data.battle.factions || {})[x] || {}).rivals || []).includes(f);
      return { faction: x, rival, delta: -Math.round(gain * (rival ? P.rivalPenalty * (execEffects(data, hq).bribeRivalMult || 1) : P.othersPenalty) * 10) / 10 };
    });
    return { faction: f, n, cost, gain, others };
  }
  // 0.23: what the career has spent, by kind, for the HR file.
  function spend(hq, kind, n) { const L = hq.lifetime || (hq.lifetime = {}); L.spent = L.spent || {}; L.spent[kind] = (L.spent[kind] || 0) + n; }
  function bribe(data, hq, f) {
    if (!hq.unlocked.includes(f)) return { ok: false, msg: 'That faction does not take your calls yet.' };
    const q = bribeQuote(data, hq, f);
    if (hq.budget < q.cost) return { ok: false, msg: 'Insufficient Budget. Finance notes the attempt, for the record.' };
    const max = data.standing.max;
    hq.budget -= q.cost; spend(hq, 'payments', q.cost);
    hq.standing[f] = Math.min(max, (hq.standing[f] || 0) + q.gain);
    q.others.forEach((o) => (hq.standing[o.faction] = Math.max(0, Math.round(((hq.standing[o.faction] || 0) + o.delta) * 10) / 10)));
    hq.bribes = hq.bribes || {}; hq.bribes[f] = q.n + 1;
    return { ok: true, quote: q };
  }

  // ---------- Executive Vessel Program: which division's body the Devil wears this fiscal year ----------
  function factionOfRace(data, race) { return Object.keys(data.factions).find((f) => data.factions[f].race === race) || null; }
  function devilOdds(data, hq) {
    const min = (data.hq.vessel || {}).minWeight || 5;
    const rows = hq.unlocked.map((f) => ({ faction: f, race: data.factions[f].race, weight: Math.max(min, hq.standing[f] || 0) }));
    const tot = rows.reduce((a, r) => a + r.weight, 0) || 1;
    rows.forEach((r) => (r.p = r.weight / tot));
    return rows;
  }
  function pickDevil(data, hq, seed) {
    const rows = devilOdds(data, hq), r = rng(seed)();
    let acc = 0;
    for (const row of rows) { acc += row.p; if (r <= acc) return row.race; }
    return rows.length ? rows[rows.length - 1].race : 'goblins';
  }
  const level = (hq, id) => (hq.buildings && hq.buildings[id]) || 0;

  // Effects of every building at its current level. A level's effects replace the same keys from lower levels.
  function effects(data, hq) {
    const out = {};
    Object.entries(data.hq.buildings).forEach(([id, b]) => {
      for (let i = 0; i < level(hq, id); i++) Object.assign(out, ...(b.levels[i] ? [b.levels[i].effects] : []));
    });
    return out;
  }
  function slotsTotal(data, hq) { return ((data.hq.buildings.managers_office.levels[level(hq, 'managers_office') - 1] || {}).effects.slots || 0) + (execEffects(data, hq).extraSlots || 0); }
  // ---------- the Boardroom: Stock Options (earned only by promotion) buy executive perks ----------
  function execEffects(data, hq) {
    const out = {};
    ((hq && hq.perks) || []).forEach((id) => Object.assign(out, ((data.hq.executive || {}).perks[id] || {}).effects || {}));
    return out;
  }
  function perkOfficeNeeded(data, p) { return ((data.hq.executive.tierOffice || {})[p.tier || 1]) || 1; }
  function buyPerk(data, hq, id) {
    const p = (data.hq.executive.perks || {})[id];
    if (!p) return { ok: false, msg: 'No such perk. The Board denies it ever existed.' };
    if ((hq.perks || []).includes(id)) return { ok: false, msg: 'Already vested.' };
    // 0.78: perks come in three tiers, opened by the Manager's Office at levels 1, 3 and 5 (executive.tierOffice)
    const need = perkOfficeNeeded(data, p);
    if (level(hq, 'managers_office') < need) return { ok: false, msg: `Tier ${p.tier} perks need the Manager’s Office at level ${need}.` };
    if ((hq.stock || 0) < p.cost) return { ok: false, msg: 'Not enough Stock Options. Get promoted.' };
    hq.stock -= p.cost; hq.perks = [...(hq.perks || []), id]; spend(hq, 'perks', p.cost);
    return { ok: true };
  }
  function stockAward(data, state, promoted, escortWon) {
    const R = data.hq.executive.reward;
    if (!promoted) return 0;
    // Stock Options only from campaigns at your highest open level (or the final campaign).
    if (state.mods && state.mods.topLevel === false) return 0;
    // 0.15: one Stock Option per promotion; Overtime III pays reward.overtime3 instead.
    return ((state.mods && state.mods.overtime) || 0) >= 3 ? R.overtime3 : R.promotion;
  }
  function slotsUsed(data, hq) { return Object.entries(hq.buildings).filter(([id, l]) => l > 0 && data.hq.buildings[id].usesSlot !== false).length; }

  // ---------- buildings ----------
  // 0.38: orientation picks the first department and project for you. The next tutorial step with an only rule
  // ({build: id} or {research: id}) allows just that one; the other kind waits until orientation is past it.
  function tutorialOnly(data, hq) {
    const t = hq.tutorial; if (!t || !t.on) return null;
    const steps = (data.tutorial && data.tutorial.steps) || [];
    for (let i = t.step || 0; i < steps.length; i++) if (steps[i].only) return steps[i].only;
    return null;
  }
  function tutorialLock(data, hq, kind, id) {
    const o = tutorialOnly(data, hq); if (!o || o[kind] === id) return null;
    if (o.build) return 'Orientation: requisition the ' + data.hq.buildings[o.build].name + ' first.';
    return 'Orientation: research the ' + data.hq.research[o.research].name + ' first.';
  }
  function officeNeeded(data, lv) { return ((data.hq.officeGate || {})[lv]) || lv; }
  function buildingStatus(data, hq, id) {
    const b = data.hq.buildings[id], lv = level(hq, id);
    if (b.requiresFaction && !hq.unlocked.includes(b.requiresFaction)) return { state: 'locked', msg: 'Not yet. ' + data.factions[b.requiresFaction].name + ' has not joined Hell Co.' };
    if (b.noUpgrades && lv > 0) return { state: 'max' };
    if (lv >= b.levels.length) return { state: 'max' };
    const next = b.levels[lv];
    const needsSlot = lv === 0 && b.usesSlot !== false;
    // Fiscal-year event: a free upgrade (an existing department's next level), or dearer/cheaper construction.
    const yf = allFx(data, hq), free = lv > 0 && (hq.year && hq.year.freeUpgrade > 0);
    const cost = free ? 0 : Math.round(next.cost * (yf.buildCostMult || 1));
    if (needsSlot && slotsUsed(data, hq) >= slotsTotal(data, hq)) return { state: 'noslot', cost, msg: 'No office space. Upgrade the Manager’s Office first.' };
    // 0.77: no department outranks the Manager's Office: level 2 of any department needs the Office at level 3, level 3 at
    // level 5 (data.hq.officeGate). Before, each level needed the same Office level.
    const office = level(hq, 'managers_office'), need = officeNeeded(data, lv + 1);
    if (id !== 'managers_office' && office < need) return { state: 'office', cost, msg: `Needs the Manager’s Office at level ${need} first (now ${office}). No department outranks its manager.` };
    if (cost > 0 && hq.budget < cost) return { state: 'poor', cost, msg: 'Insufficient Budget. Finance has noted your interest.' };
    const tl = tutorialLock(data, hq, 'build', id); if (tl) return { state: 'locked', cost, msg: tl };
    return { state: 'ok', cost, free };
  }
  function build(data, hq, id) {
    const st = buildingStatus(data, hq, id);
    if (st.state !== 'ok') return { ok: false, msg: st.msg || 'Already at the highest level.' };
    hq.budget -= st.cost; spend(hq, 'departments', st.cost);
    if (st.free) hq.year.freeUpgrade -= 1;
    hq.buildings[id] = level(hq, id) + 1;
    return { ok: true, level: hq.buildings[id] };
  }

  // ---------- research ----------
  function researchStatus(data, hq, id) {
    const r = data.hq.research[id];
    if (hq.research.includes(id)) return { state: 'done' };
    const b = data.hq.buildings[r.host];
    if (b.requiresFaction && !hq.unlocked.includes(b.requiresFaction)) return { state: 'locked', msg: 'Requires ' + b.name + ' (' + data.factions[b.requiresFaction].name + ').' };
    const tier = (effects(data, { buildings: { [r.host]: level(hq, r.host) } }).researchTier) || (level(hq, r.host) > 0 ? 1 : 0);
    if (level(hq, r.host) === 0) return { state: 'locked', msg: 'Build the ' + b.name + ' first.' };
    if (r.tier > tier) return { state: 'locked', msg: 'Needs ' + b.name + ' level ' + r.tier + '.' };
    // Faction abilities (0.8): need standing with that faction.
    if (r.faction && r.standing && (hq.standing[r.faction] || 0) < r.standing) return { state: 'locked', msg: `Needs standing ${r.standing} with the ${data.factions[r.faction].name} (now ${Math.round((hq.standing[r.faction] || 0) * 10) / 10}).` };
    // Prerequisites: an explicit needs list (0.9: lets the A and B upgrades open side by side), else earlier entries in the branch.
    let missing;
    if (Array.isArray(r.needs)) missing = r.needs.filter((k) => !hq.research.includes(k)).map((k) => [k, data.hq.research[k]])[0];
    else {
      const prev = Object.entries(data.hq.research).filter(([k, x]) => x.branch === r.branch && x.host === r.host && k !== id && !Array.isArray(x.needs));
      const before = prev.filter(([k]) => Object.keys(data.hq.research).indexOf(k) < Object.keys(data.hq.research).indexOf(id));
      missing = before.find(([k]) => !hq.research.includes(k));
    }
    if (missing) return { state: 'locked', msg: 'Research ' + missing[1].name + ' first.' };
    const free = !!(hq.year && hq.year.freeResearch > 0);
    const cost = free ? 0 : Math.round(r.cost * (allFx(data, hq).researchCostMult || 1));
    if (cost > 0 && hq.budget < cost) return { state: 'poor', cost, msg: 'Insufficient Budget.' };
    const tl = tutorialLock(data, hq, 'research', id); if (tl) return { state: 'locked', cost, msg: tl };
    return { state: 'ok', cost, free };
  }
  function research(data, hq, id) {
    const st = researchStatus(data, hq, id);
    if (st.state !== 'ok') return { ok: false, msg: st.msg || 'Already researched.' };
    hq.budget -= st.cost; hq.research.push(id); spend(hq, 'research', st.cost);
    if (st.free) hq.year.freeResearch -= 1;
    return { ok: true };
  }
  function grants(data, hq) {
    const out = { items: [], formations: [], battle: [], weightCapPct: 0 };
    hq.research.forEach((id) => {
      const g = (data.hq.research[id] || {}).grants || {};
      out.items.push(...(g.items || [])); out.formations.push(...(g.formations || [])); out.battle.push(...(g.battle || []));
      out.weightCapPct += g.weightCapPct || 0;
    });
    return out;
  }

  // ---------- difficulty ----------
  // Base difficulty was retired in 0.7: campaign levels set the enemy's size now. Kept so old callers read 0.
  function baseDifficulty() { return 0; }
  // Campaign levels open up with the Manager's Office: level 3 opens Level 2, level 5 opens Level 3.
  // The final campaign needs the Final Project's portal.
  function levelAccess(data, hq) {
    // 0.101: in an Endless Audit the fiscal year sets the one open level, whatever the Manager's Office says.
    if (isAudit(hq)) { const lv = auditLevel(data, hq); return (data.levels || []).map((l) => ({ ...l, open: String(l.id) === lv })); }
    const office = level(hq, 'managers_office');
    return (data.levels || []).map((l) => ({ ...l, open: l.portal ? !!hq.portal && !hq.ended : office >= (l.officeLevel || 1) }));
  }
  function overtimeMax(data, hq) { return effects(data, hq).overtimeMax || 0; }

  // ---------- side-mission contracts ----------
  const CLASSES = { sword: 'Sword', bow: 'Bow', spear: 'Spear' };
  function contractTier(data, t) { const T = data.hq.contracts.tiers; return T.find((x) => x.tier === t) || T[0]; }
  function makeContract(data, hq, r, sponsor, tier) {
    const pool = data.hq.contracts.missions.filter((m) => (m.tier || 1) === tier);
    const m = pick(r, pool);
    const races = hq.unlocked.map((f) => data.factions[f].race);
    const race = pick(r, races);
    const cls = pick(r, Object.keys(CLASSES));
    const x = m.x ? pick(r, m.x) : null;
    const raceName = data.battle.races[race].name;
    const text = m.text.replace('{x}', x).replace('{race}', raceName).replace('{class}', CLASSES[cls].toLowerCase());
    return { id: m.id, kind: m.kind || m.id, tier, tierName: contractTier(data, tier).name, title: m.title, text, x, race, raceName, cls, clsName: CLASSES[cls], sponsor, sponsorName: data.factions[sponsor].name };
  }
  // What a fulfilled contract pays: its tier's Budget (×1.5 with Procurement level 2) and standing with its division.
  function contractReward(data, hq, c) {
    const T = contractTier(data, c.tier || 1);
    return { budget: Math.round(T.rewardBudget * (effects(data, hq).contractRewardMult || 1)), standing: T.rewardStanding };
  }
  // The offer for the next campaign: one contract of every open tier (Procurement's level), the rest drawn at random,
  // each from a different division where possible.
  function offerContracts(data, hq, seed) {
    const fx = effects(data, hq);
    const n = fx.contractOffers || 0, maxTier = Math.max(1, fx.contractTier || 1);
    const r = rng(seed);
    // 0.77: a fair shuffle of the joined divisions (before, sort(() => r() - 0.5) kept the first ones, the Goblin Union and
    // the Vampire Board, at the top of the list far more often than chance).
    const sponsors = hq.unlocked.slice();
    for (let i = sponsors.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [sponsors[i], sponsors[j]] = [sponsors[j], sponsors[i]]; }
    const list = [];
    const seen = new Set();
    for (let i = 0, guard = 0; list.length < n && guard < 40; guard++, i++) {
      const tier = list.length < maxTier ? list.length + 1 : 1 + Math.floor(r() * maxTier);
      const c = makeContract(data, hq, r, sponsors[i % sponsors.length], tier);
      if (seen.has(c.text)) continue;
      seen.add(c.text); list.push(c);
    }
    hq.offer = { seed, list, rerollsLeft: hq.offer && hq.offer.seed === seed ? hq.offer.rerollsLeft : fx.contractRerolls || 0 };
    return hq.offer;
  }
  function rerollContracts(data, hq) {
    if (!hq.offer || hq.offer.rerollsLeft < 1) return { ok: false, msg: 'Procurement does not do second drafts.' };
    const left = hq.offer.rerollsLeft - 1;
    offerContracts(data, hq, (hq.offer.seed * 31 + 7) >>> 0);
    hq.offer.rerollsLeft = left;
    return { ok: true };
  }

  // Overtime I+: something you would like to use is off limits.
  // Overtime restrictions (0.8): one researched item is off limits. Races are never banned.
  function restrictionsFor(data, hq, r) {
    const items = grants(data, hq).items;
    return items.length ? { races: [], items: [pick(r, items)] } : { races: [], items: [] };
  }

  // Everything Hell HQ changes about the next campaign, as one plain object the campaign engine reads.
  function campaignMods(data, hq, opts) {
    const fx = effects(data, hq), g = grants(data, hq), H = data.hq;
    const r = rng((opts.seed || 1) * 977 + 13);
    const ot = Math.max(0, Math.min(overtimeMax(data, hq), opts.overtime || 0));
    const otDef = H.overtime[ot];
    const base = baseDifficulty(data, hq);
    // Each unlocked faction brings its base weapon with it, no research needed.
    const baseKit = hq.unlocked.flatMap((f) => (data.factions[f] || {}).baseItems || []);
    const allItems = [...new Set([...H.startItems.weapons, ...H.startItems.armors, ...H.startItems.offhands, ...baseKit, ...g.items])];
    const ex = execEffects(data, hq);
    const proto = [];
    if (fx.prototypeItem && g.items.length) {
      const id = pick(r, g.items);
      proto.push([data.battle.weapons[id] ? 'weapons' : data.battle.armors[id] ? 'armors' : 'offhands', id]);
    }
    // Breakroom mediation: the worst Grievance is downgraded for this campaign.
    const mediated = [];
    if (fx.clearGrievance) {
      const probe = { hq, mods: {} };
      const worst = Object.keys(data.factions).filter((f) => hq.unlocked.includes(f)).map((f) => [f, ENGINE().grievanceOf(data, probe, f)]).filter(([, gv]) => gv.level === 'grievance').sort((a, b) => b[1].gap - a[1].gap)[0];
      if (worst) mediated.push(worst[0]);
    }
    const af = allFx(data, hq);
    return {
      overtime: ot, overtimeName: otDef.name, overtimeMult: otDef.mult, standingMult: (otDef.standingMult || 1) * (af.standingGainMult || 1), baseDifficulty: base,
      enemyScale: (1 + (otDef.enemyWeight || 0)) * (af.enemyScale || 1),
      overtimeWeightCap: otDef.weightCap || 0,
      restrictions: ot >= 1 ? restrictionsFor(data, hq, r) : { races: [], items: [] },
      items: allItems, formations: [...H.startFormations, ...g.formations], research: g.battle, weightCapPct: g.weightCapPct + (af.weightCapPct || 0),
      contract: opts.contract || null,
      startKit: fx.startKit || {}, extraCompanies: fx.extraCompanies || 0, startMaterials: fx.startMaterials || 0, prototypeItems: proto,
      totalLossReport: fx.totalLossReport || 0, smeltBonusPer5: fx.smeltBonusPer5 || 0,
      // Fiscal-year event effects on the campaign.
      yearEvent: hq.year ? { title: hq.year.title, choice: hq.year.choice } : null,
      playerMult: { atk: af.playerAtkMult || 1, def: af.playerDefMult || 1, init: af.playerInitAdd || 0, roleAtk: af.infantryAtkMult ? { infantry: af.infantryAtkMult } : {}, roleInit: af.cavalryInitAdd ? { cavalry: af.cavalryInitAdd } : {} },
      forgeCostMult: af.forgeCostMult || 1, incomeDelta: af.incomeDelta || 0, deployFeeDelta: af.deployFeeDelta || 0,
      standingLossMult: af.standingLossMult || 1, commendationMult: af.commendationMult || 1, materialsPerQuarter: fx.materialsPerQuarter || 0,
      reconCostDelta: (fx.reconCostDelta || 0) + (af.reconCostDelta || 0), reconFindings: fx.reconFindings || 0, reconNarrow: fx.reconNarrow || null,
      dyingMessages: Math.max(0, (fx.dyingMessages || 0) + (af.dyingMessages || 0)),
      intelCostDelta: fx.intelCostDelta || 0, efficiencyMult: fx.efficiencyMult || 1,
      formationBuff: (fx.formationBuff || 0) + (ex.doctrineBuffExec || 0) + (af.formationBuff || 0), hellforgedWeightMult: fx.hellforgedWeightMult || 1, salvageBonus: fx.salvageBonus || 0,
      mistakeMult: (fx.mistakeMult || 1) * (af.mistakeMult || 1), lieAfterLossMult: fx.lieAfterLossMult || 1, lieMult: fx.lieMult || 1, counterintelAll: fx.counterintelAll || 0,
      championClueStart: fx.championClueStart || 0, hostPreview: fx.hostPreview || 0,
      rivalryThresholdBonus: fx.rivalryThresholdBonus || 0, mediated,
      devilForgeDelta: fx.devilForgeDelta || 0, devilScaleBonus: (fx.devilScaleBonus || 0) + (ex.devilScaleExtra || 0), startBrimstoneBonus: (ex.startBrimstoneBonus || 0) + (af.startBrimstone || 0), insiderStart: ex.insiderStart || 0, devilRace: hq.nextDevil || 'devil',
      credibilityNotes: fx.credibilityNotes || 0, flagIdentical: fx.flagIdentical || 0, crossReference: fx.crossReference || 0,
    };
  }

  // ---------- the Final Project: the portal to the Upper Floors ----------
  const standingSum = (data, hq) => Object.keys(data.factions).reduce((a, f) => a + (hq.standing[f] || 0), 0);
  function portalStatus(data, hq) {
    const F = data.finalProject, sum = Math.round(standingSum(data, hq) * 10) / 10;
    const need = { budget: hq.budget >= F.cost.budget, stock: (hq.stock || 0) >= F.cost.stock, standing: sum >= F.standingRequired };
    return { built: !!hq.portal, sum, need, ok: !isAudit(hq) && !hq.portal && !hq.ended && need.budget && need.stock && need.standing };
  }
  function buildPortal(data, hq) {
    const st = portalStatus(data, hq), F = data.finalProject;
    if (isAudit(hq)) return { ok: false, msg: 'Endless Audit has no Final Project. The auditors keep the portal key.' };
    if (hq.ended) return { ok: false, msg: 'Your career is over. The portal is somebody else’s problem now.' };
    if (st.built) return { ok: false, msg: 'The portal is already built. It hums. Facilities has filed a noise complaint.' };
    if (!st.need.standing) return { ok: false, msg: `The factions will not sign off: combined standing ${st.sum} of ${F.standingRequired}.` };
    if (!st.need.budget) return { ok: false, msg: `Insufficient Budget: ${F.cost.budget} needed.` };
    if (!st.need.stock) return { ok: false, msg: `The Board wants ${F.cost.stock} Stock Options on the table.` };
    hq.budget -= F.cost.budget; hq.stock -= F.cost.stock; hq.portal = true;
    return { ok: true };
  }

  // Leave Hell HQ: a new campaign with the chosen Overtime level and contract.
  // opts.final launches the Final Project's campaign through the portal; the career ends after it.
  function launch(data, hq, opts) {
    if (hq.ended) return null;
    if (hq.pendingEvent && !opts.tutorial) return null;
    const seed = (opts.seed >>> 0) || 1;
    const final = !!(opts.final && hq.portal);
    const contract = opts.contractIndex != null && hq.offer ? hq.offer.list[opts.contractIndex] || null : null;
    const mods = campaignMods(data, hq, { ...opts, seed, contract });
    // Tutorial: fixed regions and the predecessor's certifications (this campaign only).
    if (opts.tutorial && data.tutorial) { mods.regionIds = data.tutorial.regions.slice(); mods.research = [...new Set([...(mods.research || []), ...(data.tutorial.research || [])])]; mods.tutorial = true; mods.enemyScale *= data.tutorial.enemyScale || 1; }
    // Which level: the final campaign through the portal, or a level the Manager's Office has opened (default: the highest).
    const access = levelAccess(data, hq).filter((l) => l.open && !l.portal);
    const want = access.find((l) => String(l.id) === String(opts.level));
    const lv = final ? ENGINE().levelOf(data, 'final') : want || access[access.length - 1] || data.levels[0];
    mods.level = lv.id; mods.levelName = lv.name; mods.levelMult = lv.scoreMult || 1;
    mods.topLevel = final || lv.id === (access[access.length - 1] || {}).id;
    // Levels may also multiply standing earned (levels[].standingMult; absent = 1), on top of Overtime's.
    mods.standingMult = (mods.standingMult || 1) * (lv.standingMult || 1);
    if (final) { mods.final = true; mods.enemyScale *= data.finalProject.enemyScale || 1; }
    // 0.100: Endless Audit (Floor 3). 0.101: from challenges.audit.escalationYear every fiscal year is harder, cumulatively
    // (escalation for enemy weight, championEscalation for the Champion), and the Champion is no longer guaranteed beatable.
    if (isAudit(hq)) {
      const A = (data.challenges || {}).audit || { escalation: 0.05, championEscalation: 0.05 }, au = hq.audit = { n: auditStep(data, hq) };
      mods.audit = true;
      if (au.n > 0) {
        mods.escalation = au.n;
        mods.enemyScale *= Math.pow(1 + A.escalation, au.n);
        mods.championMult = Math.round(Math.pow(1 + A.championEscalation, au.n) * 10000) / 10000;
        mods.noChampionGuarantee = 1;
      }
    }
    // 0.63 (a nod to quill18): career seed 18's first real campaign always includes the Rose Quarry of Petra.
    const egg = data.easterEggs || {};
    if (egg.petraSeed != null && (hq.seed >>> 0) === egg.petraSeed && !opts.tutorial && !final && !((hq.lifetime || {}).completed)) mods.ensureRegion = egg.petraRegion;
    hq.offer = null;
    return ENGINE().newGame(data, seed, hq, mods);
  }

  // ---------- fiscal-year events: a corporate dilemma after every settlement ----------
  // hq.pendingEvent = the event waiting for a choice; hq.year = the chosen effects, until the next settlement.
  const yearFx = (hq) => (hq && hq.year && hq.year.effects) || {};
  // Every standing effect on Hell HQ: this fiscal year's memo and your manager's traits. Multipliers (…Mult) multiply, the rest add.
  function mergeFx(...list) {
    const out = {};
    list.forEach((fx) => Object.entries(fx || {}).forEach(([k, v]) => {
      if (typeof v !== 'number') { if (out[k] === undefined) out[k] = v; return; }
      if (/Mult$/.test(k) || k === 'enemyScale') out[k] = Math.round((out[k] == null ? 1 : out[k]) * v * 10000) / 10000;
      else out[k] = (out[k] || 0) + v;
    }));
    return out;
  }
  function traitOf(data, kind, id) { return (((data.hq.manager || {})[kind]) || []).find((t) => t.id === id) || null; }
  function managerFx(data, hq) {
    const M = hq && hq.manager;
    if (!M) return {};
    const b = traitOf(data, 'buffs', M.buff), d = traitOf(data, 'debuffs', M.debuff);
    return mergeFx(b && b.effects, d && d.effects);
  }
  const allFx = (data, hq) => mergeFx(yearFx(hq), managerFx(data, hq));
  // 0.78: why a price differs from the listed one: this fiscal year's memo, your manager's traits, a free upgrade.
  // kind is 'buildCostMult' or 'researchCostMult'. Returns '' when the price is the listed one.
  function costNote(data, hq, base, kind, free) {
    if (free) return `Listed price: ${base} Budget. This fiscal year's free upgrade covers it.`;
    const parts = [], y = yearFx(hq), M = hq && hq.manager;
    if (y[kind] && y[kind] !== 1) parts.push(`This fiscal year (${hq.year.title}): ×${y[kind]}.`);
    if (M) ['buffs', 'debuffs'].forEach((k) => { const t = traitOf(data, k, k === 'buffs' ? M.buff : M.debuff); if (t && t.effects && t.effects[kind] && t.effects[kind] !== 1) parts.push(`${t.name}: ×${t.effects[kind]}.`); });
    if (!parts.length) return '';
    return `Listed price: ${base} Budget.\n${parts.join('\n')}\nYou pay ${Math.round(base * (allFx(data, hq)[kind] || 1))}.`;
  }

  // ---------- your company and your manager (new career onboarding) ----------
  // 0.90: a pattern by weight ({A} nameA, {B} nameB, {S} manager surnames, {P} nameBrands), rerolled until it fits and no word repeats.
  function randomCompanyName(data, seed) {
    const C = data.hq.company, r = rng(seed), P = C.namePatterns || [{ f: '{A} {B}', w: 1 }], max = C.maxName || 26;
    const tot = P.reduce((a, x) => a + x.w, 0);
    let out = '';
    for (let tries = 0; tries < 30; tries++) {
      let x = r() * tot, pat = P[P.length - 1];
      for (const p of P) { if (x < p.w) { pat = p; break; } x -= p.w; }
      const used = [];
      const one = (list) => { let v = pick(r, list); for (let k = 0; k < 8 && used.includes(v); k++) v = pick(r, list); used.push(v); return v; };
      out = pat.f.replace(/\{(A2?|B|S[23]?|P)\}/g, (m, k) => one(k[0] === 'A' ? C.nameA : k === 'B' ? C.nameB : k === 'P' ? (C.nameBrands || C.nameA) : data.hq.manager.last));
      if (out.length <= max && new Set(used).size === used.length) return out;
    }
    return out.slice(0, max).trim();
  }
  function randomLogo(data, seed) {
    const C = data.hq.company, r = rng(seed);
    const shape = Math.floor(r() * C.shapes.length), emblem = Math.floor(r() * C.emblems.length), primary = Math.floor(r() * C.colors.length);
    let secondary = Math.floor(r() * (C.colors.length - 1));
    if (secondary >= primary) secondary++;
    const trim = Math.floor(r() * ((C.trims || []).length || 1));
    return { shape, emblem, primary, secondary, trim };
  }
  // A manager: race (and so faction), name, one buff, one debuff, tie colour. Same seed, same manager.
  function rollManager(data, seed) {
    const M = data.hq.manager, r = rng(seed);
    const R = pick(r, M.races);
    const name = pick(r, R.first) + ' ' + pick(r, M.last.concat(R.last || []));
    const buff = pick(r, M.buffs).id, debuff = pick(r, M.debuffs).id, tie = Math.floor(r() * data.hq.company.colors.length);
    return { race: R.id, faction: R.faction, name, buff, debuff, tie };
  }
  // 0.90: names stay tied to the race. Changing race swaps a first name (and a race surname) from the old race's lists for the new race's.
  function nameForRace(data, name, from, to, seed) {
    const M = data.hq.manager, A = M.races.find((x) => x.id === from) || {}, B = M.races.find((x) => x.id === to);
    if (!B || from === to) return name;
    const r = rng(seed), parts = String(name || '').split(' '), first = parts[0], last = parts.slice(1).join(' ');
    const f = !first || (A.first || []).includes(first) ? pick(r, B.first) : first;
    const l = (A.last || []).includes(last) ? pick(r, B.last && B.last.length ? B.last : M.last) : last;
    return l ? f + ' ' + l : f;
  }
  function managerView(data, M) {
    if (!M) return null;
    const D = data.hq.manager, R = D.races.find((x) => x.id === M.race) || D.races[0];
    const b = traitOf(data, 'buffs', M.buff), d = traitOf(data, 'debuffs', M.debuff);
    return { name: M.name, race: R.id, raceName: R.name, faction: R.faction, factionName: (data.factions[R.faction] || {}).name || R.faction, bonus: D.standingBonus || 0,
      buff: b ? { name: b.name, text: b.text } : null, debuff: d ? { name: d.name, text: d.text } : null };
  }
  function companyTitle(data, hq) {
    const C = (hq && hq.company) || data.hq.company.default;
    return { name: C.name, sub: data.hq.company.subsidiary, full: `${C.name}, ${data.hq.company.subsidiary}` };
  }
  // The logo as one self-contained SVG (both the page and Godot's SVG loader draw it).
  function logoSvg(data, logo) {
    const C = data.hq.company, L = logo || C.default.logo;
    const sh = C.shapes[L.shape] || C.shapes[0], em = C.emblems[L.emblem] || C.emblems[0];
    const p = C.colors[L.primary] || C.colors[0], q = C.colors[L.secondary] || C.colors[1];
    // 0.90: a trim between the shape and the emblem ({D} shape path, {Q} secondary, {PD} primary's dark tone)
    const tm = ((C.trims || [])[L.trim || 0] || { svg: '' }).svg.split('{D}').join(sh.d).split('{Q}').join(q.c).split('{PD}').join(p.dark);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-65 -65 130 130"><path d="${sh.d}" fill="${p.c}" stroke="${q.c}" stroke-width="4"/>${tm}<path d="${em.d}" fill="${q.c}" fill-rule="evenodd"/></svg>`;
  }
  function bustSvg(data, M) {
    const D = data.hq.manager, svg = M && D.busts[M.race];
    if (!svg) return '';
    const tie = (data.hq.company.colors[M.tie] || data.hq.company.colors[0]).c;
    return svg.split('{tie}').join(tie);
  }
  // Signs the new career's paperwork: company, logo, manager. Your manager's faction, if already on contract, gets the bonus now.
  function setupCareer(data, hq, company, manager) {
    hq.company = { name: String((company && company.name) || data.hq.company.default.name).trim().slice(0, data.hq.company.maxName || 28).trim() || data.hq.company.default.name, logo: { ...((company && company.logo) || data.hq.company.default.logo) } };
    hq.manager = manager ? { ...manager } : null;
    const bonus = (data.hq.manager || {}).standingBonus || 0;
    if (manager && bonus && hq.unlocked.includes(manager.faction)) hq.standing[manager.faction] = Math.min(data.standing.max, (hq.standing[manager.faction] || 0) + bonus);
    return hq;
  }

  // ---------- campaign grades (performance review on the settlement memo, framed in the Hall of Records) ----------
  function gradeFor(data, x) {
    const G = data.hq.grades, list = G.list;
    const par = (x.final ? G.par.final : G.par[String(x.level || 1)]) || G.par['1'];
    const id = x.won ? (x.contractDone || x.commendations >= par * (G.exceedsParMult || 1.25) ? 'exceeds' : 'meets') : (x.victories >= G.belowMinVictories ? 'below' : 'wtf');
    return { ...list.find((g) => g.id === id), par };
  }
  // The grade of a Hall of Records entry (older careers did not store one).
  function gradeOfEntry(data, h) {
    if (h.grade) return data.hq.grades.list.find((g) => g.id === h.grade) || data.hq.grades.list[1];
    const victories = h.victories != null ? h.victories : (h.regions || []).reduce((n, r) => n + (r.wins || 0), 0);
    return gradeFor(data, { won: h.won, victories, level: h.level, final: !!h.final, commendations: h.commendations || 0, contractDone: !!(h.contract && h.contract.status === 'done') });
  }
  function drawEvent(data, hq) {
    const list = ((data.hq.events || {}).list) || [];
    if (!list.length) return null;
    // Random draw (from the career seed, so a seed replays the same memos); a memo is barred until `cooldown` others have come up.
    hq.eventsSeen = hq.eventsSeen || [];
    const cool = Math.min((data.hq.events.cooldown || 8), list.length - 1);
    const recent = hq.eventsSeen.slice(-cool);
    const pool = list.filter((e) => !recent.includes(e.id));
    const r = rng(((hq.seed || 1) ^ Math.imul((hq.lifetime.completed || 0) + 3, 2246822519)) >>> 0);
    const ev = pool[Math.floor(r() * pool.length)];
    hq.eventsSeen.push(ev.id);
    if (hq.eventsSeen.length > 50) hq.eventsSeen = hq.eventsSeen.slice(-50);
    hq.pendingEvent = ev.id;
    return ev;
  }
  function chooseEvent(data, hq, index) {
    const ev = ((data.hq.events || {}).list || []).find((e) => e.id === hq.pendingEvent);
    if (!ev) return { ok: false, msg: 'No memo is waiting.' };
    const ch = ev.choices[index]; if (!ch) return { ok: false, msg: 'That option is not on the form.' };
    const fx = ch.effects || {}, max = data.standing.max;
    // Immediate effects.
    if (fx.budgetNow) hq.budget += fx.budgetNow;   // 0.104: a memo can put you in debt; the next settlement pays it back first
    if (fx.stockNow) hq.stock = (hq.stock || 0) + fx.stockNow;
    Object.entries(fx.standingNow || {}).forEach(([f, dlt]) => {
      (f === 'all' ? hq.unlocked : [f]).forEach((x) => { if (hq.unlocked.includes(x)) hq.standing[x] = Math.max(0, Math.min(max, (hq.standing[x] || 0) + dlt)); });
    });
    // Effects for this fiscal year (Hell HQ until the next settlement, and the next campaign).
    hq.year = { event: ev.id, title: ev.title, choice: ch.label, effects: fx, freeResearch: fx.freeResearch || 0, freeUpgrade: fx.freeUpgrade || 0 };
    hq.pendingEvent = null;
    hq.archive = hq.archive || [];
    hq.archive.unshift({ kind: 'event', n: hq.lifetime.completed, title: ev.title, event: ev.id, choice: index });
    hq.archive = hq.archive.slice(0, 80);
    return { ok: true, event: ev, choice: ch };
  }

  // ---------- the tutorial: a new career that starts in the middle of a campaign ----------
  // Your predecessor ran the first five quarters: one scouting run and one victory at the first tutorial region,
  // with real reports on file. You take over in quarter six (data.tutorial).
  function newTutorial(data, seed) {
    const T = data.tutorial, E = ENGINE();
    for (let k = 0; k < 20; k++) {
      const hq = ensure(data, null);
      const st = launch(data, hq, { seed: (seed + k * 7919) >>> 0, level: 1, tutorial: true });
      const d = E.campaignData(data, st);
      const first = T.regions[0];
      E.recon(d, st, first);
      const r = E.deploy(d, st, first, false);
      if (!r.ok || !d.outcomes.find((o) => o.id === r.report.outcome).win || st.companies.length < 5) continue;
      st.reports.forEach((x) => { x.predecessor = T.predecessor; });
      st.turn = T.startTurn; st.brimstone = T.brimstone;
      Object.entries(T.materials || {}).forEach(([m, n]) => (st.materials[m] = (st.materials[m] || 0) + n));
      st.doctrine = null;
      st.hq.tutorial = { on: true, step: 0, marks: { reports: st.reports.length, recons: st.reports.filter((x) => x.kind === 'recon').length } };
      return st;
    }
    return null;
  }

  // The Board's final performance review, filed once the Final Project's campaign is settled.
  function finalReview(data, hq, wonFinal) {
    const S = data.finalProject.score;
    const years = Math.max(1, hq.lifetime.completed || 1), promotions = hq.promotions || 0;
    const winRatio = promotions / years;
    const commendations = hq.lifetime.commendations || 0;
    const yearsMult = Math.round(Math.max(S.yearsMin, Math.min(S.yearsMax, Math.pow(S.parYears / years, S.yearsExponent))) * 100) / 100;
    const finalMult = wonFinal ? S.finalWin : S.finalLoss;
    const winPoints = Math.round(S.winRatioPoints * winRatio);
    // Overtime taken: points per Overtime level per campaign (Overtime II for one campaign = 2 levels).
    const otLevels = (hq.lifetime && hq.lifetime.overtimeLevels) || 0, otPoints = Math.round(otLevels * (S.overtimePoints || 0));
    const score = Math.round((commendations + winPoints + otPoints) * yearsMult * finalMult);
    const grade = S.grades.find((g) => score >= g.min) || S.grades[S.grades.length - 1];
    return { won: wonFinal, years, promotions, winRatio: Math.round(winRatio * 100) / 100, commendations, winPoints, otLevels, otPoints, yearsMult, finalMult, score, grade: grade.name, gradeText: grade.text };
  }

  // 0.45: let go with cause after too many written warnings in a row: the review is filed as it stands, graded last.
  function letGoReview(data, hq) {
    const r = finalReview(data, hq, false), G = data.finalProject.score.grades, g = G[G.length - 1];
    return { ...r, ending: 'letgo', grade: g.name, gradeText: g.text };
  }
  // 0.100: Endless Audit. hq.challenge = { mode: 'audit', period, seed }; the run ends at the first campaign without a promotion.
  function auditYear(hq) { return ((hq.lifetime && hq.lifetime.completed) || 0) + 1; }
  function auditLevel(data, hq) { const Y = ((data.challenges || {}).audit || {}).levelYears || {}, y = auditYear(hq); return y >= (Y[3] || 7) ? '3' : y >= (Y[2] || 4) ? '2' : '1'; }
  function auditStep(data, hq) { const A = (data.challenges || {}).audit || {}; return Math.max(0, auditYear(hq) - (A.escalationYear || 8) + 1); }
  function auditLevelText(data) { const A = data.challenges.audit; return `The audit sets the level by the calendar: Level 2 from fiscal year ${A.levelYears[2]}, Level 3 from year ${A.levelYears[3]}.`; }
  function isAudit(hq) { return !!(hq && hq.challenge && hq.challenge.mode === 'audit'); }
  function auditReview(data, hq, state) {
    const r = finalReview(data, hq, false), reason = state.boss && state.boss.done ? 'lost' : state.turn > data.economy.quarterLimit ? 'deadline' : 'resigned';
    return { ...r, ending: 'audit', reason, years: hq.promotions || 0, campaigns: (hq.lifetime && hq.lifetime.completed) || 0, escalation: (hq.audit && hq.audit.n) || 0, score: (hq.lifetime && hq.lifetime.commendations) || 0 };
  }
  // ---------- end of campaign: the settlement ----------
  // Closes the campaign (standing, unlocks), then converts score and leftover Brimstone into Budget.
  function settle(data, state) {
    if (state.settlement) return state.settlement;
    const E = ENGINE(), H = data.hq;
    const hq = ensure(data, state.hq);
    const closed = E.endCampaign(data, state);
    const fx = effects(data, hq);
    const otMult = (state.mods && state.mods.overtimeMult) || 1, levelMult = (state.mods && state.mods.levelMult) || 1;
    const yearMult = (state.mods && state.mods.commendationMult) || 1;
    const mult = Math.round(otMult * levelMult * yearMult * 1000) / 1000;
    const raw = (state.score && state.score.total) || 0;
    const commendations = Math.round(raw * mult);
    const rate = fx.brimstonePerBudget || H.brimstonePerBudget;
    const fromBrimstone = Math.floor(Math.max(0, state.brimstone) / rate);
    const C = closed.contract;
    const reward = C ? contractReward(data, hq, C) : null;
    const contractBudget = C && C.status === 'done' ? reward.budget : 0;
    if (C && C.status === 'done') hq.standing[C.sponsor] = Math.min(data.standing.max, (hq.standing[C.sponsor] || 0) + reward.standing);
    // Mandatory fun day: everyone gains standing, nobody is happy about it.
    const perCamp = (fx.standingPerCampaign || 0) + (execEffects(data, hq).standingPerCampaignExec || 0);
    if (perCamp) hq.unlocked.forEach((f) => (hq.standing[f] = Math.min(data.standing.max, (hq.standing[f] || 0) + perCamp)));
    const won = !!closed.promoted;
    const parachute = execEffects(data, hq).settlementMult || 1;
    const budget = Math.round((commendations + fromBrimstone + contractBudget) * parachute);
    hq.budget += budget;
    hq.lifetime.commendations = (hq.lifetime.commendations || 0) + commendations;
    hq.lifetime.overtimeLevels = (hq.lifetime.overtimeLevels || 0) + ((state.mods && state.mods.overtime) || 0);
    // 0.23: the HR file's career totals.
    { const L = hq.lifetime, st = state.stats || {};
      L.battles = (L.battles || 0) + (st.battles || 0); L.defeats = (L.defeats || 0) + (st.defeats || 0); L.smelted = (L.smelted || 0) + (st.smelted || 0);
      L.lostByRace = L.lostByRace || {}; Object.entries(st.lostByRace || {}).forEach(([r, n]) => (L.lostByRace[r] = (L.lostByRace[r] || 0) + n)); }
    // Promotion pays Stock Options: the only currency the Boardroom accepts.
    const stock = stockAward(data, state, won, !!(state.boss && state.boss.result && state.boss.result.armyWon));
    hq.stock = (hq.stock || 0) + stock;
    hq.lifetime.stockEarned = (hq.lifetime.stockEarned || 0) + stock;
    const victories = data.regions.reduce((n, r) => n + ((state.regions[r.id] && state.regions[r.id].wins) || 0), 0);
    const grade = gradeFor(data, { won, victories, level: (state.mods && state.mods.level) || 1, final: !!state.final, commendations, contractDone: !!(C && C.status === 'done') });
    hq.history.unshift({
      n: hq.lifetime.completed, won, grade: grade.id, victories, level: (state.mods && state.mods.level) || 1, turn: state.turn, overtime: (state.mods && state.mods.overtime) || 0, vessel: (state.mods && state.mods.devilRace) || null,
      score: raw, commendations, budget, contract: C ? { title: C.title, text: C.text, status: C.status } : null,
      regions: data.regions.map((r) => ({ name: r.name, wins: state.regions[r.id].wins || 0 })),
      champion: state.boss && state.boss.champion ? state.boss.champion.name : '',
    });
    hq.history = hq.history.slice(0, 30);
    // Next fiscal year's vessel, weighted by the standing just settled (and any division that just joined).
    const vessel = (state.mods && state.mods.devilRace) || null;
    hq.nextDevil = pickDevil(data, hq, (state.seed ^ 0x9e3779b9) >>> 0);
    // 0.45: written warnings. A campaign that ends without a promotion files one (orientation and the final campaign
    // never do); a promotion clears them; data.hq.warnings.max in a row and HR lets you go (the career ends).
    // A lost final battle also costs the vessel's faction standing: the CEO wrecked their body.
    const WR = H.warnings || { max: 3, vesselStanding: 0 };
    let warning = null, vesselPenalty = null, letGo = false;
    const audit = isAudit(hq);
    if (!audit && !state.final && !(state.mods && state.mods.tutorial)) {
      if (won) { hq.warnings = 0; hq.warningLog = []; }
      else {
        const reason = state.boss && state.boss.done ? 'lost' : state.turn > data.economy.quarterLimit ? 'deadline' : 'resigned';
        hq.warnings = (hq.warnings || 0) + 1;
        hq.warningLog = [...(hq.warningLog || []), { n: hq.lifetime.completed, reason }].slice(-WR.max);
        warning = { n: hq.warnings, of: WR.max, reason };
        letGo = hq.warnings >= WR.max;
        const vf = vessel && state.boss && state.boss.done ? ENGINE().factionOfRace(data, vessel) : null;
        if (vf && WR.vesselStanding) { const was = hq.standing[vf] || 0; hq.standing[vf] = Math.max(0, was - WR.vesselStanding); vesselPenalty = { faction: vf, delta: hq.standing[vf] - was }; }
      }
    }
    const review = state.final ? (hq.ended = { ...finalReview(data, hq, won), ending: won ? 'promotion' : 'takeover' })
      : audit && !won ? (hq.ended = auditReview(data, hq, state))
      : letGo ? (hq.ended = letGoReview(data, hq)) : null;
    // The fiscal year is over: its event expires, and the next one is drawn (not after orientation or the final campaign).
    const yearDone = hq.year ? { title: hq.year.title, choice: hq.year.choice } : null;
    hq.year = null;
    if (!review && !(state.mods && state.mods.tutorial)) drawEvent(data, hq);
    // 0.76: each division that joined gets its own introduction memo at Hell HQ (after the fiscal-year memo).
    if (closed.unlocked && closed.unlocked.length) hq.joinNews = (hq.joinNews || []).concat(closed.unlocked);
    if (review) hq.history[0].final = true;
    const ledger = settlementLedger(data, state, won);
    state.settlement = { warning, vesselPenalty, letGo, grade: grade.id, par: grade.par, victories, company: companyTitle(data, hq).name, ledger, review, yearDone, yearMult, final: !!state.final, topLevel: !(state.mods && state.mods.topLevel === false), otMult, levelMult, levelName: (state.mods && state.mods.levelName) || '', won, raw, mult, commendations, rate, brimstone: state.brimstone, fromBrimstone, contract: C, contractBudget, budget, parachute, stock, vessel, nextDevil: hq.nextDevil, devilOdds: devilOdds(data, hq), standing: closed.standing, unlocked: closed.unlocked, funDay: perCamp };
    hq.archive.unshift({ kind: 'settlement', n: hq.lifetime.completed, title: `Campaign ${hq.lifetime.completed} settlement`, settlement: state.settlement });
    hq.archive = hq.archive.slice(0, 80);
    return state.settlement;
  }
  // Every line that made the Commendation score, for the settlement ledger: each battle's parts, then the final battle.
  function settlementLedger(data, state, won) {
    const battles = state.reports.filter((r) => r.kind === 'battle' && r.score).map((r) => ({ region: r.regionName, attempt: r.attempt, turn: r.turn, outcome: r.outcome, outcomeName: r.outcomeName,
      outcomePts: r.score.outcome, survivors: r.score.survivors, hpLeft: r.score.hpLeft, damage: r.score.damage, base: r.score.base, ratio: r.score.ratio, total: r.score.total }));
    const res = state.boss && state.boss.result;
    const final = res && res.score ? { escort: res.score.escort, duel: res.score.duel, quarters: res.score.quarters, escortOutcome: res.escortOutcome, won: !!res.won } : null;
    const R = data.hq.executive.reward;
    const escortWon = !!(res && res.armyWon), ot = (state.mods && state.mods.overtime) || 0, top = !(state.mods && state.mods.topLevel === false);
    const stock = { promotion: won && top ? R.promotion : 0, overtime: won && top && ot >= 3 ? R.overtime3 - R.promotion : 0 };
    return { battles, final, stock };
  }


  // ---------- 0.92: achievements ----------
  // Pure checks: which achievements an event earns (data.achievements). The page keeps the unlocked list for the
  // computer (across careers) and drops ids it already has. kind: battle {state, report}, recon {state, regionId},
  // boss {state}, settle {state, hq}, hq {hq}, portal {hq}, memo {event, index}, standby, breakglass,
  // pa {story, part, total}, counter {complaints}. Orientation (tutorial) earns only ORIENTATION_DONE.
  const ACH_WIN = ['full', 'victory', 'pyrrhic'];
  function formationsHeld(data, state, cos) {
    const B = BATTLE(), BD = data.battle, names = new Set();
    const built = cos.map((c, i) => B.buildCompany(BD, { ...c }, 'player', i, BD.terrains.none, state.research));
    built.forEach((u) => { const on = B.auraMods(built, u, BD).names; u.abilities.forEach((a) => { if (a.kind === 'formation' && on.includes(a.name)) names.add(a.name); }); });
    return names.size;
  }
  function championCols(state) {
    const cols = new Set();
    (state.dossier || []).forEach((d) => { if (d.attr) cols.add(d.attr); });
    (state.reports || []).forEach((r) => {
      if (r.kind !== 'battle') return;
      (r.witnesses || []).forEach((w) => (w.statements || []).forEach((s) => { if (s.topic === 'champion' && s.attr) cols.add(s.attr); }));
      (r.intel || []).forEach((s) => { if (s.topic === 'champion' && s.attr) cols.add(s.attr); });
    });
    return ['race', 'type', 'weapon', 'armor'].every((a) => cols.has(a));
  }
  function achieveHq(data, hq, out) {
    const A = data.achievements.rules, add = (id, ok) => { if (ok) out.push(id); };
    const facs = Object.keys(data.factions), sworn = (data.standing.tiers.find((t) => t.name === 'Sworn') || { min: 80 }).min;
    const st = hq.standing || {}, un = hq.unlocked || [];
    add('ALL_DIVISIONS', facs.every((f) => un.includes(f)));
    add('SWORN', un.some((f) => (st[f] || 0) >= sworn));
    add('ALL_SWORN', facs.every((f) => un.includes(f) && (st[f] || 0) >= sworn));
    add('FULLY_LEASED', Object.keys(data.hq.buildings).every((b) => ((hq.buildings || {})[b] || 0) >= 1));
    add('ALL_RESEARCH', Object.keys(data.hq.research).every((r) => (hq.research || []).includes(r)));
    add('PORTAL_FUNDED', !!hq.portal);
    add('FISCAL_YEAR_25', !hq.ended && ((hq.lifetime && hq.lifetime.completed) || 0) + 1 >= A.fiscalYear);
  }
  function achieveCheck(data, kind, x) {
    if (!data.achievements) return [];
    const A = data.achievements.rules, E = ENGINE(), out = [], add = (id, ok) => { if (ok) out.push(id); };
    x = x || {};
    const s = x.state, tut = !!(s && s.mods && s.mods.tutorial);
    if (tut && kind !== 'settle') return out;
    if (kind === 'battle') {
      const r = x.report, won = ACH_WIN.includes(r.outcome), cos = (r._setup && r._setup.player) || s.companies;
      add('FIRST_VICTORY', won); add('TOTAL_LOSS', r.outcome === 'total');
      add('NO_LOSSES', won && r.companiesLost === 0);
      add('LEAN_ARMY', !!(r.score && r.score.capped && r.score.effPct > 0));
      add('PETRA', won && r.regionId === 'petra');
      add('FOUR_FORMATIONS', formationsHeld(data, s, cos) >= A.formations);
      if (won) {
        const fs = new Set(cos.map((c) => E.factionOfRace(data, c.unit)).filter(Boolean));
        add('FIVE_DIVISIONS', fs.size >= Object.keys(data.factions).length);
        add('BIG_ARMY', cos.length >= A.bigArmy);
        add('HEAVY_COMPANY', cos.some((c) => E.companyWeight(data, c, s) >= A.heavyCompany));
        add('ELITE_FORCE', fs.size >= 3 && cos.every((c) => { const f = data.factions[E.factionOfRace(data, c.unit)]; return !!(f && f.thirdType && f.thirdType.type === c.type); }));
      }
    } else if (kind === 'recon') {
      const rs = s.regions[x.regionId], seen = new Set();
      s.reports.forEach((r) => { if (r.kind === 'recon' && r.regionId === x.regionId) (r.findings || []).forEach((f) => { if (f.company) seen.add(f.company); }); });
      add('FULL_SCOUT', !!rs && rs.army.length > 0 && seen.size >= rs.army.length);
    } else if (kind === 'boss') {
      const b = s.boss && s.boss.result;
      if (b) { add('DUEL_WON', b.won); add('DUEL_UNDERDOG', b.won && !b.armyWon); add('CASE_CLOSED', championCols(s)); }
    } else if (kind === 'settle') {
      const st = s.settlement, h = x.hq;
      if (!st) return out;
      if (tut) { add('ORIENTATION_DONE', true); return out; }
      if (s.mods && (s.mods.challenge === 'skirmish' || s.mods.challenge === 'project')) return out;   // 0.100: the challenge floors have their own
      const won = !!st.won, lv = (s.mods && s.mods.level) || 1, ql = E.quartersLeft(data, s), stats = s.stats || {};
      add('FIRST_PROMOTION', won);
      add('PROMOTED_L2', won && !s.final && String(lv) === '2');
      add('PROMOTED_L3', won && !s.final && String(lv) === '3');
      add('GRADE_EXCEEDS', st.grade === 'exceeds'); add('GRADE_WTF', st.grade === 'wtf');
      add('PETTY_CASH', (st.brimstone || 0) >= A.pettyCash);
      add('SUPPLY_CHAIN', won && !stats.smeltedScarce);
      add('ONE_TEMPLATE', won && stats.armyOne === true);
      add('JUST_IN_TIME', won && ql === 0);
      add('AHEAD_OF_SCHEDULE', won && ql > A.aheadQuarters);
      add('OVERTIME_III', won && ((s.mods && s.mods.overtime) || 0) >= 3);
      const rv = st.review;
      if (rv) {
        add('ENDING_PROMOTION', rv.ending === 'promotion'); add('ENDING_TAKEOVER', rv.ending === 'takeover'); add('ENDING_LETGO', rv.ending === 'letgo');
        add('REVIEW_EXCEEDS', rv.grade === data.finalProject.score.grades[0].name);
      }
      if (h && !(s.mods && s.mods.challenge)) achieveHq(data, h, out);   // 0.100: not the fixed Hell HQ of a Skirmish or Special Project
    } else if (kind === 'hq') achieveHq(data, x.hq, out);
    else if (kind === 'portal') { add('PORTAL_FUNDED', !!x.hq.portal); add('PORTAL_EARLY', !!x.hq.portal && ((x.hq.lifetime && x.hq.lifetime.completed) || 0) + 1 < A.portalEarlyYear); }
    else if (kind === 'memo') add('PETRA_INITIATIVE', x.event === 'petra' && Number(x.index) === 0);
    else if (kind === 'standby') add('COLLECT_RESOURCES', true);
    else if (kind === 'breakglass') add('BREAK_GLASS', true);
    else if (kind === 'pa') add('PA_' + String(x.story || '').toUpperCase(), !!x.story && x.part >= x.total);
    else if (kind === 'counter') add('COMPLAINTS_50', (x.complaints || 0) >= A.complaints);
    // 0.100: community challenges. x = { mode, filed, won, attempt, streak, rulesWon, years, rank (live board only) }.
    else if (kind === 'challenge') {
      const top = A.boardTop || 10, ranked = x.rank != null && x.rank > 0;
      if (x.mode === 'skirmish') {
        add('SKIRMISH_FIRST', !!x.filed); add('SKIRMISH_ONE_SHOT', !!x.filed && !!x.won && x.attempt === 1);
        add('SKIRMISH_STREAK', (x.streak || 0) >= (A.skirmishStreak || 7));
        add('SKIRMISH_TOP10', ranked && x.rank <= top); add('SKIRMISH_FIRST_PLACE', ranked && x.rank === 1);
      } else if (x.mode === 'project') {
        add('PROJECT_FIRST', !!x.filed); add('PROJECT_RULES', (x.rulesWon || 0) >= (A.projectRules || 5)); add('PROJECT_TOP10', ranked && x.rank <= top);
      } else if (x.mode === 'audit') {
        const Y = A.auditYears || [10, 20];
        add('AUDIT_10', (x.years || 0) >= Y[0]); add('AUDIT_20', (x.years || 0) >= Y[1]); add('AUDIT_TOP10', ranked && x.rank <= top);
      }
      add('ON_THE_BOARD', ranked);
    }
    const ids = data.achievements.list.map((a) => a.id);
    return out.filter((id, i) => ids.includes(id) && out.indexOf(id) === i);
  }

  const api = {
    achieveCheck,
    ensure, level, effects, slotsTotal, slotsUsed, buildingStatus, build, researchStatus, research, grants,
    execEffects, buyPerk, perkOfficeNeeded, stockAward, standingSum, portalStatus, buildPortal, finalReview, newTutorial, drawEvent, chooseEvent, yearFx, allFx, managerFx, mergeFx, costNote, randomCompanyName, randomLogo, nameForRace, rollManager, managerView, companyTitle, logoSvg, bustSvg, setupCareer, gradeFor, gradeOfEntry, bribeQuote, bribe, devilOdds, pickDevil, baseDifficulty, levelAccess, overtimeMax, offerContracts, rerollContracts, contractTier, contractReward, campaignMods, launch, settle, settlementLedger, isAudit, auditLevelText, auditLevel, auditStep, auditReview,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HellcoHQ = api;
})(typeof window !== 'undefined' ? window : globalThis);
