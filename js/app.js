/* NGSL 721 단어 체크 — plain script, no build step.
   State lives in localStorage; when the page runs as a Claude artifact it is also
   copied to the viewer's private db document so it follows them across devices. */
(function () {
  'use strict';

  // ───────── data ─────────
  var WORDS = window.NGSL.map(function (r, i) {
    return { w: r[0], ko: r[1], def: r[2], i: i, sec: r[0][0].toUpperCase(), ex: (window.NGSL_EX || {})[r[0]] || null };
  });
  var SECS = [];
  var bySec = {};
  WORDS.forEach(function (x) {
    if (!bySec[x.sec]) { bySec[x.sec] = []; SECS.push(x.sec); }
    bySec[x.sec].push(x);
  });
  var TOTAL = WORDS.length;
  var byWord = {};
  WORDS.forEach(function (x) { byWord[x.w] = x; });

  var KEY = 'ngsl721.v1';
  var DAY = 86400000;
  var GOAL = 10;            // actions a day that keep the streak
  var PASS = 80;            // section test pass mark
  var GAPS = [0, 1, 2, 4, 7, 14]; // days until the next review, by box

  var QUOTES = [
    '매일 쓰는 단어는 늘 거기서 거기예요.',
    '외우지 말고 걸러내세요.',
    '단어 하나로 외우면 입에서 안 나와요. 문장에 붙어 있어야 나와요.',
    '주말에 몰아서 100개 보는 것보다, 매일 한 섹션이 훨씬 세요.',
    '리스트는 끝이 아니라 출발선이에요.',
    '전부 다 하려고 하지 마세요. 오늘은 섹션 하나만.'
  ];

  // ───────── helpers ─────────
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function today() {
    var d = new Date();
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
  }
  function keyOf(n) { return new Date(n * DAY).toISOString().slice(0, 10); }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function pct(a, b) { return b ? Math.round((100 * a) / b) : 0; }

  // ───────── state ─────────
  function blank() {
    return { v: 1, w: {}, days: {}, xp: 0, tests: [], secBest: {}, badges: {}, rev: 'en', updatedAt: 0 };
  }
  function parseState(text) {
    try {
      var s = typeof text === 'string' ? JSON.parse(text) : text;
      if (s && s.v === 1 && s.w && typeof s.w === 'object') return Object.assign(blank(), s);
    } catch (e) { /* not ours */ }
    return null;
  }
  var state = blank();
  try { state = parseState(localStorage.getItem(KEY)) || blank(); } catch (e) { /* storage blocked */ }

  function localSave() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage blocked */ }
  }
  function save() {
    state.updatedAt = Date.now();
    localSave();
    cloudPush();
  }

  function rec(w) { return state.w[w] || (state.w[w] = {}); }
  function statusOf(w) { return (state.w[w] || {}).s; }
  function setKnown(w) { var r = rec(w); r.s = 'k'; delete r.b; delete r.d; }
  function setChecked(w) { var r = rec(w); r.s = 'c'; r.b = 1; r.d = today(); }

  // Count an activity: n cards or questions, and the XP they earn.
  function bump(n, xp) {
    var k = keyOf(today());
    state.days[k] = (state.days[k] || 0) + n;
    state.xp += xp;
    save();
    checkBadges();
  }

  function stats() {
    var t = today();
    var per = {};
    SECS.forEach(function (s) { per[s] = { total: bySec[s].length, seen: 0, known: 0, checked: 0, mastered: 0 }; });
    var o = { per: per, seen: 0, known: 0, checked: 0, mastered: 0, notes: 0, due: [] };
    WORDS.forEach(function (x) {
      var r = state.w[x.w];
      if (!r) return;
      if (r.n) o.notes++;
      if (!r.s) return;
      var p = per[x.sec];
      o.seen++; p.seen++;
      if (r.s === 'k') { o.known++; p.known++; }
      else if (r.s === 'm') { o.mastered++; p.mastered++; }
      else { o.checked++; p.checked++; if ((r.d || 0) <= t) o.due.push(x); }
    });
    o.got = o.known + o.mastered;
    o.passed = 0; o.cur = null;
    SECS.forEach(function (s) {
      var p = per[s];
      p.sorted = p.seen === p.total;
      p.best = state.secBest[s];
      p.pass = (p.best || 0) >= PASS;
      p.done = p.sorted && p.pass;
      if (p.pass) o.passed++;
      if (!p.done && !o.cur) o.cur = s;
    });
    o.doneSecs = SECS.filter(function (s) { return per[s].done; }).length;
    var ok = function (n) { return (state.days[keyOf(n)] || 0) >= GOAL; };
    o.todayCount = state.days[keyOf(t)] || 0;
    var n = ok(t) ? t : t - 1;
    o.streak = 0;
    while (ok(n)) { o.streak++; n--; }
    var nums = Object.keys(state.days).filter(function (k) { return state.days[k] >= GOAL; })
      .map(function (k) { return Math.round(Date.parse(k) / DAY); }).sort(function (a, b) { return a - b; });
    var run = 0; o.best = 0;
    nums.forEach(function (v, i) { run = i && v === nums[i - 1] + 1 ? run + 1 : 1; if (run > o.best) o.best = run; });
    o.level = Math.floor(Math.sqrt(state.xp / 40)) + 1;
    o.lvFrom = 40 * (o.level - 1) * (o.level - 1);
    o.lvTo = 40 * o.level * o.level;
    o.perfect = state.tests.some(function (x) { return x.score === x.total; });
    return o;
  }

  // ───────── badges ─────────
  var BADGES = [
    { id: 'first', mk: '1', nm: '첫 체크', ds: '첫 단어를 걸러냈어요', ok: function (s) { return s.seen > 0; } },
    { id: 's3', mk: '3일', nm: '사흘 연속', ds: '3일 연속 학습', ok: function (s) { return s.best >= 3; } },
    { id: 's7', mk: '7일', nm: '일주일 연속', ds: '7일 연속 학습', ok: function (s) { return s.best >= 7; } },
    { id: 's14', mk: '14일', nm: '2주 연속', ds: '14일 연속 학습', ok: function (s) { return s.best >= 14; } },
    { id: 's24', mk: '24일', nm: '24일 완주', ds: '24일 연속 학습', ok: function (s) { return s.best >= 24; } },
    { id: 'p1', mk: 'A', nm: '첫 섹션 통과', ds: '섹션 테스트 1개 통과', ok: function (s) { return s.passed >= 1; } },
    { id: 'p12', mk: '12', nm: '절반 통과', ds: '섹션 테스트 12개 통과', ok: function (s) { return s.passed >= 12; } },
    { id: 'p24', mk: 'A–Y', nm: '전 섹션 통과', ds: '섹션 테스트 24개 통과', ok: function (s) { return s.passed >= 24; } },
    { id: 'w100', mk: '100', nm: '단어 100', ds: '아는 단어 100개', ok: function (s) { return s.got >= 100; } },
    { id: 'w300', mk: '300', nm: '단어 300', ds: '아는 단어 300개', ok: function (s) { return s.got >= 300; } },
    { id: 'w500', mk: '500', nm: '단어 500', ds: '아는 단어 500개', ok: function (s) { return s.got >= 500; } },
    { id: 'w721', mk: '721', nm: '721 전부', ds: '721개를 모두 아는 단어로', ok: function (s) { return s.got >= TOTAL; } },
    { id: 'perfect', mk: '100점', nm: '만점', ds: '테스트 만점', ok: function (s) { return s.perfect; } },
    { id: 'm10', mk: '졸업', nm: '숙제 졸업 10', ds: '체크한 단어 10개 복습 완료', ok: function (s) { return s.mastered >= 10; } },
    { id: 'n10', mk: '문장', nm: '문장 10개', ds: '내 문장 10개 적기', ok: function (s) { return s.notes >= 10; } }
  ];
  function checkBadges() {
    var s = stats(), fresh = [];
    BADGES.forEach(function (b) {
      if (!state.badges[b.id] && b.ok(s)) { state.badges[b.id] = keyOf(today()); fresh.push(b); }
    });
    if (fresh.length) {
      localSave(); cloudPush();
      toast('새 배지 <b>' + fresh.map(function (b) { return esc(b.nm); }).join(', ') + '</b>');
    }
  }

  // ───────── speech ─────────
  var claudeTts = null;
  if (window.claude && window.claude.use) {
    window.claude.use('tts').then(function (t) { claudeTts = t; }).catch(function () {});
  }
  function browserSpeak(text, rate) {
    if (!('speechSynthesis' in window)) return false;
    try {
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US'; u.rate = 0.9 * (rate || 1);
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
      return true;
    } catch (e) { return false; }
  }
  function deviceSpeak(text, rate) {
    if (claudeTts) { claudeTts.speak(text, { language: 'en', rate: rate < 1 ? 0.7 : 1 }).catch(function () { browserSpeak(text, rate); }); return; }
    if (!browserSpeak(text, rate)) toast('발음을 재생하지 못했어요. 인터넷 연결을 확인해 주세요.');
  }
  // Every word has a recorded clip. Clips are packed per section in audio/<letter>.json
  // as { word: base64 mp3 }; the device voice only fills in when a clip cannot play.
  var player = new Audio();
  var packs = {}, loading = {};
  function loadPack(L) {
    if (packs[L]) return Promise.resolve(packs[L]);
    return loading[L] || (loading[L] = fetch('audio/' + L + '.json').then(function (r) {
      if (!r.ok) throw new Error('no pack');
      return r.json();
    }).then(function (p) { packs[L] = p; return p; }, function (e) { delete loading[L]; throw e; }));
  }
  function playSrc(src, rate, onEnd, fail) {
    try {
      player.pause();
      player.onerror = fail || null;
      player.onended = onEnd || null;
      player.src = src;
      player.defaultPlaybackRate = rate || 1;
      player.playbackRate = rate || 1;
      var pr = player.play();
      if (pr && pr.catch) pr.catch(fail || function () {});
    } catch (e) { if (fail) fail(); }
  }
  function playClip(pack, key, sayText, rate, onEnd) {
    var failed = false;
    var fail = function () { if (failed) return; failed = true; deviceSpeak(sayText, rate || 1); if (onEnd) setTimeout(onEnd, 1200); };
    var go = function (p) { if (p[key]) playSrc('data:audio/mpeg;base64,' + p[key], rate, onEnd, fail); else fail(); };
    if (packs[pack]) go(packs[pack]); // already loaded: play inside the tap itself
    else loadPack(pack).then(go, fail);
  }
  function speak(text, rate, onEnd) { playClip(text[0].toUpperCase(), text, text, rate, onEnd); }
  function speakEx(x, rate) { if (x && x.ex) playClip('ex-' + x.sec, x.w, x.ex[0], rate); }
  function canSpeak() { return true; }
  var SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
  function spkBtn(w) {
    return '<button class="speak" data-act="speak" data-w="' + esc(w) + '" aria-label="' + esc(w) + ' 발음 듣기">' + SPK + '</button>';
  }
  // speaker + slow playback, for the study cards
  function spkRow(w) {
    return '<div class="spk-row">' + spkBtn(w) + '<button class="speak slow" data-act="speak" data-rate="0.6" data-w="' + esc(w) + '" aria-label="' + esc(w) + ' 천천히 듣기">천천히</button></div>';
  }

  // example sentence: the word marked, its translation, and playback
  function wordRe(w) { return new RegExp('(^|[^A-Za-z])(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![A-Za-z])', w === 'I' ? '' : 'i'); }
  function exHtml(x) {
    if (!x.ex) return '';
    return '<div class="ex"><p class="ex-en">' + esc(x.ex[0]).replace(wordRe(x.w), '$1<span class="hl">$2</span>') + '</p><p class="ex-ko">' + esc(x.ex[1]) + '</p>' +
      '<div class="spk-row"><button class="speak sm" data-act="speak-ex" data-w="' + esc(x.w) + '" aria-label="예문 듣기">' + SPK + '</button>' +
      '<button class="speak slow sm" data-act="speak-ex" data-rate="0.7" data-w="' + esc(x.w) + '" aria-label="예문 천천히 듣기">천천히</button></div></div>';
  }
  function clozeText(x) { return x.ex[0].replace(wordRe(x.w), '$1＿＿＿'); }

  // ───────── record my own voice (needs a microphone; not offered inside a Claude artifact) ─────────
  var canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder) && !window.claude;
  var voice = { mr: null, url: '', on: false, timer: null };
  function recReset() {
    if (voice.on && voice.mr) { try { voice.mr.onstop = null; voice.mr.stop(); voice.mr.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* already stopped */ } }
    clearTimeout(voice.timer);
    if (voice.url) URL.revokeObjectURL(voice.url);
    voice = { mr: null, url: '', on: false, timer: null };
  }
  function recHtml() {
    if (!canRecord) return '';
    if (voice.on) return '<button class="btn small rec on" data-act="rec-stop">녹음 끝내기</button>';
    if (!voice.url) return '<button class="btn small rec" data-act="rec-start">내 발음 녹음하기</button>';
    return '<button class="btn small" data-act="rec-play">내 발음</button><button class="btn small" data-act="rec-compare">비교 듣기</button><button class="btn small ghost" data-act="rec-start">다시 녹음</button>';
  }
  function recRender() { var el = document.getElementById('recbox'); if (el) el.innerHTML = recHtml(); }
  function recStart() {
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      var chunks = [], mr = new MediaRecorder(stream);
      mr.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
      mr.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); });
        clearTimeout(voice.timer);
        if (voice.url) URL.revokeObjectURL(voice.url);
        voice.url = URL.createObjectURL(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }));
        voice.on = false; recRender();
      };
      voice.mr = mr; voice.on = true; mr.start();
      voice.timer = setTimeout(function () { if (voice.on) mr.stop(); }, 6000);
      recRender();
    }).catch(function () { toast('마이크를 쓸 수 없어요. 브라우저 설정에서 마이크 권한을 허용해 주세요.'); });
  }
  function recPlay() { if (voice.url) playSrc(voice.url, 1); }

  // ───────── cloud copy (Claude artifact only) ─────────
  var cloudRef = null, cloudTimer = null, cloudBusy = false, cloudAgain = false, cloudState = 'local';
  function cloudInit() {
    if (!(window.claude && window.claude.use)) return;
    Promise.all([window.claude.use('db'), window.claude.use('user')]).then(function (r) {
      if (!r[0] || !r[1]) return null;
      return r[1].id().then(function (id) {
        if (!id) return null;
        var ref = r[0].doc('data/users/' + id + '/progress');
        return ref.get().then(function (snap) {
          // A cached answer may be older than what another device saved: do not write over it.
          if (snap.metadata && snap.metadata.fromCache) return;
          var remote = snap.exists ? parseState((snap.data() || {}).json) : null;
          cloudRef = ref; cloudState = 'synced';
          if (remote && (remote.updatedAt || 0) > (state.updatedAt || 0)) {
            state = remote; localSave();
            if (!mode) render();
          } else if (state.updatedAt) {
            cloudPush();
          }
          if (!mode && route() === 'record') render();
        });
      });
    }).catch(function () { /* stay local */ });
  }
  function cloudPush() {
    if (!cloudRef) return;
    clearTimeout(cloudTimer);
    cloudTimer = setTimeout(function send() {
      if (cloudBusy) { cloudAgain = true; return; }
      cloudBusy = true;
      cloudRef.set({ json: JSON.stringify(state), updatedAt: state.updatedAt })
        .catch(function () { cloudState = 'error'; })
        .then(function () { cloudBusy = false; if (cloudAgain) { cloudAgain = false; send(); } });
    }, 1500);
  }

  // ───────── shell ─────────
  var main = document.getElementById('main');
  var tabs = document.getElementById('tabs');
  var toastEl = document.getElementById('toast');
  var toastTimer;
  function toast(html) {
    toastEl.innerHTML = html;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  var TABS = [
    ['today', '오늘', '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"/>'],
    ['study', '학습', '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 9h6M9 13h6"/>'],
    ['test', '테스트', '<path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>'],
    ['words', '단어장', '<path d="M4 6h16M4 12h16M4 18h10"/>'],
    ['record', '기록', '<path d="M5 20V10M12 20V4M19 20v-7"/>']
  ];
  function route() {
    var h = location.hash.slice(1);
    return TABS.some(function (t) { return t[0] === h; }) ? h : 'today';
  }
  function go(r) {
    mode = null;
    if (route() === r) { render(); main.scrollTop = 0; } else location.hash = r;
  }

  var mode = null; // a full-screen session: sec | sort | review | quiz
  var wordsUI = { q: '', filter: 'all', sec: '', open: '' };
  var ask = null;  // pending in-page confirmation on the record tab

  function render() {
    var r = route();
    if (!(mode && mode.type === 'review' && mode.show)) recReset();
    tabs.hidden = !!mode;
    tabs.innerHTML = TABS.map(function (t) {
      return '<a href="#' + t[0] + '"' + (t[0] === r ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + t[2] + '</svg><span>' + t[1] + '</span></a>';
    }).join('');
    if (mode) main.innerHTML = MODES[mode.type]();
    else main.innerHTML = VIEWS[r]();
    if (!mode && r === 'words') renderWordList();
    var f = main.querySelector('[data-focus]');
    if (f) f.focus();
    var cur = mode && (mode.type === 'quiz' ? mode.qs[mode.i] : mode.q && mode.q[mode.i]);
    var L = cur ? (cur.x || cur).sec : mode && mode.sec ? mode.sec : (!mode && r === 'words' && wordsUI.sec) || '';
    if (L) loadPack(L).catch(function () {});
    if (cur && (mode.pick || mode.show || mode.ans)) loadPack('ex-' + (cur.x || cur).sec).catch(function () {});
  }

  function top(right) {
    return '<div class="topline"><div class="brand">NGSL <b>721</b></div><div class="small muted">' + right + '</div></div>';
  }
  function bar(a, total, b) {
    return '<div class="bar" aria-hidden="true"><i style="width:' + (100 * a) / total + '%"></i>' + (b ? '<i class="m" style="width:' + (100 * b) / total + '%"></i>' : '') + '</div>';
  }

  // ───────── views ─────────
  var VIEWS = {};

  VIEWS.today = function () {
    var s = stats(), cur = s.cur, p = cur && s.per[cur];
    var dayNo = cur ? SECS.indexOf(cur) + 1 : SECS.length;
    var head = cur
      ? '<p class="eyebrow">Day ' + dayNo + ' / ' + SECS.length + '</p><h1 class="h1">오늘은 <span class="hl">' + cur + ' 섹션</span> 하나만 열어보세요.</h1>'
      : '<p class="eyebrow">' + SECS.length + ' / ' + SECS.length + ' 완주</p><h1 class="h1">721개를 <span class="hl">전부</span> 걸러냈어요.</h1>';
    var m = [];
    if (cur) {
      m.push({ done: p.sorted, t: cur + ' 섹션 걸러내기', d: p.seen + ' / ' + p.total + '개 확인', act: 'sort', sec: cur });
    }
    m.push({ done: s.due.length === 0 && s.checked + s.mastered > 0, t: '체크한 단어 복습', d: s.due.length ? '오늘 볼 카드 ' + s.due.length + '장' : (s.checked ? '오늘 볼 카드 없음 · 남은 숙제 ' + s.checked + '개' : '체크한 단어가 아직 없어요'), act: s.due.length ? 'review' : '' });
    if (cur) {
      m.push({ done: p.pass, t: cur + ' 섹션 테스트 ' + PASS + '점 넘기', d: p.best == null ? '아직 안 봤어요' : '최고 ' + p.best + '점', act: 'quiz-sec', sec: cur });
    } else {
      m.push({ done: false, t: '종합 테스트로 점검하기', d: '721개에서 30문제', act: 'quiz-all' });
    }
    var left = Math.max(0, GOAL - s.todayCount);
    var next = m.filter(function (x) { return !x.done && x.act; })[0];
    return top('Lv.' + s.level + ' · ' + state.xp + ' XP') +
      '<section class="stack">' + head +
      '<p class="muted">' + (left ? '오늘 ' + left + '개만 더 하면 연속 기록이 이어져요.' : '오늘 목표를 채웠어요. 연속 ' + s.streak + '일째예요.') + '</p></section>' +
      '<div class="hero-stats">' +
        '<div><div class="num">' + s.streak + '<small>일</small></div><div class="lbl">연속 학습</div></div>' +
        '<div><div class="num">' + Math.min(s.todayCount, 999) + '<small>개</small></div><div class="lbl">오늘 학습</div></div>' +
        '<div><div class="num">' + s.got + '<small> / ' + TOTAL + '</small></div><div class="lbl">아는 단어</div></div>' +
      '</div>' +
      (s.seen === 0 && !state.tests.length ? '<div class="card stack"><h2 class="h2">처음이라면 이렇게 하세요</h2><ol class="howto">' +
        '<li><b>걸러내기</b> 단어를 보고 뜻이 바로 떠오르는지만 답해요. 외울 필요 없어요.</li>' +
        '<li><b>복습</b> 안 떠오른 단어만 카드로 다시 나와요.</li>' +
        '<li><b>테스트</b> 섹션 테스트 ' + PASS + '점을 넘기면 그날 진도가 끝나요.</li></ol>' +
        '<button class="btn primary block" data-act="sort" data-sec="' + SECS[0] + '">A 섹션부터 시작하기</button></div>'
        : next ? '<button class="btn primary block" data-act="' + next.act + '" data-sec="' + (next.sec || '') + '">이어서 하기 · ' + next.t.replace(/ \d+점 넘기$/, '') + '</button>' : '') +
      '<section class="stack"><h2 class="h2">오늘 할 일</h2><div class="missions">' +
      m.map(function (x) {
        return '<button class="mission' + (x.done ? ' done' : '') + '"' + (x.act ? ' data-act="' + x.act + '" data-sec="' + (x.sec || '') + '"' : ' disabled') + '>' +
          '<span class="box' + (x.done ? ' on' : '') + '" aria-hidden="true"></span>' +
          '<span class="grow"><span class="t">' + x.t + '</span><br><span class="small muted">' + x.d + '</span></span>' +
          (x.act ? '<span class="go" aria-hidden="true">→</span>' : '') + '</button>';
      }).join('') + '</div></section>' +
      '<section class="stack"><div class="topline"><h2 class="h2">24일 진도</h2><span class="small muted num">' + s.doneSecs + ' / ' + SECS.length + ' 섹션</span></div>' +
      '<div class="track">' + SECS.map(function (L) {
        var q = s.per[L];
        var c = q.done ? 'done' : L === cur ? 'cur' : q.seen ? 'seen' : '';
        return '<button class="' + c + '" data-act="sec" data-sec="' + L + '" aria-label="' + L + ' 섹션, ' + q.seen + '/' + q.total + (q.done ? ', 완료' : '') + '">' + L + '</button>';
      }).join('') + '</div>' +
      '<div class="legend"><span><i class="cur"></i>오늘</span><span><i class="seen"></i>진행 중</span><span><i class="done"></i>걸러내기 + 테스트 통과</span></div></section>' +
      '<blockquote class="quote" style="margin:0"><p>' + QUOTES[today() % QUOTES.length] + '</p><cite>Kay (@kaysnote), NGSL 721 영어 단어 가이드</cite></blockquote>';
  };

  VIEWS.study = function () {
    var s = stats();
    return top('걸러낸 단어 ' + s.seen + ' / ' + TOTAL) +
      '<section class="stack"><h1 class="h1">외우지 말고 <span class="hl">걸러내세요</span></h1>' +
      '<p class="muted">단어를 보고 한국어 뜻이 바로 안 떠오르면 체크하세요. 체크한 단어만 복습 카드로 다시 나와요.</p></section>' +
      '<div class="card stack"><div class="topline"><h2 class="h2">복습 카드</h2><span class="pill ' + (s.due.length ? 'mk' : '') + '">오늘 ' + s.due.length + '장</span></div>' +
      '<p class="small muted">체크 ' + s.checked + '개 · 복습을 마친 단어 ' + s.mastered + '개. 맞힐수록 1일, 2일, 4일, 7일, 14일 뒤에 다시 나와요.</p>' +
      '<div class="chips" role="group" aria-label="복습 방식"><button class="chip" data-act="rev-dir" data-v="en" aria-pressed="' + (state.rev !== 'ko') + '">영어 보고 뜻 떠올리기</button><button class="chip" data-act="rev-dir" data-v="ko" aria-pressed="' + (state.rev === 'ko') + '">뜻 보고 영어로 말하기</button></div>' +
      (s.due.length ? '<button class="btn primary block" data-act="review">복습 시작</button>'
        : s.checked ? '<button class="btn block" data-act="practice">체크한 단어 미리 연습하기</button><p class="small muted">오늘 볼 카드는 다 봤어요. 연습은 복습 일정을 바꾸지 않아요.</p>'
        : '<button class="btn block" disabled>체크한 단어가 아직 없어요</button>') + '</div>' +
      '<section class="stack"><h2 class="h2">섹션 24개</h2><div class="sec-list">' + SECS.map(function (L) {
        var p = s.per[L];
        return '<button class="sec-row" data-act="sec" data-sec="' + L + '"><span class="L">' + L + '</span><span class="grow"><span class="meta"><span>' + p.seen + ' / ' + p.total + '개 확인</span><span>' + (p.checked ? '체크 ' + p.checked : '') + '</span></span>' + bar(p.seen - p.checked, p.total, p.checked) + '</span>' +
          (p.pass ? '<span class="pill pass">통과 ' + p.best + '</span>' : p.best != null ? '<span class="pill">' + p.best + '점</span>' : L === s.cur ? '<span class="pill mk">오늘</span>' : '<span></span>') + '</button>';
      }).join('') + '</div></section>';
  };

  VIEWS.test = function () {
    var s = stats();
    var last = state.tests[state.tests.length - 1];
    return top('통과 ' + s.passed + ' / ' + SECS.length) +
      '<section class="stack"><h1 class="h1">진도 <span class="hl">테스트</span></h1>' +
      '<p class="muted">뜻 고르기, 영어 정의 보고 단어 고르기, 듣고 고르기, 직접 쓰기가 섞여 나와요. 틀린 단어는 자동으로 체크돼요.</p></section>' +
      '<div class="card stack"><h2 class="h2">종합 테스트</h2><p class="small muted">721개 전체에서 30문제. 지금 아는 단어가 대략 몇 개인지 알려줘요.</p><button class="btn primary block" data-act="quiz-all">종합 테스트 시작</button></div>' +
      '<div class="card stack"><h2 class="h2">숙제 테스트</h2><p class="small muted">체크한 단어 ' + s.checked + '개 중에서 최대 15문제.</p><button class="btn block" data-act="quiz-weak"' + (s.checked >= 4 ? '' : ' disabled') + '>' + (s.checked >= 4 ? '숙제 테스트 시작' : '체크한 단어가 4개 이상이면 열려요') + '</button></div>' +
      '<section class="stack"><div class="topline"><h2 class="h2">섹션 테스트</h2><span class="small muted">' + PASS + '점 이상이면 통과</span></div>' +
      '<div class="track">' + SECS.map(function (L) {
        var p = s.per[L];
        return '<button class="' + (p.pass ? 'done' : p.best != null ? 'seen' : '') + '" data-act="quiz-sec" data-sec="' + L + '" aria-label="' + L + ' 섹션 테스트' + (p.best != null ? ', 최고 ' + p.best + '점' : '') + '">' + L + '</button>';
      }).join('') + '</div><div class="legend"><span><i class="done"></i>통과</span><span><i class="seen"></i>응시함</span><span><i></i>아직</span></div></section>' +
      (last ? '<p class="small muted">마지막 테스트: ' + testName(last) + ' ' + last.score + ' / ' + last.total + '</p>' : '');
  };
  function testName(t) { return t.kind === 'sec' ? t.sec + ' 섹션' : t.kind === 'all' ? '종합' : '숙제'; }

  VIEWS.words = function () {
    var f = [['all', '전체'], ['c', '체크한 것'], ['k', '아는 것'], ['n', '안 본 것']];
    return top(TOTAL + '개') +
      '<section class="stack"><h1 class="h1">단어장</h1>' +
      '<input class="field" id="word-search" type="search" placeholder="단어·뜻 검색 (예: actually, 사실은)" aria-label="단어 검색" autocomplete="off" value="' + esc(wordsUI.q) + '">' +
      '<div class="chips" role="group" aria-label="상태 필터">' + f.map(function (x) {
        return '<button class="chip" data-act="w-filter" data-v="' + x[0] + '" aria-pressed="' + (wordsUI.filter === x[0]) + '">' + x[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="chips" role="group" aria-label="섹션 필터"><button class="chip" data-act="w-sec" data-v="" aria-pressed="' + (wordsUI.sec === '') + '">A–Y</button>' + SECS.map(function (L) {
        return '<button class="chip L" data-act="w-sec" data-v="' + L + '" aria-pressed="' + (wordsUI.sec === L) + '">' + L + '</button>';
      }).join('') + '</div>' +
      '<p class="small muted" id="wcount" role="status"></p></section>' +
      '<div class="wlist" id="wlist"></div>';
  };
  function wordRows() {
    var q = wordsUI.q.trim().toLowerCase();
    return WORDS.filter(function (x) {
      var st = statusOf(x.w);
      if (wordsUI.sec && x.sec !== wordsUI.sec) return false;
      if (wordsUI.filter === 'c' && st !== 'c') return false;
      if (wordsUI.filter === 'k' && st !== 'k' && st !== 'm') return false;
      if (wordsUI.filter === 'n' && st) return false;
      return !q || (x.w + ' ' + x.ko + ' ' + x.def).toLowerCase().indexOf(q) !== -1;
    });
  }
  function renderWordList() {
    var list = document.getElementById('wlist');
    if (!list) return;
    var rows = wordRows();
    document.getElementById('wcount').textContent = rows.length + '개 단어. 네모를 누르면 체크, 단어를 누르면 내 문장을 적을 수 있어요.';
    list.innerHTML = rows.length ? rows.map(function (x) {
      var r = state.w[x.w] || {}, on = r.s === 'c', open = wordsUI.open === x.w;
      return '<div class="w' + (on ? ' c' : '') + '"><div class="w-main">' +
        '<button class="box' + (on ? ' on' : '') + '" data-act="w-toggle" data-w="' + esc(x.w) + '" role="checkbox" aria-checked="' + on + '" aria-label="' + esc(x.w) + ' 체크"></button>' +
        '<button class="w-open" data-act="w-open" data-w="' + esc(x.w) + '" aria-expanded="' + open + '"><b>' + esc(x.w) + '</b>' +
        (r.s === 'm' ? '<span class="w-tag">복습 완료</span>' : r.s === 'k' ? '<span class="w-tag">아는 단어</span>' : '') + (r.n ? '<span class="w-tag">문장 있음</span>' : '') +
        '<br><span class="ko">' + esc(x.ko) + '</span><span class="def">' + esc(x.def) + '</span></button>' + spkBtn(x.w) + '</div>' +
        (open ? '<div class="w-more">' + exHtml(x) + noteField(x.w) + '</div>' : '') + '</div>';
    }).join('') : '<p class="empty">찾는 단어가 없어요. 검색어나 필터를 바꿔보세요.</p>';
  }
  function noteField(w) {
    var id = 'note-' + w;
    return '<div class="note"><label for="' + esc(id) + '">내 문장 만들어 보기</label><textarea id="' + esc(id) + '" data-note="' + esc(w) + '" placeholder="이 단어로 내 문장을 적고, 소리 내서 말해보세요">' + esc((state.w[w] || {}).n || '') + '</textarea></div>';
  }

  VIEWS.record = function () {
    var s = stats(), t = today();
    var first = t - 34;
    var lead = (new Date(first * DAY).getUTCDay() + 6) % 7; // Monday first
    var cal = ['월', '화', '수', '목', '금', '토', '일'].map(function (d) { return '<span class="d">' + d + '</span>'; }).join('');
    for (var i = 0; i < lead; i++) cal += '<span class="d"></span>';
    for (var n = first; n <= t; n++) {
      var c = state.days[keyOf(n)] || 0;
      cal += '<span class="' + (c >= GOAL ? 'l2' : c ? 'l1' : '') + (n === t ? ' today' : '') + '" title="' + keyOf(n) + ' · ' + c + '개">' + new Date(n * DAY).getUTCDate() + '</span>';
    }
    var sync = cloudState === 'synced' ? '기록은 이 기기와 내 Claude 계정에 저장돼요.' : '기록은 이 기기(브라우저)에만 저장돼요. 기기를 바꿀 땐 아래 백업을 쓰세요.';
    return top('Lv.' + s.level) +
      '<section class="stack"><h1 class="h1">내 <span class="hl">기록</span></h1>' +
      '<div class="stack" style="gap:6px"><div class="topline small"><span>Lv.' + s.level + '</span><span class="muted num">' + state.xp + ' / ' + s.lvTo + ' XP</span></div>' + bar(state.xp - s.lvFrom, s.lvTo - s.lvFrom) + '</div></section>' +
      '<div class="tiles">' +
        '<div class="tile"><div class="num">' + s.got + '<small> / ' + TOTAL + '</small></div><div class="lbl">아는 단어 (' + pct(s.got, TOTAL) + '%)</div></div>' +
        '<div class="tile"><div class="num">' + s.checked + '</div><div class="lbl">체크한 단어 (숙제)</div></div>' +
        '<div class="tile"><div class="num">' + s.streak + '<small>일</small></div><div class="lbl">연속 학습 · 최고 ' + s.best + '일</div></div>' +
        '<div class="tile"><div class="num">' + s.passed + '<small> / ' + SECS.length + '</small></div><div class="lbl">통과한 섹션 테스트</div></div>' +
      '</div>' +
      '<section class="stack"><div class="topline"><h2 class="h2">최근 5주</h2><span class="small muted">하루 ' + GOAL + '개 이상이면 진하게</span></div><div class="cal">' + cal + '</div></section>' +
      '<section class="stack"><div class="topline"><h2 class="h2">배지</h2><span class="small muted num">' + Object.keys(state.badges).length + ' / ' + BADGES.length + '</span></div><div class="badges">' + BADGES.map(function (b) {
        return '<div class="badge' + (state.badges[b.id] ? ' on' : '') + '"><div class="mk"><span>' + b.mk + '</span></div><div class="nm">' + b.nm + '</div><div class="ds">' + b.ds + '</div></div>';
      }).join('') + '</div></section>' +
      '<section class="stack"><h2 class="h2">테스트 기록</h2>' + (state.tests.length ? '<div class="card flat hist">' + state.tests.slice(-8).reverse().map(function (x) {
        return '<div><span>' + (new Date(x.t).getMonth() + 1) + '/' + new Date(x.t).getDate() + ' · ' + testName(x) + '</span><b class="num">' + pct(x.score, x.total) + '점 <span class="muted">(' + x.score + '/' + x.total + ')</span></b></div>';
      }).join('') + '</div>' : '<p class="muted small">아직 본 테스트가 없어요.</p>') + '</section>' +
      '<details class="card flat guide"><summary>이 721개는 뭔가요</summary><div class="stack">' +
        '<p>NGSL-Spoken은 영어권 사람들이 실제로 말한 대화를 모아 센 목록이에요. 이 721개가 들리는 단어의 약 90%를 차지해요. 내용의 90%를 이해한다는 뜻은 아니에요.</p>' +
        '<ol><li>섹션 하나를 골라 쭉 봐요</li><li>한국어 뜻이 바로 안 떠오르는 단어에만 체크해요</li><li>체크한 단어가 들어간 문장을 하나씩 찾아요</li><li>그 문장을 소리 내서 말해봐요</li></ol>' +
        '<p class="source">가이드와 한국어 뜻: Kay (@kaysnote) 「NGSL 721 영어 단어 가이드」. 단어와 영어 정의: NGSL-Spoken 1.2 (New General Service List 프로젝트, Browne, Culligan &amp; Phillips). 단어마다 뜻이 여러 개인 경우가 많으니 문장 안에서 확인해보세요.</p></div></details>' +
      '<details class="card flat"' + (ask ? ' open' : '') + '><summary>백업과 초기화</summary><div class="stack">' +
        '<p class="small muted">' + sync + '</p>' +
        '<div class="note"><label for="backup">백업 데이터</label><textarea id="backup" placeholder="가져올 백업을 여기에 붙여넣으세요" spellcheck="false"></textarea></div>' +
        '<div class="btn-row"><button class="btn small" data-act="export">내 기록 복사</button><button class="btn small" data-act="import">백업 불러오기</button></div>' +
        (ask === 'reset'
          ? '<p class="small"><b>모든 기록을 지울까요?</b> 되돌릴 수 없어요.</p><div class="btn-row"><button class="btn small" data-act="reset-no">취소</button><button class="btn small" style="border-color:var(--bad);color:var(--bad)" data-act="reset-yes">전부 지우기</button></div>'
          : '<button class="btn small ghost" data-act="reset">처음부터 다시 시작</button>') +
      '</div></details>';
  };

  // ───────── sessions ─────────
  var MODES = {};
  function sessTop(done, total) {
    return '<div class="sess-top"><button class="close" data-act="close" aria-label="닫기">×</button><div class="grow">' + bar(done, total) + '</div><span class="count">' + Math.min(done + 1, total) + ' / ' + total + '</span></div>';
  }

  // section detail
  MODES.sec = function () {
    var L = mode.sec, p = stats().per[L], left = p.total - p.seen;
    return '<div class="sess-top"><button class="close" data-act="close" aria-label="닫기">×</button><span class="eyebrow grow">Day ' + (SECS.indexOf(L) + 1) + ' / ' + SECS.length + '</span>' +
      (p.pass ? '<span class="pill pass">테스트 통과</span>' : '') + '</div>' +
      '<section class="stack"><h1 class="h1"><span class="hl">' + L + ' 섹션</span> · ' + p.total + '개</h1>' +
      '<p class="muted">' + bySec[L].slice(0, 6).map(function (x) { return esc(x.w); }).join(', ') + (p.total > 6 ? ' …' : '') + '</p></section>' +
      '<div class="tiles">' +
        '<div class="tile"><div class="num">' + p.seen + '<small> / ' + p.total + '</small></div><div class="lbl">걸러낸 단어</div></div>' +
        '<div class="tile"><div class="num">' + p.checked + '</div><div class="lbl">체크한 단어</div></div>' +
        '<div class="tile"><div class="num">' + (p.known + p.mastered) + '</div><div class="lbl">아는 단어</div></div>' +
        '<div class="tile"><div class="num">' + (p.best == null ? '–' : p.best + '<small>점</small>') + '</div><div class="lbl">테스트 최고점</div></div>' +
      '</div>' +
      '<div class="btn-col">' +
        (left ? '<button class="btn primary" data-act="sort" data-sec="' + L + '">' + (p.seen ? '이어서 걸러내기 (' + left + '개 남음)' : '걸러내기 시작') + '</button>'
              : '<button class="btn primary" data-act="quiz-sec" data-sec="' + L + '">' + (p.best == null ? '섹션 테스트 보기' : '섹션 테스트 다시 보기') + '</button>') +
        (left ? '<button class="btn" data-act="quiz-sec" data-sec="' + L + '">섹션 테스트 보기</button>' : '<button class="btn" data-act="sort-redo" data-sec="' + L + '">처음부터 다시 걸러내기</button>') +
        '<button class="btn ghost" data-act="sec-words" data-sec="' + L + '">단어장에서 이 섹션 보기</button>' +
      '</div>';
  };

  // sort: "does the meaning come to mind at once?"
  function startSort(L, redo) {
    var q = bySec[L].filter(function (x) { return redo || !statusOf(x.w); });
    if (!q.length) { mode = { type: 'sec', sec: L }; return; }
    mode = { type: 'sort', sec: L, q: q, i: 0, pick: null, known: 0, checked: 0 };
  }
  MODES.sort = function () {
    var m = mode;
    if (m.i >= m.q.length) {
      return '<div class="sess-top"><button class="close" data-act="close" aria-label="닫기">×</button><span class="eyebrow grow">' + m.sec + ' 섹션</span></div>' +
        '<section class="stack"><h1 class="h1">' + m.sec + ' 섹션을 <span class="hl">다 걸러냈어요</span></h1>' +
        '<p class="muted">' + (m.checked ? '체크한 ' + m.checked + '개가 지금 내 숙제예요. 나머지 ' + m.known + '개는 이미 아는 단어예요.' : m.known + '개 모두 아는 단어였어요.') + '</p></section>' +
        '<div class="btn-col">' +
          (m.checked ? '<button class="btn primary" data-act="review">체크한 단어 바로 복습하기</button>' : '') +
          '<button class="btn' + (m.checked ? '' : ' primary') + '" data-act="quiz-sec" data-sec="' + m.sec + '">' + m.sec + ' 섹션 테스트 보기</button>' +
          '<button class="btn ghost" data-act="home">오늘 화면으로</button></div>';
    }
    var x = m.q[m.i];
    var body = '<div class="flash"><div class="row"><span class="word">' + (m.pick === 'c' ? '<span class="hl">' + esc(x.w) + '</span>' : esc(x.w)) + '</span></div>' + spkRow(x.w);
    if (!m.pick) {
      body += '<p class="ask">한국어 뜻이 바로 떠오르나요?</p></div>' +
        '<div class="act"><div class="btn-row"><button class="btn mark" data-act="sort-check">안 떠올라요</button><button class="btn primary" data-act="sort-know" data-focus>바로 떠올라요</button></div>' +
        '<p class="small muted kbd">키보드: ← 안 떠올라요 · → 바로 떠올라요</p></div>';
    } else {
      body += '<span class="verdict ' + m.pick + '">' + (m.pick === 'c' ? '체크했어요' : '아는 단어') + '</span>' +
        '<p class="ko">' + esc(x.ko) + '</p><p class="def">' + esc(x.def) + '</p>' + exHtml(x) + '</div>' +
        '<div class="act btn-row">' + (m.pick === 'k' ? '<button class="btn" data-act="sort-flip">체크할게요</button>' : '<button class="btn" data-act="sort-flip">알던 단어예요</button>') +
        '<button class="btn primary" data-act="sort-next" data-focus>다음</button></div>';
    }
    return sessTop(m.i, m.q.length) + body;
  };

  // review: spaced cards for checked words
  function startReview() {
    var due = shuffle(stats().due).slice(0, 30);
    if (!due.length) return;
    mode = { type: 'review', q: due.map(function (x) { return { x: x }; }), i: 0, show: false, ok: 0, no: 0 };
  }
  function startPractice() {
    var q = shuffle(WORDS.filter(function (x) { return statusOf(x.w) === 'c'; })).slice(0, 30);
    if (!q.length) return;
    mode = { type: 'review', practice: true, q: q.map(function (x) { return { x: x }; }), i: 0, show: false, ok: 0, no: 0 };
  }
  MODES.review = function () {
    var m = mode;
    if (m.i >= m.q.length) {
      var more = m.practice ? 0 : stats().due.length;
      return '<div class="sess-top"><button class="close" data-act="close" aria-label="닫기">×</button><span class="eyebrow grow">복습</span></div>' +
        '<section class="stack"><h1 class="h1">복습 <span class="hl">끝</span></h1><p class="muted">기억난 카드 ' + m.ok + '장, 다시 볼 카드 ' + m.no + '장. ' + (m.practice ? '연습이라 복습 일정은 그대로예요.' : '다시 볼 카드는 내일 또 나와요.') + '</p></section>' +
        '<div class="btn-col">' + (more ? '<button class="btn primary" data-act="review">남은 ' + more + '장 이어서 보기</button>' : '') +
        '<button class="btn' + (more ? '' : ' primary') + '" data-act="home">오늘 화면으로</button></div>';
    }
    var c = m.q[m.i], x = c.x, r = state.w[x.w] || {};
    var say = state.rev === 'ko';
    var tag = c.again ? ' (다시 보기)' : m.practice ? ' (연습)' : ' · ' + (r.b || 1) + ' / 5단계';
    var body = '<div class="flash">';
    if (!m.show && say) {
      body += '<p class="ko big">' + esc(x.ko) + '</p><p class="def">' + esc(maskDef(x)) + '</p>' +
        '<p class="ask">영어로 소리 내어 말한 다음 확인하세요' + tag + '</p></div>' +
        '<div class="act"><button class="btn primary block" data-act="rev-show" data-focus>영어 보기</button></div>';
    } else if (!m.show) {
      body += '<span class="word"><span class="hl">' + esc(x.w) + '</span></span>' + spkRow(x.w) +
        '<p class="ask">뜻을 떠올린 다음 확인하세요' + tag + '</p></div>' +
        '<div class="act"><button class="btn primary block" data-act="rev-show" data-focus>뜻 보기</button></div>';
    } else {
      body += '<span class="word"><span class="hl">' + esc(x.w) + '</span></span>' + spkRow(x.w) +
        '<p class="ko">' + esc(x.ko) + '</p><p class="def">' + esc(x.def) + '</p>' + exHtml(x) +
        (canRecord ? '<div class="recbox" id="recbox">' + recHtml() + '</div>' : '') + noteField(x.w) + '</div>' +
        '<div class="act btn-row"><button class="btn mark" data-act="rev-no">아직이에요</button><button class="btn primary" data-act="rev-ok">기억났어요</button></div>';
    }
    return sessTop(m.i, m.q.length) + body;
  };

  // quiz
  function shape(ko) { return ko[0] === '~' ? 't' : /다$/.test(ko.split(',')[0].trim()) ? 'v' : 'n'; }
  function distract(x, field) {
    var out = [], seen = {};
    seen[x[field]] = 1;
    var pool = shuffle(WORDS), sh = shape(x.ko);
    [true, false].forEach(function (strict) {
      pool.forEach(function (y) {
        if (out.length >= 3 || seen[y[field]] || y.ko === x.ko) return;
        if (strict && shape(y.ko) !== sh) return;
        seen[y[field]] = 1; out.push(y);
      });
    });
    return out;
  }
  function maskDef(x) {
    return x.def.replace(new RegExp('\\b' + x.w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi'), '＿＿');
  }
  function buildQuiz(pool, n) {
    var cyc = ['ko', 'cloze', 'ko', 'type', 'listen', 'def', 'cloze', 'type', 'ko', 'def'];
    return shuffle(pool).slice(0, n).map(function (x, i) {
      var type = cyc[i % cyc.length];
      if (type === 'listen' && !canSpeak()) type = 'ko';
      if (type === 'type' && x.w.length < 3) type = 'ko';
      if (type === 'cloze' && !x.ex) type = 'def';
      var q = { x: x, type: type };
      if (type === 'ko' || type === 'listen') q.opts = shuffle([x].concat(distract(x, 'ko'))).map(function (y) { return { label: y.ko, ok: y === x }; });
      if (type === 'def' || type === 'cloze') q.opts = shuffle([x].concat(distract(x, 'w'))).map(function (y) { return { label: y.w, ok: y === x }; });
      return q;
    });
  }
  function startQuiz(kind, L) {
    var pool, n;
    if (kind === 'sec') { pool = bySec[L]; n = Math.min(10, pool.length); }
    else if (kind === 'all') { pool = WORDS; n = 30; }
    else { pool = WORDS.filter(function (x) { return statusOf(x.w) === 'c'; }); n = Math.min(15, pool.length); }
    if (!pool.length) return;
    mode = { type: 'quiz', kind: kind, sec: L, qs: buildQuiz(pool, n), i: 0, ans: null, right: 0, missed: [], spoken: -1 };
  }
  function answer(ok, picked) {
    var m = mode, q = m.qs[m.i];
    m.ans = { ok: ok, picked: picked };
    if (ok) m.right++;
    else { m.missed.push(q.x); setChecked(q.x.w); }
    bump(1, ok ? 3 : 1);
  }
  function finishQuiz() {
    var m = mode, total = m.qs.length, score = pct(m.right, total);
    state.tests.push({ t: Date.now(), kind: m.kind, sec: m.sec || '', score: m.right, total: total });
    if (state.tests.length > 200) state.tests = state.tests.slice(-200);
    m.prevBest = m.kind === 'sec' ? state.secBest[m.sec] : null;
    if (m.kind === 'sec' && score > (state.secBest[m.sec] || -1)) state.secBest[m.sec] = score;
    m.done = true; m.score = score;
    bump(0, score >= PASS ? 20 : 5);
  }
  MODES.quiz = function () {
    var m = mode;
    var name = m.kind === 'sec' ? m.sec + ' 섹션 테스트' : m.kind === 'all' ? '종합 테스트' : '숙제 테스트';
    if (m.done) {
      var pass = m.score >= PASS, msg;
      if (m.kind === 'sec') msg = pass ? m.sec + ' 섹션 통과예요.' + (m.prevBest != null && m.score > m.prevBest ? ' 최고점도 올랐어요.' : '') : PASS + '점부터 통과예요. 틀린 단어를 복습하고 다시 보면 돼요.';
      else if (m.kind === 'all') msg = '이 점수라면 721개 중 약 ' + Math.round((TOTAL * m.right) / m.qs.length) + '개를 아는 걸로 보여요.';
      else msg = pass ? '숙제가 꽤 정리됐어요.' : '틀린 단어는 복습 카드로 다시 나와요.';
      return '<div class="sess-top"><button class="close" data-act="close" aria-label="닫기">×</button><span class="eyebrow grow">' + name + '</span>' + (m.kind === 'sec' ? '<span class="pill ' + (pass ? 'pass' : '') + '">' + (pass ? '통과' : '미통과') + '</span>' : '') + '</div>' +
        '<section class="stack" style="text-align:center;align-items:center"><div class="result-score">' + m.score + '<small>점</small></div><p class="num muted">' + m.right + ' / ' + m.qs.length + ' 정답</p><p>' + msg + '</p></section>' +
        (m.missed.length ? '<section class="stack"><h2 class="h2">틀린 단어 ' + m.missed.length + '개 <span class="small muted">· 체크해뒀어요</span></h2><div class="card flat missed">' + m.missed.map(function (x) {
          return '<div><b>' + esc(x.w) + '</b><span>' + esc(x.ko) + '</span></div>';
        }).join('') + '</div></section>' : '') +
        '<div class="btn-col">' + (m.missed.length ? '<button class="btn primary" data-act="review">틀린 단어 복습하기</button>' : '') +
        '<button class="btn' + (m.missed.length ? '' : ' primary') + '" data-act="quiz-again">다시 보기</button><button class="btn ghost" data-act="home">오늘 화면으로</button></div>';
    }
    var q = m.qs[m.i], x = q.x, a = m.ans, h = sessTop(m.i, m.qs.length);
    if (m.quit) {
      return h + '<div class="card stack"><h2 class="h2">테스트를 그만둘까요?</h2><p class="muted">지금 나가면 이번 점수는 기록되지 않아요. 틀린 단어 체크는 남아 있어요.</p>' +
        '<div class="btn-row"><button class="btn" data-act="quit-yes">그만두기</button><button class="btn primary" data-act="quit-no" data-focus>계속 풀기</button></div></div>';
    }
    if (q.type === 'listen' && m.spoken !== m.i) { m.spoken = m.i; setTimeout(function () { speak(x.w); }, 250); }
    h += '<div class="flash" style="min-height:170px">';
    if (q.type === 'ko') h += '<p class="ask">이 단어의 뜻은?</p><span class="word">' + esc(x.w) + '</span>' + spkBtn(x.w);
    if (q.type === 'cloze') h += '<p class="ask">빈칸에 들어갈 단어는?</p><p class="prompt en">' + esc(clozeText(x)) + '</p><p class="ex-ko">' + esc(x.ex[1]) + '</p>';
    if (q.type === 'def') h += '<p class="ask">이 설명에 맞는 단어는?</p><p class="prompt">' + esc(maskDef(x)) + '</p>';
    if (q.type === 'listen') h += '<p class="ask">듣고 뜻을 고르세요</p>' + spkBtn(x.w) + (a ? '<span class="word">' + esc(x.w) + '</span>' : '<p class="small muted">스피커를 누르면 다시 들려요</p><button class="btn ghost small" data-act="q-nosound">소리가 안 나요, 글자로 볼게요</button>');
    if (q.type === 'type') h += '<p class="ask">영어 단어를 직접 써보세요</p><p class="ko">' + esc(x.ko) + '</p><p class="def">' + esc(maskDef(x)) + '</p><p class="hint" aria-label="첫 글자 ' + esc(x.w[0]) + ', ' + x.w.length + '글자">' + esc(x.w[0]) + new Array(x.w.length).join(' _') + '</p>';
    h += '</div>';
    if (q.opts) {
      h += '<div class="choices">' + q.opts.map(function (o, i) {
        var c = a ? (o.ok ? ' right' : a.picked === i ? ' wrong' : ' dim') : '';
        return '<button class="choice' + (q.type === 'def' || q.type === 'cloze' ? ' en' : '') + c + '" data-act="q-pick" data-i="' + i + '"' + (a ? ' disabled' : '') + '><span class="k">' + (i + 1) + '</span><span>' + esc(o.label) + '</span></button>';
      }).join('') + '</div>';
    } else if (!a) {
      h += '<form class="type-row" data-form="q-type"><input class="field" id="q-input" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" aria-label="영어 단어 입력" data-focus><button class="btn primary" type="submit">확인</button></form>' +
        '<button class="btn ghost small" data-act="q-skip">모르겠어요</button>';
    }
    if (a) {
      h += '<div class="feedback ' + (a.ok ? 'ok' : 'no') + '" role="status"><b>' + (a.ok ? '정답이에요' : '아쉬워요') + '</b>' +
        (q.type === 'type' && !a.ok && a.picked ? ' · 내가 쓴 답: ' + esc(a.picked) : '') + '<br><b class="w">' + esc(x.w) + '</b> — ' + esc(x.ko) + '<br><span class="small muted"><i>' + esc(x.def) + '</i></span>' + exHtml(x) + '</div>' +
        '<div class="act"><button class="btn primary block" data-act="q-next" data-focus>' + (m.i + 1 >= m.qs.length ? '결과 보기' : '다음 문제') + '</button></div>';
    }
    return h;
  };

  // ───────── actions ─────────
  var ACT = {
    speak: function (d) { speak(d.w, +d.rate || 1); return false; },
    'speak-ex': function (d) { speakEx(byWord[d.w], +d.rate || 1); return false; },
    'rec-start': function () { recStart(); return false; },
    'rec-stop': function () { if (voice.on && voice.mr) voice.mr.stop(); return false; },
    'rec-play': function () { recPlay(); return false; },
    'rec-compare': function (d) { var m = mode; if (m && m.q && m.q[m.i]) speak(m.q[m.i].x.w, 1, function () { setTimeout(recPlay, 250); }); return false; },
    'rev-dir': function (d) { state.rev = d.v === 'ko' ? 'ko' : 'en'; save(); },
    close: function () {
      var m = mode;
      if (m && m.type === 'quiz' && !m.done && !m.quit && (m.i > 0 || m.ans)) { m.quit = true; return; }
      mode = null;
    },
    'quit-no': function () { mode.quit = false; },
    'quit-yes': function () { mode = null; },
    'q-nosound': function () { var q = mode.qs[mode.i]; if (mode.ans) return false; q.type = 'ko'; },
    home: function () { go('today'); return false; },
    sec: function (d) { mode = { type: 'sec', sec: d.sec }; },
    'sec-words': function (d) { wordsUI.sec = d.sec; wordsUI.filter = 'all'; wordsUI.q = ''; go('words'); return false; },
    sort: function (d) { startSort(d.sec, false); },
    'sort-redo': function (d) { startSort(d.sec, true); },
    'sort-know': function () { var m = mode; if (m.pick) return false; setKnown(m.q[m.i].w); m.pick = 'k'; m.known++; bump(1, 1); },
    'sort-check': function () { var m = mode; if (m.pick) return false; setChecked(m.q[m.i].w); m.pick = 'c'; m.checked++; bump(1, 1); },
    'sort-flip': function () {
      var m = mode, w = m.q[m.i].w;
      if (m.pick === 'k') { setChecked(w); m.pick = 'c'; m.known--; m.checked++; }
      else { setKnown(w); m.pick = 'k'; m.checked--; m.known++; }
      save();
    },
    'sort-next': function () { mode.i++; mode.pick = null; },
    review: function () { startReview(); if (!mode || mode.type !== 'review') { go('study'); return false; } },
    practice: function () { startPractice(); if (!mode) return false; },
    'rev-show': function () { mode.show = true; if (state.rev === 'ko') speak(mode.q[mode.i].x.w); },
    'rev-ok': function () {
      var m = mode, c = m.q[m.i], r = rec(c.x.w);
      if (!c.again) m.ok++;
      if (!c.again && !m.practice) {
        r.b = (r.b || 1) + 1;
        if (r.b > 5) { r.s = 'm'; delete r.b; delete r.d; } else r.d = today() + GAPS[r.b];
      }
      m.i++; m.show = false; bump(1, 2);
    },
    'rev-no': function () {
      var m = mode, c = m.q[m.i], r = rec(c.x.w);
      if (!m.practice) { r.s = 'c'; r.b = 1; r.d = today() + 1; }
      if (!c.again) m.no++;
      m.q.push({ x: c.x, again: true });
      m.i++; m.show = false; bump(1, 1);
    },
    'quiz-sec': function (d) { startQuiz('sec', d.sec); },
    'quiz-all': function () { startQuiz('all'); },
    'quiz-weak': function () { startQuiz('weak'); },
    'quiz-again': function () { startQuiz(mode.kind, mode.sec); },
    'q-pick': function (d) { if (mode.ans) return false; var i = +d.i; answer(mode.qs[mode.i].opts[i].ok, i); },
    'q-skip': function () { if (mode.ans) return false; answer(false, ''); },
    'q-next': function () { var m = mode; if (m.i + 1 >= m.qs.length) finishQuiz(); else { m.i++; m.ans = null; } },
    'w-filter': function (d) { wordsUI.filter = d.v; },
    'w-sec': function (d) { wordsUI.sec = d.v; },
    'w-open': function (d) {
      wordsUI.open = wordsUI.open === d.w ? '' : d.w;
      if (wordsUI.open) loadPack('ex-' + byWord[d.w].sec).catch(function () {});
      renderWordList(); return false;
    },
    'w-toggle': function (d) {
      if (statusOf(d.w) === 'c') setKnown(d.w); else setChecked(d.w);
      bump(0, 0); renderWordList(); return false;
    },
    export: function () {
      var box = document.getElementById('backup'), text = JSON.stringify(state);
      box.value = text; box.select();
      var done = function () { toast('기록을 복사했어요. 메모장에 붙여넣어 보관하세요.'); };
      try { navigator.clipboard.writeText(text).then(done, function () { toast('위 칸의 내용을 직접 복사하세요.'); }); }
      catch (e) { toast('위 칸의 내용을 직접 복사하세요.'); }
      return false;
    },
    import: function () {
      var s = parseState(document.getElementById('backup').value.trim());
      if (!s) { toast('백업 형식이 아니에요. 복사한 내용을 그대로 붙여넣었는지 확인하세요.'); return false; }
      state = s; save(); toast('백업을 불러왔어요.');
    },
    reset: function () { ask = 'reset'; },
    'reset-no': function () { ask = null; },
    'reset-yes': function () { ask = null; state = blank(); save(); toast('기록을 모두 지웠어요.'); }
  };

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    var fn = ACT[el.dataset.act];
    if (!fn) return;
    var keep = main.scrollTop, wasMode = mode && mode.type;
    if (fn(el.dataset) === false) return;
    render();
    main.scrollTop = !mode && !wasMode ? keep : 0;
    var f = mode && main.querySelector('[data-focus]');
    if (f) f.scrollIntoView({ block: 'nearest' });
  });
  document.addEventListener('submit', function (e) {
    e.preventDefault();
    if (e.target.dataset.form !== 'q-type' || !mode || mode.ans) return;
    var v = document.getElementById('q-input').value.trim().toLowerCase();
    if (!v) return;
    var x = mode.qs[mode.i].x, hit = byWord[v];
    answer(v === x.w.toLowerCase() || !!(hit && hit.ko === x.ko), v);
    render();
    var f = main.querySelector('[data-focus]');
    if (f) f.scrollIntoView({ block: 'nearest' });
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'word-search') { wordsUI.q = t.value; renderWordList(); }
    else if (t.dataset.note) {
      var r = rec(t.dataset.note);
      if (t.value.trim()) r.n = t.value; else delete r.n;
      save();
    }
  });
  document.addEventListener('change', function (e) { if (e.target.dataset.note) checkBadges(); });
  document.addEventListener('keydown', function (e) {
    if (!mode || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    var act = null;
    if (mode.type === 'sort' && !mode.pick && mode.i < mode.q.length) act = e.key === 'ArrowRight' ? 'sort-know' : e.key === 'ArrowLeft' ? 'sort-check' : null;
    if (mode.type === 'quiz' && !mode.done && !mode.ans && /^[1-4]$/.test(e.key)) {
      var b = main.querySelector('[data-act="q-pick"][data-i="' + (e.key - 1) + '"]');
      if (b) b.click();
      return;
    }
    if (e.key === 'Escape') act = 'close';
    if (act) { var el = main.querySelector('[data-act="' + act + '"]'); if (el) { e.preventDefault(); el.click(); } }
  });
  window.addEventListener('hashchange', function () { mode = null; ask = null; render(); main.scrollTop = 0; });

  // ───────── boot ─────────
  function start(saved) {
    var s = saved && parseState(saved.state);
    if (s && (s.updatedAt || 0) > (state.updatedAt || 0)) { state = s; localSave(); }
    render();
    cloudInit();
  }
  var hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(function () { return { state: state }; });
  if (hot && hot.ready) hot.ready(start); else start(null);

  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.claude) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* not available here */ });
  }
})();
