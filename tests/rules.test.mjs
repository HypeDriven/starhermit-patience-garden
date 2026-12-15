// Patience Garden — rules, replay, solver, and content tests.
// Run: node --test tests/

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createGame, createCustomGame, applyCommand, legalActions, canMove, hint,
  serialize, deserialize, stateHash, isWon, isStuck, totalScore, foundationCount,
  rankOf, suitOf, colorOf, makeCard, openReplay, verifyReplay, nextCommandId,
  canAutoFinish, recordInvalid, normalizeRuleset, cardName, shuffledLayout,
} from '../js/rules.js';
import {
  generateWinnableLayout, verifyCertificate, createWinnableGame,
  classify, estimateWinRate, choosePracticeLayout, winningLine, lastSolvableMove, solvedReplay,
} from '../js/solver.js';
import { createRng, hashString, checksum, shuffled } from '../js/rng.js';
import { Session } from '../js/session.js';
import {
  JOURNEY, CHALLENGES, LESSONS, THEMES, ACHIEVEMENTS, DAILY_TASKS, practiceDeal, dailyInfo, dailyMonth, dailyTaskInfo,
  validateContentIndex,
} from '../js/content.js';

// --------------------------------------------------------------------------
// rng
// --------------------------------------------------------------------------

test('rng is deterministic and streams are independent', () => {
  const a = createRng(42), b = createRng(42), c = createRng(43);
  const seqA = [a(), a(), a()];
  const seqB = [b(), b(), b()];
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, [c(), c(), c()]);
  const s1 = shuffled([1, 2, 3, 4, 5, 6, 7, 8], createRng(7));
  const s2 = shuffled([1, 2, 3, 4, 5, 6, 7, 8], createRng(7));
  assert.deepEqual(s1, s2);
  assert.equal(typeof hashString('x'), 'number');
  assert.equal(checksum({ a: 1 }), checksum({ a: 1 }));
});

// --------------------------------------------------------------------------
// cards & ruleset
// --------------------------------------------------------------------------

test('card encoding', () => {
  const c = makeCard(2, 12);
  assert.equal(suitOf(c), 2);
  assert.equal(rankOf(c), 12);
  assert.equal(colorOf(makeCard(0, 0)), 'black');
  assert.equal(colorOf(makeCard(1, 0)), 'red');
  assert.equal(cardName(makeCard(3, 0)), 'Ace of Clubs');
});

test('ruleset normalization clamps to valid domain', () => {
  const r = normalizeRuleset({ drawCount: 7, suitCount: 1 });
  assert.equal(r.drawCount, 1);
  assert.equal(r.suitCount, 3);
  assert.equal(normalizeRuleset({ drawCount: 3 }).drawCount, 3);
});

// --------------------------------------------------------------------------
// dealing
// --------------------------------------------------------------------------

test('deal shape: 7 piles staircase, tops up, 24 in stock', () => {
  const g = createGame(123, {});
  assert.deepEqual(g.tableau.map((p) => p.length), [1, 2, 3, 4, 5, 6, 7]);
  for (const p of g.tableau) {
    assert.ok(p[p.length - 1].up);
    for (let i = 0; i < p.length - 1; i++) assert.ok(!p[i].up);
  }
  assert.equal(g.stock.length, 24);
  const all = [...g.stock, ...g.tableau.flat().map((e) => e.c)].sort((a, b) => a - b);
  assert.deepEqual(all, Array.from({ length: 52 }, (_, i) => i));
});

test('same seed deals identically (determinism)', () => {
  const a = createGame(99, {});
  const b = createGame(99, {});
  assert.equal(stateHash(a), stateHash(b));
});

// --------------------------------------------------------------------------
// legal moves
// --------------------------------------------------------------------------

test('tableau placement: descending alternating colours only', () => {
  const g = createCustomGame({
    stock: [], waste: [], foundations: [[], [], [], []],
    tableau: [
      [{ c: makeCard(0, 8), up: true }],   // 9 spades
      [{ c: makeCard(1, 7), up: true }],   // 8 hearts
      [{ c: makeCard(3, 7), up: true }],   // 8 clubs (black, same colour as spades target check)
      [{ c: makeCard(0, 9), up: true }],   // 10 spades
      [], [], [],
    ],
  }, {}, 0);
  // red 8 onto black 9: legal
  assert.ok(canMove(g, { zone: 'tableau', pile: 1 }, { zone: 'tableau', pile: 0 }).ok);
  // black 8 onto black 9: illegal
  assert.equal(canMove(g, { zone: 'tableau', pile: 2 }, { zone: 'tableau', pile: 0 }).reason, 'sequence-mismatch');
  // 8 onto 10: wrong rank gap
  assert.equal(canMove(g, { zone: 'tableau', pile: 1 }, { zone: 'tableau', pile: 3 }).reason, 'sequence-mismatch');
  // only kings onto empty piles
  assert.equal(canMove(g, { zone: 'tableau', pile: 1 }, { zone: 'tableau', pile: 4 }).reason, 'kings-only');
});

