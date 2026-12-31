const test = require('node:test'), assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const A = path.join(__dirname, '../app/src/main/assets');
const L = require(path.join(A, 'logic.js'));
const pack = (id, n) => ({ id, title: id, items: Array.from({ length: n }, (_, i) => ({ id: id + i, en: 'e', nl: 'n' })) });
const packs = [pack('a', 8), pack('b', 8)];

test('learning day turns over at 04:00', () => {
  const d = (h, m, day = 5) => L.dayOf(new Date(2026, 2, day, h, m));
  assert.equal(d(23, 0), d(3, 59, 6)); assert.equal(d(3, 59) + 1, d(4, 0));
});
test('right answers space out, a miss comes back tomorrow', () => {
  const s = L.newState(); let day = 100; const gaps = [];
  for (let i = 0; i < 8; i++) { L.grade(s, 'x', true, day); gaps.push(s.progress.x.due - day); day = s.progress.x.due; }
  assert.deepEqual(gaps, [1, 2, 4, 8, 16, 35, 35, 35]);
  L.grade(s, 'x', false, day); assert.equal(s.progress.x.due, day + 1); assert.equal(L.canSay(s, 'x'), false);
});
test('answering twice in one day does not count twice', () => {
  const s = L.newState(); L.grade(s, 'x', true, 1); L.grade(s, 'x', true, 1);
  assert.equal(L.canSay(s, 'x'), false); L.grade(s, 'x', true, 2); assert.equal(L.canSay(s, 'x'), true);
  L.grade(s, 'y', false, 1); L.grade(s, 'y', true, 1); assert.equal(s.progress.y.due, 2);
});
test('new sentences mix own ones with packs, focus pack first', () => {
  const s = L.newState(); s.settings.focus = 'b';
  assert.deepEqual(L.pickNew(s, packs, 3), ['b0', 'b1', 'b2']);
  s.mine = [1, 2, 3, 4].map(i => ({ id: 'm' + i }));
  assert.deepEqual(L.pickNew(s, packs, 4), ['m1', 'm2', 'b0', 'b1']);
  assert.deepEqual(L.pickNew(s, [], 4), ['m1', 'm2', 'm3', 'm4']);
});
function finish(s, today, miss = 0) {
  let n = 0;
  while (s.session.stage !== 'done') {
    assert.ok(++n < 500, 'session never ends');
    if (s.session.stage === 'learn') L.answerCard(s, true, today);
    else if (s.session.stage === 'repeat') L.finishRepeat(s);
    else L.answerRecall(s, !(miss-- > 0), today);
  }
}
test('a full session runs to the end and survives saving halfway', () => {
  let s = L.newState(); s.settings.perDay = 7; L.startSession(s, packs, 10);
  assert.equal(s.session.cards.length, 14); L.answerCard(s, true, 10);
  s = L.restore(JSON.parse(JSON.stringify(s))); assert.equal(L.currentSession(s, 10).cards.length, 13);
  finish(s, 10, 2);
  assert.equal(Object.keys(s.progress).length, 7); assert.equal(s.session.right, 7); assert.ok(s.session.missed.length);
  assert.equal(L.dueIds(s, 10).length, 0); assert.equal(L.dueIds(s, 11).length, 7);
});
test('unfinished session: next day starts fresh and loses nothing', () => {
  const s = L.newState(); s.settings.perDay = 5; L.startSession(s, packs, 10);
  for (let i = 0; i < 6; i++) L.answerCard(s, true, 10); // one sentence introduced
  assert.equal(L.currentSession(s, 11), null); L.startSession(s, packs, 11);
  assert.ok(s.session.recall.includes('a0')); assert.deepEqual(s.session.fresh, ['a1', 'a2', 'a3', 'a4', 'a5']);
});
test('nothing new and nothing due is simply done', () => {
  const s = L.newState(); L.startSession(s, [], 1); assert.equal(s.session.stage, 'done');
});
test('"not yet" brings the card back', () => {
  const s = L.newState(); L.startSession(s, packs, 1, 1); L.answerCard(s, true, 1); L.answerCard(s, false, 1);
  assert.equal(s.session.cards.length, 1); assert.equal(s.progress.a0, undefined);
});
test('deleting an own sentence mid-session', () => {
  const s = L.newState(); s.mine = [{ id: 'm1' }]; L.startSession(s, [], 1); L.removeMine(s, 'm1');
  assert.equal(s.session.stage, 'done'); assert.equal(s.mine.length, 0);
});
test('audio queue: modes, slower speech means longer pauses, missing clips skipped', () => {
  const clip = (i, l) => ({ src: l + i.id, ms: 1000 }), set = { reps: 3, speed: 1, pause: 1 }, it = [{ id: 1 }];
  assert.deepEqual(L.buildQueue('recall', it, set, clip).map(x => x.src), ['en1', 'nl1']);
  assert.deepEqual(L.buildQueue('understand', it, set, clip).map(x => x.phase), ['nl', 'en', 'nl']);
  assert.equal(L.buildQueue('repeat', it, set, clip).length, 3); assert.equal(L.buildQueue('review', it, set, clip).length, 1);
  assert.ok(L.buildQueue('repeat', it, { ...set, speed: 0.5 }, clip)[0].gap > L.buildQueue('repeat', it, set, clip)[0].gap);
  assert.deepEqual(L.buildQueue('review', it, set, () => ({ src: null, ms: 0 })), []);
});
test('pasted pairs: numbering, tables, tabs, junk', () => {
  const r = L.parsePairs('English | Dutch\n--- | ---\n1. I am here. | Ik ben hier.\n\n- Yes.\tJa.\n| No. | Nee. |\nA = B\n```\nno dutch here\n3 beers, please | 3 bier, graag');
  assert.deepEqual(r.pairs.map(p => p.nl), ['Ik ben hier.', 'Ja.', 'Nee.', 'B', '3 bier, graag']);
  assert.equal(r.pairs[4].en, '3 beers, please'); assert.deepEqual(r.bad, ['no dutch here']);
});
test('typed English is split into sentences', () => {
  assert.deepEqual(L.splitSentences("I live here. Do you?\nI'm a cook\n\n!!"), ['I live here.', 'Do you?', "I'm a cook"]);
});
test('damaged or old saved data still loads', () => {
  assert.equal(L.restore(null).settings.perDay, 10);
  const s = L.restore({ progress: { a: { box: 1 } }, settings: { perDay: 5 } });
  assert.equal(s.settings.perDay, 5); assert.equal(s.settings.voice, 'pim'); assert.deepEqual(s.mine, []);
});
test('content: 300 unique sentences, every clip present and a sensible length', () => {
  const items = require(path.join(A, 'data.js')).flatMap(p => p.items);
  assert.equal(items.length, 300); assert.equal(new Set(items.map(i => i.id)).size, 300);
  for (const i of items) for (const v of ['pim', 'ronnie', 'en']) {
    assert.ok(fs.statSync(path.join(A, 'audio', v, i.id + '.ogg')).size > 500, v + i.id);
    assert.ok(i.ms[v] > 300 && i.ms[v] < 9000, `${v} ${i.id} ${i.ms[v]}`);
  }
});
