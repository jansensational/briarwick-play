// The battle lab (v0.39.15): open the game with ?lab. Loaded by the engine and evaluated inside its scope, like tools/sim/bot.js.
// It lists the battles the auto tester fought (lab/battles.json, written by tools/sim/labsave.js) and lets a person
//   - play any of them under the same conditions (same hero, talents, gear, potions, companions and their gear, place, enemy),
//   - watch the auto player fight it, move by move, with the game's own animations,
//   - and compare win rates: the saved auto runs, the tester's own fights, and the auto fights watched here.
// The lab plays in a scratch game: it never touches the tester's save files. Results are kept in this browser (localStorage) and can be copied out.
(async () => {
  const LS = 'briarwick_lab_results', LSN = 'briarwick_lab_name';
  const el = (tag, css, txt, kids) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (txt != null) e.textContent = txt; for (const k of kids || []) e.appendChild(k); return e; };
  const pct = (w, n) => n ? Math.round(100 * w / n) + '%' : '-';
  const frac = a => a && a[1] ? `${a[0]}/${a[1]} (${pct(a[0], a[1])})` : '-';
  // ---- a scratch game for the lab ----
  SAVE_KEY = 'gt_lab_scratch';
  R.titleDemo = false; freshState(); loadMap(D.start.map, D.start.x, D.start.y); R.scene = 'world'; G.name = 'Tester'; menus.length = 0; dialogs.length = 0;
  { const sfx = AU.sfx, play = AU.play; eval(window.__labBot); AU.sfx = sfx; AU.play = play; }      // the auto player (it mutes the sound for its thousands of fights; the lab wants to hear the battle)
  SIM.snapshot();
  let DATA; try { DATA = await (await fetch('lab/battles.json?v=' + Date.now())).json(); } catch (e) { DATA = { gear: [], sets: [] }; }
  let RES = {}; try { RES = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { RES = {}; }
  const keep = () => { try { localStorage.setItem(LS, JSON.stringify(RES)); } catch (e) { /* private window: results last until the page closes */ } };
  const resOf = (set, i) => { const s = RES[set.id] = RES[set.id] || {}; return s[i] = s[i] || { h: [0, 0], f: 0, a: [0, 0] }; };
  const cfgOf = (set, c) => Object.assign({}, set.base, c.over || {}, { helpers: c.helpers.map(([id, xp, g]) => ({ id, xp, equip: DATA.gear[g] })) });
  const iname = id => (D.items[id] || {}).name || id, ename = id => (D.enemies[id] || {}).name || id, hname = id => (D.helpers[id] || {}).name || id;
  // ---- the windows ----
  const BTN = 'font:14px sans-serif;background:#3a2c48;color:#fff4c8;border:1px solid #8a6a3a;border-radius:4px;padding:5px 10px;margin:2px;cursor:pointer';
  const panel = el('div', 'position:fixed;inset:12px;z-index:9000;background:rgba(26,20,32,.97);color:#fff4c8;font:14px sans-serif;border:2px solid #8a6a3a;border-radius:8px;padding:14px;overflow:auto');
  const bar = el('div', 'position:fixed;right:6px;top:4px;z-index:9001;background:rgba(26,20,32,.92);color:#fff4c8;font:13px sans-serif;border:1px solid #8a6a3a;border-radius:6px;padding:4px 8px;display:none;white-space:nowrap');
  document.body.appendChild(panel); document.body.appendChild(bar);
  const btn = (txt, fn) => { const b = el('button', BTN, txt); b.addEventListener('click', e => { e.preventDefault(); fn(); }); return b; };
  // the game must not hear what is meant for the lab, and nobody steers a watched fight
  let cur = null;
  const mine = t => panel.contains(t) || bar.contains(t);
  const guard = e => { const open = panel.style.display !== 'none', watching = cur && cur.mode === 'watch'; if (!open && !watching) return; if (/^key/.test(e.type)) { if (!mine(e.target)) e.preventDefault(); e.stopImmediatePropagation(); return; } if (!mine(e.target)) { e.stopImmediatePropagation(); e.preventDefault(); } };
  for (const t of ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchend', 'touchmove', 'pointerdown', 'pointerup']) window.addEventListener(t, guard, { capture: true, passive: false });
  for (const box of [panel, bar]) for (const t of ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchend', 'touchmove', 'pointerdown', 'pointerup']) box.addEventListener(t, e => e.stopPropagation());
  // ---- one battle ----
  let fast = false, last = null, restore = null;
  function begin(set, i, mode) {
    const c = set.conditions[i], cfg = cfgOf(set, c); restore = [];
    if (set.mult) { const m = D.maps[cfg.map], t0 = m.tier; m.tier = Object.assign({}, t0, { mult: set.mult }); restore.push(() => { m.tier = t0; }); }
    if (set.king) { const k = D.enemies.hollow_king, ns = k.noScale, ts = k.tierScale; delete k.noScale; k.tierScale = set.king; restore.push(() => { if (ns != null) k.noScale = ns; k.tierScale = ts; }); }
    SIM.reset(cfg); syncTreeSpells(); G.hp = maxHp(); window.__simFast = false; window.__noLootPrompt = true;
    for (const k of Object.keys(D.tutorials || {})) G.flags['tut_' + k] = 'skip';
    const def = D.enemies[set.enemy], th = threat(def, 1);
    startCombat({ id: set.enemy, def, idx: 9999 }); const me = C.units.find(u => u.isPlayer); me.hp = Math.min(me.maxHp, G.hp);
    cur = { set, i, mode, rec: false, next: R.t + 1.2, pend: null, st: { casts: 0, castBy: {}, reagentGold: 0, items: {}, swings: 0, abil: 0, hard: th.r <= 1.6 } };
    panel.style.display = 'none'; drawBar();
  }
  function drawBar() { bar.textContent = ''; if (!cur) { bar.style.display = 'none'; return; } bar.style.display = 'block'; const s = cur.set;
    bar.appendChild(el('span', '', `Battle lab, condition ${cur.i + 1}: ` + (cur.mode === 'watch' ? 'the auto player fights. ' : 'your fight. ')));
    if (cur.mode === 'watch') { bar.appendChild(btn(fast ? 'Speed: fast' : 'Speed: normal', () => { fast = !fast; drawBar(); })); bar.appendChild(btn('Stop', () => finish('Stopped. Nothing was counted.'))); }
    else { bar.appendChild(btn('Give up (a loss)', () => { record(false); finish('You gave up: counted as a loss.'); })); bar.appendChild(btn('Leave (not counted)', () => finish('You left the fight. Nothing was counted.'))); } }
  function record(won, fled) { if (!cur || cur.rec) return; cur.rec = true; const r = resOf(cur.set, cur.i), k = cur.mode === 'watch' ? 'a' : 'h'; r[k][1]++; if (won) r[k][0]++; if (fled) r.f++; keep(); }
  function finish(msg) { const was = cur; cur = null; if (C) C = null; R.scene = 'world'; menus.length = 0; dialogs.length = 0; R.busy = 0; R.pointQ = []; for (const f of restore || []) f(); restore = null;
    last = was ? { set: was.set, i: was.i, msg } : null; drawBar(); panel.style.display = 'block'; draw(); }
  setInterval(() => { if (!cur) return;
    if (!C) { if (!cur.rec) { if (cur.mode === 'watch') return finish('The fight ended early. Nothing was counted.'); record(false, true); return finish('You fled: counted as not won.'); } return finish(cur.msg); }
    if (C.phase === 'won' || C.phase === 'lost') { if (!cur.rec) { const won = C.phase === 'won', who = cur.mode === 'watch' ? 'The auto player' : 'You'; record(won); cur.msg = `${who} ${won ? 'won' : 'lost'} in round ${C.round}.`; cur.endAt = R.t + 1.6; } else if (R.t >= cur.endAt) finish(cur.msg); return; }
    if (cur.mode !== 'watch' || C.phase !== 'party' || combatBusy() || gliding() || R.t < cur.next) return;
    const gap = fast ? 0.15 : 0.7;
    if (cur.pend) { const u = cur.pend; cur.pend = null; if (!u.done && !u.dead) { C.sel = u; waitUnit(); cur.next = R.t + gap; return; } }      // a unit the auto player left idle defends, as in its own test loop
    const u = alive('party').find(p => !p.done); if (!u) { enemyPhase(); return; }
    C.sel = u; try { SIM.turn(u, cur.set.pol || {}, cur.st); } catch (e) { console.error('lab auto turn', e); } cur.pend = u; cur.next = R.t + gap; }, 60);
  // ---- the list ----
  let fStage = '', fBuild = '', pick = 0;
  function totals(set) { let a = [0, 0], h = [0, 0], w = [0, 0], same = [0, 0], fled = 0, played = 0; set.conditions.forEach((c, i) => { a[0] += c.auto[0]; a[1] += c.auto[1]; const r = (RES[set.id] || {})[i]; if (!r) return; w[0] += r.a[0]; w[1] += r.a[1]; if (r.h[1]) { h[0] += r.h[0]; h[1] += r.h[1]; fled += r.f; played++; same[0] += c.auto[0]; same[1] += c.auto[1]; } }); return { a, h, w, same, fled, played }; }
  function report() { const L = [`Briarwick battle lab, v${D.meta.version}, tester: ${localStorage.getItem(LSN) || '(no name)'}`, `Battles saved by the auto tester on ${DATA.made || '?'} (game v${DATA.version || '?'})`, ''];
    for (const s of DATA.sets) { const t = totals(s); if (!t.h[1] && !t.w[1]) continue; L.push(`${s.id}: human ${frac(t.h)}${t.fled ? `, fled ${t.fled}` : ''} over ${t.played} conditions; auto tester on the same conditions ${frac(t.same)}; auto tester on all ${frac(t.a)}; auto player watched ${frac(t.w)}`); }
    L.push('', 'DATA ' + JSON.stringify(RES)); return L.join('\n'); }
  function draw() { panel.textContent = '';
    const stages = [...new Set(DATA.sets.map(s => s.stage))], builds = [...new Set(DATA.sets.map(s => s.build))];
    const list = DATA.sets.filter(s => (!fStage || s.stage === fStage) && (!fBuild || s.build === fBuild)); if (pick >= list.length) pick = 0; const set = list[pick];
    panel.appendChild(el('div', 'font:bold 20px sans-serif;margin-bottom:4px', 'Battle lab'));
    panel.appendChild(el('div', 'opacity:.85;margin-bottom:8px;max-width:900px', 'These are battles the auto tester fought. Play one yourself under the same conditions, or watch the auto player fight it, and compare the win rates. The lab uses a scratch game: your save files are not touched. Your results stay in this browser until you copy them out.'));
    if (!DATA.sets.length) { panel.appendChild(el('div', 'color:#f08a32', 'No saved battles were found (lab/battles.json). Run a band test first: node tools/sim/run.js tools/sim/bands.js')); return; }
    const sel = (opts, val, on) => { const s = el('select', 'font:14px sans-serif;margin:2px 8px 2px 4px;background:#2a2036;color:#fff4c8;border:1px solid #8a6a3a;padding:3px'); for (const [v, t] of opts) { const o = el('option', '', t); o.value = v; s.appendChild(o); } s.value = val; s.addEventListener('change', () => on(s.value)); return s; };
    const name = el('input', 'font:14px sans-serif;margin:2px 8px 2px 4px;background:#2a2036;color:#fff4c8;border:1px solid #8a6a3a;padding:3px;width:130px'); name.value = localStorage.getItem(LSN) || ''; name.placeholder = 'for the results'; name.addEventListener('change', () => { try { localStorage.setItem(LSN, name.value.slice(0, 40)); } catch (e) { /* no storage */ } });
    panel.appendChild(el('div', 'margin-bottom:6px', null, [el('span', '', 'Your name'), name, el('span', '', 'Place'), sel([['', 'all']].concat(stages.map(s => [s, s])), fStage, v => { fStage = v; pick = 0; draw(); }), el('span', '', 'Hero'), sel([['', 'all']].concat(builds.map(s => [s, s])), fBuild, v => { fBuild = v; pick = 0; draw(); }),
      el('span', '', 'Battle'), sel(list.map((s, i) => { const t = totals(s); return [String(i), `${s.stage}: ${s.build} against ${ename(s.enemy)}  (auto ${pct(t.a[0], t.a[1])}${t.h[1] ? ', you ' + pct(t.h[0], t.h[1]) : ''})`]; }), String(pick), v => { pick = +v; draw(); })]));
    if (!set) { panel.appendChild(el('div', '', 'No battle matches.')); return; }
    if (last && last.set === set && last.msg) panel.appendChild(el('div', 'background:#3a2c48;border-left:4px solid #f2c862;padding:6px 10px;margin:6px 0;font-weight:bold', `Condition ${last.i + 1}: ${last.msg}`));
    const b = set.base, t = totals(set), inv = Object.entries(b.inv || {}).filter(([id]) => (D.items[id] || {}).type !== 'reagent').map(([id, n]) => `${n} ${iname(id)}`).join(', ');
    panel.appendChild(el('div', 'margin:6px 0;line-height:1.5;max-width:900px', null, [
      el('div', '', `Hero: level ${b.level}, talents ${(b.trees || []).join(' + ')} (spent the way the auto player spends them), Tactics ${(b.skills || {}).tactics || 0}.`),
      el('div', '', `Gear: ${Object.values(b.equip || {}).map(iname).join(', ')}.`),
      el('div', '', `Carried: ${inv || 'nothing'}, and a full reagent pouch.`),
      el('div', '', `Enemy: ${ename(set.enemy)}${set.boss ? ' (boss)' : ''} in ${(D.maps[b.map] || {}).name || b.map}, with the Hollow King's attention at ${Math.round((b.dread || 0) * 100)}%.` + (set.king ? ` King's strength set to ${set.king}.` : '') + (set.mult ? ` Zone strength set to ${set.mult}.` : ''))]));
    const sum = el('table', 'border-collapse:collapse;margin:8px 0'); const row = (a, b2, c) => { const tr = el('tr'); for (const x of [a, b2, c]) tr.appendChild(el('td', 'border:1px solid #5a4a3a;padding:4px 10px', x)); sum.appendChild(tr); };
    row('Auto tester, all ' + set.conditions.length + ' conditions', frac(t.a), ''); row('You', frac(t.h) + (t.fled ? `, fled ${t.fled}` : ''), t.played ? `over ${t.played} condition${t.played > 1 ? 's' : ''}` : 'not played yet'); row('Auto tester, on the conditions you played', frac(t.same), ''); row('Auto player, watched here', frac(t.w), '');
    panel.appendChild(sum);
    const next = k => set.conditions.findIndex((c, i) => !(((RES[set.id] || {})[i] || {})[k] || [0, 0])[1]);
    panel.appendChild(el('div', 'margin:6px 0', null, [btn('Play the next one I have not played', () => { const i = next('h'); begin(set, i < 0 ? 0 : i, 'play'); }), btn('Watch the auto player (next not watched)', () => { const i = next('a'); begin(set, i < 0 ? 0 : i, 'watch'); }),
      btn('Copy my results', () => { out.style.display = 'block'; out.value = report(); out.select(); try { navigator.clipboard.writeText(out.value).catch(() => {}); } catch (e) { /* the text is selected: Ctrl+C */ } }),
      btn('Forget my results for this battle', () => { if (forget.dataset.sure) { delete RES[set.id]; keep(); draw(); } else { forget.dataset.sure = '1'; forget.textContent = 'Really forget? Click again'; } })]));
    const forget = panel.lastChild.lastChild;
    const out = el('textarea', 'display:none;width:100%;max-width:900px;height:120px;background:#2a2036;color:#fff4c8;border:1px solid #8a6a3a;font:12px monospace'); out.readOnly = true; panel.appendChild(out);
    const tb = el('table', 'border-collapse:collapse;margin-top:8px'); const hd = el('tr'); for (const x of ['#', 'Companions (their gear)', 'Auto tester', 'You', 'Auto watched', '']) hd.appendChild(el('th', 'border:1px solid #5a4a3a;padding:4px 8px;text-align:left;background:#2a2036', x)); tb.appendChild(hd);
    set.conditions.forEach((c, i) => { const r = (RES[set.id] || {})[i] || { h: [0, 0], a: [0, 0], f: 0 }, tr = el('tr'), td = (x, kids) => tr.appendChild(el('td', 'border:1px solid #5a4a3a;padding:3px 8px;vertical-align:top', x, kids));
      td(String(i + 1)); const who = td(null, [el('div', '', c.helpers.map(([id]) => hname(id)).join(', ') || 'alone')]); who.title = c.helpers.map(([id, , g]) => hname(id) + ': ' + (Object.values(DATA.gear[g] || {}).map(iname).join(', ') || 'no gear')).join('\n');
      if (c.over) who.appendChild(el('div', 'opacity:.8;font-size:12px', 'Changed: ' + Object.keys(c.over).join(', ')));
      td(`${c.auto[0]}/${c.auto[1]}`); td(r.h[1] ? `${r.h[0]}/${r.h[1]}` + (r.f ? ` (fled ${r.f})` : '') : ''); td(r.a[1] ? `${r.a[0]}/${r.a[1]}` : ''); td(null, [btn('Play', () => begin(set, i, 'play')), btn('Watch', () => begin(set, i, 'watch'))]); tb.appendChild(tr); });
    panel.appendChild(tb); panel.appendChild(el('div', 'opacity:.7;margin-top:6px;font-size:12px', 'Hover over the companions to see what each one wears. A watched fight is a new fight by the auto player under the same conditions, not a replay of a saved one: the dice fall differently every time.'));
  }
  draw(); window.__labReady = true;
})().catch(e => { console.error('battle lab', e); });