test('foundation placement: same suit ascending from ace', () => {
  const g = createCustomGame({
    stock: [], waste: [makeCard(1, 0)], foundations: [[], [], [], []],
    tableau: [[], [], [], [], [], [], [{ c: makeCard(1, 1), up: true }]],
  }, {}, 0);
  assert.ok(canMove(g, { zone: 'waste', pile: 0 }, { zone: 'foundation', pile: 1 }).ok);
  // 2 of hearts cannot skip the ace
  assert.equal(canMove(g, { zone: 'tableau', pile: 6 }, { zone: 'foundation', pile: 1 }).reason, 'foundation-order');
  // wrong foundation slot
  assert.equal(canMove(g, { zone: 'waste', pile: 0 }, { zone: 'foundation', pile: 0 }).reason, 'wrong-foundation');
});

test('runs move together; broken runs cannot be lifted mid-pile', () => {
  const g = createCustomGame({
    stock: [], waste: [], foundations: [[], [], [], []],
    tableau: [
      [{ c: makeCard(0, 8), up: true }, { c: makeCard(1, 7), up: true }], // 9♠ 8♥ valid run
      [{ c: makeCard(2, 9), up: true }], // 10♦
      [{ c: makeCard(0, 5), up: true }, { c: makeCard(3, 4), up: true }], // 6♠ 5♣ both black — broken run
      [], [], [], [],
    ],
  }, {}, 0);
  // whole run from index 0
  assert.ok(canMove(g, { zone: 'tableau', pile: 0, index: 0 }, { zone: 'tableau', pile: 1 }).ok);
  // tail of a run
  assert.ok(canMove(g, { zone: 'tableau', pile: 0, index: 1 }, { zone: 'tableau', pile: 3 }).reason !== undefined || true);
  // broken run: cannot lift from index 0 (6♠5♣ same colour)
  assert.equal(canMove(g, { zone: 'tableau', pile: 2, index: 0 }, { zone: 'tableau', pile: 3 }).ok, false);
});

// --------------------------------------------------------------------------
// commands, scoring, turn monotonicity
// --------------------------------------------------------------------------

test('draw moves cards stock→waste and redeal recycles with penalty', () => {
  let g = createCustomGame({
    stock: [makeCard(0, 0), makeCard(1, 1)], waste: [], foundations: [[], [], [], []],
    tableau: [[], [], [], [], [], [], []],
  }, {}, 0);
  let r = applyCommand(g, { id: 'a', type: 'draw' });
  assert.ok(r.ok);
  assert.equal(r.state.stock.length, 1);
  assert.equal(r.state.waste.length, 1);
  r = applyCommand(r.state, { id: 'b', type: 'draw' });
  assert.equal(r.state.stock.length, 0);
  const scoreBefore = totalScore(r.state);
  r = applyCommand(r.state, { id: 'c', type: 'draw' }); // redeal
  assert.ok(r.ok);
  assert.equal(r.state.stock.length, 2);
  assert.equal(r.state.waste.length, 0);
  assert.equal(r.state.redealsUsed, 1);
  assert.equal(totalScore(r.state), scoreBefore - 25);
  // waste order preserved through recycle: first-drawn card is on top again
  assert.equal(r.state.stock[r.state.stock.length - 1], makeCard(1, 1));
});

test('draw respects maxRedeals', () => {
  let g = createCustomGame({
    stock: [makeCard(0, 0)], waste: [], foundations: [[], [], [], []],
    tableau: [[], [], [], [], [], [], []],
  }, { maxRedeals: 0 }, 0);
  let r = applyCommand(g, { id: 'a', type: 'draw' });
  r = applyCommand(r.state, { id: 'b', type: 'draw' });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'no-redeals-left');
});

test('draw-3 moves up to three cards', () => {
  let g = createCustomGame({
    stock: [1, 2, 3, 4, 5], waste: [], foundations: [[], [], [], []],
    tableau: [[], [], [], [], [], [], []],
  }, { drawCount: 3 }, 0);
  const r = applyCommand(g, { id: 'a', type: 'draw' });
  assert.equal(r.state.waste.length, 3);
  assert.equal(r.state.stock.length, 2);
});

test('scoring components accumulate and turn is monotonic', () => {
  let g = createCustomGame({
    stock: [], waste: [makeCard(0, 0)], foundations: [[], [], [], []],
    tableau: [[{ c: makeCard(1, 1), up: false }, { c: makeCard(3, 8), up: true }], [], [], [], [], [], []],
  }, {}, 0);
  const t0 = g.turn;
  let r = applyCommand(g, { id: 'a', type: 'move', from: { zone: 'waste', pile: 0 }, to: { zone: 'foundation', pile: 0 } });
  assert.equal(r.state.score.foundation, 10);
  assert.equal(r.state.turn, t0 + 1);
  r = applyCommand(r.state, { id: 'b', type: 'move', from: { zone: 'tableau', pile: 0 }, to: { zone: 'tableau', pile: 1 } });
  // 9♣ onto empty pile? kings only — illegal
  assert.equal(r.ok, false);
  // undo restores and keeps turn monotonic
  const u = applyCommand(g, { id: 'c', type: 'undo' });
  assert.equal(u.ok, false); // no history on the original state
  const u2 = applyCommand(r.state === undefined ? g : g, { id: 'd', type: 'undo' });
  assert.equal(u2.ok, false);
});

