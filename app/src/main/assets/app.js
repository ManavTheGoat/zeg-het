'use strict';
// ---- phone bridge ----
var waiting = {}, callNo = 0;
window.onNative = function (id, r) { var f = waiting[id]; delete waiting[id]; if (f) f(r); };
function ask(name, args, limit) {
  return new Promise(function (done) {
    var id = 'c' + (++callNo); waiting[id] = done;
    setTimeout(function () { window.onNative(id, { error: 'timeout' }); }, limit || 30000);
    Native[name].apply(Native, [id].concat(args || []));
  });
}

// ---- state ----
var state;
try { state = Logic.restore(JSON.parse(Native.load() || 'null')); } catch (e) { state = Logic.newState(); }
var STARTER = [].concat.apply([], PACKS.map(function (p) { return p.items; }));
var byId = {}; STARTER.forEach(function (i) { byId[i.id] = i; });
REPLIES.forEach(function (q) { [q].concat(q.answers).forEach(function (i) { byId[i.id] = i; }); });
function item(id) { return byId[id] || state.mine.filter(function (i) { return i.id === id; })[0]; }
function today() { return Logic.dayOf(new Date()); }
function save() { if (!Native.save(JSON.stringify(state))) toast('Couldn\'t save. Is your phone storage full?'); }
function clip(it, lang) {
  if (byId[it.id]) { var v = lang === 'en' ? 'en' : state.settings.voice; return { src: 'asset:audio/' + v + '/' + it.id + '.ogg', ms: it.ms[v] }; }
  return it.ms && it.ms[lang] ? { src: 'file:' + fileOf(it, lang), ms: it.ms[lang] } : { src: null, ms: 0 };
}
function fileOf(it, lang) { return it.id + '-' + lang + '.wav'; }
function hear(it, lang, speed) {
  var c = clip(it, lang || 'nl');
  if (c.src) Native.playClip(c.src, speed || 1); else toast('This sentence has no audio yet. See My life.');
}

