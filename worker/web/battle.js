// Hellco battle engine v0.6: turn-based auto-battle on a hex grid.
// Pure rules, no page code. Input: two armies with positions. Output: winner, survivors, full hit log and replay frames.
(function (root) {
  'use strict';

  // ---------- seeded random ----------
  function makeRng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- hex grid (pointy-top, "odd-r" offset rows) ----------
  function toCube(col, row) {
    const x = col - (row - (row & 1)) / 2;
    return { x, z: row, y: -x - row };
  }
  function hexDistance(a, b) {
    const p = toCube(a.col, a.row), q = toCube(b.col, b.row);
    return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y), Math.abs(p.z - q.z));
  }
  const EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
  const ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
  function neighbors(board, col, row) {
    return (row & 1 ? ODD : EVEN)
      .map(([dc, dr]) => ({ col: col + dc, row: row + dr }))
      .filter((h) => h.col >= 0 && h.col < board.cols && h.row >= 0 && h.row < board.rows);
  }

  // ---------- abilities ----------
  // Abilities come from the race, role, weapon and armor, plus anything research grants.
  // Kinds: "aura" (buffs/debuffs to nearby companies), "aoe" (splash damage), "multi" (several attacks per turn),
  // "freeze" (hits slow the target), "chain" (hits arc to nearby enemies), "heal" (mends allies instead of attacking).
  function matches(to, spec, data) {
    if (!to) return true;
    const w = spec.weapon ? data.weapons[spec.weapon] : null;
    if (to.race && !to.race.includes(spec.unit)) return false;
    if (to.role && !to.role.includes(spec.type)) return false;
    if (to.weapon && !(spec.weapon && to.weapon.includes(spec.weapon))) return false;
    if (to.weaponClass && !(w && to.weaponClass.includes(w.class))) return false;
    return true;
  }
  // Ability requirements (0.8): an ability only works if the company carries what it needs,
  // e.g. Shield wall needs a shield or buckler. requires: { role, race, weaponClass, weapon, offhand, armorType }.
  function meetsRequires(data, ab, spec) {
    const q = ab.requires; if (!q) return true;
    const w = spec.weapon ? data.weapons[spec.weapon] : null, oh = offhandOf(data, spec) ? spec.offhand : null, at = spec.armor ? data.armors[spec.armor].type : null;
    if (q.role && !q.role.includes(spec.type)) return false;
    if (q.race && !q.race.includes(spec.unit)) return false;
    if (q.weaponClass && !(w && q.weaponClass.includes(w.class))) return false;
    if (q.weapon && !q.weapon.includes(spec.weapon)) return false;
    if (q.offhand && !q.offhand.includes(oh)) return false;
    if (q.armorType && !q.armorType.includes(at)) return false;
    return true;
  }
  function collectAbilities(data, spec, research) {
    const ids = new Set();
    const add = (list) => (list || []).forEach((id) => ids.add(id));
    add(data.races[spec.unit].abilities);
    add(data.roles[spec.type].abilities);
    if (spec.weapon) add(data.weapons[spec.weapon].abilities);
    if (spec.armor) add(data.armors[spec.armor].abilities);
    const oh = offhandOf(data, spec);
    if (oh) add(oh.abilities);
    (research || []).forEach((rid) => {
      const r = (data.research || {})[rid];
      if (r) r.grants.forEach((g) => { if (matches(g.to, spec, data)) ids.add(g.ability); });
    });
    return [...ids].filter((id) => (data.abilities || {})[id] && meetsRequires(data, data.abilities[id], spec)).map((id) => ({ id, ...data.abilities[id] }));
  }

  // The off-hand slot only works when the main weapon is one-handed.
  function offhandOf(data, spec) {
    if (!spec.offhand || !(data.offhands || {})[spec.offhand]) return null;
    const w = spec.weapon ? data.weapons[spec.weapon] : null;
    if (w && (w.hands || 1) >= 2) return null;
    return data.offhands[spec.offhand];
  }

  // ---------- company stats ----------
  function buildCompany(data, spec, side, idx, terrain, research) {
    // 0.43: the Devil (spec.sovereign) keeps the Sovereign's base stats (HP, attack, move, initiative, Int, Will, weapon
    // handling, race support) and takes only his unit type's matchups, abilities and charge from spec.type.
    const role = data.roles[spec.type], base = spec.sovereign ? data.roles.sovereign : role, race = data.races[spec.unit];
    const w = spec.weapon ? data.weapons[spec.weapon] : null;
    const a = spec.armor ? data.armors[spec.armor] : null;
    const R = data.rules;
    const oh = offhandOf(data, spec);
    const fit = w ? base.weaponFit[w.class] || 1 : 1;
    // A role marked anyRace (the Devil's Sovereign) is filled at 100% by whichever race wears it.
    // 0.56: a faction's third unit type (race.unlockSupport) fights at its own support; before, it fought at 0 (no attack).
    // The muster table only lets a company take that type once the faction has opened it (engine supportOf).
    const support = spec.sovereign ? 1 : race.support[spec.type] || (race.unlockSupport || {})[spec.type] || (role.anyRace ? 1 : 0);
    // Int powers magic attacks; Will resists enemy magic.
    const sum = (k) => (race[k] || 0) + (base[k] || 0) + (w && w[k] ? w[k] : 0) + (a && a[k] ? a[k] : 0) + (oh && oh[k] ? oh[k] : 0);
    const int = sum('int'), will = sum('will');
    const magic = !!(w && w.damage === 'magic');
    let atk = magic
      ? (int * R.intToMagicAttack + w.atk) * support * fit
      : (base.atk + (w ? w.atk : 0) + (oh && oh.atk ? oh.atk : 0)) * race.atk * support * fit;
    if (!w) atk *= R.noWeaponAtk;
    const isBow = w && w.class === 'bow';
    // 0.58: third unit types' signature abilities that change the company itself (Siege shot: range, armor pierce).
    const abilities = collectAbilities(data, spec, research), siege = abilities.filter((x) => x.kind === 'siege');
    return {
      id: `${side}${idx}`,
      side, label: side === 'player' ? `Co. ${idx + 1}` : String.fromCharCode(65 + idx),
      unit: spec.unit, type: spec.type, weapon: spec.weapon || null, armor: spec.armor || null,
      offhand: oh ? spec.offhand : null, offhandBlocked: !!(spec.offhand && !oh),
      int, will, magic,
      col: spec.col, row: spec.row,
      maxHp: Math.round(base.hp * race.hp), hp: Math.round(base.hp * race.hp),
      atk, baseAtkParts: { role: base.atk, weapon: w ? w.atk : 0, race: race.atk, support, fit, noWeapon: w ? 1 : R.noWeaponAtk },
      // 0.57: a unit type may count its armor for less (Archers: roles.archers.defMult 0.7).
      def: ((a ? a.def : 0) + (oh && oh.def ? oh.def : 0)) * (race.def || 1) * (base.defMult || 1),
      range: w ? w.range + (isBow ? race.bowRange : 0) + siege.reduce((s, x) => s + (x.range || 0), 0) : 1,
      armorPierce: siege.reduce((m, x) => Math.max(m, x.armorPierce || 0), 0),
      move: Math.max(1, base.move + (a ? a.move : 0) + (((terrain || {}).move || {})[spec.type] || 0)),
      init: base.init + race.init + (w ? w.init : 0) + (a ? a.init : R.noArmorInit) + (oh && oh.init ? oh.init : 0),
      // 0.57: only a spear charges (the lance harder, by its own charge).
      charge: role.charge && w && w.class === 'spear' ? (w.charge || role.charge) : 0,
      brace: !!(w && w.brace),
      freezeResist: spec.freezeResist || 0, lifesteal: race.lifesteal || 0,
      abilities,
      alive: true,
      stats: { dealt: 0, taken: 0, hits: 0, kills: 0, friendly: 0, healed: 0, hitBy: {}, hitTargets: {} },
    };
  }
  const abilityOf = (u, kind) => u.abilities.filter((x) => x.kind === kind);
  const attacksPerTurn = (u) => Math.max(1, ...abilityOf(u, 'multi').map((x) => x.attacks));

  // ---------- army mix: how many factions fight on one side ----------
  const beatsOf = (role, t) => (Array.isArray(role.beats) ? role.beats.includes(t) : role.beats === t);
  const factionOf = (data, u) => (data.races[u.unit] || {}).faction || null;
  const rivals = (data, a, b) => {
    const fa = factionOf(data, a), fb = factionOf(data, b);
    return !!(fa && fb && fa !== fb && ((((data.factions || {})[fa] || {}).rivals || []).includes(fb) || (((data.factions || {})[fb] || {}).rivals || []).includes(fa)));
  };
  function armyMix(data, units, side) {
    const own = units.filter((u) => u.side === side);
    const facs = [...new Set(own.map((u) => factionOf(data, u)).filter(Boolean))];
    if (!facs.length) return null;
    const tier = ((data.rules || {}).armyMix || {})[String(Math.min(5, facs.length))] || {};
    const bonus = facs.reduce((m, f) => m + (((data.factions || {})[f] || {}).buffBonus || 0), 0);
    const pairs = [];
    facs.forEach((f, i) => facs.slice(i + 1).forEach((g) => { if (rivals(data, { unit: own.find((u) => factionOf(data, u) === f).unit }, { unit: own.find((u) => factionOf(data, u) === g).unit })) pairs.push([f, g]); }));
    const perks = facs.filter((f) => ((data.factions || {})[f] || {}).buffBonus).map((f) => data.factions[f].perk || data.factions[f].name);
    return { factions: facs, count: facs.length, name: tier.name || '', text: tier.text || '', atk: tier.atk || 1, init: tier.init || 0,
      buffMult: (tier.buffMult || 1) * (1 + bonus), noDoctrines: !!tier.noDoctrines, rivalPairs: pairs, perks };
  }
  // Formation buffs (cohesion, doctrines) scale with the army's buff multiplier.
  const scaleMul = (m, k) => 1 + (m - 1) * k;

  // Sum every aura reaching this company right now. One aura type counts once, however many sources.
  function auraMods(units, u, data) {
    const mods = { atk: 1, def: 0, init: 0, rangedTaken: 1, meleeTaken: 1, charge: 0, brace: false, names: [] };
    const seen = new Set();
    units.forEach((src) => {
      if (!src.alive) return;
      abilityOf(src, 'aura').forEach((au) => {
        if (seen.has(au.id)) return;
        if (src === u && !au.includeSelf) return;
        const ally = src.side === u.side;
        if ((au.affects === 'allies') !== ally) return;
        if (hexDistance(src, u) > au.radius) return;
        const c = au.condition || {};
        if (c.role && !c.role.includes(u.type)) return;
        if (c.race && !c.race.includes(u.unit)) return;
        seen.add(au.id);
        const e = au.effect;
        if (e.atk) mods.atk *= e.atk;
        if (e.def) mods.def += e.def;
        if (e.init) mods.init += e.init;
        mods.names.push(au.name);
      });
    });
    // Formations (0.8): a company that keeps its place in a formation gets the formation's bonus AND its drawback.
    // Checked every time it matters, so a formation broken mid-battle stops working at once.
    abilityOf(u, 'formation').forEach((fm) => {
      if (!(fm.checks || []).every((ck) => formationCount(units, u, ck, data) >= (ck.min != null ? ck.min : 0) && (ck.max == null || formationCount(units, u, ck, data) <= ck.max))) return;
      [fm.effect || {}, fm.drawback || {}].forEach((e) => {
        if (e.atk) mods.atk *= e.atk;
        if (e.def) mods.def += e.def;
        if (e.init) mods.init += e.init;
        if (e.rangedTaken) mods.rangedTaken *= e.rangedTaken;
        if (e.meleeTaken) mods.meleeTaken *= e.meleeTaken;
        if (e.charge) mods.charge += e.charge;
        if (e.brace) mods.brace = true;
      });
      mods.names.push(fm.name);
    });
    // Cohesion: a company buffs itself depending on how many matching allies stand next to it.
    abilityOf(u, 'cohesion').forEach((co) => {
      const f = co.count || {};
      // Rival companies refuse to fight as one: they never count as allies for cohesion.
      const n = units.filter((v) => v.alive && v !== u && v.side === u.side && hexDistance(v, u) <= (co.radius || 1)
        && !(data && rivals(data, u, v))
        && (!f.role || f.role.includes(v.type)) && (!f.race || f.race.includes(v.unit))).length;
      if ((co.min != null && n < co.min) || (co.max != null && n > co.max)) return;
      const e = co.effect, k = 1;
      if (e.atk) mods.atk *= scaleMul(e.atk, k);
      if (e.def) mods.def += e.def * k;
      if (e.init) mods.init += e.init * k;
      mods.names.push(co.name);
    });
    // Standing next to a rival division costs defense.
    if (data && data.rules.rivalAdjacentDef && units.some((v) => v.alive && v !== u && v.side === u.side && hexDistance(v, u) === 1 && rivals(data, u, v))) {
      mods.def += data.rules.rivalAdjacentDef;
      mods.names.push('Rival next door');
    }
    return mods;
  }

  // Allies standing in a given relation to u that match a filter. where: adjacent, beside (same row), front, behind.
  // "Front" is toward the enemy: lower rows for the player, higher rows for the enemy.
  function formationCount(units, u, ck, data) {
    const f = ck.with || {};
    const fwd = u.side === 'player' ? -1 : 1;
    return units.filter((v) => {
      if (!v.alive || v === u || v.side !== u.side || hexDistance(v, u) !== 1) return false;
      if (data && rivals(data, u, v)) return false;
      const dr = v.row - u.row;
      if (ck.where === 'beside' && dr !== 0) return false;
      if (ck.where === 'front' && dr !== fwd) return false;
      if (ck.where === 'behind' && dr !== -fwd) return false;
      if (f.role && !f.role.includes(v.type)) return false;
      if (f.weaponClass && !(v.weapon && f.weaponClass.includes(data.weapons[v.weapon].class))) return false;
      if (f.offhand && !f.offhand.includes(v.offhand)) return false;
      return true;
    }).length;
  }

  // ---------- placement presets (where companies stand; no bonus of their own since 0.8) ----------
  // Place companies by role into a preset's preferred hexes (rows mirrored for the enemy).
  function placeFormation(data, companies, formationId, side) {
    const f = (data.formations || {})[formationId];
    const rows = side === 'player' ? data.board.playerRows.slice().sort((a, b) => a - b) : data.board.enemyRows.slice().sort((a, b) => b - a);
    const taken = new Set();
    const key = (c, r) => c + ',' + r;
    const center = Math.floor(data.board.cols / 2);
    const fallback = [];
    rows.forEach((r) => Array.from({ length: data.board.cols }, (_, c) => c).sort((a, b) => Math.abs(a - center) - Math.abs(b - center)).forEach((c) => fallback.push([c, r])));
    return companies.map((c) => {
      const prefs = f ? ((f.slots || {})[c.type] || []).map(([col, off]) => [col, rows[off]]) : [];
      const spot = [...prefs, ...fallback].find(([col, row]) => !taken.has(key(col, row)));
      taken.add(key(spot[0], spot[1]));
      return { col: spot[0], row: spot[1] };
    });
  }
  function formationIntact(data, companies, formationId, side) {
    if (!formationId || !(data.formations || {})[formationId]) return false;
    const pos = placeFormation(data, companies, formationId, side);
    return companies.every((c, i) => c.col === pos[i].col && c.row === pos[i].row);
  }
  // Battle doctrine (0.8): chosen at muster, applies to the whole battle wherever companies stand.
  // Needs the doctrine's research. Scaled by the army's doctrine multiplier (army mix, Vampire Board, War College).
  function applyDoctrines(data, units, side, research, doctrineId, mix) {
    const applied = [];
    if (!doctrineId || (mix && mix.noDoctrines)) return applied;
    const k = mix ? mix.buffMult : 1;
    (research || []).forEach((rid) => {
      const r = (data.research || {})[rid];
      if (!r || !r.doctrine || (r.doctrine.id || r.doctrine.formation) !== doctrineId) return;
      const e = r.doctrine.effect;
      units.filter((u) => u.side === side && (!r.doctrine.roles || r.doctrine.roles.includes(u.type))).forEach((u) => {
        if (e.def) u.def += e.def * k;
        if (e.atk) u.atk *= scaleMul(e.atk, k);
        if (e.init) u.init += e.init * k;
        if (e.charge && u.charge) u.charge += e.charge * k;
        if (e.range && u.range > 1) u.range += e.range;
        u.doctrines = [...(u.doctrines || []), r.name];
      });
      applied.push(r.name);
    });
    return applied;
  }

  // ---------- damage ----------
  function hitParts(data, a, b, terrain, opts) {
    const R = data.rules;
    const auraA = opts.auraA || { atk: 1 }, auraB = opts.auraB || { def: 0 };
    const roleA = data.roles[a.type], roleB = data.roles[b.type], raceA = data.races[a.unit];
    const w = a.weapon ? data.weapons[a.weapon] : null;
    const cls = w ? data.weaponClasses[w.class] : null;
    let weaponVsArmor = 1;
    if (w && b.armor && !a.magic) {
      const arm = data.armors[b.armor];
      if (cls.weakAgainst === arm.type) weaponVsArmor = 1 - (1 - arm.resist) * (1 - (w.pierce || 0));
      else if (cls.strongAgainst === arm.type) weaponVsArmor = R.strongAgainstArmor;
    }
    return {
      attack: a.atk,
      aura: auraA.atk,
      splash: opts.splash || 1,
      followUp: opts.scale || 1,
      guard: (b.abilities || []).filter((g) => g.kind === 'guard' && ((g.vs === 'ranged' && a.range > 1) || (g.vs === 'melee' && a.range === 1) || g.vs === 'all')).reduce((m, g) => m * g.mult, 1)
        * (a.range > 1 ? auraB.rangedTaken || 1 : auraB.meleeTaken || 1),
      weaponVsArmor,
      // 0.61: roles.X.edge gives a slight edge over types neither beaten nor beating (rangers x1.1 vs archers and mages)
      // 0.83: roles.X.disadvantageVs softens a bad matchup for one pair (cavalry hit archers at 0.9, not 0.6).
      roleMatchup: beatsOf(roleA, b.type) ? ((roleA.advantageVs || {})[b.type] || R.roleAdvantage) : beatsOf(roleB, a.type) ? ((roleA.disadvantageVs || {})[b.type] || R.roleDisadvantage) : ((roleA.edge || {})[b.type] || 1),
      unitSynergy: w && raceA.prefersWeaponClasses.includes(w.class) ? R.unitSynergy : 1,
      roleSynergy: w && roleA.prefersWeaponClass === w.class ? R.roleSynergy : 1,
      raceMatchup: (data.raceMatchups[a.unit] || {})[b.unit] || 1,
      // Terrain: role modifier, magic modifier for spells, and the attacker's racial terrain bonus.
      terrain: ((terrain.mods || {})[a.type] || 1) * (a.magic ? terrain.magic || 1 : 1) * ((raceA.terrainAtk || {})[terrain.id] || 1),
      charge: opts.charge || 1,
      closeQuarters: opts.closeQuarters ? R.rangedAdjacentPenalty : 1,
      // 0.82: staves that counter a situation: weapons.X.vsArmor (by the target's armor type, 'none' unarmored),
      // vsRoles and vsRaces (storm vs metal, frost vs flankers and Lizardmen).
      staffVs: w ? staffVs(data, w, b) : 1,
      // 0.104: weapons.X.rangeFalloff [1 hex, 2 hexes, …]: the further the target, the weaker the hit (the fire staff). A splash counts from its target.
      distance: w && w.rangeFalloff ? w.rangeFalloff[Math.max(1, Math.min(w.rangeFalloff.length, opts.dist || 1)) - 1] : 1,
      // Surrounded (0.15): a company with enough enemies next to it hits weaker and takes more.
      surrounded: surroundMod(R, opts.nearA, 'atk'),
      exposed: surroundMod(R, opts.nearB, 'taken'),
      luck: opts.luck,
      [a.magic ? 'magicResist' : 'defense']: a.magic
        ? R.defenseScale / (R.defenseScale + Math.max(0, b.will * R.magicDefenseScale))
        : R.defenseScale / (R.defenseScale + Math.max(0, (b.def + auraB.def) * (1 - (a.armorPierce || 0)) * (b.type === 'archers' && (opts.nearB || 0) > 0 ? R.archerAdjacentDef || 1 : 1))),
    };
  }
  // 0.82: archers with an enemy next to them defend at rules.archerAdjacentDef (half), on top of hitting at half.
  function staffVs(data, w, b) {
    const at = b.armor ? data.armors[b.armor].type : 'none';
    return ((w.vsArmor || {})[at] || 1) * ((w.vsRoles || {})[b.type] || 1) * ((w.vsRaces || {})[b.unit] || 1);
  }
  function surroundMod(R, n, key) {
    let best = null;
    (R.surrounded || []).forEach((t) => { if ((n || 0) >= t.enemies && (!best || t.enemies > best.enemies)) best = t; });
    return best ? best[key] : 1;
  }
  const enemiesNext = (units, u) => units.filter((v) => v.alive && v.side !== u.side && hexDistance(v, u) === 1).length;
  const product = (parts) => Object.values(parts).reduce((x, y) => x * y, 1);

  // ---------- the battle ----------
  function simulate(data, setup) {
    const rng = makeRng(setup.seed || 1);
    const board = data.board;
    const terrain = { id: setup.terrain || 'none', ...data.terrains[setup.terrain || 'none'] };
    const units = [
      ...setup.player.map((s, i) => buildCompany(data, s, 'player', i, terrain, (setup.research || {}).player)),
      ...setup.enemy.map((s, i) => buildCompany(data, s, 'enemy', i, terrain, (setup.research || {}).enemy)),
    ];
    // Enemy strength scaling (repeat attempts) and formation doctrines.
    const scale = setup.scale || {};
    units.forEach((u) => {
      const s = scale[u.side];
      if (s && s !== 1) { u.maxHp = Math.round(u.maxHp * s); u.hp = u.maxHp; u.atk *= s; }
    });
    // Outside multipliers on one side (e.g. a fiscal-year event): attack x, defense x, initiative +.
    Object.entries(setup.sideMult || {}).forEach(([side, m]) => {
      if (!m) return;
      units.filter((u) => u.side === side).forEach((u) => {
        if (m.atk && m.atk !== 1) u.atk *= m.atk; if (m.def && m.def !== 1) u.def *= m.def; if (m.init) u.init += m.init;
        // Per-role modifiers (e.g. a manager trait: Iron Lungs = infantry attack x1.05).
        const ra = (m.roleAtk || {})[u.type], ri = (m.roleInit || {})[u.type];
        if (ra && ra !== 1) u.atk *= ra; if (ri) u.init += ri;
      });
    });
    // Army mix: more factions on one side, heavier the penalty; rivals make it worse.
    const mix = { player: armyMix(data, units, 'player'), enemy: armyMix(data, units, 'enemy') };
    // Outside bonuses to formation buffs (e.g. Hell HQ's War College drill sergeants).
    Object.entries(setup.buffBonus || {}).forEach(([side, b]) => { if (mix[side] && b) mix[side].buffMult *= 1 + b; });
    units.forEach((u) => {
      const m = mix[u.side];
      if (!m) return;
      u.buffMult = m.buffMult;
      if (m.atk !== 1) u.atk *= m.atk;
      if (m.init) u.init += m.init;
    });
    const fm = setup.formations || {}, dc = setup.doctrines || {};
    const doctrines = {
      player: applyDoctrines(data, units, 'player', (setup.research || {}).player, dc.player !== undefined ? dc.player : (fm.player || {}).id, mix.player),
      enemy: applyDoctrines(data, units, 'enemy', (setup.research || {}).enemy, dc.enemy !== undefined ? dc.enemy : (fm.enemy || {}).id, mix.enemy),
    };
    const byId = Object.fromEntries(units.map((u) => [u.id, u]));
    let turn = 0;
    const frames = [];
    const log = [];
    const snap = () => units.map((u) => ({ id: u.id, col: u.col, row: u.row, hp: u.hp, alive: u.alive, frozen: !!(u.frozen && u.frozen.until >= turn), ...(u.fled ? { fled: true } : {}) }));
    frames.push({ turn: 0, event: null, units: snap() });

    const occupied = (col, row, except) => units.some((u) => u.alive && u !== except && u.col === col && u.row === row);
    const foesOf = (u) => units.filter((v) => v.alive && v.side !== u.side);
    const startHp = { player: 0, enemy: 0 };
    units.forEach((u) => (startHp[u.side] += u.maxHp));

    function pickTarget(u) {
      const foes = foesOf(u);
      if (!foes.length) return null;
      const R = data.roles[u.type] || {};
      // 0.82: a weapon with targeting 'furthest' (the fire staff) aims at the furthest foe in range, away from its own line.
      const wt = u.weapon && data.weapons[u.weapon] ? data.weapons[u.weapon].targeting : null;
      if (wt === 'furthest') {
        const inR = foes.filter((f) => hexDistance(u, f) <= u.range);
        if (inR.length) { inR.sort((p, q) => hexDistance(u, q) - hexDistance(u, p) || p.hp - q.hp || (p.id < q.id ? -1 : 1)); return inR[0]; }
      }
      // 0.81: flankers (roles.X.targeting 'backline': cavalry and rangers) rush the enemy's back line: shooters and
      // mages in range first, then the nearest of them; with no back line left they fall back to roles.X.fallback.
      if (R.targeting === 'backline') {
        const back = foes.filter((f) => f.range > 1 || f.magic);
        if (back.length) {
          const out = (p) => (hexDistance(u, p) <= u.range ? 0 : 1);
          back.sort((p, q) => out(p) - out(q) || hexDistance(u, p) - hexDistance(u, q) || p.hp - q.hp || (p.id < q.id ? -1 : 1));
          return back[0];
        }
      }
      // 0.61: rangers (roles.X.targeting 'softest') outflank: a foe already in range first, then the lowest defense.
      if (R.targeting === 'softest' || R.fallback === 'softest') {
        const out = (p) => (hexDistance(u, p) <= u.range ? 0 : 1);
        foes.sort((p, q) => out(p) - out(q) || (p.def < q.def ? -1 : p.def > q.def ? 1 : 0) || hexDistance(u, p) - hexDistance(u, q) || p.hp - q.hp || (p.id < q.id ? -1 : 1));
        return foes[0];
      }
      foes.sort((p, q) => hexDistance(u, p) - hexDistance(u, q) || p.hp - q.hp || (p.id < q.id ? -1 : 1));
      return foes[0];
    }

    // Shortest path through empty hexes to any hex within range of the target.
    function stepToward(u, target) {
      if (moveNow(u) <= 0) return [];
      const key = (h) => h.col + ',' + h.row;
      const start = { col: u.col, row: u.row };
      const prev = { [key(start)]: null };
      const queue = [start];
      let goal = null;
      while (queue.length) {
        const h = queue.shift();
        if (hexDistance(h, target) <= u.range) { goal = h; break; }
        for (const n of neighbors(board, h.col, h.row)) {
          if (prev[key(n)] !== undefined) continue;
          if (occupied(n.col, n.row, u)) continue;
          prev[key(n)] = h;
          queue.push(n);
        }
      }
      if (!goal) {
        // Blocked: step to the free neighbour that gets closest.
        const free = neighbors(board, u.col, u.row).filter((n) => !occupied(n.col, n.row, u));
        free.sort((p, q) => hexDistance(p, target) - hexDistance(q, target));
        if (free.length && hexDistance(free[0], target) < hexDistance(u, target)) return [free[0]];
        return [];
      }
      const path = [];
      for (let h = goal; h && key(h) !== key(start); h = prev[key(h)]) path.unshift(h);
      return path.slice(0, moveNow(u));
    }
    // 0.58: a move made by an ability (Shadowstep, Hit and run) or a turn lost to Beguile, in the log and the replay.
    function logMove(u, from, steps, ability) {
      const ev = { turn, kind: 'move', unit: u.id, from, to: { col: u.col, row: u.row }, steps, ability };
      log.push(ev); frames.push({ turn, event: ev, units: snap() });
    }
    // Frozen companies move less until the frost wears off.
    function moveNow(u) { return u.frozen && u.frozen.until >= turn ? Math.max(0, u.move - u.frozen.slow) : u.move; }

    function strike(turn, a, b, opts) {
      const auraA = auraMods(units, a, data), auraB = auraMods(units, b, data);
      // No luck (decided 2026-11-04): every hit is exactly its math. rules.luck stays at 0 for tuning only.
      const parts = hitParts(data, a, b, terrain, { ...opts, dist: hexDistance(a, opts.aim || b), auraA, auraB, nearA: enemiesNext(units, a), nearB: enemiesNext(units, b), luck: 1 + (rng() * 2 - 1) * (data.rules.luck || 0) });
      const dmg = Math.max(1, Math.round(product(parts)));
      const before = b.hp;
      b.hp = Math.max(0, b.hp - dmg);
      const dealt = before - b.hp;
      const friendly = a.side === b.side;
      if (friendly) a.stats.friendly += dealt; else a.stats.dealt += dealt;
      a.stats.hits += 1; b.stats.taken += dealt;
      a.stats.hitTargets[b.id] = (a.stats.hitTargets[b.id] || 0) + dealt;
      b.stats.hitBy[a.id] = (b.stats.hitBy[a.id] || 0) + dealt;
      let healed = 0;
      if (a.lifesteal && dealt) { healed = Math.min(a.maxHp - a.hp, Math.round(dealt * a.lifesteal)); a.hp += healed; }
      // 0.58 Blood magic (vampire mages): their spells heal them for a share of the damage.
      if (a.magic && dealt && !friendly) abilityOf(a, 'drain').forEach((dr) => { const h = Math.min(a.maxHp - a.hp, Math.round(dealt * dr.share)); a.hp += h; healed += h; });
      const killed = b.hp <= 0;
      if (killed) { b.alive = false; if (!friendly) a.stats.kills += 1; }
      // Thorns (Imp Foundry's Molten core): melee attackers are burned for a share of the damage they dealt.
      if (!friendly && a.range === 1 && !a.magic && dealt) abilityOf(b, 'thorns').forEach((th) => {
        const burn = Math.max(1, Math.round(dealt * th.share));
        a.hp = Math.max(0, a.hp - burn); b.stats.dealt += burn; a.stats.taken += burn;
        if (a.hp <= 0 && a.alive) { a.alive = false; b.stats.kills += 1; }
      });
      const kind = opts.counter ? 'counter' : opts.chain ? 'chain' : opts.splash ? 'splash' : 'hit';
      // Frost: a hit that lands slows the target (refreshes, never stacks).
      let froze = null;
      if (!killed && !friendly && !opts.counter) {
        // 0.101: a company with freezeResist (the Champion) shakes frost off for that many turns after each thaw.
        abilityOf(a, 'freeze').forEach((fz) => { if (b.freezeResist && b.frozen && turn <= b.frozen.until + b.freezeResist) return; b.frozen = { slow: fz.slow, until: turn + fz.turns }; froze = fz.name; });
      }
      // 0.58 Beguile (succubus cavalry): riding in, the hit charms the target, which loses its next turn.
      let charmed = null;
      if (!killed && !friendly && opts.rideIn && !opts.counter && !opts.splash) abilityOf(a, 'charm').forEach((ch) => { b.charmed = true; charmed = ch.name; });
      const ev = { turn, kind, froze, charmed, attacker: a.id, target: b.id, dmg: dealt, raw: dmg, parts, healed, killed, friendly, charge: opts.charge > 1, braced: !!opts.braced,
        auras: { attacker: auraA.names, target: auraB.names }, ability: opts.ability || null };
      log.push(ev);
      frames.push({ turn, event: ev, units: snap() });
      // Area of effect: the main hit splashes onto every company next to the target.
      if (!opts.splash && !opts.counter) {
        abilityOf(a, 'aoe').forEach((ao) => {
          units.filter((v) => v.alive && v !== b && v !== a && hexDistance(v, b) <= ao.radius && (ao.friendlyFire || v.side !== a.side))
            .forEach((v) => { if (a.alive) strike(turn, a, v, { charge: 1, splash: ao.splash, ability: ao.name, aim: b }); });
        });
        // Chain: the hit arcs to the weakest other enemy standing next to the target.
        // 0.83: abilities.X.armored (storm: plate, chain): the arc only runs from an armored target to an armored one.
        const armoredIn = (u, list) => !list || (u.armor && list.includes(data.armors[u.armor].type));
        abilityOf(a, 'chain').forEach((ch) => {
          if (!armoredIn(b, ch.armored)) return;
          const near = units.filter((v) => v.alive && v.side !== a.side && v !== b && hexDistance(v, b) === 1 && armoredIn(v, ch.armored)).sort((p, q) => p.hp - q.hp || (p.id < q.id ? -1 : 1));
          near.slice(0, ch.jumps || 1).forEach((v) => { if (a.alive) strike(turn, a, v, { charge: 1, splash: ch.scale, chain: true, ability: ch.name, aim: b }); });
        });
      }
      return ev;
    }

    // Healers never attack. They mend the most wounded ally they can reach, moving toward one if needed;
    // when nobody needs healing they follow the ally closest to the enemy.
    function moveHealer(u, dest) {
      const path = stepToward(u, dest);
      if (!path.length) return;
      const from = { col: u.col, row: u.row }, last = path[path.length - 1];
      u.col = last.col; u.row = last.row;
      const ev = { turn, kind: 'move', unit: u.id, from, to: { col: u.col, row: u.row }, steps: path.length };
      log.push(ev); frames.push({ turn, event: ev, units: snap() });
    }
    function tryHeal(u) {
      const h = abilityOf(u, 'heal')[0];
      if (!h) return false;
      const hurt = units.filter((v) => v.alive && v.side === u.side && v.hp < v.maxHp * h.threshold).sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp || (p.id < q.id ? -1 : 1));
      let patient = hurt.find((v) => hexDistance(u, v) <= u.range);
      if (!patient && hurt.length) { moveHealer(u, hurt[0]); patient = hurt.find((v) => hexDistance(u, v) <= u.range); }
      if (!patient) {
        if (!hurt.length) {
          const foes = foesOf(u);
          const allies = units.filter((v) => v.alive && v.side === u.side && v !== u && !abilityOf(v, 'heal').length);
          const front = allies.sort((p, q) => Math.min(...foes.map((f) => hexDistance(p, f))) - Math.min(...foes.map((f) => hexDistance(q, f))))[0];
          if (front && hexDistance(u, front) > u.range) moveHealer(u, front);
        }
        return true;
      }
      const amount = Math.min(patient.maxHp - patient.hp, Math.round(u.atk * h.power * (terrain.magic || 1)));
      patient.hp += amount;
      u.stats.healed = (u.stats.healed || 0) + amount;
      const ev = { turn, kind: 'heal', healer: u.id, target: patient.id, amount, ability: h.name };
      log.push(ev); frames.push({ turn, event: ev, units: snap() });
      return true;
    }

    // 0.104 Retreat (rules.retreat, only when the setup asks for it: region battles, the player's army). At the end of a
    // turn an army at or under `hp` of its starting HP, facing `ratio` times its remaining HP, sounds the retreat for good,
    // unless the enemy is nearly finished too (under `enemyMin` of its own starting HP: Sang).
    // From then on a company with no enemy next to it runs for its own edge of the map, attacks whatever is still in reach,
    // and is out of the battle, alive, once it gets there. A company in contact cannot leave: it fights on until it falls
    // or is free. Mirrored in battle.gd.
    const RT = setup.retreat ? data.rules.retreat : null;
    const homeRow = Math.max(...board.playerRows);
    let retreatTurn = 0;
    const hpOf = (side) => units.reduce((n, u) => n + (u.alive && u.side === side ? u.hp : 0), 0);
    function flee(u) {
      const key = (h) => h.col + ',' + h.row;
      const from = { col: u.col, row: u.row };
      let steps = 0;
      if (u.row !== homeRow) {
        const prev = { [key(from)]: null }, queue = [from];
        let goal = null, best = from;
        while (queue.length) {
          const h = queue.shift();
          if (h.row === homeRow) { goal = h; break; }
          if (h.row > best.row) best = h;
          for (const n of neighbors(board, h.col, h.row)) {
            if (prev[key(n)] !== undefined || occupied(n.col, n.row, u)) continue;
            prev[key(n)] = h; queue.push(n);
          }
        }
        const path = [];
        for (let h = goal || best; h && key(h) !== key(from); h = prev[key(h)]) path.unshift(h);
        const run = path.slice(0, moveNow(u));
        if (run.length) { u.col = run[run.length - 1].col; u.row = run[run.length - 1].row; steps = run.length; }
      }
      if (steps) { const ev = { turn, kind: 'flee', unit: u.id, from, to: { col: u.col, row: u.row }, steps }; log.push(ev); frames.push({ turn, event: ev, units: snap() }); }
      // A parting shot: whatever is in reach after the run is attacked as usual (in practice: shooters and mages).
      const heals = abilityOf(u, 'heal').length > 0, siege = steps > 0 && u.range > 1 && abilityOf(u, 'siege').length > 0;
      if (!heals && !siege) {
        const n = attacksPerTurn(u);
        for (let k = 0; k < n && u.alive && !over(); k++) {
          const target = foesOf(u).some((f) => hexDistance(u, f) <= u.range) ? pickTarget(u) : null;
          if (!target || hexDistance(u, target) > u.range) break;
          const mul = k > 0 ? abilityOf(u, 'multi')[0] : null;
          strike(turn, u, target, { charge: 1, closeQuarters: u.range > 1 && foesOf(u).some((f) => hexDistance(u, f) === 1), ...(mul ? { ability: mul.name, scale: mul.extraScale || 1 } : {}) });
        }
      }
      if (u.alive && u.row === homeRow && !over()) {
        u.fled = true; u.alive = false;
        const ev = { turn, kind: 'escape', unit: u.id }; log.push(ev); frames.push({ turn, event: ev, units: snap() });
      }
    }

    turn = 0;
    const over = () => !units.some((u) => u.alive && u.side === 'player') || !units.some((u) => u.alive && u.side === 'enemy');
    while (!over() && turn < board.maxTurns) {
      turn += 1;
      // Initiative order; ties broken by a coin flip so neither side always goes first.
      // Initiative order, no coin flips: ties go to the player on odd turns and the enemy on even turns, then by position in the army.
      const first = turn % 2 === 1 ? 'player' : 'enemy';
      const order = units.filter((u) => u.alive).map((u) => ({ u, k: u.init + auraMods(units, u, data).init })).sort((p, q) => q.k - p.k || (p.u.side === q.u.side ? units.indexOf(p.u) - units.indexOf(q.u) : p.u.side === first ? -1 : 1)).map((x) => x.u);
      for (const u of order) {
        if (!u.alive || over()) continue;
        // 0.58: a charmed company (Beguile) loses this turn.
        if (u.charmed) { u.charmed = false; logMove(u, { col: u.col, row: u.row }, 0, 'Beguiled'); continue; }
        if (retreatTurn && u.side === 'player' && !foesOf(u).some((f) => hexDistance(u, f) === 1)) { flee(u); continue; }
        if (tryHeal(u)) continue;
        let target = pickTarget(u);
        if (!target) break;
        let moved = 0;
        // 0.58 Shadowstep (dark elf infantry): once a battle, with no enemy next to it, the company appears next to an
        // enemy, shooters and mages first (then the weakest), and strikes it.
        const sh = abilityOf(u, 'blink')[0];
        if (sh && (u.blinks || 0) < (sh.uses || 1) && !foesOf(u).some((f) => hexDistance(u, f) === 1)) {
          const cands = foesOf(u).sort((p, q) => (p.range > 1 || p.magic ? 0 : 1) - (q.range > 1 || q.magic ? 0 : 1) || p.hp - q.hp || (p.id < q.id ? -1 : 1));
          for (const f of cands) {
            const spot = neighbors(board, f.col, f.row).filter((n) => !occupied(n.col, n.row, u)).sort((p, q) => hexDistance(p, u) - hexDistance(q, u) || p.col - q.col || p.row - q.row)[0];
            if (!spot) continue;
            const from = { col: u.col, row: u.row };
            u.col = spot.col; u.row = spot.row; u.blinks = (u.blinks || 0) + 1;
            logMove(u, from, 0, sh.name);
            target = f;
            break;
          }
        }
        if (hexDistance(u, target) > u.range) {
          const path = stepToward(u, target);
          if (path.length) {
            const from = { col: u.col, row: u.row };
            const last = path[path.length - 1];
            u.col = last.col; u.row = last.row; moved = path.length;
            const ev = { turn, kind: 'move', unit: u.id, from, to: { col: u.col, row: u.row }, steps: moved };
            log.push(ev);
            frames.push({ turn, event: ev, units: snap() });
          }
          target = pickTarget(u);
        }
        // 0.81: a flanker that could not reach the back line this turn strikes whatever it can reach (nearest, then weakest).
        if (target && hexDistance(u, target) > u.range && (data.roles[u.type] || {}).targeting === 'backline') {
          const near = foesOf(u).filter((f) => hexDistance(u, f) <= u.range).sort((p, q) => hexDistance(u, p) - hexDistance(u, q) || p.hp - q.hp || (p.id < q.id ? -1 : 1));
          if (near.length) target = near[0];
        }
        if (!target || hexDistance(u, target) > u.range) continue;
        // 0.58 Siege shot (hellforged archers): they cannot move and shoot in the same turn.
        if (moved > 0 && u.range > 1 && abilityOf(u, 'siege').length) continue;
        const melee = u.range === 1;
        const adjacentFoe = foesOf(u).some((f) => hexDistance(u, f) === 1);
        const opts = { charge: 1, closeQuarters: !melee && adjacentFoe, rideIn: melee && moved > 0 };
        if (u.charge && moved > 0 && melee) {
          if (target.brace || auraMods(units, target, data).brace) {
            // The pike line sets: no charge bonus, and the pikes strike first.
            strike(turn, target, u, { charge: 1, counter: true, braced: true });
            if (!u.alive) continue;
            opts.braced = true;
          } else opts.charge = u.charge + auraMods(units, u, data).charge;
        }
        // Multi-attack: strike again, re-targeting the nearest enemy still in range.
        const n = attacksPerTurn(u);
        for (let k = 0; k < n && u.alive && !over(); k++) {
          if (k > 0) {
            target = pickTarget(u);
            if (!target || hexDistance(u, target) > u.range) break;
            opts.charge = 1; opts.braced = false;
            const mul = abilityOf(u, 'multi')[0];
            opts.ability = mul.name;
            opts.scale = mul.extraScale || 1;
          }
          strike(turn, u, target, { ...opts });
          opts.rideIn = false;
        }
        // 0.58 Hit and run (goblin cavalry): after attacking, they fall back one hex, away from the enemy.
        const hr = abilityOf(u, 'hitrun')[0];
        if (hr && u.alive && !over()) {
          const near = (h) => Math.min(...foesOf(u).map((f) => hexDistance(h, f)));
          let best = null, bestD = near(u);
          neighbors(board, u.col, u.row).filter((n) => !occupied(n.col, n.row, u)).forEach((n) => { const d = near(n); if (d > bestD) { best = n; bestD = d; } });
          if (best) { const from = { col: u.col, row: u.row }; u.col = best.col; u.row = best.row; logMove(u, from, 1, hr.name); }
        }
        // 0.77 Parthian shot (horn bow): a company that shot without moving this turn falls back afterwards, up to its
        // move, one hex at a time away from the enemy, but never out of its own range of every enemy.
        const ps = abilityOf(u, 'kite')[0];
        if (ps && moved === 0 && u.alive && !over()) {
          const near = (h) => Math.min(...foesOf(u).map((f) => hexDistance(h, f)));
          const from = { col: u.col, row: u.row };
          let steps = 0;
          for (let k = 0; k < moveNow(u); k++) {
            let best = null, bestD = near(u);
            neighbors(board, u.col, u.row).filter((n) => !occupied(n.col, n.row, u)).forEach((n) => { const d = near(n); if (d > bestD && d <= u.range) { best = n; bestD = d; } });
            if (!best) break;
            u.col = best.col; u.row = best.row; steps += 1;
          }
          if (steps) logMove(u, from, steps, ps.name);
        }
      }
      if (RT && !retreatTurn && !over()) {
        const p = hpOf('player');
        const e = hpOf('enemy');
        if (p <= RT.hp * startHp.player && e >= RT.ratio * p && e >= RT.enemyMin * startHp.enemy) {
          retreatTurn = turn;
          const ev = { turn, kind: 'retreat' };
          log.push(ev); frames.push({ turn, event: ev, units: snap() });
        }
      }
    }

    units.forEach((u) => { if (u.fled) u.alive = true; });   // they got away: survivors, whoever holds the field
    const left = { player: 0, enemy: 0 };
    units.forEach((u) => (left[u.side] += u.alive ? u.hp : 0));
    const share = { player: left.player / startHp.player, enemy: left.enemy / startHp.enemy };
    const playerAlive = units.some((u) => u.alive && u.side === 'player');
    const enemyAlive = units.some((u) => u.alive && u.side === 'enemy');
    let winner;
    if (retreatTurn && enemyAlive) winner = 'enemy';   // an army that left the field has lost it
    else if (playerAlive && !enemyAlive) winner = 'player';
    else if (!playerAlive && enemyAlive) winner = 'enemy';
    else winner = share.player >= share.enemy ? 'player' : 'enemy';
    const O = data.rules.outcomes;
    let outcome;
    if (winner === 'player') outcome = share.player >= O.full && !enemyAlive ? 'full' : share.player >= O.victory ? 'victory' : 'pyrrhic';
    else outcome = playerAlive ? 'defeat' : 'total';

    return {
      winner, outcome, turns: turn, share, startHp, left, doctrines, mix,
      units: units.map((u) => ({ ...u })),
      byId, log, frames, ...(RT ? { retreatTurn } : {}),
    };
  }

  // Run many battles with different seeds: the honest answer to "how good is this army?"
  function winRate(data, setup, n) {
    const tally = { player: 0, enemy: 0, outcomes: {}, avgTurns: 0, avgShare: 0 };
    for (let i = 0; i < n; i++) {
      const r = simulate(data, { ...setup, seed: (setup.seed || 1) * 7919 + i * 104729 });
      tally[r.winner] += 1;
      tally.outcomes[r.outcome] = (tally.outcomes[r.outcome] || 0) + 1;
      tally.avgTurns += r.turns / n;
      tally.avgShare += r.share.player / n;
    }
    return tally;
  }

  const api = { meetsRequires, formationCount, simulate, winRate, buildCompany, collectAbilities, hitParts, surroundMod, enemiesNext, hexDistance, neighbors, toCube, placeFormation, formationIntact, auraMods, armyMix, rivals, beatsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HellcoBattle = api;
})(typeof window !== 'undefined' ? window : globalThis);