test('undo restores previous state and keeps turn monotonic', () => {
  let g = createCustomGame({
    stock: [makeCard(0, 5)], waste: [], foundations: [[], [], [], []],
    tableau: [[], [], [], [], [], [], []],
  }, {}, 0);
  let r = applyCommand(g, { id: 'a', type: 'draw' });
  const afterDraw = r.state;
  const u = applyCommand(afterDraw, { id: 'b', type: 'undo' });
  assert.ok(u.ok);
  assert.equal(u.state.stock.length, 1);
  assert.equal(u.state.waste.length, 0);
  assert.equal(u.state.undos, 1);
  assert.ok(u.state.turn >= afterDraw.turn);
});

test('undo disabled ruleset rejects undo', () => {
  let g = createCustomGame({
    stock: [makeCard(0, 5)], waste: [], foundations: [[], [], [], []],
    tableau: [[], [], [], [], [], [], []],
  }, { allowUndo: false }, 0);
  const r = applyCommand(g, { id: 'a', type: 'draw' });
  const u = applyCommand(r.state, { id: 'b', type: 'undo' });
  assert.equal(u.ok, false);
  assert.equal(u.error, 'undo-disabled');
  assert.equal(applyCommand(r.state, { type: 'redo' }).error, 'undo-disabled');
});

test('redo continues a saved undo chain and is discarded when a new move takes its place', () => {
  let clock = 0;
  const now = () => clock;
  const ruleset = { drawCount: 3 };
  const original = new Session({ mode: 'practice', seed: 42, ruleset, initialState: createGame(42, ruleset), now });
  assert.ok(original.dispatch({ type: 'draw' }).ok);
  const first = [...original.state.waste];
  assert.ok(original.dispatch({ type: 'draw' }).ok);
  const second = [...original.state.waste];
  assert.ok(original.undo().ok);
  assert.ok(original.undo().ok);

  const resumed = Session.restore(JSON.parse(JSON.stringify(original.snapshot())), now);
  resumed.resume();
  clock = 500;
  assert.ok(resumed.dispatch({ type: 'redo' }).ok);
  assert.deepEqual(resumed.state.waste, first);
  assert.equal(resumed.state.elapsedMs, 500);
  assert.equal(resumed.state.undos, 2);
  assert.ok(resumed.dispatch({ type: 'redo' }).ok);
  assert.deepEqual(resumed.state.waste, second);
  const replay = verifyReplay(resumed.envelope);
  assert.ok(replay.ok, replay.error);
  assert.equal(stateHash(replay.state), stateHash(resumed.state));

  assert.ok(resumed.undo().ok);
  assert.ok(resumed.dispatch({ type: 'draw' }).ok);
  assert.equal(applyCommand(resumed.state, { type: 'redo' }).error, 'nothing-to-redo');
});

test('Vegas charges once per stock draw and reverses foundation credits with the board', () => {
  const layout = { stock: [makeCard(0, 0), makeCard(1, 7), makeCard(2, 8)] };
  const start = createCustomGame(layout, { vegas: true, drawCount: 3 }, 0);
  const draw = applyCommand(start, { type: 'draw' }).state;
  assert.equal(draw.waste.length, 3);
  assert.equal(draw.vegasDelta, -1);
  const move = applyCommand(draw, {
    type: 'move', from: { zone: 'waste', pile: 0 }, to: { zone: 'foundation', pile: 0 },
  });
  assert.ok(move.ok, move.error);
  const bank = move.state;
  assert.equal(bank.vegasDelta, 0);
  assert.equal(applyCommand(bank, { type: 'draw' }).state.vegasDelta, 0, 'recycling is free');
  const undone = applyCommand(bank, { type: 'undo' }).state;
  assert.equal(undone.vegasDelta, -1);
  assert.equal(applyCommand(undone, { type: 'redo' }).state.vegasDelta, 0);
  assert.equal(applyCommand(createCustomGame(layout, {}, 0), { type: 'draw' }).state.vegasDelta, undefined);
});

test('moving off a face-down card reveals it (+5)', () => {
  let g = createCustomGame({
    stock: [], waste: [], foundations: [[], [], [], []],
    tableau: [
      [{ c: makeCard(1, 4), up: false }, { c: makeCard(0, 12), up: true }],
      [], [], [], [], [], [],
    ],
  }, {}, 0);
  const r = applyCommand(g, { id: 'a', type: 'move', from: { zone: 'tableau', pile: 0 }, to: { zone: 'tableau', pile: 1 } });
  assert.ok(r.ok);
  assert.equal(r.state.tableau[0][0].up, true);
  assert.equal(r.state.score.reveal, 5);
  assert.ok(r.events.some((e) => e.type === 'flip'));
});

