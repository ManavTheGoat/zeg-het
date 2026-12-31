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
    return { app: 'zeg-het', v: 1, progress: {}, replies: {}, mine: [], session: null, queue: null, nextId: 1, settings: { voice: 'pim', perDay: 10, reps: 3, speed: 1, pause: 1, focus: null, speech: null, replySecs: 6 } };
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

  // Progress can mention sentences this version doesn't have; those are kept but never shown.
  function knownIds(state, packs) {
    var ids = {};
    packs.forEach(function (p) { p.items.forEach(function (i) { ids[i.id] = true; }); });
    state.mine.forEach(function (i) { ids[i.id] = true; });
    return ids;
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
    var known = knownIds(state, packs);
    var due = dueIds(state, today).filter(function (id) { return known[id]; }).slice(0, RECALL_CAP);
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

  // ---- speech check ----
  var SMALL = 'nul een twee drie vier vijf zes zeven acht negen tien elf twaalf dertien veertien vijftien zestien zeventien achttien negentien twintig'.split(' ');
  // Forms that sound alike or mean the same; the phone picks one at random.
  var SAME = { jij: 'je', wij: 'we', zij: 'ze', mij: 'me', "'t": 'het', "m'n": 'mijn', "z'n": 'zijn', "'n": 'een', ok: 'oke' };
  function words(text) {
    return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019`]/g, "'")
      .split(/[^a-z0-9']+/).map(function (w) {
        if (SAME[w]) return SAME[w];
        w = w.replace(/'/g, '');
        return /^\d+$/.test(w) && SMALL[+w] ? SMALL[+w] : SAME[w] || w;
      }).filter(Boolean);
  }

  // Compare what the phone heard with the sentence. alternatives: its guesses, best first.
  // Returns { ok, heard, words: [{ text, ok }] }.
  function checkSpeech(sentence, alternatives) {
    var shown = sentence.split(/\s+/).filter(function (w) { return words(w).length; });
    var want = [];  // one entry per comparable word, pointing at the shown word
    shown.forEach(function (w, i) { words(w).forEach(function (k) { want.push({ k: k, i: i }); }); });
    var best = null;
    alternatives.forEach(function (alt) {
      var got = sameSplits(words(alt), want.map(function (w) { return w.k; }));
      var hit = commonWords(want.map(function (w) { return w.k; }), got);
      var score = hit.filter(Boolean).length - Math.max(0, got.length - hit.filter(Boolean).length);
      if (!best || score > best.score) best = { score: score, heard: alt, hit: hit, extra: got.length - hit.filter(Boolean).length };
    });
    var bad = {};
    want.forEach(function (w, n) { if (!best || !best.hit[n]) bad[w.i] = true; });
    return { ok: !!best && !best.extra && !Object.keys(bad).length, heard: best ? best.heard : '',
      words: shown.map(function (w, i) { return { text: w, ok: !bad[i] }; }) };
  }

  // "wifi wachtwoord" for "wifiwachtwoord", and the other way round, is a spelling matter.
  function sameSplits(got, want) {
    var out = [];
    for (var i = 0; i < got.length; i++) {
      var pair = got[i] + (got[i + 1] || '');
      if (i + 1 < got.length && want.indexOf(pair) >= 0 && want.indexOf(got[i]) < 0) { out.push(pair); i++; continue; }
      var cut = -1;
      for (var j = 0; j + 1 < want.length; j++) if (want[j] + want[j + 1] === got[i]) cut = j;
      if (cut >= 0 && want.indexOf(got[i]) < 0) out.push(want[cut], want[cut + 1]); else out.push(got[i]);
    }
    return out;
  }

  // Which wanted words were heard, in order (longest common subsequence).
  function commonWords(a, b) {
    var t = [], i, j, hit = a.map(function () { return false; });
    for (i = a.length; i >= 0; i--) for (t[i] = [], j = b.length; j >= 0; j--)
      t[i][j] = i === a.length || j === b.length ? 0 : a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    for (i = 0, j = 0; i < a.length && j < b.length;) {
      if (a[i] === b[j]) { hit[i] = true; i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
    }
    return hit;
  }

  // ---- quick replies ----
  // Missed ones first, then new ones in order, then the ones answered longest ago.
  function pickReplies(state, all, n) {
    var rank = function (q) { var r = state.replies[q.id]; return !r ? 1 : r.ok ? 2 : 0; };
    return all.map(function (q, i) { return { q: q, i: i, r: rank(q), last: (state.replies[q.id] || {}).last || 0 }; })
      .sort(function (a, b) { return a.r - b.r || a.last - b.last || a.i - b.i; })
      .slice(0, n).map(function (x) { return x.q.id; });
  }
  function gradeReply(state, id, ok, now) { state.replies[id] = { ok: ok, last: now }; }

  // ---- backup ----
  // Returns { state } or { error: 'not-a-backup' | 'newer' }. Never trusts the file's contents.
  function readBackup(text) {
    var o, isObj = function (x) { return !!x && typeof x === 'object' && !Array.isArray(x); };
    try { o = JSON.parse(text); } catch (e) { return { error: 'not-a-backup' }; }
    if (!isObj(o) || !isObj(o.progress) || !Array.isArray(o.mine) || typeof o.v !== 'number') return { error: 'not-a-backup' };
    if (o.v > 1) return { error: 'newer' };
    var s = newState(), max = 0, base = newState().settings;
    Object.keys(o.progress).forEach(function (id) {
      var p = o.progress[id];
      if (isObj(p) && Number.isInteger(p.box) && p.box >= 0 && Number.isInteger(p.due))
        s.progress[id] = { box: Math.min(p.box, MAX_BOX), due: p.due, last: Number.isInteger(p.last) ? p.last : null, u: true };
    });
    o.mine.forEach(function (i) {
      if (!isObj(i) || !/^m\d+$/.test(i.id) || typeof i.en !== 'string' || typeof i.nl !== 'string' || !i.nl.trim()) return;
      if (s.mine.some(function (x) { return x.id === i.id; })) return;
      max = Math.max(max, +i.id.slice(1));
      s.mine.push({ id: i.id, topic: String(i.topic || 'Myself'), en: i.en, nl: i.nl }); // audio is made again
    });
    s.nextId = max + 1;
    if (isObj(o.replies)) Object.keys(o.replies).forEach(function (id) {
      var r = o.replies[id]; if (isObj(r)) s.replies[id] = { ok: !!r.ok, last: Number(r.last) || 0 };
    });
    if (isObj(o.settings)) Object.keys(base).forEach(function (k) {
      if (base[k] !== null && typeof o.settings[k] === typeof base[k]) s.settings[k] = o.settings[k];
    });
    if (s.settings.voice !== 'ronnie') s.settings.voice = 'pim';
    return { state: s };
  }

  return { knownIds: knownIds, checkSpeech: checkSpeech, pickReplies: pickReplies, gradeReply: gradeReply, readBackup: readBackup, dayOf: dayOf, newState: newState, restore: restore, introduce: introduce, grade: grade, canSay: canSay,
    pickNew: pickNew, dueIds: dueIds, startSession: startSession, currentSession: currentSession, repeatIds: repeatIds,
    answerCard: answerCard, finishRepeat: finishRepeat, answerRecall: answerRecall, removeMine: removeMine,
    buildQueue: buildQueue, parsePairs: parsePairs, splitSentences: splitSentences, RECALL_CAP: RECALL_CAP };
})();
if (typeof module !== 'undefined') module.exports = Logic;