// ---- small view helpers ----
function h(tag, attrs) {
  var el = document.createElement(tag), kids = [].slice.call(arguments, 2);
  Object.keys(attrs || {}).forEach(function (k) {
    var v = attrs[k];
    if (k.slice(0, 2) === 'on') el[k] = v;
    else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
    else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v);
  });
  (function add(list) { list.forEach(function (c) { if (Array.isArray(c)) add(c); else if (c || c === 0) el.append(c); }); })(kids);
  return el;
}
function btn(label, fn, cls) { return h('button', { onclick: fn, class: cls || '' }, label); }
function nl(text) { return h('div', { class: 'sign nl', lang: 'nl' }, text); }
function en(text, big) { return h('div', { class: 'sign en' + (big ? ' big' : '') }, text); }
function pick(label, value, options, fn) {
  var s = h('select', { onchange: function () { fn(options[s.selectedIndex][0]); } }, options.map(function (o) { return h('option', {}, o[1]); }));
  s.selectedIndex = Math.max(0, options.findIndex(function (o) { return o[0] === value; }));
  return h('label', { class: 'field' }, h('span', {}, label), s);
}
function setting(key) { return function (v) { state.settings[key] = v; save(); }; }
var SPEEDS = [[0.7, '0.7×'], [0.8, '0.8×'], [0.9, '0.9×'], [1, 'Normal'], [1.1, '1.1×'], [1.25, '1.25×']];
var REPS = [[1, '1'], [2, '2'], [3, '3'], [5, '5']];
var toastTimer;
function toast(t) { var e = document.getElementById('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { e.classList.remove('on'); }, 3500); }

// ---- navigation ----
var tab = 'today', sub = null, ticker = null; // sub: a screen on top of the tab
var TABS = [['today', 'Today'], ['listen', 'Listen'], ['packs', 'Sentences'], ['mine', 'My life']];
var SCREENS = { today: todayView, listen: listenView, packs: packsView, mine: mineView, session: sessionView, pack: packView, add: addView, review: reviewView, player: playerView, replies: repliesView, restore: restoreView };
function draw(keepScroll) {
  clearInterval(ticker); ticker = null;
  var v = document.getElementById('view'), y = v.scrollTop, name = sub ? sub.name : tab;
  v.className = ['session', 'player', 'replies'].indexOf(name) >= 0 ? 'full' : '';
  v.replaceChildren.apply(v, [].concat(SCREENS[name](sub || {})).filter(Boolean));
  v.scrollTop = keepScroll ? y : 0;
  document.getElementById('nav').replaceChildren.apply(document.getElementById('nav'), v.className === 'full' ? [] : TABS.map(function (t) {
    return h('button', { 'aria-current': tab === t[0] ? 'page' : null, onclick: function () { tab = t[0]; sub = null; draw(); } }, t[1]);
  }));
}
function open(name, extra) { sub = Object.assign({ name: name }, extra); draw(); }
function close() {
  if (rec) { rec = null; ask('stopRecording'); }
  if (sub && sub.name === 'session') Native.player('stop');
  stopListening(); Native.hush();
  sub = null; draw();
}
window.onBack = function () { if (sub) { close(); return true; } if (tab !== 'today') { tab = 'today'; draw(); return true; } return false; };
window.onHide = function () {
  if (rec === 'on') { rec = null; draw(); }
  if (listening) { stopListening(); draw(); }
  if (sub && sub.name === 'replies' && sub.phase !== 'reveal' && sub.phase !== 'done') { nextRun(); Native.hush(); sub.phase = 'ready'; draw(); }
};
window.onShow = function () {
  if (voiceProblem) { voiceProblem = null; voiceAll(); }
  if (!sub && tab === 'today') draw(true); // the day may have changed
};
function topBar(title, right) { return h('div', { class: 'top' }, btn('Close', close, 'plain'), h('span', { class: 'soft' }, title), right || h('span', { style: 'width:52px' })); }

// ---- Today ----
function counts() {
  var known = Logic.knownIds(state, PACKS), ids = Object.keys(state.progress).filter(function (id) { return known[id]; });
  return { total: STARTER.length + state.mine.length, know: ids.length, say: ids.filter(function (id) { return Logic.canSay(state, id); }).length };
}
function meter(label, n, total) { return h('div', { class: 'meter' }, h('div', {}, h('span', {}, label), h('span', {}, n)), h('div', { class: 'bar' }, h('i', { style: 'width:' + (100 * n / total) + '%' }))); }
function todayView() {
  var c = counts(), s = Logic.currentSession(state, today()), known = Logic.knownIds(state, PACKS), due = Logic.dueIds(state, today()).filter(function (id) { return known[id]; }).length;
  var fresh = s ? s.fresh.length : Logic.pickNew(state, PACKS, state.settings.perDay).length;
  var done = s && s.stage === 'done', body;
  var line = function (label, right, off) { return h('li', { class: off ? 'off' : '' }, h('span', {}, label), h('span', {}, right)); };
  if (done) {
    body = [h('p', {}, 'Today\'s session is finished. Listen to your sentences while you walk, cook or travel.'),
      h('div', { class: 'stack' }, btn('Listen to what I\'ve learned', function () { tab = 'listen'; draw(); }, 'main wide'),
        btn('Learn 5 more', function () { Logic.startSession(state, PACKS, today(), 5); save(); open('session'); }, 'wide'))];
  } else {
    var st = s ? s.stage : 'learn';
    body = [h('ol', { class: 'stages' },
      line('New sentences', st === 'learn' ? fresh : 'Done', st !== 'learn'),
      line('Listen and repeat', st === 'recall' ? 'Done' : '', st === 'recall'),
      line('Say it from memory', s ? s.recall.length : Math.min(due, Logic.RECALL_CAP) + fresh)),
      btn(s ? 'Continue' : 'Start', function () {
        if (!Logic.currentSession(state, today())) { Logic.startSession(state, PACKS, today()); save(); }
        open('session');
      }, 'main wide')];
  }
  return [h('h1', {}, done ? 'Klaar voor vandaag' : 'Today'), body,
    h('h2', {}, 'Quick replies'),
    h('p', { class: 'soft' }, 'Someone asks you something in Dutch. Answer out loud before the time runs out.'),
    btn('Answer ' + ROUND + ' questions', startReplies, 'wide'),
    h('h2', {}, 'Your Dutch'),
    meter('I understand', c.know, c.total), meter('I can say from memory', c.say, c.total),
    h('p', { class: 'soft small' }, 'Out of ' + c.total + ' sentences. "Can say" means you got it right two times running, on different days.'),
    h('h2', {}, 'Settings'),
    pick('New sentences a day', state.settings.perDay, [[5, '5'], [10, '10'], [15, '15'], [20, '20'], [30, '30']], setting('perDay')),
    pick('Dutch voice', state.settings.voice, [['pim', 'Pim'], ['ronnie', 'Ronnie']], function (v) { setting('voice')(v); hear(byId['meet-01']); }),
    pick('Time to answer', state.settings.replySecs, [[4, '4 seconds'], [6, '6 seconds'], [10, '10 seconds'], [15, '15 seconds']], setting('replySecs')),
    Native.canListen() ? [pick('Check my speaking', state.settings.speech === true, [[true, 'On'], [false, 'Off']], setting('speech')), h('p', { class: 'soft small' }, SPEECH_NOTE)]
      : h('p', { class: 'soft small' }, 'This phone has no speech service, so the app can\'t check your speaking. You can still record yourself.'),
    h('h2', {}, 'Backup'),
    h('p', { class: 'soft' }, 'Save your progress and your own sentences to a file. You\'ll need it if you change phones or reinstall the app.'),
    h('div', { class: 'row' }, btn('Save a copy', saveCopy), btn('Restore a copy', restoreCopy))
  ].flat();
}

// ---- backup ----
function saveCopy() {
  save();
  var d = new Date(), two = function (n) { return (n < 10 ? '0' : '') + n; };
  ask('saveCopy', ['zeg-het-backup-' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '.json'], 600000).then(function (r) {
    if (r.ok) toast('Backup saved.');
    else if (r.error !== 'cancelled') toast('Couldn\'t save the backup. Try another folder.');
  });
}
function restoreCopy() {
  ask('openCopy', [], 600000).then(function (r) {
    if (r.error) { if (r.error !== 'cancelled') toast('Couldn\'t open that file.'); return; }
    var b = Logic.readBackup(r.text);
    if (b.error) toast(b.error === 'newer' ? 'That backup is from a newer version. Update the app first.' : 'That file isn\'t a Zeg het backup.');
    else open('restore', { backup: b.state });
  });
}
function restoreView(o) {
  var line = function (s) { return Object.keys(s.progress).length + ' sentences learned, ' + s.mine.length + ' of your own'; };
  return [topBar(''), h('h1', {}, 'Replace your progress?'),
    h('p', {}, h('b', {}, 'In the backup: '), line(o.backup)), h('p', {}, h('b', {}, 'On this phone now: '), line(state)),
    h('p', {}, 'What\'s on this phone now will be gone.'),
    h('div', { class: 'stack' }, btn('Replace with the backup', function () {
      Native.player('stop');
      state.mine.forEach(function (i) { ['nl', 'en'].forEach(function (l) { Native.deleteFile(fileOf(i, l)); }); });
      var speech = state.settings.speech;
      state = o.backup; state.settings.speech = speech; // consent belongs to this phone
      save(); voiceProblem = null; tab = 'today'; close(); toast('Backup restored.'); voiceAll();
    }, 'main wide'), btn('Keep what I have', close, 'wide'))];
}

// ---- speech check ----
var SPEECH_NOTE = 'Checking uses your phone\'s own speech service, which may send your voice to its maker, usually Google.';
var listening = false, said = null, runNo = 0; // runNo: answers from an earlier card are ignored
function nextRun() { listening = false; return ++runNo; }
function stopListening() { if (listening) { nextRun(); Native.hush(); } }
function speechOn() { return state.settings.speech !== false && Native.canListen(); }
function speechTrouble(error) {
  return { silence: 'I didn\'t hear anything clearly. Try again a bit louder.', network: 'The speech service needs internet right now.',
    language: 'Your phone\'s speech service doesn\'t have Dutch. Download it in the Google app\'s voice settings, or turn checking off.',
    permission: 'Allow the microphone, then try again.', 'service-permission': 'Allow the microphone for your phone\'s speech service, usually the Google app.' }[error] || 'The speech service isn\'t responding. Try again.';
}
function consent(then) {
  return [h('div', { class: 'mid' }, h('h1', {}, 'Let the app check what you say?'), h('p', {}, 'It shows what it heard and which words were different.'), h('p', { class: 'soft' }, SPEECH_NOTE + ' You can change this later under Today.')),
    h('div', { class: 'stack' }, btn('Check my speaking', function () { setting('speech')(true); then(); }, 'main wide'), btn('No, I\'ll judge myself', function () { setting('speech')(false); then(); }, 'wide'))];
}
function checkedSign(words) {
  return h('div', { class: 'sign nl', lang: 'nl' }, words.map(function (w, i) { return [i ? ' ' : '', w.ok ? w.text : h('u', {}, w.text)]; }));
}

// ---- quick replies ----
var ROUND = 10;
function startReplies() {
  Native.player('stop');
  open('replies', { ids: Logic.pickReplies(state, REPLIES, ROUND), pos: 0, right: 0, phase: 'ready' });
  if (state.settings.speech !== null || !Native.canListen()) askQuestion();
}
function askQuestion() {
  stopListening();
  var run = nextRun(), me = sub, q = item(me.ids[me.pos]), c = clip(q, 'nl');
  me.phase = 'question'; me.heard = null; me.trouble = null; me.text = false; draw(); hear(q);
  setTimeout(function () { if (run === runNo && sub === me) takeAnswer(me); }, c.ms + 400);
}
function takeAnswer(me) {
  var run = nextRun(), left = state.settings.replySecs * 1000, last = Date.now(), speaking = false;
  me.phase = 'answer'; draw();
  var reveal = function () { nextRun(); Native.hush(); me.phase = 'reveal'; draw(); };
  me.reveal = reveal;
  if (speechOn()) {
    listening = true;
    window.onSpeaking = function () { if (run === runNo) { speaking = true; document.querySelector('.cue').textContent = 'I\'m listening'; } };
    ask('listen', [], 40000).then(function (r) {
      if (run !== runNo || sub !== me) return;
      listening = false;
      if (r.heard) { me.heard = r.heard[0]; reveal(); }
      else if (r.error !== 'silence') me.trouble = speechTrouble(r.error); // the clock keeps running, so you can still answer
    });
  }
  ticker = setInterval(function () {
    if (run !== runNo) return;
    var now = Date.now(); if (!speaking) left -= now - last; last = now; // no cutting off mid-sentence
    var bar = document.querySelector('.bar i'); if (bar) bar.style.width = Math.max(0, left / state.settings.replySecs / 10) + '%';
    if (left <= 0) reveal();
  }, 100);
}
function repliesView(o) {
  if (state.settings.speech === null && Native.canListen()) return [topBar('Quick replies')].concat(consent(askQuestion));
  if (o.phase === 'done') return [topBar('Finished'), h('div', { class: 'mid' }, h('h1', {}, 'Goed gedaan!'),
    h('p', {}, 'You answered ' + o.right + ' of ' + o.ids.length + ' in time.' + (o.right < o.ids.length ? ' The others come first next time.' : ''))),
    h('div', { class: 'stack' }, btn('Answer ' + ROUND + ' more', startReplies, 'wide'), btn('Done', close, 'main wide'))];
  var q = item(o.ids[o.pos]), title = topBar('Question ' + (o.pos + 1) + ' of ' + o.ids.length);
  if (o.phase === 'ready') return [title, h('div', { class: 'mid' }, h('p', { class: 'cue' }, 'Ready for the question?')), btn('Continue', askQuestion, 'main wide')];
  if (o.phase !== 'reveal') return [title, h('div', { class: 'mid' }, o.text ? nl(q.nl) : h('p', { class: 'soft', style: 'text-align:center' }, 'The question is hidden, so you really have to listen.'),
    h('p', { class: 'cue' }, o.phase === 'question' ? 'Listen' : 'Answer out loud'), h('div', { class: 'bar' }, h('i', { style: 'width:100%' }))),
    h('div', { class: 'stack' }, h('div', { class: 'row' }, btn('Hear it again', askQuestion), !o.text && btn('Show question', function (e) {
      o.text = true; // change only the sign, so the clock keeps running
      document.querySelector('.mid').firstChild.replaceWith(nl(q.nl)); e.target.remove();
    })), btn('I\'ve answered', function () { (o.reveal || function () { nextRun(); o.phase = 'reveal'; draw(); })(); }, 'main wide'))];
  var next = function (ok) { return function () {
    Logic.gradeReply(state, q.id, ok, Date.now()); save(); if (ok) o.right++;
    o.reveal = null; Native.hush();
    if (++o.pos < o.ids.length) askQuestion(); else { o.phase = 'done'; draw(); }
  }; };
  return [title, h('div', { class: 'mid' }, h('div', { class: 'signs' }, nl(q.nl), en(q.en)),
    o.heard && h('p', {}, h('b', {}, 'I heard: '), h('span', { lang: 'nl' }, o.heard)), o.trouble && h('p', { class: 'bad' }, o.trouble),
    h('div', {}, h('p', { class: 'soft', style: 'margin-bottom:6px' }, 'You could say, for example (tap to hear):'), h('div', { class: 'list' }, q.answers.map(row)))),
    h('div', { class: 'row' }, btn('Couldn\'t answer', next(false)), btn('I answered', next(true), 'main'))];
}

// ---- session ----
var rec = null, shown = false, cardKey = '', asking = false; // rec: null | 'on' | 'saved'
function sessionView() {
  var s = state.session, day = s.day;
  if (s.stage === 'learn') return learnView(s, day);
  if (s.stage === 'repeat') return repeatView(s);
  if (s.stage === 'recall') return recallView(s, day);
  var n = s.missed.length;
  return [topBar('Finished'), h('div', { class: 'mid' }, h('h1', {}, 'Goed gedaan!'),
    h('p', {}, s.right ? 'You said ' + s.right + (s.right === 1 ? ' sentence' : ' sentences') + ' from memory' + (n ? '. ' + n + ' took more than one try and will come back tomorrow.' : ', all at the first try.') : 'Nothing is waiting for you today.')),
    btn('Done', close, 'main wide')];
}
function once(key, fn) { if (cardKey !== key) { cardKey = key; shown = false; rec = null; said = null; asking = false; stopListening(); fn(); } }
function learnView(s, day) {
  var c = s.cards[0], it = item(c.id), meet = c.kind === 'meet';
  once(day + c.kind + c.id + s.cards.length, function () { hear(it); });
  var next = function (ok) { return function () { Logic.answerCard(state, ok, day); save(); draw(); }; };
  return [topBar('New sentences, ' + s.cards.length + ' to go'),
    h('div', { class: 'mid' }, h('div', { class: 'signs' }, nl(it.nl), (meet || shown) && en(it.en)),
      h('p', { class: 'cue' }, meet ? 'Listen and read' : 'What does it mean?')),
    h('div', { class: 'stack' },
      h('div', { class: 'row' }, btn('Hear it', function () { hear(it); }), btn('Slowly', function () { hear(it, 'nl', 0.7); }),
        !meet && !shown && btn('Show English', function () { shown = true; draw(); })),
      meet ? btn('Next', next(true), 'main wide') : h('div', { class: 'row' }, btn('Not yet', next(false)), btn('I understand', next(true), 'main')))];
}
function repeatView() {
  var ids = Logic.repeatIds(state);
  var finish = function () { Native.player('stop'); Logic.finishRepeat(state); save(); draw(); };
  if (!sub.playing) {
    return [topBar('Listen and repeat'), h('div', { class: 'mid' },
      h('h1', {}, 'Say each sentence out loud'),
      h('p', {}, 'You hear a sentence, then there\'s a pause for you to repeat it. Copy the melody as well as the words.'),
      pick('Times per sentence', state.settings.reps, REPS, setting('reps')),
      pick('Speed', state.settings.speed, SPEEDS, setting('speed'))),
      h('div', { class: 'stack' }, btn('Start, ' + ids.length + ' sentences', function () { sub.playing = true; startQueue('repeat', ids, false); draw(); }, 'main wide'), btn('Skip for today', finish, 'plain'))];
  }
  return [topBar('Listen and repeat')].concat(playerBody(finish, 'Go on to saying it from memory'));
}
function recallView(s, day) {
  var id = s.recall[0], it = item(id);
  once(day + 'r' + id + s.recall.length + s.right + s.missed.length, function () {});
  var mark = function (ok) { return function () { rec = null; cardKey = ''; Logic.answerRecall(state, ok, day); save(); draw(); }; };
  var recBtn = btn(rec === 'on' ? 'Stop recording' : 'Record myself', function () {
    if (rec === 'on') { stopRec(); return; }
    ask('startRecording').then(function (r) {
      if (r.ok) rec = 'on';
      else toast(r.error === 'permission' ? 'Allow the microphone, then tap Record again.' : 'The microphone isn\'t available right now.');
      draw();
    });
  });
  var show = function () { stopListening(); (rec === 'on' ? stopRec() : Promise.resolve()).then(function () { shown = true; draw(); hear(it); }); };
  var speak = function () {
    if (state.settings.speech === null) { asking = true; draw(); return; }
    var run = nextRun(); listening = true; draw();
    ask('listen', [], 40000).then(function (r) {
      if (run !== runNo) return;
      listening = false;
      if (r.heard) { said = Logic.checkSpeech(it.nl, r.heard); shown = true; draw(); hear(it); }
      else { draw(); toast(speechTrouble(r.error)); }
    });
  };
  if (asking) return [topBar('From memory')].concat(consent(function () { asking = false; if (speechOn()) speak(); else draw(); }));
  var cue = rec === 'on' ? 'Recording…' : listening ? 'I\'m listening' : !shown ? 'Say it out loud in Dutch' : !said ? 'Did you say it like this?' : said.ok ? 'That\'s it!' : 'Not quite the same';
  return [topBar('From memory, ' + s.recall.length + ' to go'),
    h('div', { class: 'mid' }, h('div', { class: 'signs' }, en(it.en, !shown), shown && (said ? checkedSign(said.words) : nl(it.nl))),
      h('p', { class: 'cue' }, cue),
      said && !said.ok && h('p', { style: 'text-align:center' }, h('b', {}, 'I heard: '), h('span', { lang: 'nl' }, said.heard), h('br'), h('span', { class: 'soft small' }, 'The phone can mishear. You decide.'))),
    shown ? h('div', { class: 'stack' },
      h('div', { class: 'row' }, rec === 'saved' ? btn('Hear me', function () { Native.playClip('file:me.m4a', 1); }) : recBtn, btn('Hear Dutch', function () { hear(it); }), btn('Slowly', function () { hear(it, 'nl', 0.7); })),
      h('div', { class: 'row' }, btn('Missed it', mark(false), said && !said.ok ? 'main' : ''), btn('Said it', mark(true), said && !said.ok ? '' : 'main')))
      : listening ? btn('Cancel', function () { stopListening(); draw(); }, 'wide')
      : h('div', { class: 'stack' }, speechOn() ? btn('Speak', speak, 'main wide') : recBtn, btn('Show the Dutch', show, speechOn() ? 'wide' : 'main wide'))];
}
function stopRec() { return ask('stopRecording').then(function (r) { rec = r.ok ? 'saved' : null; if (!r.ok) toast('That recording was too short.'); draw(); }); }

// ---- audio player, shared by the session and Listen ----
function startQueue(mode, ids, loop) {
  var items = ids.map(item).filter(function (i) { return i && clip(i, 'nl').src; });
  if (!items.length) { toast('No audio to play yet.'); return false; }
  state.queue = { mode: mode, ids: items.map(function (i) { return i.id; }) }; save();
  heard = false; ended = false;
  Native.playQueue(JSON.stringify({ steps: Logic.buildQueue(mode, items, state.settings, clip), loop: loop, speed: state.settings.speed,
    titles: items.map(function (i) { return i.nl; }) }));
  return true;
}
var heard = false, ended = false; // heard: the service has started; ended: it ran to the end
function playerBody(finish, finishLabel) {
  var q = state.queue, signs = h('div', { class: 'signs' }), cue = h('p', { class: 'cue' }), pos = h('p', { class: 'soft small', style: 'text-align:center' }), last = '';
  var hideNl = q.mode === 'recall';
  var play = btn('Pause', function () { Native.player('toggle'); }, 'main');
  var controls = h('div', { class: 'row' }, btn('Previous', function () { Native.player('prev'); }), play, btn('Next', function () { Native.player('next'); }));
  var end = btn(finishLabel, finish, 'wide');
  function tick() {
    var p = JSON.parse(Native.playerState());
    if (p.active) heard = true;
    if (!p.active && heard && !ended) { ended = true; controls.style.visibility = 'hidden'; cue.textContent = 'That was the last one'; end.className = 'main wide'; return; }
    if (!p.active) return;
    var it = item(q.ids[p.idx]); if (!it) return;
    var key = p.idx + p.phase;
    if (key !== last) {
      last = key;
      signs.replaceChildren.apply(signs, hideNl && p.phase === 'en' ? [en(it.en, true)] : [nl(it.nl), en(it.en)]);
      pos.textContent = (p.idx + 1) + ' of ' + p.count;
    }
    play.textContent = p.playing ? 'Pause' : 'Play';
    cue.textContent = !p.playing ? 'Paused' : p.speaking ? (q.mode === 'shadow' ? 'Speak along' : 'Listen')
      : q.mode === 'repeat' || (hideNl && p.phase === 'en') ? 'Now you' : '';
  }
  ticker = setInterval(tick, 150); setTimeout(tick, 0);
  return [h('div', { class: 'mid' }, signs, cue, pos), h('div', { class: 'stack' }, controls, end)];
}
function playerView() { return [topBar('Listening')].concat(playerBody(function () { Native.player('stop'); close(); }, 'Stop')); }

// ---- Listen ----
var MODES = [['recall', 'Say it from memory', 'English, a pause for you, then the Dutch. The hardest and the most useful.'],
  ['repeat', 'Listen and repeat', 'Dutch, then a pause to copy it.'], ['shadow', 'Speak along', 'Each sentence twice without a pause. Talk over the voice.'],
  ['understand', 'With meaning', 'Dutch, English, Dutch. For sentences you don\'t know yet.'], ['review', 'Just listen', 'Only Dutch, one after another. For sentences you already know.']];
var listen = { from: null, mode: 'recall', loop: false };
function listenView() {
  var active = JSON.parse(Native.playerState()).active, known = Logic.knownIds(state, PACKS), learned = Object.keys(state.progress).filter(function (id) { return known[id]; });
  var sources = [];
  if (learned.length) sources.push(['learned', 'What I\'ve learned (' + learned.length + ')']);
  if (state.mine.length) sources.push(['mine', 'My life (' + state.mine.length + ')']);
  PACKS.forEach(function (p) { sources.push([p.id, p.title]); });
  if (!sources.some(function (s) { return s[0] === listen.from; })) listen.from = sources[0][0];
  return [h('h1', {}, 'Listen'), h('p', { class: 'soft' }, 'Keeps playing with your screen off.'),
    active && state.queue && h('div', { class: 'stack' }, btn('Back to what\'s playing', function () { heard = true; ended = false; open('player'); }, 'wide')),
    pick('Sentences', listen.from, sources, function (v) { listen.from = v; }),
    h('h2', {}, 'How'),
    h('div', { class: 'list' }, MODES.map(function (m) {
      return h('label', { class: 'opt' }, h('input', { type: 'radio', name: 'mode', checked: listen.mode === m[0], onchange: function () { listen.mode = m[0]; } }), h('span', {}, h('b', {}, m[1]), h('br'), h('span', { class: 'soft small' }, m[2])));
    })),
    h('div', { style: 'margin-top:14px' }, pick('Speed', state.settings.speed, SPEEDS, setting('speed')),
      pick('Pause for speaking', state.settings.pause, [[0.7, 'Short'], [1, 'Normal'], [1.5, 'Long'], [2.2, 'Very long']], setting('pause')),
      pick('Times to repeat', state.settings.reps, REPS, setting('reps')),
      pick('At the end', listen.loop, [[false, 'Stop'], [true, 'Start again']], function (v) { listen.loop = v; })),
    h('div', { style: 'margin-top:12px' }, btn('Play', function () {
      var ids = listen.from === 'learned' ? learned : (listen.from === 'mine' ? state.mine : PACKS.filter(function (p) { return p.id === listen.from; })[0].items).map(function (i) { return i.id; });
      if (startQueue(listen.mode, ids, listen.loop)) open('player');
    }, 'main wide'))].filter(Boolean);
}

// ---- Sentences ----
function statusOf(id) { return Logic.canSay(state, id) ? 'Can say' : state.progress[id] ? 'Understand' : ''; }
function packsView() {
  return [h('h1', {}, 'Sentences'), h('div', { class: 'list' }, PACKS.map(function (p) {
    var n = p.items.filter(function (i) { return state.progress[i.id]; }).length, s = p.items.filter(function (i) { return Logic.canSay(state, i.id); }).length;
    return h('button', { class: 'item', onclick: function () { open('pack', { pack: p }); } },
      h('span', {}, h('b', {}, p.title), h('span', { class: 'soft small' }, n ? n + ' understood, ' + s + ' can say' : p.items.length + ' sentences')),
      state.settings.focus === p.id && h('span', { class: 'tag small' }, 'Up next'));
  }))];
}
function row(it) {
  return h('button', { class: 'item', onclick: function () { hear(it); } }, h('span', {}, h('b', { lang: 'nl' }, it.nl), h('span', { class: 'soft small' }, it.en)), h('span', { class: 'tag small soft' }, statusOf(it.id)));
}
function packView(o) {
  var on = state.settings.focus === o.pack.id;
  return [topBar(''), h('h1', {}, o.pack.title), h('p', { class: 'soft' }, 'Tap a sentence to hear it.'),
    btn(on ? 'New sentences come from here first' : 'Learn this pack next', function () { state.settings.focus = on ? null : o.pack.id; save(); draw(true); }, on ? 'wide' : 'main wide'),
    h('div', { class: 'list', style: 'margin-top:14px' }, o.pack.items.map(row))];
}

// ---- My life ----
var TOPICS = [['Myself', 'Who are you? Where are you from? What are you like?'], ['Work or study', 'What do you do all day? What do you like or hate about it?'],
  ['Why I\'m learning Dutch', 'Why Dutch? How are you learning it? How is it going?'], ['Where I live', 'Which city? Who with? What\'s it like?'],
  ['Places and travel', 'Where have you been? Where do you want to go?'], ['Family and friends', 'Who matters to you? What are they like?'],
  ['Hobbies', 'What do you do for fun? How often? How did you start?'], ['My stories', 'Which story do you always end up telling?'], ['Everyday thoughts', 'What did you say or think today?']];
var voiceProblem = null, voicing = false;
function unvoiced() { return state.mine.filter(function (i) { return !(i.ms && i.ms.nl); }); }
async function voiceAll() {
  if (voicing) return; voicing = true;
  try {
    for (;;) {
      var it = state.mine.filter(function (i) { return !i.failed && !(i.ms && i.ms.nl && i.ms.en); })[0];
      if (!it) break;
      var lang = it.ms && it.ms.nl ? 'en' : 'nl', text = it[lang];
      var r = await ask('speakToFile', [text, lang, fileOf(it, lang)]);
      if (item(it.id) !== it) { Native.deleteFile(fileOf(it, lang)); continue; } // deleted meanwhile
      if (it[lang] !== text) continue; // edited meanwhile, voice it again
      if (r.ms) { it.ms = it.ms || {}; it.ms[lang] = r.ms; }
      else if (lang === 'nl') { voiceProblem = r.error; break; }
      else it.failed = true; // English audio is optional
      save();
    }
  } finally { voicing = false; if (!sub && tab === 'mine') draw(true); }
}
function mineView() {
  var left = unvoiced().length, groups = TOPICS.map(function (t) { return [t, state.mine.filter(function (i) { return i.topic === t[0]; })]; });
  return [h('h1', {}, 'My life'),
    h('p', {}, 'The sentences you really say, about you. These get you talking fastest.'),
    left > 0 && h('div', { class: 'note' }, voiceProblem
      ? [h('p', {}, voiceProblem === 'no-voice' || voiceProblem === 'no-engine' ? 'Your phone has no Dutch voice yet, so ' + left + ' of your sentences have no sound. Install Dutch (Netherlands), then come back here.' : 'Making the audio failed for ' + left + ' of your sentences.'),
        h('div', { class: 'row' }, btn('Install voice', function () { Native.installVoice(); }), btn('Try again', function () { voiceProblem = null; voiceAll(); draw(true); }))]
      : 'Making audio for ' + left + (left === 1 ? ' sentence…' : ' sentences…')),
    groups.map(function (g) {
      return h('section', {}, h('h2', {}, g[0][0]), !g[1].length && h('p', { class: 'soft' }, g[0][1]),
        g[1].length > 0 && h('div', { class: 'list' }, g[1].map(function (i) {
          var r = row(i); r.onclick = function () { open('review', { edit: i }); }; return r;
        })),
        btn('Add sentences', function () { draft = { topic: g[0][0], text: '', paste: '' }; open('add'); }, 'plain'));
    })].flat().filter(Boolean);
}
var draft = { topic: 'Myself', text: '', paste: '' };
function aiPrompt() {
  return 'I am a beginner learning Dutch. Topic: ' + draft.topic + '.\n' + (draft.text.trim() ? 'This is what I want to be able to say:\n"""\n' + draft.text.trim() + '\n"""\nRewrite it' : 'First ask me 5 short questions about this topic. Then turn my answers') +
    ' into short, simple sentences of at most 8 words each, in the first person. Translate each one into natural spoken Dutch as people say it in the Netherlands.\nAnswer with one sentence per line in exactly this form, and nothing else:\nEnglish sentence | Dutch sentence';
}
function addView() {
  var hint = TOPICS.filter(function (t) { return t[0] === draft.topic; })[0][1];
  var a = h('textarea', { 'aria-label': 'English sentences', placeholder: hint, value: draft.text, oninput: function () { draft.text = a.value; } });
  var b = h('textarea', { 'aria-label': 'Pasted answer', placeholder: 'I live with two friends. | Ik woon met twee vrienden.', value: draft.paste, oninput: function () { draft.paste = b.value; } });
  var go = btn('Translate on my phone', async function () {
    var list = Logic.splitSentences(draft.text);
    if (!list.length) { toast('Write a sentence first.'); return; }
    go.disabled = true; var out = [], mine = sub;
    for (var i = 0; i < list.length; i++) {
      go.textContent = 'Translating ' + (i + 1) + ' of ' + list.length + '…';
      var r = await ask('translate', [list[i]], 180000);
      if (sub !== mine) return;
      if (r.error) { go.disabled = false; go.textContent = 'Translate on my phone'; toast('Couldn\'t translate. The first time needs internet to download the translator.'); return; }
      out.push({ en: list[i], nl: r.text });
    }
    open('review', { pairs: out });
  }, 'main wide');
  return [topBar(''), h('h1', {}, draft.topic), h('p', {}, 'Write what you\'d say in English, in short sentences. Or tap the microphone on your keyboard and just talk.'), a,
    h('div', { style: 'margin:12px 0 0' }, go),
    h('h2', {}, 'Better: use an AI chat'),
    h('p', {}, 'The phone translator can sound stiff. An AI chat such as Claude or ChatGPT usually gives more natural Dutch. Copy the request, send it there, and paste the answer here.'),
    btn('Copy the request', function () { Native.copy(aiPrompt()); toast('Copied. Paste it into your AI chat.'); }, 'wide'),
    h('div', { style: 'margin:12px 0' }, b),
    btn('Use the pasted answer', function () {
      var r = Logic.parsePairs(draft.paste);
      if (!r.pairs.length) { toast('No sentences found. Each line should be: English | Dutch'); return; }
      open('review', { pairs: r.pairs, bad: r.bad });
    }, 'wide')];
}
function reviewView(o) {
  var pairs = o.edit ? [{ en: o.edit.en, nl: o.edit.nl }] : o.pairs;
  var box = function (p, k, label) { var i = h('input', { type: 'text', 'aria-label': label, lang: k, value: p[k], oninput: function () { p[k] = i.value; } }); return i; };
  var cards = pairs.map(function (p) {
    var c = h('div', { class: 'pair' }, box(p, 'en', 'English'), box(p, 'nl', 'Dutch'), !o.edit && btn('Leave out', function () { p.out = true; c.remove(); }, 'plain'));
    return c;
  });
  var saveAll = function () {
    var ok = pairs.filter(function (p) { return !p.out && p.en.trim() && p.nl.trim(); });
    if (!ok.length) { toast('Both the English and the Dutch need text.'); return; }
    if (o.edit) {
      ['en', 'nl'].forEach(function (k) { var t = ok[0][k].trim(); if (t !== o.edit[k]) { o.edit[k] = t; if (o.edit.ms) delete o.edit.ms[k]; delete o.edit.failed; } });
    } else {
      ok.forEach(function (p) { state.mine.push({ id: 'm' + state.nextId++, topic: draft.topic, en: p.en.trim(), nl: p.nl.trim() }); });
      toast(ok.length + (ok.length === 1 ? ' sentence saved.' : ' sentences saved.'));
    }
    save(); tab = 'mine'; sub = null; draw(); voiceAll();
  };
  return [topBar(''), h('h1', {}, o.edit ? 'Edit sentence' : 'Check the Dutch'),
    !o.edit && h('p', {}, 'Change anything that looks wrong before you learn it by heart.'),
    o.bad && o.bad.length > 0 && h('p', { class: 'bad' }, 'Skipped ' + o.bad.length + (o.bad.length === 1 ? ' line' : ' lines') + ' not written as "English | Dutch": ' + o.bad.slice(0, 3).join(' / ')),
    h('div', { class: 'stack' }, cards, o.edit && btn('Hear it', function () { hear(o.edit); }), btn('Save', saveAll, 'main wide'),
      o.edit && btn(o.sure ? 'Tap again to delete' : 'Delete', function () {
        if (!o.sure) { o.sure = true; draw(true); return; }
        ['nl', 'en'].forEach(function (l) { Native.deleteFile(fileOf(o.edit, l)); });
        Logic.removeMine(state, o.edit.id); save(); sub = null; draw();
      }, 'plain'))].filter(Boolean);
}

// ---- start ----
state.mine.forEach(function (i) { // after a restore onto a new phone the text is back but the audio isn't
  ['nl', 'en'].forEach(function (l) { if (i.ms && i.ms[l] && !Native.hasFile(fileOf(i, l))) delete i.ms[l]; });
});
draw(); voiceAll();