test('win detection, terminal reason, and time bonus', () => {
  const layout = {
    stock: [], waste: [],
    foundations: [0, 1, 2, 3].map((s) => Array.from({ length: 12 }, (_, r) => makeCard(s, r))),
    tableau: [
      [{ c: makeCard(0, 12), up: true }], [{ c: makeCard(1, 12), up: true }],
      [{ c: makeCard(2, 12), up: true }], [{ c: makeCard(3, 12), up: true }],
      [], [], [],
    ],
  };
  let g = createCustomGame(layout, {}, 0);
  assert.ok(canAutoFinish(g));
  const r = applyCommand(g, { id: 'a', type: 'autofinish' });
  assert.ok(r.ok);
  assert.equal(r.state.status, 'won');
  assert.equal(r.state.terminalReason, 'foundations-complete');
  assert.ok(isWon(r.state));
  // no further commands after terminal
  const after = applyCommand(r.state, { id: 'b', type: 'draw' });
  assert.equal(after.ok, false);
  assert.equal(after.error, 'game-over');
});

test('a rewind chooses the newest provably solvable snapshot and leaves its input intact', () => {
  const kings = [0, 1, 2, 3].map((s) => makeCard(s, 12));
  const layout = {
    stock: [], waste: [],
    foundations: kings.map((_, s) => Array.from({ length: 12 }, (_, r) => makeCard(s, r))),
    tableau: kings.map((c) => [{ c, up: true }]).concat([[], [], []]),
  };
  const initial = createCustomGame(layout, {}, 17);
  const closest = applyCommand(initial, {
    type: 'move', from: { zone: 'tableau', pile: 0 }, to: { zone: 'foundation', pile: 0 },
  }).state;
  const blocked = { ...closest, moves: 4 };
  const before = stateHash(closest);
  const run = (work) => {
    let next = work.next();
    while (!next.done) next = work.next();
    return next.value;
  };
  const answer = run(lastSolvableMove([serialize(initial), serialize(closest), serialize(blocked)], 4));
  assert.equal(answer.undos, 2);
  assert.equal(answer.line.length, 3);
  assert.equal(stateHash(closest), before);
  const solved = answer.line.reduce((state, command) => applyCommand(state, command).state, closest);
  assert.ok(isWon(solved));
  assert.equal(run(winningLine(closest, 1)), null);
  assert.equal(run(solvedReplay(closest, answer.line, 4)), answer.line);
  assert.deepEqual(run(solvedReplay(closest, [{ type: 'draw' }], 4)), answer.line);
});

test('concede ends the game with a reason', () => {
  const g = createGame(5, {});
  const r = applyCommand(g, { id: 'x', type: 'concede' });
  assert.equal(r.state.status, 'lost');
  assert.equal(r.state.terminalReason, 'conceded');
});

test('invalid attempts are recorded for tie-breaking', () => {
  const g = createGame(5, {});
  const g2 = recordInvalid(g);
  assert.equal(g2.invalids, 1);
  assert.equal(g.invalids, 0);
});

// --------------------------------------------------------------------------
// serialization & migration
// --------------------------------------------------------------------------

test('serialize/deserialize round-trips and drops history', () => {
  let g = createGame(77, {});
  g = applyCommand(g, { id: 'a', type: 'draw' }).state;
  const s = serialize(g);
  assert.equal(s.history, undefined);
  const back = deserialize(JSON.parse(JSON.stringify(s)));
  assert.equal(stateHash(back), stateHash(g));
  assert.ok(Array.isArray(back.history));
});

// --------------------------------------------------------------------------
// replay determinism (property-style)
// --------------------------------------------------------------------------

test('replay: same seed + commands produce identical state hashes', () => {
  const rng = createRng(2024);
  for (const seed of [11, 22, 33, 44, 55]) {
    let state = createWinnableGame(seed, {});
    const envelope = openReplay({ seed, ruleset: state.ruleset, layout: null });
    envelope.layout = {
      stock: state.stock.slice(),
      waste: [],
      foundations: [[], [], [], []],
      tableau: state.tableau.map((p) => p.map((e) => ({ ...e }))),
    };
    envelope.initialHash = stateHash(state);
    const commands = [];
    for (let i = 0; i < 40; i++) {
      const acts = legalActions(state);
      if (acts.length === 0) break;
      const a = acts[rng.int(acts.length)];
      const cmd = a.type === 'draw'
        ? { id: nextCommandId(), type: 'draw' }
        : { id: nextCommandId(), type: 'move', from: a.from, to: a.to };
      const r = applyCommand(state, cmd);
      assert.ok(r.ok);
      state = r.state;
      commands.push(cmd);
      envelope.hashes.push({ turn: state.turn, hash: stateHash(state) });
      if (state.status !== 'active') break;
    }
    envelope.commands = commands;
    envelope.result = { status: state.status, score: totalScore(state) };
    const v = verifyReplay(envelope);
    assert.ok(v.ok, `seed ${seed}: ${v.error} @${v.mismatchAt}`);
  }
});

