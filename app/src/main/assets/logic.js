// Learning rules. No screen or phone code here, so tests can run it directly.
var Logic = (function () {
  var GAPS = [1, 1, 2, 4, 8, 16, 35]; // days until the next recall, by box
  var MAX_BOX = GAPS.length - 1;
  var SAY_BOX = 2;                    // right on two different days in a row
  var RECALL_CAP = 60;

  // The learning day turns over at 04:00 local time.
  function dayOf(date) {
    var d = new Date(date.getTime());
    d.setHours(d.getHours() - 4);
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }

  function newState() {
    return { v: 1, progress: {}, mine: [], session: null, queue: null, nextId: 1, settings: { voice: 'pim', perDay: 10, reps: 3, speed: 1, pause: 1, focus: null } };
  }

  // Fill in anything a saved file from an older version lacks.
  function restore(saved) {
    var s = newState();
    if (!saved || typeof saved !== 'object') return s;
    Object.keys(s).forEach(function (k) { if (saved[k] !== undefined && saved[k] !== null) s[k] = saved[k]; });
    s.settings = Object.assign(newState().settings, saved.settings || {});
    return s;
  }

  // progress[id] = { box, due, last, u }; u = understands it by ear
  function introduce(state, id, today) {
    if (!state.progress[id]) state.progress[id] = { box: 0, due: today, last: null, u: true };
  }

  function grade(state, id, ok, today) {
    introduce(state, id, today);
    var p = state.progress[id];
    if (!ok) { p.box = 0; p.due = today + 1; p.last = today; return; }
    if (p.last === today) return; // a second try on the same day doesn't count as a new day
    p.box = Math.min(p.box + 1, MAX_BOX);
    p.due = today + GAPS[p.box];
    p.last = today;
  }

  function canSay(state, id) { var p = state.progress[id]; return !!p && p.box >= SAY_BOX; }

  // Half from the learner's own sentences, the rest from the packs, focus pack first.
  function pickNew(state, packs, n) {
    var fresh = function (i) { return !state.progress[i.id]; };
    var mine = state.mine.filter(fresh);
    var ordered = packs.slice().sort(function (a, b) {
      return (b.id === state.settings.focus) - (a.id === state.settings.focus);
    });
    var starter = [];
    ordered.forEach(function (p) { starter = starter.concat(p.items.filter(fresh)); });
    var m = Math.min(mine.length, Math.max(Math.ceil(n / 2), n - starter.length));
    return mine.slice(0, m).concat(starter.slice(0, n - m)).map(function (i) { return i.id; });
  }

  function dueIds(state, today) {
    return Object.keys(state.progress)
      .filter(function (id) { return state.progress[id].due <= today; })
      .sort(function (a, b) { return state.progress[a].due - state.progress[b].due || state.progress[a].box - state.progress[b].box; });
  }

  // Stage 1 cards: five with the English shown, then the same five without it.
  function learnCards(ids) {
    var out = [];
    for (var i = 0; i < ids.length; i += 5) {
      var part = ids.slice(i, i + 5);
      part.forEach(function (id) { out.push({ id: id, kind: 'meet' }); });
      part.forEach(function (id) { out.push({ id: id, kind: 'check' }); });
    }
    return out;
  }

  function startSession(state, packs, today, extra) {
    var fresh = pickNew(state, packs, extra === undefined ? state.settings.perDay : extra);
    var due = dueIds(state, today).slice(0, RECALL_CAP);
    state.session = {
      day: today, fresh: fresh, stage: 'learn', cards: learnCards(fresh),
      recall: due.concat(fresh), total: due.length + fresh.length, right: 0, missed: []
    };
    advance(state);
    return state.session;
  }

  // Move past stages with nothing left in them.
  function advance(state) {
    var s = state.session;
    if (s.stage === 'learn' && !s.cards.length) s.stage = 'repeat';
    if (s.stage === 'repeat' && !repeatIds(state).length) s.stage = 'recall';
    if (s.stage === 'recall' && !s.recall.length) s.stage = 'done';
  }

  // Finish today's session if there is one, otherwise null.
  function currentSession(state, today) {
    return state.session && state.session.day === today ? state.session : null;
  }

  // Stage 2: today's new sentences plus the shakiest ones already met.
  function repeatIds(state) {
    var fresh = state.session.fresh;
    var weak = state.session.recall.filter(function (id) {
      return fresh.indexOf(id) < 0 && state.progress[id] && state.progress[id].box <= 1;
    }).slice(0, 10);
    return fresh.concat(weak);
  }

  function answerCard(state, understood, today) {
    var s = state.session, card = s.cards.shift();
    if (card.kind === 'check') {
      if (understood) introduce(state, card.id, today);
      else s.cards.splice(Math.min(3, s.cards.length), 0, card);
    }
    advance(state);
  }

  function finishRepeat(state) { state.session.stage = 'recall'; advance(state); }

  function answerRecall(state, ok, today) {
    var s = state.session, id = s.recall.shift();
    grade(state, id, ok, today);
    if (ok) s.right++;
    else {
      if (s.missed.indexOf(id) < 0) s.missed.push(id);
      s.recall.splice(Math.min(4, s.recall.length), 0, id); // comes back shortly
    }
    advance(state);
  }

  // Remove an own sentence everywhere, including a session in progress.
  function removeMine(state, id) {
    var keep = function (x) { return x !== id; };
    state.mine = state.mine.filter(function (i) { return i.id !== id; });
    delete state.progress[id];
    var s = state.session;
    if (s) {
      s.fresh = s.fresh.filter(keep); s.recall = s.recall.filter(keep); s.missed = s.missed.filter(keep);
      s.cards = s.cards.filter(function (c) { return c.id !== id; });
      advance(state);
    }
  }

  // Audio steps: { src, gap, idx, phase }. Gaps are real milliseconds after the clip.
  // clip(item, 'nl'|'en') returns { src, ms }.
  function buildQueue(mode, items, set, clip) {
    var steps = [], speed = set.speed || 1;
    items.forEach(function (it, idx) {
      var nl = clip(it, 'nl'), en = clip(it, 'en');
      var speak = Math.round((nl.ms * 1.3 / speed + 700) * (set.pause || 1));
      var think = Math.round((nl.ms * 1.5 / speed + 1500) * (set.pause || 1));
      var add = function (c, gap, phase) { if (c.src) steps.push({ src: c.src, gap: gap, idx: idx, phase: phase }); };
      var k;
      if (mode === 'understand') { add(nl, 400, 'nl'); add(en, 400, 'en'); add(nl, 900, 'nl'); }
      else if (mode === 'repeat') { for (k = 0; k < set.reps; k++) add(nl, speak, 'nl'); }
      else if (mode === 'shadow') { add(nl, 150, 'nl'); add(nl, 350, 'nl'); }
      else if (mode === 'recall') { add(en, think, 'en'); add(nl, 1200, 'nl'); }
      else { add(nl, 350, 'nl'); }
    });
    return steps;
  }

  // Pasted lines: "English | Dutch", tab or " = " also work. Numbering and bullets are dropped.
  function parsePairs(text) {
    var pairs = [], bad = [];
    text.split(/\r?\n/).forEach(function (raw) {
      var line = raw.replace(/^\s*(?:\d+[.)]\s+|[-*•]\s+)/, '').trim();
      if (/^\|.*\|$/.test(line)) line = line.slice(1, -1).trim(); // markdown table row
      if (!line || /^[`|\s:=-]+$/.test(line) || /^```/.test(line)) return;
      if (/^english\s*[|\t=]\s*dutch$/i.test(line)) return;
      var m = line.split(/\s*\|\s*|\t+|\s+=\s+/);
      if (m.length === 2 && m[0].trim() && m[1].trim()) pairs.push({ en: m[0].trim(), nl: m[1].trim() });
      else bad.push(raw.trim());
    });
    return { pairs: pairs, bad: bad };
  }

  // Split typed English into sentences, one per line or by punctuation.
  function splitSentences(text) {
    return (text.match(/[^.!?\n]+(?:[.!?]+|(?=\n)|$)/g) || [])
      .map(function (s) { return s.trim(); }).filter(function (s) { return /[a-z0-9]/i.test(s); });
  }

  return { dayOf: dayOf, newState: newState, restore: restore, introduce: introduce, grade: grade, canSay: canSay,
    pickNew: pickNew, dueIds: dueIds, startSession: startSession, currentSession: currentSession, repeatIds: repeatIds,
    answerCard: answerCard, finishRepeat: finishRepeat, answerRecall: answerRecall, removeMine: removeMine,
    buildQueue: buildQueue, parsePairs: parsePairs, splitSentences: splitSentences, RECALL_CAP: RECALL_CAP };
})();
if (typeof module !== 'undefined') module.exports = Logic;
