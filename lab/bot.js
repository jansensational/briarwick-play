// Balance simulator: evaluated INSIDE the game's own scope (see run.js), so it plays the real rules.
// Everything here calls the engine's own functions (startCombat, attack, doTarget, enemyAct, victory...).
(() => {
  const S = window.SIM = {};
  try { AU.sfx = () => {}; AU.play = () => {}; D.meta.reportWebhook = ''; } catch (e) { /* audio is not needed; never send simulated play stats */ }      // thousands of battles would pile up sound nodes
  S.snapshot = () => { S.base = JSON.stringify(G); };
  const price = id => (D.items[id] || {}).price || 0;
  // ---- build a hero ----
  S.avoid = {}; S.avoidDay = {};
  S.reset = (cfg = {}) => { S.avoid = {}; S.avoidDay = {}; S.cog = false; S._surv = null;
    G = JSON.parse(S.base); menus.length = 0; dialogs.length = 0; C = null; R.scene = 'world'; R.pointQ = [];
    for (const [sk, l] of Object.entries(cfg.skills || {})) if (sk !== 'swordplay' && sk !== 'magery') G.skills[sk] = xpForSkill(l, sk);
    { const L = cfg.level || Math.max(1, (cfg.skills || {}).swordplay || 0, (cfg.skills || {}).magery || 0), H = D.hero; G.reached = {}; H.regionOrder.slice(0, Math.max(1, Math.ceil(L / H.perRegion), cfg.regions || 1)).forEach(r => G.reached[r] = true); G.hxp = heroXpFor(L); G.tree = Object.assign({}, cfg.tree || {}); G.treeV = (G.treeV || 0) + 1; if (cfg.trees) { const g0 = G.gold; G.gold = 1e9; S.build({ trees: cfg.trees, gold: 1e9 }); G.gold = g0; } }
    G.pts = JSON.parse(JSON.stringify(cfg.pts || {}));
    if (cfg.equip) G.equip.player = Object.assign({ pouch: 'gran_pouch' }, cfg.equip);
    G.inv = Object.assign({}, cfg.inv || { potion: 3 }); G.spells = (cfg.spells || []).slice(); window.__noLootPrompt = true; window.__simFast = true; G.bagV = 1; G.hinv = {}; G.bags = { player: ['explorers_pack', 'explorers_pack', 'explorers_pack'] }; G.lay = {}; G.home = G.home || {}; G.home.furn = G.home.furn || {}; G.home.furn.chest = 60;      /* the bot does not manage bag space, so it carries the three largest packs */ { G.pouch = G.pouch || {}; for (const id of Object.keys(G.inv)) if (item(id).type === 'reagent') { G.pouch[id] = (G.pouch[id] || 0) + G.inv[id]; delete G.inv[id]; } }      /* v0.29.6: spells use only the pouch; the bot does not answer the left-behind prompt */ G.gold = cfg.gold == null ? 60 : cfg.gold; G.dread = cfg.dread || 0;
    G.helpers = {}; for (const h of cfg.helpers || []) { G.helpers[h.id] = { role: 'party', xp: h.xp || 0 }; if (h.equip) G.equip[h.id] = Object.assign({}, h.equip); }
    G.research = Object.assign({}, cfg.research || {}); G.talents = (cfg.talents || []).slice(); if (cfg.perks) G.perks = JSON.parse(JSON.stringify(cfg.perks));
    if (S.startBeds) { G.home = G.home || { furn: {}, up: {} }; G.home.furn = G.home.furn || {}; G.home.furn.bed = S.startBeds; }
    TEACH = '*'; autoCompanionPoints(); for (const id of Object.keys(G.helpers)) { helperAutoAll(id); G.helpers[id].askDay = G.day; } G.hp = maxHp(); const mp = cfg.map || 'whisperwood'; if (R.mapId !== mp) loadMap(mp, 19, 13); else { G.map = mp; G.x = 19; G.y = 13; } R.enemies.length = 0; if (typeof toasts !== 'undefined' && toasts.length > 20) toasts.length = 0;
    return S.hero();
  };
  S.hero = () => ({ lvl: playerLvl(), hp: G.hp, maxHp: maxHp(), atk: playerAtk(), def: playerDef(), spellMult: +spellMult().toFixed(2), skills: Object.fromEntries(Object.keys(D.skills).map(k => [k, skillLvl(k)]).filter(x => x[1])), gold: G.gold, day: G.day, dread: +dread().toFixed(3) });
  // ---- spend skill points the way the policy says ----
  // ---- talent points: fill the first tree, then the second (v0.29). pol.trees = [first, second]; pol.splitAt = points in the first tree before the second opens
  S.build = (pol = {}) => {
    TEACH = '*';      // the bot is taken to have visited every ruler for their lessons (the lesson itself is played in fullplay.js)
    const trees = pol.trees || (pol.call === 'mage' || pol.magic === 'always' ? ['destruction', 'healing'] : pol.magic ? ['striker', 'healing'] : ['striker', 'guardian']), splitAt = pol.splitAt == null ? 12 : pol.splitAt; let guard = 0;
    while (talentFree() > 0 && guard++ < 60) {
      const pickIn = tk => D.trees[tk].nodes.filter(n => !nodeBlocked(n) && (pol.gold != null || openCost(n) <= G.gold - 100)).sort((a, b) => (b.r - a.r) || ((b.act || b.spell ? 1 : 0) - (a.act || a.spell ? 1 : 0)) || a.c - b.c)[0];
      let n = null; const a = pickIn(trees[0]), b = trees[1] ? pickIn(trees[1]) : null;
      if (a && (treePts(trees[0]) < splitAt || !b)) n = a; else if (b && (treePts(trees[1]) < treePts(trees[0]) - splitAt + 4 || !a)) n = b; else n = a || b;
      if (!n) break; const c = pol.gold != null ? 0 : openCost(n); G.gold -= c; G.tree[n.id] = tRank(n.id) + 1; treeChanged();
    }
  };
  S.spend = (pol = {}) => {
    S.build(pol);
    for (const id of Object.keys(G.helpers || {})) if (D.helpers[id]) { hSync(id); helperAutoAll(id); G.helpers[id].askDay = G.day; }      // companions past level 10: the bot lets them choose for themselves
    const order = { swordplay: pol.combatPts || ['atk', 'hp', 'def'], magery: pol.mageryPts || ['power'], herbalism: ['yield'], bartering: ['sell'], sailing: ['dmg'] };
    for (const sk of Object.keys(SP().options || {})) { let i = spentPts(sk); while (unspent(sk) > 0) { const o = order[sk] || [ptOpts(sk)[0].id]; const id = o[i % o.length]; pts(sk)[id] = (pts(sk)[id] || 0) + 1; i++; } }
    for (const sk of Object.keys(D.perks || {})) for (const m of perkAvail(sk)) { const pick = (pol.perks || {})[sk + m.level] || 0; G.perks[sk] = G.perks[sk] || {}; G.perks[sk][m.level] = (m.options[pick] || m.options[0]).id; }
    R.pointQ = [];
  };
  // ---- one battle, played to the end ----
  const foes = () => alive('enemy').filter(e => !shielded(e));
  const meleeDmg = (u, t) => { const a = (u.isPlayer ? playerAtk() : u.atk) + 1, d = uDef(t); let v = S.opt.dmg !== 'old' ? a * a / (a + d) : a - d; if ((S.opt.ethereal || []).includes(t.enemyId)) v *= 0.5; return Math.max(1, v); };
  const spellDmg = (p, t) => { const ig = (D.magic || {}).armorIgnore == null ? 0.5 : D.magic.armorIgnore, d = uDef(t) * (1 - ig); return Math.max(1, S.opt.dmg !== 'old' ? p * p / (p + d) : p - d + 1); };
  function stepTo(u, t, rng) {          // walk so that t is within rng and in sight; returns true when it is
    if (man(u, t) <= rng && los(u, t)) return true;
    const reach = bfs(u, movesLeft(u)); let best = null, bs = 1e9;
    for (const [k, st] of reach) { const [x, y] = k.split(',').map(Number), d = man({ x, y }, t), ok = d <= rng && losXY(x, y, t.x, t.y), s = (ok ? 0 : 100 + d * 10) + st * 0.01; if (s < bs) { bs = s; best = [x, y, ok]; } }
    if (best && (best[0] !== u.x || best[1] !== u.y)) { u.x = best[0]; u.y = best[1]; u.moved = true; }
    return !!(best && best[2]);
  }
  const canReach = (u, t, rng) => { if (man(u, t) <= rng && los(u, t)) return true; for (const [k] of bfs(u, movesLeft(u))) { const [x, y] = k.split(',').map(Number); if (man({ x, y }, t) <= rng && losXY(x, y, t.x, t.y)) return true; } return false; };
  function cast(u, id, t, st) { const sp = D.spells[id]; C.sel = u; C.action = { type: 'spell', id, sp, rng: 99 }; C.targets = [t]; const before = JSON.stringify(G.inv) + JSON.stringify(G.pouch || {}); doTarget(t); st.casts++; st.castBy[id] = (st.castBy[id] || 0) + 1; st.reagentGold += Object.entries(sp.reagents || {}).reduce((a, [r, n]) => a + price(r) * n, 0); }
  function useItem(u, id, t, st) { C.sel = u; C.action = { type: 'item', id, sp: combatUse(item(id)) }; C.targets = [t]; doTarget(t); st.items[id] = (st.items[id] || 0) + 1; }
  function spellValue(id, u) {          // best target and total damage estimate for a damage spell
    const sp = D.spells[id], p = spellPower(sp); let best = null, bv = 0;
    for (const t of foes()) { if (!los(u, t)) continue; let v = 0; for (const e of foes()) if (e === t || (sp.area && man(e, t) <= sp.area && los(t, e))) v += Math.min(e.hp, spellDmg(p, e)); if (v > bv) { bv = v; best = t; } }
    return { t: best, v: bv };
  }
  function playerTurn(u, pol, st) {
    const en = foes(); if (!en.length) { C.sel = u; waitUnit(); return; }
    const knows = id => G.spells.includes(id) && hasReagents(D.spells[id]);
    // 1. stay alive
    if (u.hp / u.maxHp < (pol.healAt == null ? 0.4 : pol.healAt)) {
      const pot = ['great_potion', 'potion', 'rum'].find(id => count(id) > 0);
      if (pol.magic && knows('mend') && spellPower(D.spells.mend) >= (pot ? combatUse(item(pot)).power * potionMult() : 0) * 0.8) return cast(u, 'mend', u, st);
      if (pol.potions !== false && pot) return useItem(u, pot, u, st);
      if (pol.magic && knows('mend')) return cast(u, 'mend', u, st);
    }
    const warded = en.find(e => (D.enemies[e.enemyId] || {}).ward && !(e.wardOpen > 1));
    if (pol.magic && warded) { const id = G.spells.filter(x => D.spells[x] && D.spells[x].kind === 'damage' && hasReagents(D.spells[x]) && los(u, warded)).sort((a, b) => Object.keys(D.spells[a].reagents).length - Object.keys(D.spells[b].reagents).length)[0]; if (id) return cast(u, id, warded, st); }
    if (pol.magic) {
      const hurt = alive('party').filter(a => a !== u && a.hp / a.maxHp < 0.35 && los(u, a))[0]; if (hurt && knows('mend')) return cast(u, 'mend', hurt, st);
      const rng = atkRange(u), reachable = en.filter(t => canReach(u, t, rng)), mBest = reachable.sort((a, b) => a.hp - b.hp)[0], mV = mBest ? Math.min(mBest.hp, meleeDmg(u, mBest) * (isBow(u) && man(u, mBest) > rng ? 0.5 : 1)) : 0;
      let bs = null, bv = 0, bt = null;
      for (const id of G.spells) { const sp = D.spells[id]; if (!sp || sp.kind !== 'damage' || !hasReagents(sp)) continue; const { t, v } = spellValue(id, u); const cost = Object.entries(sp.reagents).reduce((a, [r, n]) => a + price(r) * n, 0); const adj = v - (pol.magic === 'thrifty' ? cost * 0.05 : 0); if (t && adj > bv) { bv = adj; bs = id; bt = t; } }
      // opening buffs / debuffs on hard fights
      if (pol.magic !== 'thrifty' && st.hard && !u.buffs.some(b => b.stat === 'def' && b.amt > 0) && knows('stoneskin') && en.some(e => man(e, u) <= e.move + 2)) return cast(u, 'stoneskin', u, st);
      if (bs && (pol.magic === 'always' || bv >= mV * (pol.magic === 'thrifty' ? 1.6 : 1.15) || !mBest)) return cast(u, bs, bt, st);
    }
    // 2. weapon, with the talent moves a player would use
    { const mv = heroActs().filter(n => !actWhy(u, n)), kind = k => mv.find(n => n.act.kind === k), adj = en.filter(e => man(u, e) <= 1);
      const sw = kind('selfheal'); if (sw && u.hp / u.maxHp < 0.5) { C.sel = u; st.abil++; if (instantMove(u, sw)) return; }
      const wh = kind('whirl'); if (wh && adj.length >= 2) { C.sel = u; st.abil++; if (instantMove(u, wh)) return; }
      const vo = kind('volley'); if (vo && en.filter(e => los(u, e)).length >= 2) { C.sel = u; st.abil++; if (instantMove(u, vo)) return; }
      const shot = mv.filter(n => n.act.kind === 'shot').sort((a, b) => b.act.mult - a.act.mult)[0]; if (shot) { const t = en.filter(e => los(u, e)).sort((a, b) => a.hp - b.hp)[0]; if (t) { C.sel = u; st.abil++; performMove(u, t, shot); return; } }
      const st1 = kind('cleave') || kind('strike'); if (st1 && adj.length) { C.sel = u; st.abil++; performMove(u, adj.slice().sort((a, b) => a.hp - b.hp)[0], st1); return; }
      const lu = kind('lunge'); if (lu && !adj.length) { const t = en.filter(e => lungeSpot(u, e, lu.act.reach || 2)).sort((a, b) => a.hp - b.hp)[0]; if (t) { C.sel = u; st.abil++; performMove(u, t, lu); return; } } }
    const rng = atkRange(u), bow = isBow(u);
    const order = en.slice().sort((a, b) => (canReach(u, b, rng) - canReach(u, a, rng)) || a.hp - b.hp || man(u, a) - man(u, b)), t = order[0];
    const ok = stepTo(u, t, rng); C.sel = u;
    if (ok || (bow && los(u, t))) { attack(u, t); st.swings++; return; }
    waitUnit();
  }
  function helperTurn(u, pol, st) {
    const en = foes(); C.sel = u; if (!en.length) { waitUnit(); return; }
    { const sps = unitSpells(u).filter(x => !(((u.cds || {}).sp || 0) > 0)), castH = (id, t) => { C.sel = u; C.action = { type: 'spell', id, sp: D.spells[id], rng: 99 }; C.targets = [t]; doTarget(t); st.abil++; };      // v0.29: companions use their tree spells and moves
      const hurt = alive('party').filter(q => q.hp / q.maxHp < 0.6 && los(u, q)).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0], heal = sps.filter(x => D.spells[x].kind === 'heal').sort((a, b) => D.spells[b].power - D.spells[a].power)[0];
      if (heal && hurt) return castH(heal, hurt);
      const dmg = sps.filter(x => D.spells[x].kind === 'damage').sort((a, b) => D.spells[b].power * (1 + (D.spells[b].area || 0)) - D.spells[a].power * (1 + (D.spells[a].area || 0)))[0], seen = en.filter(e => los(u, e)).sort((a, b) => a.hp - b.hp)[0];
      if (dmg && seen) return castH(dmg, seen);
      const mv = unitActs(u).filter(n => !actWhy(u, n)), adj = en.filter(e => man(u, e) <= 1).sort((a, b) => a.hp - b.hp);
      const wh = mv.find(n => n.act.kind === 'whirl'); if (wh && adj.length >= 2) { C.sel = u; st.abil++; if (instantMove(u, wh)) return; }
      const shot = mv.filter(n => n.act.kind === 'shot').sort((a, b) => b.act.mult - a.act.mult)[0]; if (shot && seen) { C.sel = u; st.abil++; performMove(u, seen, shot); return; }
      const hitM = mv.find(n => n.act.kind === 'cleave' || n.act.kind === 'strike'); if (hitM && adj.length) { C.sel = u; st.abil++; performMove(u, adj[0], hitM); return; } }
    const ab = u.ability, ready = ab && !(u.cd > 0);
    if (ready && ab.kind === 'heal') { const a = alive('party').filter(p => p.hp / p.maxHp < 0.6).sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp)[0];
      if (a && (a === u || stepTo(u, a, ab.range))) { C.sel = u; C.action = { type: 'ability', sp: ab }; C.targets = [a]; doTarget(a); st.abil++; return; } }
    if (ready && ab.kind === 'damage') { const r = ab.spell ? 99 : ab.range, t = en.filter(e => canReach(u, e, r)).sort((a, b) => a.hp - b.hp)[0];
      if (t && stepTo(u, t, r)) { C.sel = u; C.action = { type: 'ability', sp: ab }; C.targets = [t]; doTarget(t); st.abil++; return; } }
    const t = en.slice().sort((a, b) => (canReach(u, b, 1) - canReach(u, a, 1)) || a.hp - b.hp || man(u, a) - man(u, b))[0];
    if (stepTo(u, t, atkRange(u))) { C.sel = u; attack(u, t); return; }
    C.sel = u; waitUnit();
  }
  S.turn = (u, pol, st) => (u.isPlayer ? playerTurn : helperTurn)(u, pol, st);      // one unit's turn, for the battle lab's watched fights (lab/lab.js)
  S.fight = (enemyId, pol = {}, opts = {}) => {
    const def = D.enemies[enemyId], th = threat(def, opts.caveMult || 1);
    const st = { enemy: enemyId, threat: th.label, ratio: +th.r.toFixed(2), hp0: G.hp, casts: 0, castBy: {}, reagentGold: 0, items: {}, swings: 0, abil: 0, hard: th.r <= 1.6 };
    const gold0 = G.gold, inv0 = Object.assign({}, G.inv), sk0 = Object.assign({}, G.skills);
    if (opts.caveMult) R.map.caveMult = opts.caveMult; else if (R.map) delete R.map.caveMult;
    startCombat({ id: enemyId, def, idx: 9999 }, opts.sea ? { sea: true } : {}); const me = C.units.find(u => u.isPlayer); me.hp = Math.min(me.maxHp, G.hp);
    st.n = alive('enemy').length; st.foes = alive('enemy').map(e => e.enemyId); st.party = alive('party').length; let minHp = me.hp, guard = 0;
    while (C.phase !== 'won' && C.phase !== 'lost' && C.round <= 40 && guard++ < 4000) {
      if (C.phase === 'party') { const u = alive('party').find(p => !p.done); if (!u) { enemyPhase(); continue; } const r0 = C.round, d0 = u.done; (u.isPlayer ? playerTurn : helperTurn)(u, pol, st); if (C && C.phase === 'party' && !u.done && !u.dead) { C.sel = u; waitUnit(); } }
      else if (C.phase === 'enemy') { const e = C.queue.shift(); if (e) { enemyAct(e); checkEnd(); } else endRound(); }
      minHp = Math.min(minHp, me.hp);
    }
    if (opts.sea) { try { st.hull = ship().hull + '/' + ship().max; st.sunk = !!C.sunk; } catch (e) { st.hull = '?'; } }
    st.won = C.phase === 'won'; st.rounds = C.round; st.hpEnd = Math.max(0, me.hp); st.minHp = Math.max(0, minHp); st.maxHp = me.maxHp; st.hpLost = st.hp0 - st.hpEnd;
    st.fallen = C.units.filter(u => u.side === 'party' && !u.isPlayer && u.dead).length;
    if (st.won) { st.xp = C.result.xp; st.gold = G.gold - gold0; st.loot = C.result.loot; G.hp = Math.max(1, me.hp); st.levelUp = !!C.result.levelUp; if (st.levelUp) { { const lh = S.opt.levelHeal != null ? S.opt.levelHeal : (D.combat || {}).levelHeal; G.hp = lh == null ? maxHp() : Math.min(maxHp(), Math.round(G.hp + maxHp() * lh)); } addDread(DL().perLevel || 0); } }      // endCombat: a level-up refills your health
    st.lootGold = Object.entries(st.loot || {}).reduce((a, [id, n]) => a + ((D.items[id] || {}).sell || 0) * n, 0);
    st.skillXp = Object.fromEntries(Object.keys(G.skills).map(k => [k, (G.skills[k] || 0) - (sk0[k] || 0)]).filter(x => x[1]));
    C = null; R.scene = 'world'; menus.length = 0; dialogs.length = 0; R.pointQ = []; delete st.hard;
    return st;
  };
  // ================= a whole day of play (the engine's own rules for loot, XP, shops, gardens, quests) =================
  const TOWN_SHOPS = ['apothecary', 'outfitter', 'alchemist'];      // Briarwick's shops (Isla's Curiosities, id 'trader', is in Saltmere)
  S.here = null;      // t106: the shops of the far town the hero is in (null = at home in Briarwick); selling, potions, gear and quest goods use these while abroad
  const stored = id => ((G.store || {})[id] || 0) + ((G.yard || {})[id] || 0),      // your chests and the storehouse (v0.37.1)
    have = id => count(id) + stored(id) + pouchCount(id);
  const takeAny = id => { if ((G.store || {})[id] > 0) { G.store[id]--; if (!G.store[id]) delete G.store[id]; return true; } if ((G.yard || {})[id] > 0) { yardTake(id, 1); return true; } return take(id, 1); };
  function spellReagents() { const s = new Set(); for (const id of G.spells) { const sp = D.spells[id]; if (sp && ['damage', 'heal', 'buff', 'debuff'].includes(sp.kind)) Object.keys(sp.reagents || {}).forEach(r => s.add(r)); } return [...s]; }
  function fillPouch() { G.pouch = G.pouch || {}; for (const r of spellReagents()) { const keep = reserved(r); let n = count(r) + stored(r) - keep; while (n-- > 0 && takeAny(r)) G.pouch[r] = (G.pouch[r] || 0) + 1; } }      // the pouch has no limit: a caster keeps spell reagents there
  const shopSells = sid => { const sh = D.shops[sid]; return [...new Set((sh.sells || []).concat(prosperIds(sid), (G.shopUnlocks || {})[sid] || [], sh.sellsDiscoveredSeeds ? Object.keys(G.discovered).map(r => item(r).seed).filter(x => x && D.items[x]) : []))]; };
  function buy(id, log, cat, sids = TOWN_SHOPS.concat(['homecenter'])) { for (const sid of sids) { if (!shopSells(sid).includes(id) || stockLeft(sid, id) <= 0) continue; const p = buyPrice(id, sid); if (G.gold < p) return false; G.gold -= p; addProsper(sid, p); useStock(sid, id, 1); if (item(id).type !== 'furniture' && item(id).type !== 'upgrade') add(id, 1, true); log.out[cat] = (log.out[cat] || 0) + p; return true; } return false; }
  function sellAll(id, n, log) { let got = 0; for (let i = 0; i < n; i++) { let best = null, bp = 0; for (const sid of (S.here || TOWN_SHOPS)) if (vendorBuys(sid, id)) { const p = sellPrice(id, sid); if (p > bp) { bp = p; best = sid; } } if (!best || !takeAny(id)) break; G.gold += bp; got += bp; if (!isTradeGood(id)) (S.soldAll = S.soldAll || {})[id] = (S.soldAll[id] || 0) + 1; addProsper(best, bp); markSold(best, id, 1); }
    if (got) { addSkillXp('bartering', 1); log.inc.sell = (log.inc.sell || 0) + got; (log.sold = log.sold || {})[id] = got; } }
  // ---- trading: carry Mainland goods to Saltmere (ferry, or your own cog), bring Saltmere goods back
  const homeBest = id => { let b = 0; for (const sid of TOWN_SHOPS) if (vendorBuys(sid, id)) b = Math.max(b, sellPrice(id, sid)); return b; };
  const exportGain = id => { const it = item(id); if (!['material', 'metal', 'gem', 'reagent'].includes(it.type) || !vendorBuys('trader', id)) return 0; const g = sellPrice(id, 'trader') - homeBest(id); return g >= Math.max(2, homeBest(id) * 0.15) ? g : 0; };
  function tradeTrip(log, pol) {      // returns true when the day was spent on a trip
    const cog = !!S.cog, fare = cog ? 0 : 80, used = {}, cap = t => pocketCap(t) + (cog ? 25 : 0); let gain = 0; const load = [];
    for (const id of [...new Set(Object.keys(G.inv).concat(Object.keys(G.store || {})).concat(Object.keys(G.yard || {})))]) { const g = exportGain(id); if (!g) continue; const t = item(id).type, n = Math.min(count(id) + stored(id) - reserved(id), cap(t) - (used[t] || 0)); if (n <= 0) continue; used[t] = (used[t] || 0) + n; load.push([id, n]); gain += g * n; }
    if (gain < fare + (pol.tripMin || 150)) return false;
    G.gold -= fare; if (fare) log.out.ferry = (log.out.ferry || 0) + fare; let got = 0;
    for (const [id, n] of load) for (let i = 0; i < n; i++) { if (!takeAny(id)) break; const p = sellPrice(id, 'trader'); G.gold += p; got += p; addProsper('trader', p); markSold('trader', id, 1); }
    addSkillXp('bartering', load.length); addSkillXp('sailing', cog ? 6 : 0); log.inc.trade = (log.inc.trade || 0) + got; let spent = 0, back = 0;
    for (const [id, bp0] of Object.entries((D.market.vendors.trader || {}).sells || {})) { let room = cap(item(id).type); while (room-- > 0 && stockLeft('trader', id) > 0) { const bp = buyPrice(id, 'trader'); if (homeBest(id) < bp * 1.1 || G.gold < bp + 50) break; G.gold -= bp; spent += bp; useStock('trader', id, 1); addProsper('trader', bp); add(id, 1, true); back++; } }
    if (spent) log.out.cargo = (log.out.cargo || 0) + spent; G.visited.saltmere = true; noteReached('saltmere'); log.events.push(`trade trip to Saltmere${cog ? ' by cog' : ' by ferry'}: sold ${got}g, bought ${back} to bring home`); return true;
  }
  // ---- quests (v0.28.3): every quest a player based in Briarwick can reach on foot or by ferry, through the game's own availability rules
  const REACH = S.reach = new Set(['aldwin', 'aldwin_care', 'bram', 'marta', 'tobin', 'mirelle', 'hermit_highmoor', 'hermit_southwatch', 'hermit_saltmere', 'isla', 'orrin', 'south_guard', 'hilda', 'vesper', 'fen', 'gannet_trader']);
  const SKIPQ = id => /^(cward_|orrin_hull|fav_|shipyard|gideon_bunk|trade_3|trade_5|trade_6|home_)/.test(id);      // cave wards end mining; requests, port greenhouses and routes are not modelled
  const QL = () => D.quests.filter(q => REACH.has(q.giver) && !SKIPQ(q.id));
  const MAIN = ['q1', 'q2', 'q3', 'q4', 'q5', 'rward_mainland_2', 'rward_saltmere_2'];
  const CARRY = { carry_harl: 'alchemist', carry_mags: 'highmoor_smith', carry_fen: 'apothecary', carry_mirelle: 'fen', carry_vesper: 'gannet_goods' };
  function quests(log, pol = {}) {
    if (G.surv && S._surv !== G.surv.id) { S._surv = G.surv.id; log.events.push('ARRIVES: ' + G.surv.id); }
    let mainActive = D.quests.some(q => G.quests[q.id] === 'active' && !q.side);
    for (const q of QL()) { if (G.quests[q.id] || !questAvailable(q, q.giver) || (!q.side && mainActive)) continue; if (pol.wards === false && /ward_/.test(q.id)) continue;
      G.quests[q.id] = 'active'; G.qprog[q.id] = {}; if (!q.side) mainActive = true; log.events.push('took: ' + q.name); }
    for (const q of QL()) if (G.quests[q.id] === 'active' && !CARRY[q.id]) for (const o of q.objectives) if (o.type === 'collect') { let guard = 0; while (count(o.item) + stored(o.item) < o.qty && guard++ < 12 && G.gold >= 80 && buy(o.item, log, 'questGoods', S.here || TOWN_SHOPS)); }      // a player buys what a quest asks for when a Briarwick shop sells it
    for (const [id, sid] of Object.entries(CARRY)) { const q = D.quests.find(x => x.id === id); if (!q || G.quests[id] !== 'active') continue; const o = q.objectives[0];
      while (count(o.item) < o.qty && G.gold >= buyPrice(o.item, sid) + 60 && buy(o.item, log, 'carry', [sid])); }
    for (const q of QL()) if (G.quests[q.id] === 'active') for (const o of q.objectives) if (o.type === 'collect') { const mv = Math.min(stored(o.item), Math.max(0, o.qty - count(o.item))); if (mv > 0) { const a = Math.min(mv, (G.store || {})[o.item] || 0); if (a) { G.store[o.item] -= a; if (!G.store[o.item]) delete G.store[o.item]; } if (mv - a) yardTake(o.item, mv - a); G.inv[o.item] = count(o.item) + mv; } }      // a player fetches quest goods from the storehouse before handing them in
    for (const q of QL()) { if (G.quests[q.id] !== 'active' || !questDone(q)) continue; const g0 = G.gold;
      q.objectives.forEach(o => { if (o.type === 'collect') take(o.item, o.qty); if (o.type === 'store') takeAnywhere(o.item, o.qty); });
      G.quests[q.id] = 'done'; grantReward(q.reward); noteKingdoms(); log.inc.quest = (log.inc.quest || 0) + (G.gold - g0); log.events.push('quest done: ' + q.name);
      if ((q.reward || {}).regionWard) log.events.push('GREAT WARD: ' + q.reward.regionWard); if ((q.reward || {}).wardPlace) log.events.push('TOWN WARD: ' + q.reward.wardPlace.map + ' ' + q.reward.wardPlace.enemy);
      if (q.survivor) { const n0 = (G.survDone || []).length; survivorStepDone(q); if ((G.survDone || []).length > n0) log.events.push('HEALED: ' + q.survivor); } }
  }
  const reserved = id => { let n = 0; for (const [rid, rg] of Object.entries(D.regions || {})) if (!(G.regionWarded || {})[rid]) n += (rg.offering || {})[id] || 0;      // v0.39: keep each great ward's offering (wolf fangs, badges...) out of cargo runs; once its monsters are warded out they cannot be found again
  for (const q of QL()) { if (G.quests[q.id] === 'done' || (!G.quests[q.id] && !MAIN.includes(q.id) && !questAvailable(q, q.giver))) continue; for (const o of q.objectives) if (o.type === 'collect' && o.item === id) n += o.qty; } return n; };      // every quest in hand that wants it, added up
  S.reserved = id => reserved(id);
  const wantsSaltmere = () => D.quests.some(q => G.quests[q.id] === 'active' && REACH.has(q.giver) && q.objectives.some((o, i) => objProgress(q, i) < objGoal(o, q) && ((o.type === 'defeat' && ['crab', 'wisp'].includes(o.enemy)) || (o.type === 'collect' && ['crab_shell', 'wisp_essence', 'seapearl'].includes(o.item)))));
  function garden(log, pol) {
    const herb = skillLvl('herbalism'), keys = plotKeys();
    for (const k of keys) { const q = G.planters[k]; if (!q || q.growth < q.days) continue; const rid = item(q.seed).grows, n = harvestYield(q.seed, herb) + gearVal('player', 'yield') + (Math.random() < ptVal('herbalism', 'yield') ? 1 : 0); add(rid, n, true); (log.harvest = log.harvest || {})[rid] = (log.harvest[rid] || 0) + n;
      if (Math.random() < D.greenhouse.seedReturnBase + D.greenhouse.seedReturnPerLevel * herb + perk('seedReturn')) add(q.seed, 1); G.planters[k] = null; addSkillXp('herbalism', 1); }
    if (pol.garden === false) return;
    const want = pol.seeds || ['seed_emberroot', 'seed_glowcap', 'seed_moonpetal', 'seed_ironbark'];
    const BL = (D.greenhouse.brine || {}).levels || [], nb = BL[G.brine || 0];      /* v0.39.3: sea seeds grow only in brine troughs */
    if (nb && G.gh >= 0 && want.some(x => item(x).sea) && G.gold > nb.price * 3) { G.gold -= nb.price; G.brine = (G.brine || 0) + 1; }
    for (const k of plotKeys()) { if (G.planters[k]) continue; let sd = want.slice().sort((a, b) => have(item(a).grows) - have(item(b).grows)).find(x => bedFits(k, x) && (count(x) > 0 || (G.discovered[item(x).grows] && G.gold > 40 && buy(x, log, 'seeds', ['apothecary']))));
      if (!sd) continue; take(sd, 1); G.planters[k] = { seed: sd, growth: 0, days: item(sd).days || 2, by: 'player' }; }
  }
  const SLOT_W = { atk: 10, def: 9, hp: 1.2, move: 6 };
  // t106, pol.handDown: a replaced piece goes to the companion it helps most (the user's rule: companions wear hand-me-downs, never far behind the hero). Archers keep their bows.
  function handDownTo(old, slot, pol) { let best = null, bv = 0; for (const id of Object.keys(G.helpers)) { if (G.helpers[id].guest || !D.helpers[id]) continue; if ((slot === 'main' || slot === 'off') && ['seren', 'marisol'].includes(id)) continue;
      const cur = ((G.equip[id] || {})[slot]), gain = gearScore(old, pol) - (cur ? gearScore(cur, pol) : 0); if (gain > bv) { bv = gain; best = id; } } return best; }
  function gearScore(id, pol) { const it = D.items[id], st = it.stats || {}; let v = 0; for (const k in st) v += (SLOT_W[k] || 0) * st[k]; if (pol.magic) { v += 60 * ((it.elementPower || {}).all || 0) + 40 * ((it.elementPower || {}).fire || 0) + 40 * (typeof it.reagentSave === 'number' ? it.reagentSave : 0); v -= 80 * (it.castPenalty || 0) * (pol.magic === 'always' ? 1.5 : 0.6); if (pol.magic === 'always' && it.wtype === 'staff') v += 25; } return v; }
  function shop(log, pol) {
    // sell what is not needed
    if (pol.magic) fillPouch(); const sr = pol.magic ? spellReagents() : [];
    for (const id of [...new Set(Object.keys(G.inv).concat(Object.keys(G.store || {})).concat(Object.keys(G.yard || {})))]) { const it = item(id), n = count(id) + stored(id); if (!it || it.type === 'build') continue; let keep = reserved(id);
      if (it.type === 'reagent' && sr.includes(id)) keep = 99; else if (it.type === 'consumable' || it.type === 'seed' || it.type === 'tool') keep = 99; else if (it.type === 'gear') keep = 0; else if (it.type === 'metal' && G.quests.bram_iron !== 'done') keep = Math.max(keep, id === 'copper_ore' ? 8 : id === 'iron_ore' ? 10 : 0);
      if (pol.trade && n > keep && exportGain(id) > 0) continue;      // a trader keeps what sells better across the water
      if (n > keep) sellAll(id, n - keep, log); }
    const steps = pol.buyOrder || ['potions', 'gear', 'bed', 'hire', 'gear2'];
    for (const stp of steps) {
      if (stp === 'potions') { while (count('potion') < (pol.potionTarget == null ? 4 : pol.potionTarget) && G.gold >= 30 + (pol.reserve || 0) && buy('potion', log, 'potions', S.here || ['apothecary'])); }
      if (stp === 'reagents' && pol.magic) { for (const r of ['emberroot', 'glowcap']) while (have(r) < (pol.buyReagents || 5) && G.gold >= 120 && buy(r, log, 'reagents', ['apothecary'])); fillPouch(); }
      if (stp === 'gear' || stp === 'gear2') { for (let guard = 0; guard < 6; guard++) { let best = null, bv = 0;
          for (const sid of (S.here || ['outfitter', 'apothecary'])) for (const id of shopSells(sid)) { const it = D.items[id]; if (!it || it.type !== 'gear' || !it.slot || it.slot === 'pouch' || stockLeft(sid, id) <= 0) continue; const slot = it.slot === 'trinket' ? 'trinket1' : it.slot, cur = eqOf('player')[slot]; if (it.wtype === 'bow' || (it.wtype === 'staff' && pol.magic !== 'always')) continue;
            const gain = gearScore(id, pol) - (cur ? gearScore(cur, pol) : 0), p = buyPrice(id, sid); if (gain <= 0 || p > G.gold - (pol.reserve || 20)) continue; const v = gain / p; if (v > bv) { bv = v; best = [id, slot, sid]; } }
          if (!best) break; const [id, slot] = best, old = eqOf('player')[slot]; if (!buy(id, log, 'gear', S.here ? [best[2]] : undefined)) break; take(id, 1); eqOf('player')[slot] = id; if (old) { const to = pol.handDown ? handDownTo(old, slot, pol) : null; if (to) { G.equip[to] = G.equip[to] || {}; const prev = G.equip[to][slot]; G.equip[to][slot] = old; if (prev) { add(prev, 1, true); sellAll(prev, 1, log); } log.events.push('handed ' + item(old).name + ' down to ' + D.helpers[to].name); } else { add(old, 1, true); sellAll(old, 1, log); } } log.events.push('bought ' + item(id).name); } }
      if ((stp === 'bed' || stp === 'hire') && S.here) continue;      // beds and hires are bought at home
      if (stp === 'bed' && pol.companions) { const want = Math.min(pol.companions, maxParty()); if (helperBeds() < want && G.gold >= 150 + (pol.reserve || 20) + (helperBeds() ? 100 : 0) && buy('helper_bed', log, 'home', ['homecenter'])) { home().furn.bed = (home().furn.bed || 0) + 1; log.events.push('bought a companion bed'); } }
      if (stp === 'hire' && pol.companions) { for (const id of pol.hireOrder || ['kael', 'pip', 'brenna']) { if (G.helpers[id] || hiredCount() >= helperBeds() || hiredCount() >= Math.min(pol.companions, maxParty())) continue; const h = D.helpers[id]; if (h.after && !G.helpers[h.after]) continue; const fee = h.questOnly ? 0 : h.cost;      /* v0.34: the first three join by quest, in order, for no fee (the quest itself is played in fullplay.js) */ if (G.gold >= fee + h.wage * 4 + (pol.reserve || 20)) { G.gold -= fee; G.helpers[id] = { role: 'party', xp: 0 }; G.flags['joined_' + id] = true; log.out.hire = (log.out.hire || 0) + fee; log.events.push('hired ' + h.name); autoCompanionPoints(); } } }
    }
  }
  function fieldHeal(pol, log, to = 0.75) {
    let guard = 0; while (G.hp < maxHp() * to && guard++ < 12) {
      if (pol.magic && G.spells.includes('mend') && hasReagents(D.spells.mend) && have('moonpetal') > 2) { payReagents(D.spells.mend); G.hp = Math.min(maxHp(), G.hp + spellPower(D.spells.mend)); addSkillXp('magery', 2); log.casts++; continue; }
      const pot = ['rum', 'potion', 'great_potion'].find(id => count(id) > (id === 'potion' ? (pol.keepPotions == null ? 1 : pol.keepPotions) : 0)); if (!pot) break; take(pot, 1); G.hp = Math.min(maxHp(), G.hp + Math.round(item(pot).heal * potionMult())); log.pots++; }
    return G.hp >= maxHp() * (pol.minHp || 0.5);
  }
  function forageAll(mapId, log, st) { (R.map.forage || []).forEach((f, i) => { if (!forageReady(mapId, i) || st.min < 15) return; st.min -= 15; const herb = skillLvl('herbalism'); let n = 1 + (herb >= 4 ? 1 : 0) + (Math.random() < 0.05 * herb ? 1 : 0) + perk('forage') + (Math.random() < gearVal('player', 'forage') ? 1 : 0); if (Math.random() < perk('forageDouble')) n *= 2; n *= D.greenhouse.forageMult || 1; G.forage[forageKey(mapId, i)] = G.day; add(f.item, n); addSkillXp('herbalism', 2); (log.forage = log.forage || {})[f.item] = (log.forage[f.item] || 0) + n; }); }
  function mineAll(log, st) { const cv = (D.caves || {})[R.map.caveId] || {}, lv = R.map.level + (cv.offset || 0); let ore = 0, gem = 0; for (const row of R.map.tiles) for (const ch of row) { if (ch === 'j') ore++; if (ch === '*') gem++; }
    const dig = kind => { const pool = Object.entries(D.items).filter(([, it]) => it.type === (kind === 'ore' ? 'metal' : 'gem') && (it.minDepth || 1) <= lv); if (!pool.length) return; const wts = pool.map(([, it]) => 1 / (1 + Math.max(0, (it.minDepth || 1) - 1) * 0.35) + Math.max(0, lv - (it.minDepth || 1)) * 0.05); let roll = Math.random() * wts.reduce((a, b) => a + b, 0), idx = 0; while (roll > wts[idx] && idx < wts.length - 1) { roll -= wts[idx]; idx++; } const n = 1 + (Math.random() < 0.3 ? 1 : 0) + (Math.random() < 0.05 * skillLvl('herbalism') ? 1 : 0); add(pool[idx][0], n, true); (log.mined = log.mined || {})[pool[idx][0]] = (log.mined[pool[idx][0]] || 0) + n; };
    for (let i = 0; i < ore && st.min >= 15; i++) { st.min -= 15; dig('ore'); } for (let i = 0; i < gem && st.min >= 15; i++) { st.min -= 15; dig('gem'); } }
  function zone(mapId, log, pol, st) {       // returns 'done' (everything here handled), 'skip' (too dangerous), 'tired', 'lost'
    loadMap(mapId, mapId.startsWith('cave:') ? 'E' : 19, 13); toasts.length = 0; const cave = !!R.map.cave;
    const walk = Math.round(2.5 * (R.map.tiles[0].length + R.map.tiles.length) * 0.68 * (R.enemies.length || !cave ? 1 : 0.4)); if (st.min < walk * 0.5) return 'tired'; st.min -= walk;      // the clock runs while you walk (4 game minutes a second); battles stop it
    if (!cave) forageAll(mapId, log, st);
    let skipped = 0; const list = R.enemies.slice().map(e => ({ e, k: Math.random() })).sort((a, b) => a.k - b.k);
    for (const { e } of list) { if (st.budget <= 0 || st.min <= 0) return 'tired';
      const th = threat(e.def, R.map.caveMult || 1); if (th.r < (pol.risk == null ? 0.42 : pol.risk) || ((S.avoid[e.id + '@' + mapId.split(':')[0]] || 0) > bestFightLvl() && G.day < (S.avoidDay[e.id + '@' + mapId.split(':')[0]] || 0))) { skipped++; (log.skipped = log.skipped || {})[e.id] = th.label; continue; }
      if (!fieldHeal(pol, log)) return 'tired';
      const f = SIM.fight(e.id, pol, { caveMult: R.map.caveMult }); st.budget--; log.fights++; log.rounds = (log.rounds || 0) + f.rounds; log.partyActs = (log.partyActs || 0) + f.rounds * f.party; log.foeActs = (log.foeActs || 0) + f.rounds * f.n; log.casts += f.casts; log.reagentGold += f.reagentGold; log.pots += Object.values(f.items).reduce((a, b) => a + b, 0); (log.vs = log.vs || {})[e.id] = (log.vs[e.id] || 0) + 1; log.fallen += f.fallen;
      if (!f.won) { S.avoid[e.id + '@' + mapId.split(':')[0]] = bestFightLvl() + 1; S.avoidDay[e.id + '@' + mapId.split(':')[0]] = G.day + 4;      // a player tries again after a level, or after a few days of preparing
        log.losses++; (log.lostTo = log.lostTo || []).push(e.id + ' (' + f.threat + ')'); G.gold = Math.floor(G.gold * 0.8); G.hp = maxHp(); return 'lost'; }
      log.wins++; log.xp += f.xp; log.inc.fight = (log.inc.fight || 0) + f.gold; if (f.minHp / f.maxHp < 0.25) log.close++; if (f.levelUp) log.levelUps++;
      (G.defeated[mapId] = G.defeated[mapId] || []).push(e.idx); R.enemies = R.enemies.filter(x => x !== e); toasts.length = 0; if (D.enemies[e.id].music === 'boss') log.events.push('BOSS DEFEATED: ' + D.enemies[e.id].name);
    }
    if (!skipped && !R.enemies.length && list.length) { if (cave) mineAll(log, st); else if ((R.map.enemies || []).length) { markCleared(mapId); (log.cleared = log.cleared || []).push(mapId); } }
    return skipped ? 'skip' : 'done';
  }
  S.playDay = (pol = {}) => {
    const log = { day: G.day, fights: 0, wins: 0, losses: 0, close: 0, pots: 0, casts: 0, reagentGold: 0, xp: 0, fallen: 0, levelUps: 0, inc: {}, out: {}, events: [] }, g0 = G.gold; toasts.length = 0;
    loadMap('briarwick', 12, 10); S.spend(pol); quests(log, pol); garden(log, pol); shop(log, pol);
    if (pol.trade === 'cog' && !S.cog && G.gold >= 1500) { G.gold -= 1400; S.cog = true; G.boat = true; G.fleet = [{ uid: 1, type: 'cog', name: 'Cog', hull: 80, upg: {}, hold: {} }]; G.flagship = 1; log.out.ship = 1400; log.events.push('bought a cog'); }
    const lesson = !pol.trade && pol.lessons !== false && G.quests.trade_1 === 'active' && G.gold >= 140 && G.day % 3 === 0;
    const story = !!pol.story && G.visited.saltmere && wantsSaltmere() && !regionWarded('saltmere');      // once warded, the shore has no regular monsters to hunt      // t106: pol.story puts open story fights on Saltmere before trading (a trader otherwise never finishes the island's wards)
    if (!story && (pol.trade || lesson) && tradeTrip(log, lesson ? Object.assign({}, pol, { tripMin: -9999 }) : pol)) { if (G.quests.q4 === 'active') add('seapearl', 4, true); }
    else if (G.visited.saltmere && wantsSaltmere() && (story || G.day % 2 === 1) && (S.cog || G.gold >= 130)) { if (!S.cog) { G.gold -= 80; log.out.ferry = (log.out.ferry || 0) + 80; }      // a day on Saltmere's shore for the island's wards
      const st = { budget: pol.fightsPerDay || 99, min: (pol.dayMinutes || 1020) - 120 }; const r = zone('saltmere_shore', log, pol, st); log.plan = 'Saltmere shore'; (log.zones = log.zones || []).push('saltmere_shore:' + r); log.end = r; log.minutesLeft = st.min; }
    else if (G.quests.q4 === 'active' && G.gold >= 100 && !G.visited.saltmere) { G.gold -= 80; log.out.ferry = 80; G.visited.saltmere = true; noteReached('saltmere'); add('seapearl', 4, true); addSkillXp('herbalism', 4); log.events.push('ferry trip to Saltmere (simplified: 4 seapearls foraged, no fights)'); }
    else { const st = { budget: pol.fightsPerDay || 99, min: pol.dayMinutes || 1020 }; const surface = ['whisperwood', 'kingsroad', 'mistfen', 'quarry', 'castle_ruins'], cave = [1, 2, 3, 4, 5].map(l => 'cave:hollow:' + l);
      const caveDay = G.day % 2 === 0 && G.day > 2; const legs = caveDay ? [cave, surface] : [surface, cave]; log.plan = caveDay ? 'cave first' : 'surface first';
      for (const leg of legs) { let stop = false; for (const z of leg) { const r = zone(z, log, pol, st); log.reached = z; (log.zones = log.zones || []).push(z + ':' + r); if (r === 'lost' || r === 'tired') { log.end = r; stop = true; break; } if (r === 'skip' && pol.gate !== false) { log.end = 'too dangerous beyond ' + z; break; } } if (stop) break; } log.minutesLeft = st.min; }
    loadMap('briarwick', 12, 10); toasts.length = 0; quests(log, pol); S.spend(pol); wageCheck(log);
    Object.assign(log, { hero: S.hero(), goldEnd: G.gold, netGold: G.gold - g0, helpers: Object.keys(G.helpers), beds: helperBeds(), spells: G.spells.length, gearValue: Object.values(eqOf('player')).reduce((a, id) => a + ((D.items[id] || {}).price || 0), 0), potions: count('potion'), kills: Object.values(G.kills).reduce((a, b) => a + b, 0), quests: D.quests.filter(q => G.quests[q.id] === 'done').map(q => q.id), warded: Object.keys(G.regionWarded || {}), dread: +dread().toFixed(2) });
    return log;
  };
  function wageCheck(log) { log.wages = Object.keys(G.helpers).reduce((a, id) => a + wageOf(id), 0); }
  Object.assign(S, { quests, shop, zone, garden, fieldHeal });
  // t172: how much home storage the run asks for. The pile is everything owned (bags and storehouse) except what a player carries
  // anyway (worn gear is not in the bags; potions and other consumables, the reagent pouch) and what storage does not limit (build
  // materials, bags, furniture, upgrades). It is laid out the game's way: the jar rack (reagents), the small chest, then Storage Chests.
  S.storeNeed = () => { const H = BG().home, pile = {}, byType = {};
    for (const src of [G.inv || {}, G.store || {}]) for (const [k, n] of Object.entries(src)) { const it = D.items[k]; if (!it || n <= 0 || storeExempt(k) || it.type === 'consumable') continue; pile[k] = (pile[k] || 0) + n; }
    for (const [k, n] of Object.entries(G.pouch || {})) if (pile[k]) pile[k] = Math.max(0, pile[k] - n);
    const ks = Object.keys(pile).filter(k => pile[k] > 0); for (const k of ks) { const t = D.items[k].type; byType[t] = (byType[t] || 0) + 1; }
    const lay = cons => { const used = cons.map(() => 0); let over = 0; for (const k of ks.slice().sort()) { let m = pile[k]; const ns = D.bags.nostack.includes(D.items[k].type); for (let ci = 0; ci < cons.length && m > 0; ci++) { const c = cons[ci]; if (c.only && c.only !== D.items[k].type) continue; while (m > 0 && used[ci] < c.slots) { m -= ns ? 1 : Math.min(m, c.per); used[ci]++; } } over += m; } return { used: used.reduce((x, y) => x + y, 0), over }; };
    const hoard = Object.assign({}, pile); for (const [k, n] of Object.entries(S.soldAll || {})) if (D.items[k] && !storeExempt(k) && D.items[k].type !== 'consumable') hoard[k] = (hoard[k] || 0) + n;      // a player who kept everything the bot sold (trade goods aside)
    let chests = 0; while (chests < 40 && lay([H.jars, H.chest].concat(Array(chests).fill(H.perChest))).over > 0) chests++;
    let bare = 0; while (bare < 40 && lay([H.chest].concat(Array(bare).fill(H.perChest))).over > 0) bare++;
    const hk = Object.keys(hoard).filter(k => hoard[k] > 0), layH = cons => { const used = cons.map(() => 0); let over = 0; for (const k of hk.slice().sort()) { let m = hoard[k]; const ns = D.bags.nostack.includes(D.items[k].type); for (let ci = 0; ci < cons.length && m > 0; ci++) { const c = cons[ci]; if (c.only && c.only !== D.items[k].type) continue; while (m > 0 && used[ci] < c.slots) { m -= ns ? 1 : Math.min(m, c.per); used[ci]++; } } over += m; } return over; };
    let hc = 0; while (hc < 200 && layH([H.jars, H.chest].concat(Array(hc).fill(H.perChest))) > 0) hc++;
    return { hoardKinds: hk.length, hoardItems: hk.reduce((x, k) => x + hoard[k], 0), hoardChests: hc, kinds: ks.length, items: ks.reduce((x, k) => x + pile[k], 0), byType, chestsWithJars: chests, chestsNoJars: bare, slots: lay([H.jars, H.chest].concat(Array(chests).fill(H.perChest))).used, gold: G.gold }; };

  // ================= t106: sailing and the far lands =================
  // A voyage runs the engine's own sea loop (updateSea: the clock, the ship's speed, monsters spawning and chasing) with the navigator's path
  // (seaPath, which respects the skill each sea zone needs). Encounters are fought with S.fight at sea or fled with the game's flee chance.
  // The port prompt and the night at sea are handled here instead of through their dialogs; the driver (farplay.js) runs the night itself.
  const newLog = () => ({ day: G.day, fights: 0, wins: 0, losses: 0, close: 0, pots: 0, casts: 0, reagentGold: 0, xp: 0, fallen: 0, levelUps: 0, inc: {}, out: {}, events: [], rounds: 0, partyActs: 0, foeActs: 0 });
  S.newLog = newLog;
  S.port = id => ((D.sea || {}).ports || []).find(p => p.id === id);
  S.portOfMap = mapId => ((D.sea || {}).ports || []).find(p => p.map === outdoorOf(mapId) || p.map === mapId);
  S.regionMaps = rg => Object.keys(D.maps).filter(id => regionOf(id) === rg);
  S.shopsIn = rg => [...new Set(S.regionMaps(rg).flatMap(id => (D.maps[id].npcs || []).map(n => (D.npcs[n.id] || {}).shop).filter(Boolean)))].filter(sid => D.shops[sid]);
  S.giversIn = rg => [...new Set(S.regionMaps(rg).flatMap(id => (D.maps[id].npcs || []).map(n => n.id)))].filter(id => D.quests.some(q => q.giver === id));
  S.reachable = (fromId, toId) => { const a = S.port(fromId), b = S.port(toId); return !!(a && b && seaPath(a.x, a.y, b.x, b.y)); };
  S.blockedBy = (fromId, toId) => { const a = S.port(fromId), b = S.port(toId); const need = new Set(); for (const z of (D.sea.zones || [])) if (z.requires && !zoneOk(z)) need.add(z.requires.skill + ' ' + z.requires.level); return [...need].join(', '); };
  S.hasShip = () => !!flagship();
  S.setSail = fromMap => { const p = S.portOfMap(fromMap); if (!p) return 'no port at ' + fromMap; if (!S.hasShip()) return 'no ship';
    menus.length = 0; dialogs.length = 0; G.shipAt = null; SEA = { from: p.id, x: p.x, y: p.y, dir: 'right', moving: null, monsters: [], spawnT: 0, tiles: 0, lastBlock: -9 }; G.ports[p.id] = true; reveal(p.x, p.y); R.scene = 'sea'; R.chart = false; return 'ok'; };
  function land(p) { if (SEA && SEA.from && SEA.from !== p.id) { const v = (SP().voyageXp || 6) + Math.floor((SEA.tiles || 0) / 10); addSkillXp('sailing', v); const nav = navigatorId(); if (nav && G.helpers[nav]) G.helpers[nav].xp = (G.helpers[nav].xp || 0) + v; }
    addSkillXp('sailing', 2); const m = D.maps[p.map]; SEA = null; R.scene = 'world'; G.shipAt = p.map; loadMap(p.map, m.dock ? m.dock.x : 12, m.dock ? m.dock.y : 10); G.visited[p.map] = true;
    if (p.id === 'briarwick' && flagship() && Object.keys(flagship().hold || {}).length) unloadHold(flagship()); }
  // sail toward port toId until arrival, nightfall or defeat. log gets real seconds at the helm, tiles, fights. Returns 'arrived' | 'night' | 'lost' | 'blocked'
  S.sailTo = (toId, pol = {}, log) => { const p = S.port(toId); if (!SEA) return 'not at sea'; log.sea = log.sea || { sec: 0, tiles: 0, met: 0, fled: 0, fights: 0, lost: 0 };
    const path = seaPath(SEA.x, SEA.y, p.x, p.y); if (!path) { log.events.push('BLOCKED: no safe way to ' + p.name + ' (needs ' + S.blockedBy(SEA.from, toId) + ')'); return 'blocked'; }
    SEA.auto = path; const keep = { script, encounter }; let met = null, out = null, steps = 0; R.busy = 0; menus.length = 0; dialogs.length = 0; let lastT = SEA.tiles;
    script = () => Promise.resolve(); encounter = m => { met = m; };
    try {
      while (!out && steps++ < 400000) {
        if (G.time >= D.meta.dayEnd * 60) { out = 'night'; break; }
        updateSea(0.05); log.sea.sec += 0.05; if (SEA && SEA.tiles !== lastT) { log.sea.tiles += SEA.tiles - lastT; lastT = SEA.tiles; }
        if (met) { const m = met; met = null; log.sea.met++; const th = threat(m.def);
          if (th.r < (pol.risk == null ? 0.42 : pol.risk) && Math.random() < fleeChance(th)) { m.stun = 4; log.sea.fled++; continue; }
          fieldHeal(pol, log); const f = S.fight(m.id, pol, { sea: true }); R.scene = 'sea'; log.sea.fights++; log.fights++; log.rounds += f.rounds; log.partyActs += f.rounds * f.party; log.foeActs += f.rounds * f.n; log.casts += f.casts; log.fallen += f.fallen; (log.vs = log.vs || {})[m.id] = (log.vs[m.id] || 0) + 1;
          if (f.won) { log.wins++; log.xp += f.xp || 0; log.inc.fight = (log.inc.fight || 0) + (f.gold || 0); if (f.levelUp) log.levelUps++; SEA.monsters = SEA.monsters.filter(x => x !== m); }
          else { log.losses++; log.sea.lost++; (log.lostTo = log.lostTo || []).push(m.id + ' at sea (' + f.threat + (f.sunk ? ', sunk' : '') + ')'); G.gold = Math.floor(G.gold * 0.8); G.hp = maxHp(); const s = ship(); s.hull = Math.max(s.hull, Math.round(s.max * 0.5)); SEA = null; R.scene = 'world'; loadMap('briarwick', 12, 10); out = 'lost'; break; }
          continue; }
        if (!SEA.moving && SEA.x === p.x && SEA.y === p.y) { land(p); out = 'arrived'; break; }
        if (!SEA.moving && !SEA.auto) { const again = seaPath(SEA.x, SEA.y, p.x, p.y); if (!again) { out = 'blocked'; break; } SEA.auto = again; }
      }
    } finally { script = keep.script; encounter = keep.encounter; }
    return out || 'stuck'; };
  // answer every dialog and take the first choice, for the game's own async story functions (finishEscort, offerHome)
  S.autoAnswer = async fn => { const tick = setInterval(() => { try { if (dialogs.length) { const d = dialogs.shift(); d.res(); } else if (menus.length) { const m = menus[menus.length - 1], its = menuItems(m); closeMenu(m, its[0] ? its[0].value : null); } } catch (e) { /* keep ticking */ } }, 2);
    try { return await fn(); } finally { clearInterval(tick); menus.length = 0; dialogs.length = 0; } };
  // a day in a far land: town business (ruler, hermit, traders, shops), then its wilds (forage, fights, the boss), then back to the inn
  S.farDay = async (rg, pol = {}) => { const log = newLog(), g0 = G.gold, zones = D.regions[rg].zones, town = zones[0]; log.where = rg; toasts.length = 0;
    for (const g of S.giversIn(rg)) REACH.add(g);
    S.here = S.shopsIn(rg);
    try {
      const tm = D.maps[town]; loadMap(town, tm.dock ? tm.dock.x : 12, tm.dock ? tm.dock.y : 10);
      if (G.escort) { const s = survDef(G.escort.id); if (s && s.land === rg) { await S.autoAnswer(() => finishEscort(s, { id: s.ruler, def: D.npcs[s.ruler] })); noteKingdoms(); log.events.push('ESCORTED HOME: ' + s.id + (G.helpers[s.helper] ? ' (stays on)' : ' (no bed: waits at the inn)')); } }
      quests(log, pol); S.spend(pol); shop(log, pol);
      const st = { budget: pol.fightsPerDay || 99, min: (pol.dayMinutes || 1020) - 60 };
      // v0.38: a ruler's story step that asks for a dungeon floor comes first: go down level by level (the land's dungeons open from its wilds)
      for (const q of D.quests) if (G.quests[q.id] === 'active') for (const o of q.objectives) if (o.type === 'depth' && D.caves[o.cave] && regionOf(D.caves[o.cave].exit.map) === rg && ((G.caves || {})[o.cave] || 0) < o.level) {
        for (let l = 1; l <= o.level; l++) { const cm = 'cave:' + o.cave + ':' + l; loadMap(cm, 'E', 'E'); const r = zone(cm, log, pol, st); (log.zones = log.zones || []).push(cm + ':' + r); log.end = r; if (r === 'lost' || r === 'tired') break; }
        if (log.end === 'lost' || log.end === 'tired') break; }
      if (log.end !== 'lost' && log.end !== 'tired') for (const z of zones.slice(1)) { const r = zone(z, log, pol, st); (log.zones = log.zones || []).push(z + ':' + r); log.end = r; if (r === 'lost' || r === 'tired') break; }

      log.minutesLeft = st.min; loadMap(town, tm.dock ? tm.dock.x : 12, tm.dock ? tm.dock.y : 10); quests(log, pol); S.spend(pol); shop(log, pol); noteKingdoms();
    } finally { S.here = null; }
    Object.assign(log, { hero: S.hero(), goldEnd: G.gold, netGold: G.gold - g0, helpers: Object.keys(G.helpers).map(id => id + (G.helpers[id].guest ? '(guest)' : '') + ' L' + hLvl(id)), gear: Object.assign({}, eqOf('player')), potions: count('potion') + count('great_potion'), gearValue: Object.values(eqOf('player')).reduce((a, id) => a + ((D.items[id] || {}).price || 0), 0), maxParty: maxParty(), warded: Object.keys(G.regionWarded || {}), dread: +dread().toFixed(2) }); return log; };
  // where an item can be had on land: forage spots, monsters that drop it, cave depths that hold it
  S.sourcesFor = id => { const out = [], it = D.items[id] || {};
    for (const [mid, m] of Object.entries(D.maps)) { if ((m.forage || []).some(f => f.item === id)) out.push({ kind: 'forage', map: mid }); const lootHas = eid => ((D.enemies[eid] || {}).loot || []).some(l => l.item === id), drops = (m.enemies || []).filter(e => lootHas(e.id) || lootHas((D.enemies[e.id] || {}).variant)); /* variants appear in place of their base as the Hollow King's attention grows */ if (drops.length) out.push({ kind: 'drop', map: mid, from: drops[0].id }); }
    if (it.minDepth) for (const [cid, cv] of Object.entries(D.caves || {})) { const lv = (cv.depth || 5); for (let l = 1; l <= lv; l++) if (l + (cv.offset || 0) >= it.minDepth) { out.push({ kind: 'mine', map: 'cave:' + cid + ':' + l, cave: cid, level: l }); break; } }
    return out.map(s => Object.assign(s, { region: regionOf(s.map.split(':')[0]), sea: !regionOf(s.map.split(':')[0]) && !/^cave:/.test(s.map) && !!S.portOfMap(s.map) })); };
  // a day spent fetching an item a survivor's treatment needs (land only; the driver sails for sea-only places)
  S.fetchDay = (id, pol = {}) => { const log = newLog(), src = S.sourcesFor(id).filter(s => !s.sea && (!s.region || ['mainland', 'saltmere'].includes(s.region)));
    log.plan = 'fetch ' + id; if (!src.length) { log.events.push('no land source for ' + id); return log; }
    const st = { budget: pol.fightsPerDay || 99, min: pol.dayMinutes || 1020 };
    const mine = src.find(s => s.kind === 'mine'), pick = src.find(s => s.kind === 'forage') || src.find(s => s.kind === 'drop') || mine;
    const legs = pick.kind === 'mine' ? Array.from({ length: pick.level }, (_, i) => 'cave:' + pick.cave + ':' + (i + 1)) : [pick.map];
    for (const z of legs) { const r = zone(z, log, pol, st); (log.zones = log.zones || []).push(z + ':' + r); if (r !== 'done') break; }
    log.minutesLeft = st.min; loadMap('briarwick', 12, 10); quests(log, pol); S.spend(pol); log.events.push('fetch ' + id + ' at ' + legs[legs.length - 1] + ': now have ' + have(id)); return log; };
  S.have = have;
  // stock up at home before a long crossing: far towns sell no potions
  S.provision = (pol = {}, want = { potion: 10, great_potion: 4 }) => { const log = newLog(); fieldHeal(pol, log, 1); for (const [id, n] of Object.entries(want)) { let g = 0; while (count(id) < n && G.gold >= 200 && g++ < 30 && buy(id, log, 'provisions', ['apothecary', 'alchemist'])); } return { potion: count('potion'), great_potion: count('great_potion'), spent: log.out.provisions || 0 }; };

  // ================= "what if" switches: try a proposed rule without touching the game's files =================
  S.opt = {};
  S.patch = (o = {}) => { S.opt = o;
    if (o.dmg === 'ratio' || o.ethereal) {      // damage = attack x attack / (attack + defence): armour always helps, never makes you immune
      let src = hit.toString(); const a = 'let dmg = Math.max(1, Math.round(power + rnd(0, 2) - uDef(b)));'; if (!src.includes(a)) throw new Error('hit() changed');
      src = src.replace(a, `let dmg; { const dfn = uDef(b) * (window.SIM._spell ? (1 - ((D.magic || {}).armorIgnore == null ? 0.5 : D.magic.armorIgnore)) : 1), pw = window.SIM._spell ? power - uDef(b) * ((D.magic || {}).armorIgnore == null ? 0.5 : D.magic.armorIgnore) : power;
        dmg = ${o.dmg === 'ratio' ? 'Math.max(1, Math.round(pw * pw / Math.max(1, pw + dfn) + rnd(0, 2)))' : 'Math.max(1, Math.round(power + rnd(0, 2) - uDef(b)))'};
        if (!window.SIM._spell && a.side === 'party' && (window.SIM.opt.ethereal || []).includes(b.enemyId)) dmg = Math.max(1, Math.round(dmg * 0.5)); }`);
      hit = eval('(' + src + ')');
      if (o.dmg === 'ratio') { let ts = threat.toString(); const t1 = 'Math.max(1, u.atk - eDef + 1)', t2 = 'Math.max(1, eAtk - pDef + 1)'; if (!ts.includes(t1) || !ts.includes(t2)) throw new Error('threat() changed'); threat = eval('(' + ts.replace(t1, 'Math.max(1, u.atk * u.atk / (u.atk + eDef))').replace(t2, 'Math.max(1, eAtk * eAtk / (eAtk + pDef))') + ')'); }      // the danger label uses the same maths
      const ae = applyEffect; applyEffect = function (u, t, sp, power, label) { S._spell = sp.kind === 'damage' && (!!sp.reagents || sp.spell || sp.fromPlayer); try { return ae(u, t, sp, power, label); } finally { S._spell = false; } }; }
    if (o.scale) { const sc0 = scaled, ZL = o.scale.zoneLevel || {}; scaled = function (def) { const r = sc0(def); if (def.noScale) return r; const base = ZL[R.mapId && R.mapId.startsWith('cave:') ? 'cave' : R.mapId] || 1, lv = o.scale.by === 'combat' ? skillLvl('swordplay') + skillLvl('magery') + skillLvl('tactics') : o.scale.by === 'best' ? Math.max(skillLvl('swordplay'), skillLvl('magery')) : playerLvl(), d = Math.min(o.scale.cap || 40, Math.max(0, lv - base)); r.hp = Math.round(r.hp * (1 + (o.scale.hp || 0) * d)); r.atk = Math.round(r.atk * (1 + (o.scale.atk || 0) * d)); r.def = r.def + Math.floor((o.scale.def || 0) * d); r.xpM *= 1 + (o.scale.reward || 0) * d; r.goldM *= 1 + (o.scale.reward || 0) * d; return r; }; }
    if (o.xpMult) { D.skillCurve = Object.assign({}, D.skillCurve, { base: D.skillCurve.base * o.xpMult }); }
    if (o.xpExp) { D.skillCurve = Object.assign({}, D.skillCurve, { exp: o.xpExp }); }
    if (o.armorIgnore != null) D.magic.armorIgnore = o.armorIgnore;
    if (o.spellBase != null) D.magic.base = o.spellBase;
    for (const [id, ch] of Object.entries(o.enemies || {})) Object.assign(D.enemies[id], ch);
    for (const [id, ch] of Object.entries(o.spells || {})) Object.assign(D.spells[id], ch);
    if (o.allEnemies) for (const e of Object.values(D.enemies)) { if (o.allEnemies.hp) e.hp = Math.round(e.hp * o.allEnemies.hp); if (o.allEnemies.atk) e.atk = Math.round(e.atk * o.allEnemies.atk); }
    if (o.lootFactor != null) for (const v of Object.values(D.market.vendors)) for (const id of Object.keys(v.buys || {})) if (['material', 'metal', 'gem'].includes((D.items[id] || {}).type)) v.buys[id] = +(v.buys[id] * o.lootFactor).toFixed(2);
    if (o.yieldMult != null) D.greenhouse.yieldMult = o.yieldMult; if (o.forageMult != null) D.greenhouse.forageMult = o.forageMult;
    if (o.hpPerLevel != null) D.player.hpPerLevel = o.hpPerLevel;
    if (o.startBeds) S.startBeds = o.startBeds;
    if (o.items) for (const [id, ch] of Object.entries(o.items)) Object.assign(D.items[id], ch);
    if (o.helpers) for (const [id, ch] of Object.entries(o.helpers)) Object.assign(D.helpers[id], ch);
    if (o.atkPerSkill === 0) { const pa = playerAtk; playerAtk = function () { return pa() - skillLvl('swordplay'); }; }
    return Object.keys(o);
  };
})();