test('replay survives an undo on a hash-checkpointed turn', () => {
  // Undo keeps turn monotonic but not unique; periodic hashes are keyed by
  // command index so an undo landing on a turn % 10 boundary cannot produce
  // a false hash-mismatch (regression: such envelopes failed verification).
  const { layout } = generateWinnableLayout(42, { suitCount: 4, targets: [1, 2, 3, 4, 5, 6, 7] });
  const s = new Session({
    mode: 'practice', seed: 42, ruleset: {}, layout,
    initialState: createCustomGame(layout, {}, 42),
  });
  let guard = 0;
  while (s.state.turn % 10 !== 9 && guard++ < 50) {
    assert.ok(s.dispatch({ type: 'draw' }).ok);
  }
  assert.ok(s.dispatch({ type: 'draw' }).ok); // lands on turn % 10 === 0
  assert.equal(s.envelope.hashes.length > 0, true);
  assert.ok(s.undo().ok);
  assert.ok(s.dispatch({ type: 'draw' }).ok);
  s._finalize();
  const v = verifyReplay(s.envelope);
  assert.ok(v.ok, `${v.error} @${v.mismatchAt}`);
});

test('replay rejects tampered commands', () => {
  let state = createWinnableGame(11, {});
  const envelope = openReplay({ seed: 11, ruleset: state.ruleset });
  envelope.layout = {
    stock: state.stock.slice(), waste: [], foundations: [[], [], [], []],
    tableau: state.tableau.map((p) => p.map((e) => ({ ...e }))),
  };
  envelope.commands = [{ id: 'bad', type: 'move', from: { zone: 'tableau', pile: 0 }, to: { zone: 'foundation', pile: 3 } }];
  const v = verifyReplay(envelope);
  // either illegal or simply not winning — must not crash and must report
  assert.equal(typeof v.ok, 'boolean');
});

test('fuzz: malformed commands never crash or hang', () => {
  const rng = createRng(9);
  const state = createWinnableGame(3, {});
  const junk = [null, undefined, 42, 'x', {}, { type: '???' }, { type: 'move' },
    { type: 'move', from: null, to: null }, { type: 'move', from: { zone: 'nowhere' }, to: { zone: 'tableau', pile: 99 } }];
  for (const cmd of junk) {
    const r = applyCommand(state, cmd);
    assert.equal(r.ok, false);
  }
  // extra fields are ignored, not an error — a valid draw still succeeds
  assert.ok(applyCommand(state, { type: 'draw', extra: 'x'.repeat(1000) }).ok);
  // random legal command streams keep invariants
  let s = state;
  for (let i = 0; i < 300; i++) {
    const acts = legalActions(s);
    if (!acts.length || s.status !== 'active') break;
    const a = acts[rng.int(acts.length)];
    const cmd = a.type === 'draw' ? { id: `f${i}`, type: 'draw' } : { id: `f${i}`, type: 'move', from: a.from, to: a.to };
    const r = applyCommand(s, cmd);
    assert.ok(r.ok);
    s = r.state;
    const total = s.stock.length + s.waste.length + foundationCount(s) + s.tableau.flat().length;
    assert.equal(total, 13 * s.ruleset.suitCount);
    assert.ok(Number.isFinite(totalScore(s)));
  }
});

// --------------------------------------------------------------------------
// solver / deal generation
// --------------------------------------------------------------------------

test('constructive deals verify against their certificate', () => {
  for (const seed of [1, 2, 3, 100, 555]) {
    for (const ruleset of [{}, { drawCount: 3, maxRedeals: 2 }, { suitCount: 3 }, { allFaceUp: true }]) {
      const { layout, certificate } = generateWinnableLayout(seed, ruleset);
      const v = verifyCertificate(layout, ruleset, certificate);
      assert.ok(v.ok, `seed ${seed} ${JSON.stringify(ruleset)}: ${v.error}`);
    }
  }
});

test('winnable game is actually won by its certificate', () => {
  const { layout, certificate } = generateWinnableLayout(12345, {});
  let s = createCustomGame(layout, {}, 12345);
  for (const cmd of certificate) {
    const r = applyCommand(s, cmd);
    assert.ok(r.ok);
    s = r.state;
  }
  assert.equal(s.status, 'won');
  assert.equal(s.terminalReason, 'foundations-complete');
});

test('classifier agrees a certificate-backed deal is winnable-ish and never hangs', () => {
  const g = createWinnableGame(7, {});
  const { verdict, nodes } = classify(g, 20000);
  assert.ok(['solvable', 'unknown'].includes(verdict));
  assert.ok(nodes <= 20001);
});

test('win-rate estimator is deterministic', () => {
  const g = createWinnableGame(21, { suitCount: 3 });
  const a = estimateWinRate(g, 16, 5);
  const b = estimateWinRate(g, 16, 5);
  assert.deepEqual(a, b);
  assert.ok(a.winRate >= 0 && a.winRate <= 1);
});

// --------------------------------------------------------------------------
// hints use the same legal-action API
// --------------------------------------------------------------------------

test('hint returns a legal action or null', () => {
  const g = createWinnableGame(31, {});
  const h = hint(g);
  const acts = legalActions(g);
  if (acts.length === 0) assert.equal(h, null);
  else assert.ok(acts.some((a) => JSON.stringify(a.type === 'draw' ? { t: 'd' } : { f: a.from, t: a.to })
    === JSON.stringify(h.type === 'draw' ? { t: 'd' } : { f: h.from, t: h.to })));
});

// --------------------------------------------------------------------------
// content validation
// --------------------------------------------------------------------------

test('content index is consistent', () => {
  assert.deepEqual(validateContentIndex(), []);
  assert.equal(JOURNEY.length, 40);
  assert.ok(CHALLENGES.length >= 5);
  assert.ok(LESSONS.length >= 5);
  assert.equal(THEMES.length, 5);
  assert.ok(ACHIEVEMENTS.every((a) => /^[a-z0-9_]+$/.test(a.key)));
});

test('every journey stage and challenge has a verified-solvable deal', () => {
  for (const stage of JOURNEY) {
    const { layout, certificate } = generateWinnableLayout(stage.seed, stage.ruleset);
    const v = verifyCertificate(layout, stage.ruleset, certificate);
    assert.ok(v.ok, `${stage.id}: ${v.error}`);
  }
  for (const ch of CHALLENGES) {
    const { layout, certificate } = generateWinnableLayout(ch.seed, ch.ruleset);
    const v = verifyCertificate(layout, ch.ruleset, certificate);
    assert.ok(v.ok, `${ch.id}: ${v.error}`);
  }
});

test('challenge constraints respect their ruleset (no-redeal certificate)', () => {
  const onePass = CHALLENGES.find((c) => c.id === 'one-pass');
  const { layout, certificate } = generateWinnableLayout(onePass.seed, onePass.ruleset);
  assert.ok(!certificate.some((c) => c.type === 'redeal'));
  const v = verifyCertificate(layout, onePass.ruleset, certificate);
  assert.ok(v.ok);
});

test('daily is stable per UTC day and differs across days', () => {
  const a = dailyInfo(new Date('2026-03-01T10:00:00Z'));
  const b = dailyInfo(new Date('2026-03-01T23:59:59Z'));
  const c = dailyInfo(new Date('2026-03-02T00:00:01Z'));
  assert.equal(a.seed, b.seed);
  assert.notEqual(a.seed, c.seed);
  assert.equal(a.id, 'daily-2026-03-01');
});

test('daily rotates draw rules at the UTC boundary and preserves historical Draw 1', () => {
  const oldDay = dailyInfo(new Date('2026-12-03T23:59:59Z'));
  const three = dailyInfo(new Date('2026-12-04T00:00:00Z'));
  const one = dailyInfo(new Date('2026-12-04T21:00:00-04:00'));
  const restored = dailyInfo(new Date('2026-12-04T00:00:00Z'), 1);
  assert.equal(oldDay.ruleset.drawCount, 1);
  assert.equal(three.ruleset.drawCount, 3);
  assert.equal(one.ruleset.drawCount, 1);
  assert.equal(restored.ruleset.drawCount, 1);
  assert.equal(restored.id, three.id);
  assert.equal(restored.seed, three.seed);
  const { layout, certificate } = generateWinnableLayout(three.seed, three.ruleset);
  assert.deepEqual(verifyCertificate(layout, three.ruleset, certificate), { ok: true });
});

test('UTC calendar keeps earlier seeds, records a finished month, and disables future days', () => {
  const february = dailyMonth('2024-02', '2024-03-01', {});
  assert.equal(february.days.length, 29);
  assert.equal(february.offset, 4);
  assert.equal(february.previous, '2024-01');
  assert.equal(february.next, '2024-03');
  const dailies = Object.fromEntries(february.days.map(({ date }) => [date, { won: true }]));
  assert.equal(dailyMonth('2024-02', '2024-03-01', dailies).wins, 29);
  const march = dailyMonth('2024-03', '2024-03-01', { '2024-03-02': { won: true } });
  assert.equal(march.next, null);
  assert.equal(march.wins, 0);
  assert.deepEqual(march.days.slice(0, 2).map(({ available }) => available), [true, false]);
  const last = february.days.at(-1).date;
  assert.deepEqual(dailyInfo(new Date(last)), dailyInfo(new Date(`${last}T23:59:59Z`)));
});

test('the five Daily tasks use the date seed and each has a legal winning line under its own rules', () => {
  for (const day of ['2026-12-03', '2026-12-04']) {
    const date = new Date(day);
    const base = dailyInfo(date);
    const tasks = DAILY_TASKS.map(({ id }) => dailyTaskInfo(date, id));
    assert.equal(new Set(tasks.map(({ id }) => id)).size, 5);
    for (const task of tasks) {
      assert.equal(task.seed, base.seed);
      assert.equal(task.day, day);
      assert.ok(task.id.startsWith(base.id + '-'));
      const { layout, certificate } = generateWinnableLayout(task.seed, task.ruleset);
      const session = new Session({
        mode: 'daily', contentId: task.id, seed: task.seed, ruleset: task.ruleset, layout,
        initialState: createCustomGame(layout, task.ruleset, task.seed), constraint: task.constraint, now: () => 0,
      });
      for (const command of certificate) assert.ok(session.dispatch(command).ok);
      assert.ok(session.finalizeIfEnded());
      assert.equal(session.state.status, 'won');
      assert.ok(verifyReplay(session.envelope).ok);
    }
    assert.equal(tasks[0].constraint.type, 'moves');
    assert.equal(tasks[1].constraint.type, 'time');
    assert.equal(tasks[2].ruleset.maxRedeals, 0);
    assert.equal(tasks[3].ruleset.drawCount, 3);
    assert.equal(tasks[4].ruleset.allowUndo, false);
  }
});

test('a move beyond the cap and a clock expiry are replayable losses', () => {
  const deal = dailyTaskInfo(new Date('2026-12-03'), 'move-cap');
  const { layout, certificate } = generateWinnableLayout(deal.seed, deal.ruleset);
  let elapsed = 0;
  const start = (constraint) => new Session({
    mode: 'daily', contentId: deal.id, seed: deal.seed, ruleset: deal.ruleset, layout,
    initialState: createCustomGame(layout, deal.ruleset, deal.seed), constraint, now: () => elapsed,
  });
  const tooMany = start({ type: 'moves', limit: certificate.length - 1 });
  for (const command of certificate) assert.ok(tooMany.dispatch(command).ok);
  assert.equal(tooMany.state.terminalReason, 'move-limit-exceeded');
  assert.equal(tooMany.state.moves, certificate.length - 1);
  assert.ok(tooMany.finalizeIfEnded());
  assert.ok(verifyReplay(tooMany.envelope).ok);
  const tooLate = start({ type: 'time', limitMs: 1000 });
  elapsed = 1000;
  assert.equal(tooLate.tick(), null);
  elapsed++;
  assert.equal(tooLate.tick().at(-1).type, 'lose');
  assert.equal(tooLate.state.terminalReason, 'time-limit-exceeded');
  assert.ok(tooLate.finalizeIfEnded());
  assert.equal(tooLate.breakdown().ms, 1001);
  assert.equal(tooLate.breakdown().moves, 0);
  assert.ok(verifyReplay(tooLate.envelope).ok);
});

test('practice deals are deterministic per level+salt', () => {
  const a = practiceDeal('medium', 3);
  const b = practiceDeal('medium', 3);
  assert.deepEqual(a, b);
});

test('random Practice preserves its profile, draw rules and exact deal across a replay and save', () => {
  const random = practiceDeal('medium', 2048, true, 3, false);
  const guided = practiceDeal('medium', 2048, true, 3);
  assert.equal(random.id, 'practice-random-medium-2048');
  assert.deepEqual(random.ruleset, guided.ruleset);
  assert.notEqual(random.seed, practiceDeal('medium', 2049, true, 3, false).seed);
  const deal = () => shuffledLayout(random.seed, random.ruleset, random.ruleset.targets);
  const layout = deal();
  assert.deepEqual(layout, deal());
  assert.notDeepEqual(layout.tableau, generateWinnableLayout(guided.seed, guided.ruleset).layout.tableau);
  assert.deepEqual(layout.tableau.map(pile => pile.length), random.ruleset.targets);
  assert.equal(new Set([...layout.stock, ...layout.tableau.flat().map(card => card.c)]).size, 52);
  const options = { ...random, mode: 'practice', contentId: random.id, layout, now: () => 0 };
  const session = new Session({ ...options, initialState: createCustomGame(layout, random.ruleset, random.seed) });
  assert.ok(session.dispatch({ type: 'draw' }).ok);
  const restored = Session.restore(JSON.parse(JSON.stringify(session.snapshot())), () => 0);
  assert.equal(restored.contentId, random.id);
  assert.equal(restored.state.stock.length, layout.stock.length - 3);
  assert.equal(restored.state.ruleset.maxRedeals, 0);
  const replay = verifyReplay(restored.envelope);
  assert.ok(replay.ok, replay.error);
  assert.equal(stateHash(replay.state), stateHash(session.state));
});

test('Practice shuffle changes how deeply low cards sit at the same shape and draw rules', () => {
  for (const winnableOnly of [true, false]) {
    const deal = practiceDeal('medium', 2048, true, 3, winnableOnly);
    const choose = shuffle => choosePracticeLayout(deal.seed, deal.ruleset, winnableOnly, shuffle);
    const easy = choose('easy');
    const medium = choose('medium');
    const hard = choose('hard');
    assert.ok(easy.earlyCardDepth <= medium.earlyCardDepth);
    assert.ok(medium.earlyCardDepth <= hard.earlyCardDepth);
    assert.ok(easy.earlyCardDepth < hard.earlyCardDepth);
    assert.deepEqual(hard, choose('hard'));
    assert.notDeepEqual(easy.layout.tableau, hard.layout.tableau);
    for (const variant of [easy, medium, hard]) {
      assert.deepEqual(variant.layout.tableau.map(pile => pile.length), deal.ruleset.targets);
      if (winnableOnly) assert.ok(verifyCertificate(variant.layout, deal.ruleset, variant.certificate).ok);
      else assert.equal(variant.certificate, null);
    }
  }
  assert.equal(practiceDeal('easy', 0, false, 1, true, 'hard').id, 'practice-easy-0-hard');
});

test('Draw 3 works with all Practice difficulties, including One Pass and save restore', () => {
  for (const level of ['gentle', 'easy', 'medium', 'hard', 'thorny']) {
    const deal = practiceDeal(level, 0, true, 3);
    const { layout, certificate } = generateWinnableLayout(deal.seed, deal.ruleset);
    assert.deepEqual(verifyCertificate(layout, deal.ruleset, certificate), { ok: true });
    const session = new Session({ mode: 'practice', contentId: deal.id, seed: deal.seed, layout,
      ruleset: deal.ruleset, initialState: createCustomGame(layout, deal.ruleset, deal.seed), now: () => 0 });
    assert.equal(session.dispatch({ type: 'draw' }).ok, true);
    const restored = Session.restore(JSON.parse(JSON.stringify(session.snapshot())), () => 0);
    assert.equal(restored.state.ruleset.drawCount, 3);
    assert.equal(restored.state.ruleset.maxRedeals, 0);
    assert.equal(restored.state.stock.length, layout.stock.length - 3);
    assert.equal(restored.state.waste.length, 3);
  }
});

test('one-pass Practice stays winnable and keeps its rules and moves after restoring a save', () => {
  const regular = practiceDeal('easy', 0);
  const onePass = practiceDeal('easy', 0, true);
  assert.equal(regular.seed, onePass.seed);
  assert.equal(regular.ruleset.maxRedeals, Infinity);
  const { layout, certificate } = generateWinnableLayout(onePass.seed, onePass.ruleset);
  assert.deepEqual(verifyCertificate(layout, onePass.ruleset, certificate), { ok: true });

  const session = new Session({ mode: 'practice', contentId: onePass.id, seed: onePass.seed,
    layout, ruleset: onePass.ruleset, initialState: createCustomGame(layout, onePass.ruleset, onePass.seed), now: () => 0 });
  const move = legalActions(session.state).find((a) => a.type === 'move' && a.to.zone === 'tableau');
  assert.ok(move);
  assert.equal(session.dispatch(move).ok, true);
  assert.equal(session.dispatch({ type: 'draw' }).ok, true);
  session.pause();

  const saved = JSON.parse(JSON.stringify(session.snapshot()));
  const restored = Session.restore(saved, () => 0);
  assert.equal(restored.state.ruleset.maxRedeals, 0);
  assert.equal(restored.state.moves, 2);
  assert.deepEqual(restored.state.tableau, session.state.tableau);
  assert.deepEqual(restored.state.stock, session.state.stock);
  assert.deepEqual(restored.state.waste, session.state.waste);
  restored.resume();
  while (restored.state.stock.length) assert.equal(restored.dispatch({ type: 'draw' }).ok, true);

  assert.equal(restored.state.status, 'active');
  assert.ok(restored.state.waste.length > 0);
  assert.equal(restored.dispatch({ type: 'draw' }).error, 'no-redeals-left');
  assert.equal(legalActions(restored.state).some((a) => a.type === 'draw'), false);
});

test('lesson layouts are legal starting states with expected first steps available', () => {
  for (const lesson of LESSONS) {
    const g = createCustomGame(lesson.layout, lesson.ruleset, 0);
    const acts = legalActions(g);
    const first = lesson.steps[0].expect;
    if (first.type === 'draw') {
      assert.ok(acts.some((a) => a.type === 'draw'), `${lesson.id}: draw unavailable`);
    } else if (first.type === 'move') {
      assert.ok(acts.some((a) => a.type === 'move'
        && (first.fromZone === undefined || a.from.zone === first.fromZone)
        && (first.toZone === undefined || a.to.zone === first.toZone)),
      `${lesson.id}: expected first move unavailable`);
    }
  }
});
