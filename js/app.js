/* 천산 성경 — 읽기·역본 대조·메모 (앱 로직) */
(function () {
  'use strict';

  var BOOKS = window.CB_BOOKS || [];
  var API = window.CB_API, ST = window.CB_STORE;

  var byCode = {}, byBsk = {};
  BOOKS.forEach(function (b) { byCode[b.c] = b; byBsk[b.b] = b; });

  var CHOS = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
  var HL = [
    { k: 'y', name: '노랑' }, { k: 'g', name: '초록' }, { k: 'b', name: '하늘' },
    { k: 'p', name: '분홍' }, { k: 'v', name: '보라' }
  ];
  BOOKS.forEach(function (b, i) { b.i = i; b.init = initials(b.k); });

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function initials(name) {
    var out = '';
    for (var i = 0; i < name.length; i++) {
      var c = name.charCodeAt(i);
      if (c >= 0xAC00 && c <= 0xD7A3) out += CHOS[Math.floor((c - 0xAC00) / 588)];
    }
    return out;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ───────────────── 상태 ───────────────── */
  var DEFAULT_VERS = ['GAE', 'SAENEW', 'ORIG'];
  var SPEEDS = [1, 1.2, 0.8, 1.5];          // 낭독 배속(0.8x~1.5x)
  var S = {
    book: 'GEN', chap: 1, verse: 0,
    view: 1, versions: DEFAULT_VERS.slice(),
    theme: 'light', fs: 2, pure: false, notesSort: 'recent',
    voice: 'f', speed: 1
  };
  (function restore() {
    var s = ST.loadSettings();
    if (byCode[s.book] && s.chap) { S.book = s.book; S.chap = Math.min(Math.max(1, +s.chap), byCode[s.book].n); }
    if (s.verse) S.verse = +s.verse || 0;
    if ([1, 2, 3].indexOf(+s.view) >= 0) S.view = +s.view;
    if (Array.isArray(s.versions) && s.versions.length >= 1 && s.versions.length <= 3 && s.versions.every(function (k) { return API.VERSIONS[k] || k === 'ORIG'; })) {
      S.versions = s.versions.slice();
      while (S.versions.length < 3) S.versions.push(DEFAULT_VERS[S.versions.length]);
    }
    if (['light', 'sepia', 'dark'].indexOf(s.theme) >= 0) S.theme = s.theme;
    if ([1, 2, 3, 4].indexOf(+s.fs) >= 0) S.fs = +s.fs;
    if (s.notesSort === 'book') S.notesSort = 'book';
    if (s.voice === 'f' || s.voice === 'm') S.voice = s.voice;
    if (SPEEDS.indexOf(+s.speed) >= 0) S.speed = +s.speed;
  })();
  function saveSettings() {
    ST.saveSettings({
      book: S.book, chap: S.chap, verse: S.verse, view: S.view, versions: S.versions,
      theme: S.theme, fs: S.fs, notesSort: S.notesSort, voice: S.voice, speed: S.speed
    });
  }

  var notes = ST.loadNotes();
  var loaded = {};           // 'BHS|GEN|1' → {verses, heading}
  var rowCount = 0;
  var token = 0;
  var sheetStack = [];
  var lastHeading = '';

  /* ───────────────── 공통 UI ───────────────── */
  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, ms || 1900);
  }

  function lockScroll() {
    var any = document.querySelector('.overlay.open, .sheet.open');
    document.body.style.overflow = any ? 'hidden' : '';
  }
  function openSheet(id) {
    var s = $(id);
    if (!s) return;
    s.classList.add('open');
    s.setAttribute('aria-hidden', 'false');
    if (sheetStack.indexOf(id) < 0) sheetStack.push(id);
    lockScroll();
  }
  function closeSheet(id) {
    var s = $(id);
    if (!s) return;
    s.classList.remove('open');
    s.setAttribute('aria-hidden', 'true');
    sheetStack = sheetStack.filter(function (x) { return x !== id; });
    lockScroll();
  }
  function closeAllSheets() {
    Array.prototype.slice.call(document.querySelectorAll('.overlay.open, .sheet.open')).forEach(function (s) {
      s.classList.remove('open');
      s.setAttribute('aria-hidden', 'true');
    });
    sheetStack = [];
    lockScroll();
  }
  // 다른 모듈(찬송가)이 같은 시트·토스트 규칙을 쓰도록 내어 준다
  try {
    window.CB_UI = { openSheet: openSheet, closeSheet: closeSheet, closeAllSheets: closeAllSheets, toast: toast, lockScroll: lockScroll };
  } catch (e) {}

  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var now = new Date();
    var same = d.toDateString() === now.toDateString();
    if (same) return '오늘 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    var y = new Date(now.getTime() - 864e5);
    if (d.toDateString() === y.toDateString()) return '어제';
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /* ───────────────── 역본 ───────────────── */
  function resolvedList() {
    var out = [];
    var book = byCode[S.book];
    S.versions.slice(0, S.view).forEach(function (k) {
      var r = API.activeVersion(k, book);
      if (out.indexOf(r) < 0) out.push(r);
    });
    if (out.length < S.view) {
      DEFAULT_VERS.forEach(function (k) {
        var r = API.activeVersion(k, book);
        if (out.length < S.view && out.indexOf(r) < 0) out.push(r);
      });
    }
    return out;
  }
  function versionMeta(rk) { return API.VERSIONS[rk]; }

  function updateVerLabel() {
    var list = resolvedList();
    var names = list.map(function (rk) { return API.VERSIONS[rk].short; });
    $('verLabel').textContent = S.view === 1 ? names[0] : names.join(' · ');
  }

  /* ───────────────── 본문 ───────────────── */
  function refText(code, chap, verse) {
    var b = byCode[code];
    var s = b.k + ' ' + chap;
    if (verse) s += ':' + verse;
    return s + (verse ? '' : '장');
  }
  function chapterLabel(code, chap) { return byCode[code].k + ' ' + chap + '장'; }

  function navigate(code, chap, verse, opts) {
    opts = opts || {};
    var b = byCode[code];
    if (!b) return;
    chap = Math.min(Math.max(1, chap || 1), b.n);
    var chapterChanged = (code !== S.book || chap !== S.chap);
    S.book = code; S.chap = chap;
    if (verse) S.verse = Math.min(Math.max(1, verse), b.v[chap - 1]);
    else if (opts.keepVerse !== true) S.verse = 0;
    saveSettings();
    token++;
    loaded = {};
    lastHeading = '';
    if (chapterChanged) PLAYER.onNavigate(code, chap);   // 낭독 중에 다른 장으로 넘어가면 플레이어도 따라간다
    updateChrome();
    try { if (window.CB_COMMENTARY && window.CB_COMMENTARY.onNavigate) window.CB_COMMENTARY.onNavigate(S.book, S.chap); } catch (e) {}
    renderSkeleton();
    loadAll(token);
    if (S.verse) scrollToVerse(S.verse, true);
    else window.scrollTo({ top: 0, behavior: 'auto' });
    if (opts.replaceHash === false) return;
    try { history.replaceState(null, '', '#' + code + '.' + S.chap + (S.verse ? '.' + S.verse : '')); } catch (e) {}
  }

  function updateChrome() {
    var b = byCode[S.book];
    $('tocLabel').textContent = chapterLabel(S.book, S.chap);
    document.title = chapterLabel(S.book, S.chap) + ' — 천산 성경';
    updateVerLabel();
    document.querySelectorAll('#viewSeg button').forEach(function (btn) {
      btn.classList.toggle('on', +btn.dataset.view === S.view);
    });
    updateBadge();
  }

  function updateBadge() {
    var n = Object.keys(notes).length;
    var badge = $('noteBadge');
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = n === 0;
  }

  function renderSkeleton() {
    var b = byCode[S.book];
    var list = resolvedList();
    var compare = list.length > 1;
    var head = $('chapterHead');
    var chapCount = b.v[S.chap - 1] || 1;
    var maxLoaded = 0;
    Object.keys(loaded).forEach(function (k) {
      var v = loaded[k].verses || [];
      if (v.length) maxLoaded = Math.max(maxLoaded, v[v.length - 1].verse);
    });
    rowCount = Math.max(chapCount, maxLoaded);

    head.innerHTML = '';
    head.appendChild(el('div', 'ch-book', (b.t === 'OT' ? '구약' : '신약') + ' · ' + b.e + ' ' + S.chap));
    head.appendChild(el('h1', 'ch-title', chapterLabel(S.book, S.chap)));
    if (lastHeading) head.appendChild(el('div', 'ch-sub', lastHeading));
    var meta = el('div', 'ch-meta');
    meta.appendChild(el('span', '', rowCount + '절'));
    meta.appendChild(el('span', '', compare ? list.map(function (r) { return API.VERSIONS[r].short; }).join(' · ') : ''));
    var st = el('span', '', '불러오는 중…');
    st.id = 'chStatus';
    meta.appendChild(st);
    var listen = el('button', 'listen-chip' + (hasAudio(S.book, S.chap) ? '' : ' alt'));
    listen.type = 'button';
    listen.setAttribute('aria-label', hasAudio(S.book, S.chap) ? 'AI 성우로 이 장 듣기' : '기기 음성으로 이 장 듣기');
    listen.innerHTML = '<svg viewBox="0 0 24 24" class="ic tiny" aria-hidden="true">' +
      '<path d="M4 9.5v5h3.2L12 18.5V5.5L7.2 9.5H4z"/><path d="M16 9.2a4 4 0 0 1 0 5.6M18.6 6.6a7.4 7.4 0 0 1 0 10.8"/></svg>' +
      '<span>' + (hasAudio(S.book, S.chap) ? 'AI 성우로 듣기' : '기기 음성으로 듣기') + '</span>';
    listen.addEventListener('click', function () {
      var p = PLAYER.state();
      if (p.visible && p.code === S.book && p.chap === S.chap) { PLAYER.toggle(); return; }
      PLAYER.open(S.book, S.chap, S.verse || 1);
    });
    meta.appendChild(listen);
    var commOpen = !!(window.CB_COMMENTARY && window.CB_COMMENTARY.isOpen && window.CB_COMMENTARY.isOpen());
    var commBtn = el('button', 'listen-chip comm-chip' + (commOpen ? ' on' : ''));
    commBtn.id = 'btnCommentary';
    commBtn.type = 'button';
    commBtn.setAttribute('aria-label', '이 장의 원문 주석 보기 — 칼빈 · 카일·델리치 · 매튜 헨리');
    commBtn.setAttribute('aria-expanded', commOpen ? 'true' : 'false');
    commBtn.innerHTML = '<svg viewBox="0 0 24 24" class="ic tiny" aria-hidden="true">' +
      '<path d="M4 5.5c2.7 0 5.5.5 8 1.9 2.5-1.4 5.3-1.9 8-1.9V19c-2.7 0-5.5.5-8 1.9-2.5-1.4-5.3-1.9-8-1.9V5.5z"/><path d="M12 7.4V21"/></svg>' +
      '<span>주석</span>';
    meta.appendChild(commBtn);
    head.appendChild(meta);

    var vl = $('verseList');
    vl.innerHTML = '';
    vl.className = 'verse-list ' + (compare ? 'compare' : 'single');
    vl.style.setProperty('--cols', String(list.length));

    var rowMap = {};

    if (compare) {
      var ch = el('div', 'colhead');
      ch.appendChild(el('span', 'cn', ''));
      var body = el('div', 'chbody');
      body.style.setProperty('--cols', String(list.length));
      list.forEach(function (rk) {
        var v = versionMeta(rk);
        var cell = el('span', 'cv');
        var dot = el('i', 'vdot');
        dot.style.background = v.color;
        cell.appendChild(dot);
        cell.appendChild(el('b', '', v.short));
        body.appendChild(cell);
      });
      ch.appendChild(body);
      vl.appendChild(ch);
    }

    var frag = document.createDocumentFragment();
    for (var n = 1; n <= rowCount; n++) {
      var row = el('div', 'vrow');
      row.dataset.v = String(n);
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');
      row.appendChild(el('span', 'vnum', String(n)));
      var vbody = el('div', 'vbody');
      vbody.style.setProperty('--cols', String(list.length));
      list.forEach(function (rk) {
        var v = versionMeta(rk);
        var cell = el('div', 'vcell');
        cell.dataset.ver = rk;
        if (compare) {
          var tag = el('span', 'vc-tag');
          var dot = el('i', 'vdot');
          dot.style.background = v.color;
          tag.appendChild(dot);
          tag.appendChild(document.createTextNode(v.short));
          cell.appendChild(tag);
        }
        var p = el('p', 'vtext');
        p.dir = v.dir || 'ltr';
        if (v.lang === 'el') p.classList.add('greek');
        p.appendChild(el('span', 'vt-load', '···'));
        cell.appendChild(p);
        vbody.appendChild(cell);
      });
      row.appendChild(vbody);
      frag.appendChild(row);
      rowMap[n] = row;
    }
    vl.appendChild(frag);
    activeRows = rowMap;

    // 이미 받아 둔 역본은 바로 채운다
    list.forEach(function (rk) {
      var rec = loaded[API.cacheKey(rk, b, S.chap)];
      if (rec) fillColumn(rk, rec, true);
    });
    applyMarks();
    updateFoot();
  }

  var activeRows = {};

  function fillColumn(rk, rec, silent) {
    var b = byCode[S.book];
    var map = {};
    (rec.verses || []).forEach(function (v) { map[v.verse] = v.text; });
    var maxL = (rec.verses || []).length ? rec.verses[rec.verses.length - 1].verse : 0;
    if (maxL > rowCount) { renderSkeleton(); return; }
    for (var n = 1; n <= rowCount; n++) {
      var row = activeRows[n];
      if (!row) continue;
      var cell = row.querySelector('.vcell[data-ver="' + rk + '"]');
      if (!cell) continue;
      var p = cell.querySelector('.vtext');
      if (!p) continue;
      var txt = map[n];
      if (txt) {
        p.textContent = txt;
        p.classList.remove('empty');
      } else {
        p.innerHTML = '<span class="vt-load">이 역본에 ' + n + '절이 없습니다</span>';
      }
    }
    var rmeta = API.VERSIONS[rk] || {};
    if (!silent && rec.heading && resolvedList().length === 1 && rmeta.lang === 'ko') {
      lastHeading = rec.heading;
      var sub = $('chapterHead').querySelector('.ch-sub');
      if (!sub) {
        sub = el('div', 'ch-sub');
        var t = $('chapterHead').querySelector('.ch-title');
        t.parentNode.insertBefore(sub, t.nextSibling);
      }
      sub.textContent = rec.heading;
    }
    markLoaded(rk);
  }

  var okCount = {};
  var skippedCount = 0;
  function markLoaded(rk) {
    okCount[rk] = true;
    var list = resolvedList();
    var ok = list.filter(function (x) { return okCount[x]; }).length;
    var status = $('chStatus');
    if (!status) return;
    if (ok >= list.length) status.textContent = skippedCount ? '이 장에 없는 역본 ' + skippedCount + '개 제외' : '모두 불러옴';
    else status.textContent = ok + '/' + list.length + ' 역본 불러옴';
  }

  function loadAll(t) {
    okCount = {};
    skippedCount = 0;
    var b = byCode[S.book];
    resolvedList().forEach(function (rk) {
      var v = API.VERSIONS[rk] || {};
      if (v.testament && v.testament !== b.t) {
        notAvailable(rk, v.short + '은 ' + (v.testament === 'OT' ? '구약' : '신약') + '만 있습니다');
        return;
      }
      var key = API.cacheKey(rk, b, S.chap);
      API.getChapter(rk, b, S.chap).then(function (rec) {
        if (t !== token) return;
        loaded[key] = rec;
        fillColumn(rk, rec);
      }).catch(function (err) {
        if (t !== token) return;
        columnError(rk, err);
      });
    });
  }

  function notAvailable(rk, msg) {
    skippedCount++;
    for (var n = 1; n <= rowCount; n++) {
      var row = activeRows[n];
      if (!row) continue;
      var cell = row.querySelector('.vcell[data-ver="' + rk + '"]');
      if (!cell) continue;
      var p = cell.querySelector('.vtext');
      if (p) p.innerHTML = '<span class="vt-note">—</span>';
    }
    markLoaded(rk);
    var head = $('chapterHead');
    if (head.querySelector('.notebox[data-ver="' + rk + '"]')) return;
    var box = el('div', 'notebox');
    box.dataset.ver = rk;
    box.textContent = msg + ' — 이 장에서는 건너뜁니다.';
    head.appendChild(box);
  }

  function columnError(rk, err) {
    var v = API.VERSIONS[rk];
    var rows = Object.keys(activeRows);
    rows.forEach(function (n) {
      var cell = activeRows[n].querySelector('.vcell[data-ver="' + rk + '"]');
      if (!cell) return;
      var p = cell.querySelector('.vtext');
      if (p) p.innerHTML = '<span class="vt-note">—</span>';
    });
    var status = $('chStatus');
    if (status) status.textContent = v.short + ' 불러오기 실패';
    var head = $('chapterHead');
    if (head.querySelector('.errbox[data-ver="' + rk + '"]')) return;
    var box = el('div', 'errbox');
    box.dataset.ver = rk;
    var reason = err && err.rate ? '요청이 몰렸습니다. 잠시 뒤 다시 시도해 주세요.'
      : err && err.status ? '출판사 사이트 응답 ' + err.status
      : err && err.name === 'TypeError' ? '네트워크에 연결하지 못했습니다.'
      : (err && err.message) || '알 수 없는 오류';
    box.innerHTML = '<b>' + esc(v.name) + ' 본문을 불러오지 못했습니다</b>' +
      '<div class="why">' + esc(reason) + '</div>';
    var btn = el('button', 'ghost', '다시 시도');
    btn.addEventListener('click', function () {
      box.remove();
      var bk = byCode[S.book], ch = S.chap;
      API.getChapter(rk, bk, ch, true).then(function (rec) {
        if (byCode[S.book] !== bk || S.chap !== ch) return;
        loaded[API.cacheKey(rk, bk, ch)] = rec;
        fillColumn(rk, rec);
      }).catch(function (e) { columnError(rk, e); });
    });
    box.appendChild(btn);
    head.appendChild(box);
  }

  function applyMarks() {
    var b = byCode[S.book];
    for (var n = 1; n <= rowCount; n++) {
      var row = activeRows[n];
      if (!row) continue;
      var note = ST.getNote(notes, S.book, S.chap, n);
      ['hl-y','hl-g','hl-b','hl-p','hl-v','has-memo'].forEach(function (c) { row.classList.remove(c); });
      if (!note) continue;
      if (note.color) row.classList.add('hl-' + note.color);
      if (note.memo) row.classList.add('has-memo');
    }
  }

  function scrollToVerse(n, flash) {
    var row = activeRows[n];
    if (!row) return;
    var top = row.getBoundingClientRect().top + window.scrollY -
      (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 54) - 60;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    if (flash) {
      row.classList.remove('flash');
      void row.offsetWidth;
      row.classList.add('flash');
      setTimeout(function () { row.classList.remove('flash'); }, 1800);
    }
  }

  function updateFoot() {
    var foot = $('chapterFoot');
    foot.innerHTML = '';
    var prev = neighbor(-1), next = neighbor(1);
    ['prev', 'next'].forEach(function (dir) {
      var t = dir === 'prev' ? prev : next;
      var b = el('button', 'pager' + (dir === 'next' ? ' next' : ''));
      b.type = 'button';
      if (!t) { b.disabled = true; b.innerHTML = dir === 'prev' ? '<b>이전</b><span>첫 장입니다</span>' : '<b>다음</b><span>마지막 장입니다</span>'; }
      else {
        b.innerHTML = '<b>' + (dir === 'prev' ? '‹ ' : '') + esc(chapterLabel(t.code, t.chap)) + (dir === 'next' ? ' ›' : '') +
          '</b><span>' + esc(byCode[t.code].e + ' ' + t.chap) + '</span>';
        b.addEventListener('click', function () { navigate(t.code, t.chap); });
      }
      foot.appendChild(b);
    });
  }

  function neighbor(delta) { return stepRef(S.book, S.chap, delta); }

  // 책 경계를 넘어가며 앞뒤 장을 찾는다 (첫 장·마지막 장은 null)
  function stepRef(code, chap, delta) {
    var b = byCode[code];
    if (!b) return null;
    var c = chap + delta;
    if (c < 1) {
      if (b.i === 0) return null;
      var pb = BOOKS[b.i - 1];
      return { code: pb.c, chap: pb.n };
    }
    if (c > b.n) {
      if (b.i === BOOKS.length - 1) return null;
      var nb = BOOKS[b.i + 1];
      return { code: nb.c, chap: 1 };
    }
    return { code: code, chap: c };
  }

  /* ───────────────── 낭독 · AI 성우 MP3 설정 ─────────────────
   * 통독 5기 앱이 GitHub Pages 에 올려 둔 개역개정 음원(장마다 남/여 2종)을 그대로 쓴다.
   * 파일 이름 규칙: GAE_{책코드}_{장3자리}_{f|m}.mp3
   * 새 주차 음원(tongdok-audio-3 등)을 올리면 아래 sources 에 한 줄만 더하면
   * 그 장부터 자동으로 AI 성우로 재생되고, 음원이 없는 장은 기기 음성으로 이어진다.
   */
  var AUDIO = {
    version: 'GAE',
    file: function (code, chap, voice) { return 'GAE_' + code + '_' + pad3(chap) + '_' + voice + '.mp3'; },
    sources: [
      // 1~10주차 · 창세기 1장 ~ 역대하 25장 (392장 × 남/여)
      { base: 'https://cheonsan1.github.io/tongdok-audio-1/', from: 'GEN.1', to: 'JOS.15' },
      { base: 'https://cheonsan1.github.io/tongdok-audio-2/', from: 'JOS.16', to: '2CH.25' },
      // 11~25주차 · 역대하 26장 ~ 요한계시록 22장 (797장 × 남/여)
      { base: 'https://cheonsan1.github.io/tongdok-audio-3/', from: '2CH.26', to: 'ISA.50' },
      { base: 'https://cheonsan1.github.io/tongdok-audio-4/', from: 'ISA.51', to: 'MRK.6' },
      { base: 'https://cheonsan1.github.io/tongdok-audio-5/', from: 'MRK.7', to: 'REV.22' },
    ]
  };
  function pad3(n) { return n < 10 ? '00' + n : (n < 100 ? '0' + n : '' + n); }
  function refOrder(ref) {
    var m = /^([A-Z0-9]+)\.(\d+)$/.exec(String(ref || ''));
    if (!m) return -1;
    var b = byCode[m[1]];
    return b ? b.i * 1000 + (+m[2]) : -1;
  }
  function audioSource(code, chap) {
    var b = byCode[code];
    if (!b) return null;
    var o = b.i * 1000 + chap;
    for (var i = 0; i < AUDIO.sources.length; i++) {
      var s = AUDIO.sources[i];
      if (o >= refOrder(s.from) && o <= refOrder(s.to)) return s;
    }
    return null;
  }
  function hasAudio(code, chap) { return !!audioSource(code, chap); }
  function audioUrl(code, chap, voice) {
    var s = audioSource(code, chap);
    return s ? s.base + AUDIO.file(code, chap, voice || S.voice) : '';
  }

  /* ───────────────── 낭독 플레이어 (AI 성우 MP3 + 기기 음성 대체) ───────────────── */
  var PLAYER = (function () {
    var audio = $('cbAudio');
    var speech = window.speechSynthesis || null;

    var P = { code: '', chap: 0, verse: 1, mode: 'mp3', playing: false, ready: false, why: '' };
    var marks = [], timingKey = '', timingIdx = -1, timingFlat = false, verseTotal = 0;
    var speaking = null, token = 0, pendingSeek = 0, pendingNav = '';
    var seeking = false, lastUserScroll = 0;

    function active() { return $('player') && !$('player').hidden; }

    /* 이 장에서 낭독할 한국어 본문: 개역개정 → 지금 보고 있는 한국어 역본 → 개역개정 받아 오기 */
    function koRec(code, chap) {
      var b = byCode[code];
      if (!b) return null;
      var rec = loaded[API.cacheKey('GAE', b, chap)];
      if (rec && rec.verses && rec.verses.length) return rec;
      var list = [];
      S.versions.forEach(function (k) {
        var r = API.activeVersion(k, b);
        if (list.indexOf(r) < 0) list.push(r);
      });
      for (var i = 0; i < list.length; i++) {
        var v = API.VERSIONS[list[i]];
        if (!v || v.lang !== 'ko') continue;
        rec = loaded[API.cacheKey(list[i], b, chap)];
        if (rec && rec.verses && rec.verses.length) return rec;
      }
      return null;
    }
    function koVerses(code, chap) {
      var rec = koRec(code, chap);
      if (rec) return Promise.resolve(rec.verses);
      var b = byCode[code];
      return API.getChapter('GAE', b, chap).then(function (r) { return (r && r.verses) || []; });
    }
    function verseCount(code, chap) {
      var b = byCode[code];
      if (!b) return 0;
      var n = (b.v && b.v[chap - 1]) || 0;
      var rec = koRec(code, chap);
      if (rec && rec.verses.length) {
        var last = rec.verses[rec.verses.length - 1];
        var maxV = (last && last.verse) || rec.verses.length;
        if (maxV > n) n = maxV;
      }
      return n || 1;
    }

    function label() { return P.code ? chapterLabel(P.code, P.chap) : '낭독'; }
    // 보고 있는 화면에 한국어 역본이 없으면(원어·영어 단독) 무엇을 읽는지 알려 준다
    function koreanShown() {
      if (S.book !== P.code) return true;
      var list = resolvedList();
      for (var i = 0; i < list.length; i++) {
        var v = API.VERSIONS[list[i]];
        if (v && v.lang === 'ko') return true;
      }
      return false;
    }
    function subText() {
      var src = P.mode === 'speech' ? '기기 음성(대체)' : 'AI 성우 · ' + (S.voice === 'f' ? '여성' : '남성');
      return src + ' · ' + (P.verse || 1) + '/' + (verseTotal || 1) + '절' +
        (koreanShown() ? '' : ' · 개역개정 낭독') + (P.why ? ' · ' + P.why : '');
    }
    function progress() {
      if (P.mode !== 'mp3') return verseTotal ? Math.min(1, (P.verse - 1) / verseTotal) : 0;
      if (!audio.duration) return 0;
      return Math.min(1, audio.currentTime / audio.duration);
    }
    function render() {
      if (!$('player')) return;
      $('plPlay').textContent = P.playing ? '❚❚' : '▶';
      $('plPlay').setAttribute('aria-label', P.playing ? '일시정지' : '재생');
      $('plTitle').textContent = label();
      $('plSub').textContent = subText();
      $('plSub').classList.toggle('alt', P.mode === 'speech');
      $('plSpeed').textContent = S.speed.toFixed(1) + 'x';
      $('plVoice').textContent = S.voice === 'f' ? '여성' : '남성';
      $('plVoice').classList.toggle('alt', P.mode === 'speech');
      $('plSeek').disabled = P.mode === 'speech' || !P.ready;
      var pr = progress();
      if (!seeking) $('plSeek').value = String(Math.round(pr * 1000));
      $('plSeekBar').style.width = (pr * 100) + '%';
    }
    function show(on) {
      $('player').hidden = !on;
      document.body.classList.toggle('player-on', !!on);
    }

    /* ── 지금 읽는 절 표시 ── */
    function clearMark() {
      var els = document.querySelectorAll('.reading-now');
      for (var i = 0; i < els.length; i++) els[i].classList.remove('reading-now');
    }
    function markVerse(verse) {
      if (S.book !== P.code || S.chap !== P.chap) return;
      var row = activeRows[verse];
      if (!row) return;
      if (row.classList.contains('reading-now')) return;
      clearMark();
      row.classList.add('reading-now');
      // 사용자가 방금 직접 스크롤했으면 잉시 따라가지 않는다
      if (Date.now() - lastUserScroll < 4500) return;
      var r = row.getBoundingClientRect();
      var vh = window.innerHeight;
      if (r.top > 110 && r.bottom < vh - 170) return;   // 이미 화면 안에 있으면 그대로
      var top = r.top + window.scrollY - vh * 0.36;
      try { window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' }); }
      catch (e) { window.scrollTo(0, Math.max(0, top)); }
    }

    /* ── 오디오 준비 ── */
    // MP3 한 장 안에서 지금 읽는 절을 찾기 위한 예상 시간표.
    // 제목 낭독(~2.5초) + 절마다 글자 수 + 절 사이 쉼(0.65초)의 비중을 재생 길이에 맞춰 편다.
    // marks 는 절 번호로 찾는다(marks[절번-1]) — 개역개정에 없는 절 번호가 있어도 어긋나지 않게.
    function buildTiming() {
      if (!audio.duration) return;
      var key = P.code + '.' + P.chap;
      if (timingKey === key && !timingFlat) return;
      var rec = koRec(P.code, P.chap);
      var list = rec && rec.verses.length ? rec.verses : null;
      var total = verseTotal || 1;
      var ws = [], nums = [], sum = 2.5;
      if (list) {
        for (var i = 0; i < list.length; i++) {
          nums.push(list[i].verse || (i + 1));
          var w = Math.max(12, String(list[i].text || '').length) * 0.2 + 0.65;
          ws.push(w);
          sum += w;
        }
      } else {
        for (var j = 1; j <= total; j++) { nums.push(j); ws.push(1); sum += 1; }   // 글자 수를 모르면 고르게
      }
      var scale = audio.duration / sum, t = 2.5 * scale;
      marks = [];
      for (var k = 0; k < ws.length; k++) {
        var s = t;
        t += ws[k] * scale;
        marks[nums[k] - 1] = { s: s, e: t };
      }
      timingFlat = !list;
      timingKey = key;
      timingIdx = -1;
    }
    function verseAt(t) {
      for (var k = 0; k < marks.length; k++) {
        if (marks[k] && t < marks[k].e) return k + 1;
      }
      for (var m = marks.length - 1; m >= 0; m--) { if (marks[m]) return m + 1; }
      return 0;
    }

    function startMp3() {
      token++;
      speaking = null;
      try { audio.pause(); } catch (e) {}
      if (speech) { try { speech.cancel(); } catch (e) {} }
      P.mode = 'mp3';
      P.ready = false;
      P.why = '';
      timingKey = ''; marks = []; timingIdx = -1; timingFlat = false;
      var v = P.verse > 1 ? P.verse : 0;
      audio.src = audioUrl(P.code, P.chap, S.voice);
      audio.playbackRate = S.speed;
      audio.muted = false;
      audio.volume = 1;
      pendingSeek = v;
      try { audio.load(); } catch (e) {}
      P.playing = true;
      render();
      var pr = audio.play();
      if (pr && pr.then) {
        pr.then(function () { audio.muted = false; audio.volume = 1; audio.playbackRate = S.speed; })
          .catch(function (err) { onBlocked(err); });
      }
    }

    function onBlocked(err) {
      var name = (err && err.name) || '';
      if (name === 'NotAllowedError') {
        P.playing = false;
        render();
      }
      toast(name === 'NotAllowedError'
        ? '소리가 막혀 있습니다. 아이폰은 옆면 무음 스위치를 확인하시고, 카카오톡 안이면 사파리·크롬으로 열어 주세요.'
        : '음원을 재생하지 못했습니다. 잠시 뒤 다시 눌러 주세요.', 3200);
    }

    function startSpeech(why) {
      token++;
      var my = token;
      try { audio.pause(); } catch (e) {}
      if (speech) { try { speech.cancel(); } catch (e) {} }
      speaking = null;
      P.mode = 'speech';
      P.ready = true;
      P.why = why || '';
      P.playing = true;
      try { audio.removeAttribute('src'); } catch (e) {}
      verseTotal = verseCount(P.code, P.chap);
      render();
      koVerses(P.code, P.chap).then(function (list) {
        if (my !== token) return;
        if (!list || !list.length) throw new Error('empty');
        verseTotal = (list[list.length - 1].verse || list.length);
        var start = Math.min(Math.max(1, P.verse), verseTotal);
        speaking = { list: list, i: start - 1 };
        speakNext();
        render();
      }).catch(function () {
        if (my !== token) return;
        P.playing = false;
        render();
        toast('낭독할 본문을 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.', 3000);
      });
    }

    // iOS 사파리는 긴 문장을 한 번에 읽히면 15초즘 끊긴다 → 절 하나씩 끊어 읽는다
    function speakNext() {
      if (!speaking || !P.playing) return;
      if (!speech) { P.playing = false; render(); toast('이 기기에서는 음성 낭독을 지원하지 않습니다.', 3000); return; }
      var L = speaking;
      if (L.i >= L.list.length) { speaking = null; chapterEnd(); return; }
      var v = L.list[L.i];
      P.verse = v.verse;
      renderSub();
      markVerse(P.verse);
      var u = new SpeechSynthesisUtterance(v.text);
      u.lang = 'ko-KR';
      u.rate = Math.min(2, Math.max(0.5, S.speed));
      var all = speech.getVoices() || [];
      var ko = all.filter(function (x) { return /^ko/i.test(x.lang); });
      if (ko.length) {
        u.voice = ko.filter(function (x) { return /female|yuna|sora|heami|유나|소라|지아|서연/i.test(x.name); })[0] || ko[0];
      }
      u.onend = function () {
        if (!P.playing || speaking !== L) return;
        L.i++;
        speakNext();
      };
      u.onerror = function (ev) {
        if (!P.playing || speaking !== L) return;
        var e = (ev && ev.error) || '';
        if (e === 'interrupted' || e === 'canceled') return;
        P.playing = false;
        render();
        toast(ko.length ? '음성 낭독이 중단되었습니다.'
          : '이 기기에 한국어 음성이 없습니다. 아이폰은 설정 › 손쉬운 사용 › 콘텐츠 말하기에서 한국어 음성을 내려받을 수 있습니다.', 4600);
      };
      try { speech.speak(u); } catch (e) {
        P.playing = false;
        render();
        toast('음성 낭독을 시작하지 못했습니다.', 3000);
      }
    }
    function renderSub() { if ($('plSub')) $('plSub').textContent = subText(); }

    function setChapter(code, chap, verse) {
      P.code = code;
      P.chap = chap;
      P.verse = Math.max(1, verse || 1);
      P.why = '';
      timingKey = ''; timingFlat = false; marks = []; timingIdx = -1;
      verseTotal = verseCount(code, chap);
      if (audioUrl(code, chap, S.voice)) startMp3();
      else startSpeech('');
    }

    function open(code, chap, verse) {
      if (!byCode[code]) return;
      show(true);
      setChapter(code, chap, verse);
    }

    function stop() {
      token++;
      P.playing = false;
      try { audio.pause(); } catch (e) {}
      if (speech) { try { speech.cancel(); } catch (e) {} }
      speaking = null;
      pendingSeek = 0;
      timingIdx = -1;
      clearMark();
      render();
    }
    function close() {
      stop();
      pendingNav = '';
      try { audio.removeAttribute('src'); } catch (e) {}
      show(false);
    }

    function chapterEnd() {
      // 메모·설정 시트를 보고 있으면 배경 본문을 바꾸지 않고 멈춘다
      if (document.querySelector('.overlay.open, .sheet.open')) { P.playing = false; render(); return; }
      var nx = stepRef(P.code, P.chap, 1);
      if (!nx) { P.playing = false; render(); toast('성경 마지막 장까지 다 읽었습니다.', 2600); return; }
      goTo(nx.code, nx.chap, 1);
    }
    function goTo(code, chap, verse) {
      pendingNav = code + '.' + chap;
      P.playing = true;
      if (S.book === code && S.chap === chap) { pendingNav = ''; setChapter(code, chap, verse || 1); return; }
      navigate(code, chap);          // navigate() → onNavigate() 가 setChapter 를 부른다
    }

    function seekVerse(n) {
      n = Math.min(Math.max(1, n), verseTotal || 1);
      P.verse = n;
      if (P.mode === 'mp3') {
        var m = marks[n - 1];
        if (P.ready && m) {
          try { audio.currentTime = m.s + 0.05; } catch (e) {}
          timingIdx = n - 1;
          markVerse(n);
          if (!P.playing) toggle();
        } else pendingSeek = n;
      } else if (speaking) {
        try { speech.cancel(); } catch (e) {}
        speaking.i = n - 1;
        P.playing = true;
        speakNext();
      }
      render();
    }
    function stepVerse(dir) {
      if (!active()) return;
      var n = (P.verse || 1) + dir;
      if (n < 1) {
        var pr = stepRef(P.code, P.chap, -1);
        if (pr) goTo(pr.code, pr.chap, 1);
        else toast('첫 장 첫 절입니다.', 2000);
        return;
      }
      if (n > verseTotal) {
        var nx = stepRef(P.code, P.chap, 1);
        if (nx) goTo(nx.code, nx.chap, 1);
        else toast('마지막 장 마지막 절입니다.', 2000);
        return;
      }
      seekVerse(n);
    }

    function toggle() {
      if (!active()) return;
      if (P.playing) {
        P.playing = false;
        if (P.mode === 'mp3') { try { audio.pause(); } catch (e) {} }
        else if (speech) { try { speech.pause(); } catch (e) {} }
        render();
        return;
      }
      if (P.mode === 'mp3' && audio.getAttribute('src')) {
        if (audio.ended) { try { audio.currentTime = 0; } catch (e) {} }
        P.playing = true;
        render();
        var pr = audio.play();
        if (pr && pr.catch) pr.catch(function (err) { onBlocked(err); });
      } else if (P.mode === 'speech' && speech) {
        if (speech.paused && speaking) { P.playing = true; speech.resume(); render(); }
        else if (speaking) { P.playing = true; speakNext(); render(); }
        else startSpeech(P.why);
      } else if (P.mode === 'speech') {
        startSpeech(P.why);
      }
    }

    function cycleSpeed() {
      S.speed = SPEEDS[(SPEEDS.indexOf(S.speed) + 1) % SPEEDS.length];
      saveSettings();
      audio.playbackRate = S.speed;
      if (P.mode === 'speech' && P.playing && speaking) {
        try { speech.cancel(); } catch (e) {}
        speakNext();
      }
      render();
      toast('배속 ' + S.speed.toFixed(1) + 'x', 1200);
    }
    function toggleVoice() {
      if (!active()) return;
      if (P.mode === 'speech') {
        toast('이 장은 기기 음성으로 읽는 중입니다. AI 성우는 1~10주차(창세기~역대하 25장) 음원부터 준비되어 있습니다.', 3200);
        return;
      }
      S.voice = S.voice === 'f' ? 'm' : 'f';
      saveSettings();
      P.verse = Math.max(1, P.verse);
      startMp3();
      toast(S.voice === 'f' ? 'AI 성우 · 여성' : 'AI 성우 · 남성', 1400);
    }

    /* ── 이벤트 ── */
    audio.addEventListener('loadedmetadata', function () {
      if (!active() || P.mode !== 'mp3') return;
      P.ready = true;
      audio.playbackRate = S.speed;
      buildTiming();
      if (pendingSeek) {
        var m = marks[pendingSeek - 1];
        if (m) { try { audio.currentTime = m.s + 0.05; } catch (e) {} }
        pendingSeek = 0;
      }
      render();
      markVerse(P.verse);
    });
    audio.addEventListener('timeupdate', function () {
      if (!active()) return;
      var pr = progress();
      $('plSeekBar').style.width = (pr * 100) + '%';
      if (!seeking) $('plSeek').value = String(Math.round(pr * 1000));
      if (P.mode !== 'mp3' || !audio.duration) return;
      // 본문이 늦게 도착해 시간표를 고르게 잡아 둔 경우, 실제 글자 수로 다시 편다
      if (timingFlat && koRec(P.code, P.chap)) buildTiming();
      if (!marks.length) return;
      var v = verseAt(audio.currentTime);
      if (!v || v === P.verse) return;
      P.verse = v;
      renderSub();
      markVerse(v);
    });
    audio.addEventListener('ended', function () {
      if (!active() || P.mode !== 'mp3' || !P.playing) return;
      chapterEnd();
    });
    audio.addEventListener('error', function () {
      // 음원이 아직 없는 장(404)은 본문을 받아 기기 음성으로 이어 읽는다
      if (!active() || P.mode !== 'mp3' || !audio.getAttribute('src')) return;
      startSpeech('음원 없음');
    });

    $('plPlay').addEventListener('click', toggle);
    $('plPrev').addEventListener('click', function () { stepVerse(-1); });
    $('plNext').addEventListener('click', function () { stepVerse(1); });
    $('plClose').addEventListener('click', close);
    $('plSpeed').addEventListener('click', cycleSpeed);
    $('plVoice').addEventListener('click', toggleVoice);
    $('plSeek').addEventListener('input', function () {
      if (P.mode !== 'mp3' || !P.ready || !audio.duration) return;
      seeking = true;
      var t = (this.value / 1000) * audio.duration;
      try { audio.currentTime = t; } catch (e) {}
      if (marks.length) {
        var v = verseAt(t);
        if (v) { P.verse = v; markVerse(v); renderSub(); }
      }
    });
    $('plSeek').addEventListener('change', function () { seeking = false; });

    // 사용자가 직접 스크롤한 시각(낭독 따라가기를 잠시 멈추기 위해)
    ['wheel', 'touchmove', 'pointerdown', 'keydown'].forEach(function (ev) {
      window.addEventListener(ev, function () { lastUserScroll = Date.now(); }, { passive: true });
    });

    return {
      open: open, close: close, stop: stop, toggle: toggle, state: state,
      onNavigate: function (code, chap) {
        if (!active()) return;
        if (pendingNav === code + '.' + chap) { pendingNav = ''; setChapter(code, chap, 1); return; }
        close();          // 다른 곳으로 이동하면 낭독을 마친다
      }
    };

    function state() {
      var mp3 = P.mode === 'mp3';
      return {
        code: P.code, chap: P.chap, verse: P.verse, mode: P.mode, playing: P.playing,
        ready: P.ready, total: verseTotal, speed: S.speed, voice: S.voice,
        url: audio.getAttribute('src') || '', time: mp3 ? (audio.currentTime || 0) : 0,
        duration: mp3 ? (audio.duration || 0) : 0, marks: mp3 ? marks.length : 0,
        sub: $('plSub') ? $('plSub').textContent : '',
        visible: active(), highlight: document.querySelectorAll('.reading-now').length
      };
    }
  })();
  try { window.CB_PLAYER = PLAYER; } catch (e) {}

  /* ───────────────── 절 메모/형광펜 ───────────────── */
  var editing = { code: null, chap: 0, verse: 0, color: null };

  function currentVerses() {
    var b = byCode[S.book];
    var rk = resolvedList()[0];
    var rec = loaded[API.cacheKey(rk, b, S.chap)];
    var map = {};
    if (rec) (rec.verses || []).forEach(function (v) { map[v.verse] = v.text; });
    return { rk: rk, map: map };
  }

  function openVerseSheet(code, chap, verse) {
    var b = byCode[code];
    if (!b) return;
    if (code !== S.book || chap !== S.chap) navigate(code, chap, verse);
    var note = ST.getNote(notes, code, chap, verse);
    var cv = currentVerses();
    editing = { code: code, chap: chap, verse: verse, color: note ? note.color : null };
    $('vsRef').textContent = refText(code, chap, verse);
    $('vsVer').textContent = API.versionLabel(cv.rk, b);
    var text = (note && note.text) || cv.map[verse] || '';
    $('vsText').textContent = text;
    var v = API.VERSIONS[cv.rk] || {};
    $('vsText').setAttribute('dir', v.dir || 'ltr');
    $('vsMemo').value = note ? (note.memo || '') : '';
    $('vsDelete').hidden = !note;
    renderHlDots();
    openSheet('verseSheet');
    setTimeout(function () { $('vsMemo').focus({ preventScroll: true }); }, 220);
  }

  function renderHlDots() {
    var wrap = $('hlDots');
    wrap.innerHTML = '';
    HL.forEach(function (h) {
      var d = el('button', 'hl-dot ' + h.k);
      d.type = 'button';
      d.title = h.name + ' 형광펜';
      d.setAttribute('aria-label', h.name + ' 형광펜');
      if (editing.color === h.k) d.classList.add('on');
      d.addEventListener('click', function () {
        editing.color = editing.color === h.k ? null : h.k;
        renderHlDots();
      });
      wrap.appendChild(d);
    });
    var none = el('button', 'hl-dot none');
    none.type = 'button';
    none.title = '형광펜 없음';
    none.textContent = '없음';
    if (!editing.color) none.classList.add('on');
    none.addEventListener('click', function () { editing.color = null; renderHlDots(); });
    wrap.appendChild(none);
  }

  function saveVerse() {
    var memo = $('vsMemo').value.trim();
    var cv = currentVerses();
    var prev = ST.getNote(notes, editing.code, editing.chap, editing.verse);
    if (!editing.color && !memo) {
      if (prev) {
        ST.removeNote(notes, editing.code, editing.chap, editing.verse);
        toast('형광펜과 메모를 지웠습니다');
      } else {
        toast('저장할 내용이 없습니다');
        closeSheet('verseSheet');
        return;
      }
    } else {
      ST.setNote(notes, {
        code: editing.code, chap: editing.chap, verse: editing.verse,
        color: editing.color, memo: memo,
        ver: cv.rk, text: cv.map[editing.verse] || (prev && prev.text) || ''
      });
      toast(memo ? '메모를 저장했습니다' : '형광펜을 저장했습니다');
    }
    notes = ST.loadNotes();
    applyMarks();
    updateBadge();
    if ($('notesSheet').classList.contains('open')) renderNotes();
    closeSheet('verseSheet');
  }

  function deleteVerse() {
    var btn = $('vsDelete');
    if (!btn.dataset.confirm) {
      btn.dataset.confirm = '1';
      btn.textContent = '정말 지울까요?';
      setTimeout(function () { btn.dataset.confirm = ''; btn.textContent = '지우기'; }, 2600);
      return;
    }
    ST.removeNote(notes, editing.code, editing.chap, editing.verse);
    notes = ST.loadNotes();
    applyMarks();
    updateBadge();
    if ($('notesSheet').classList.contains('open')) renderNotes();
    closeSheet('verseSheet');
    toast('지웠습니다');
  }

  function copyVerse() {
    var ref = refText(editing.code, editing.chap, editing.verse);
    var vk = currentVerses().rk;
    var text = $('vsText').textContent;
    var payload = ref + ' (' + API.versionLabel(vk, byCode[S.book]) + ')\n' + text;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(payload).then(function () { toast('구절을 복사했습니다'); },
        function () { legacyCopy(payload); });
    } else legacyCopy(payload);
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('구절을 복사했습니다'); } catch (e) { toast('복사하지 못했습니다'); }
    ta.remove();
  }

  /* ───────────────── 목차(3단) ───────────────── */
  var pick = { book: S.book, chap: S.chap, verse: 0 };
  var filter = '';
  var filterBase = null;      // 초성 필터를 걸기 전의 선택(필터를 지우면 되돌린다)
  var filterAuto = false;

  function openToc() {
    pick.book = S.book; pick.chap = S.chap; pick.verse = S.verse || 0;
    filter = ''; filterBase = null; filterAuto = false;
    renderToc(true);
    openSheet('toc');
  }

  function renderToc(scroll) {
    var pos = { b: $('bookList').scrollTop, c: $('chapList').scrollTop, v: $('versePickList').scrollTop };
    renderBookList(scroll);
    renderChapList(scroll);
    renderVersePick(scroll);
    if (!scroll) {
      $('bookList').scrollTop = pos.b;
      $('chapList').scrollTop = pos.c;
      $('versePickList').scrollTop = pos.v;
    }
    updateTocSel();
  }

  function renderBookList(scroll) {
    var wrap = $('bookList');
    wrap.innerHTML = '';
    var q = filter;
    var shown = BOOKS.filter(function (b) { return !q || b.init.indexOf(q) === 0; });
    if (!shown.length) {
      wrap.appendChild(el('div', 'notes-empty', '「' + q + '」 초성으로 시작하는 성경이 없습니다.'));
      return;
    }
    if (q && !shown.some(function (b) { return b.c === pick.book; })) {
      /* 걸러진 목록에 지금 책이 없으면 첫 책을 따라간다(장·절 칸이 함께 움직이도록) */
      if (!filterBase) { filterBase = { book: pick.book, chap: pick.chap }; }
      pick.book = shown[0].c; pick.chap = 1; pick.verse = 0; filterAuto = true;
      scroll = true;
    }
    var sections = [['구약', 'OT', 39], ['신약', 'NT', 27]];
    sections.forEach(function (sec) {
      var rows = shown.filter(function (b) { return b.t === sec[1]; });
      if (!rows.length) return;
      var h = el('div', 'b-sec', sec[0]);
      h.appendChild(el('span', '', rows.length + '권'));
      wrap.appendChild(h);
      rows.forEach(function (b) {
        var row = el('div', 'b-row');
        row.dataset.book = b.c;
        if (b.c === pick.book) row.classList.add('on');
        row.appendChild(el('span', 'b-abbr', b.a));
        var box = el('div');
        box.appendChild(el('div', 'b-ko', b.k));
        box.appendChild(el('div', 'b-en', b.e));
        row.appendChild(box);
        row.addEventListener('click', function () {
          pick.book = b.c;
          pick.chap = (b.c === S.book) ? S.chap : 1;
          pick.verse = 0;
          filterAuto = false;
          renderToc(false);
          var chSel = $('chapList').querySelector('.ch-row.on');
          if (chSel) chSel.scrollIntoView({ block: 'center' });
        });
        wrap.appendChild(row);
      });
    });
    if (scroll) {
      var on = wrap.querySelector('.b-row.on');
      if (on) on.scrollIntoView({ block: 'center' });
    }
  }

  function renderChapList(scroll) {
    var wrap = $('chapList');
    wrap.innerHTML = '';
    var b = byCode[pick.book];
    for (var i = 1; i <= b.n; i++) {
      var row = el('div', 'ch-row', i + ' 장');
      row.dataset.chap = String(i);
      if (i === pick.chap) row.classList.add('on');
      (function (n) {
        row.addEventListener('click', function () {
          pick.chap = n;
          pick.verse = 0;
          renderChapList(false);
          renderVersePick(true);
          updateTocSel();
          var sel = $('chapList').querySelector('.ch-row.on');
          if (sel) sel.scrollIntoView({ block: 'nearest' });
        });
      })(i);
      wrap.appendChild(row);
    }
    if (scroll) {
      var on = wrap.querySelector('.ch-row.on');
      if (on) on.scrollIntoView({ block: 'center' });
    }
  }

  function renderVersePick(scroll) {
    var wrap = $('versePickList');
    wrap.innerHTML = '';
    var b = byCode[pick.book];
    var n = b.v[pick.chap - 1] || 1;
    for (var i = 1; i <= n; i++) {
      var row = el('div', 'vs-row', i + ' 절');
      row.dataset.verse = String(i);
      if (pick.book === S.book && pick.chap === S.chap && i === S.verse) row.classList.add('on');
      (function (v) {
        row.addEventListener('click', function () {
          var code = pick.book, chap = pick.chap;
          closeSheet('toc');
          navigate(code, chap, v);
        });
      })(i);
      wrap.appendChild(row);
    }
    if (scroll) {
      var on = wrap.querySelector('.vs-row.on');
      if (on) on.scrollIntoView({ block: 'center' });
    }
  }

  function updateTocSel() {
    var t = chapterLabel(pick.book, pick.chap);
    $('tocSelText').textContent = t;
    $('tocSelClear').hidden = !filter;
    var extra = $('tocFilterText');
    if (filter) {
      if (!extra) {
        extra = el('span', '', '');
        extra.id = 'tocFilterText';
        extra.style.cssText = 'font-size:12px;color:var(--ink2);margin-left:4px';
        $('tocSelText').parentNode.insertBefore(extra, $('tocSelClear'));
      }
      extra.textContent = '초성 ' + filter;
    } else if (extra) extra.remove();
  }

  function buildKeypad() {
    var kp = $('keypad');
    kp.innerHTML = '';
    var keys = ['ㄱ','ㄴ','ㄷ','ㄹ','ㅁ','ㅂ','ㅅ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ','⌫'];
    keys.forEach(function (k) {
      var b = el('button', k === '⌫' ? 'del' : '', k);
      b.type = 'button';
      b.addEventListener('click', function () {
        if (k === '⌫') filter = filter.slice(0, -1);
        else if (filter.length < 5) filter += k;
        if (!filter) { if (filterAuto && filterBase) { pick.book = filterBase.book; pick.chap = filterBase.chap; } filterBase = null; filterAuto = false; }
        renderToc(true);
      });
      kp.appendChild(b);
    });
  }

  /* ───────────────── 장절 참조 해석 ───────────────── */
  function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }

  function bookCandidates(nameRaw) {
    var q = norm(nameRaw);
    if (!q) return [];
    var exact = [], starts = [], within = [];
    BOOKS.forEach(function (b) {
      var aliases = [b.k, b.a, b.e, b.c, b.e.replace(/\s+/g, '')];
      if (b.c === 'SNG') aliases.push('아가서', 'songofsolomon');
      if (b.c === 'PSA') aliases.push('시편', 'psalm');
      if (b.c === 'REV') aliases.push('계시록', 'revelation');
      if (b.c === 'JON') aliases.push('요나서');
      var hit = 0;
      aliases.forEach(function (a) {
        var na = norm(a);
        if (!na) return;
        if (na === q) hit = Math.max(hit, 3);
        else if (na.indexOf(q) === 0) hit = Math.max(hit, 2);
        else if (q.indexOf(na) === 0) hit = Math.max(hit, 1);
      });
      if (hit === 3) exact.push(b);
      else if (hit === 2) starts.push(b);
      else if (hit === 1) within.push(b);
    });
    return exact.length ? exact : (starts.length ? starts : within);
  }

  function parseRef(input) {
    var raw = String(input || '').trim();
    if (!raw) return null;
    var s = raw.replace(/(\d)\s*(?:장|편)\s*/g, '$1:').replace(/(\d)\s*절/g, '$1').replace(/\s*:\s*/g, ':').trim();
    var m = s.match(/^(.*?)\s*(\d{1,3})(?::(\d{1,3}))?\s*:?$/);
    if (!m) return null;
    var nameRaw = m[1].replace(/[.,]$/, '').trim();
    if (!nameRaw) return null;
    var cands = bookCandidates(nameRaw);
    if (!cands.length) return null;
    return {
      input: raw,
      candidates: cands.map(function (b) { return { code: b.c, chap: Math.min(+m[2], b.n), verse: m[3] ? Math.min(+m[3], b.v[Math.min(+m[2], b.n) - 1]) : 0 }; }),
      chapter: +m[2], verse: m[3] ? +m[3] : 0
    };
  }

  /* ───────────────── 메모 모아 보기 ───────────────── */
  function allNotes() {
    var arr = Object.keys(notes).map(function (k) { return notes[k]; });
    var q = ($('notesSearch') && $('notesSearch').value || '').trim().toLowerCase();
    if (q) {
      arr = arr.filter(function (n) {
        return (n.memo || '').toLowerCase().indexOf(q) >= 0 ||
          (n.text || '').toLowerCase().indexOf(q) >= 0 ||
          refText(n.code, n.chap, n.verse).toLowerCase().indexOf(q) >= 0;
      });
    }
    if (S.notesSort === 'book') {
      arr.sort(function (a, b) {
        var ba = byCode[a.code], bb = byCode[b.code];
        return (ba.i - bb.i) || (a.chap - b.chap) || (a.verse - b.verse);
      });
    } else {
      arr.sort(function (a, b) { return String(b.updated).localeCompare(String(a.updated)); });
    }
    return arr;
  }

  function openNotes() {
    $('notesSearch').value = '';
    Array.prototype.forEach.call($('notesSort').children, function (b) {
      b.classList.toggle('on', b.dataset.sort === S.notesSort);
    });
    renderNotes();
    openSheet('notesSheet');
  }

  function renderNotes() {
    var arr = allNotes();
    var total = Object.keys(notes).length;
    $('notesCount').textContent = total + '개' + (arr.length !== total ? ' · 검색 ' + arr.length + '개' : '');
    var list = $('notesList');
    list.innerHTML = '';
    if (!arr.length) {
      list.appendChild(el('div', 'notes-empty',
        total ? '검색 결과가 없습니다.\n다른 말로 찾아보세요.' : '아직 메모나 형광펜이 없습니다.\n본문에서 절을 누르면 형광펜과 메모를 남길 수 있습니다.'));
      return;
    }
    arr.forEach(function (n) {
      var item = el('div', 'note-item');
      item.tabIndex = 0;
      var bar = el('div', 'note-bar' + (n.color ? ' ' + n.color : ''));
      item.appendChild(bar);
      var mid = el('div');
      var head = el('div');
      head.appendChild(el('span', 'note-ref', refText(n.code, n.chap, n.verse)));
      head.appendChild(el('span', 'note-ver', API.versionLabel(n.ver || 'GAE', byCode[n.code])));
      mid.appendChild(head);
      if (n.text) mid.appendChild(el('p', 'note-verse', n.text));
      if (n.memo) mid.appendChild(el('p', 'note-memo', n.memo));
      mid.appendChild(el('div', 'note-meta', fmtDate(n.updated) + (n.color ? ' · 형광펜 ' + colorName(n.color) : '')));
      item.appendChild(mid);
      var edit = el('button', 'note-edit', '고치기');
      edit.type = 'button';
      edit.addEventListener('click', function (ev) {
        ev.stopPropagation();
        closeSheet('notesSheet');
        setTimeout(function () { openVerseSheet(n.code, n.chap, n.verse); }, 120);
      });
      item.appendChild(edit);
      item.addEventListener('click', function () {
        closeSheet('notesSheet');
        navigate(n.code, n.chap, n.verse);
      });
      list.appendChild(item);
    });
  }
  function colorName(k) {
    var f = HL.filter(function (h) { return h.k === k; })[0];
    return f ? f.name : '';
  }

  /* ───────────────── 백업 ───────────────── */
  function dateStamp() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function exportJson() {
    var items = Object.keys(notes).map(function (k) { return notes[k]; });
    var data = {
      app: 'cheonsan-bible', type: 'backup', version: 1,
      exportedAt: new Date().toISOString(), count: items.length, items: items
    };
    download('천산성경_메모백업_' + dateStamp() + '.json', JSON.stringify(data, null, 2), 'application/json');
    toast(items.length + '개를 JSON으로 내보냈습니다');
  }
  function exportTxt() {
    var arr = allNotesRaw();
    var lines = ['천산 성경 — 나의 메모·형광펜', '내보낸 날짜: ' + new Date().toLocaleString('ko-KR'), '모두 ' + arr.length + '개', ''];
    var last = '';
    arr.forEach(function (n) {
      if (n.code !== last) {
        last = n.code;
        lines.push('[' + byCode[n.code].k + ']');
      }
      lines.push(refText(n.code, n.chap, n.verse) + ' · ' + (API.versionLabel(n.ver || 'GAE', byCode[n.code])) + (n.color ? ' · 형광펜 ' + colorName(n.color) : ''));
      if (n.text) lines.push('  말씀: ' + n.text);
      if (n.memo) lines.push('  메모: ' + n.memo.replace(/\n/g, '\n        '));
      lines.push('');
    });
    download('천산성경_메모_' + dateStamp() + '.txt', '\ufeff' + lines.join('\r\n'), 'text/plain;charset=utf-8');
    toast('읽기용 TXT로 내보냈습니다');
  }
  function allNotesRaw() {
    return Object.keys(notes).map(function (k) { return notes[k]; }).sort(function (a, b) {
      var ba = byCode[a.code], bb = byCode[b.code];
      return (ba.i - bb.i) || (a.chap - b.chap) || (a.verse - b.verse);
    });
  }
  function importJson(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var data;
      try { data = JSON.parse(String(fr.result || '')); } catch (e) { toast('JSON 파일을 읽지 못했습니다'); return; }
      var items = Array.isArray(data) ? data : (data && (data.items || data.notes));
      if (!Array.isArray(items)) { toast('천산 성경 백업 파일이 아닙니다'); return; }
      var added = 0, updated = 0, same = 0;
      items.forEach(function (n) {
        if (!n || !n.code || !byCode[n.code] || !n.chap) return;
        var key = ST.noteKey(n.code, n.chap, n.verse || 0);
        var prev = notes[key];
        if (!prev) { notes[key] = n; added++; return; }
        if (String(n.updated || '') > String(prev.updated || '')) { notes[key] = n; updated++; }
        else same++;
      });
      ST.saveNotes(notes);
      updateBadge();
      renderNotes();
      applyMarks();
      toast('새 메모 ' + added + ' · 고침 ' + updated + ' · 같은 메모 ' + same);
    };
    fr.readAsText(file);
  }

  /* ───────────────── 성경 찾기 ───────────────── */
  var extState = { q: '', page: 0, pages: 1, total: 0 };
  runSearch.token = 0;

  function openSearch() {
    $('searchBody').innerHTML = '';
    openSheet('searchSheet');
    setTimeout(function () { $('searchInput').focus({ preventScroll: true }); }, 200);
  }

  function runSearch(q) {
    q = (q || '').trim();
    var body = $('searchBody');
    body.innerHTML = '';
    if (!q) {
      body.appendChild(el('div', 'snote', '장절로 바로 가려면 「창 1:1」처럼 적어 보세요. 말씀 한 단어로도 찾을 수 있습니다.'));
      return;
    }
    var ref = parseRef(q);

    if (ref) {
      var g = el('div', 'sgroup');
      g.appendChild(el('div', 'sgroup-head', '장절 이동'));
      ref.candidates.slice(0, 5).forEach(function (c) {
        var b = byCode[c.code];
        var item = el('div', 'sitem');
        item.appendChild(el('span', 'sref', '이동'));
        item.appendChild(el('span', 'stext', chapterLabel(c.code, c.chap) + (c.verse ? ' ' + c.verse + '절' : '') + ' · ' + b.e));
        item.addEventListener('click', function () { closeSheet('searchSheet'); navigate(c.code, c.chap, c.verse); });
        g.appendChild(item);
      });
      body.appendChild(g);
    }

    var memHits = Object.keys(notes).map(function (k) { return notes[k]; }).filter(function (n) {
      var hay = (n.memo || '') + ' ' + (n.text || '') + ' ' + refText(n.code, n.chap, n.verse);
      return hay.toLowerCase().indexOf(q.toLowerCase()) >= 0;
    });
    if (memHits.length) {
      var g2 = el('div', 'sgroup');
      g2.appendChild(el('div', 'sgroup-head', '내 메모·형광펜 ' + memHits.length + '개'));
      memHits.slice(0, 20).forEach(function (n) {
        var item = el('div', 'sitem');
        item.appendChild(el('span', 'sref', refText(n.code, n.chap, n.verse)));
        item.appendChild(el('span', 'stext', (n.memo || n.text || '').slice(0, 90)));
        item.addEventListener('click', function () { closeSheet('searchSheet'); navigate(n.code, n.chap, n.verse); });
        g2.appendChild(item);
      });
      body.appendChild(g2);
    }

    var cached = el('div', 'sgroup');
    var cachedHead = el('div', 'sgroup-head', '저장된 본문 검색 중…');
    cached.appendChild(cachedHead);
    body.appendChild(cached);
    var searchToken = ++runSearch.token;
    searchCached(q).then(function (res) {
      if (searchToken !== runSearch.token) return;
      cached.innerHTML = '';
      cached.appendChild(el('div', 'sgroup-head', '저장된 본문 ' + res.chapters + '개 장에서 ' + res.hits.length + '곳'));
      if (!res.hits.length) {
        cached.appendChild(el('div', 'snote', res.chapters ? '일치하는 절이 없습니다.' : '아직 저장된 장이 없습니다. 읽은 장은 자동으로 저장되어 여기서 검색됩니다.'));
      }
      res.hits.slice(0, 40).forEach(function (h) {
        var item = el('div', 'sitem');
        item.appendChild(el('span', 'sref', refText(h.code, h.chap, h.verse)));
        var t = el('span', 'stext');
        t.innerHTML = highlight(h.text, q);
        item.appendChild(t);
        item.addEventListener('click', function () { closeSheet('searchSheet'); navigate(h.code, h.chap, h.verse); });
        cached.appendChild(item);
      });
    });

    var ext = el('div', 'sgroup');
    ext.appendChild(el('div', 'sgroup-head', '외부 성경 검색'));
    var btn = el('button', 'ghost', '대한성서공회에서 「' + q + '」 검색');
    btn.type = 'button';
    btn.style.marginTop = '4px';
    btn.addEventListener('click', function () {
      btn.disabled = true;
      btn.textContent = '검색 중…';
      extState = { q: q, page: 1, pages: 1, total: 0 };
      API.bskSearch(q, 1).then(function (res) {
        btn.remove();
        extState = { q: q, page: res.page || 1, pages: res.pages || 1, total: res.total || res.items.length };
        renderExtResults(ext, res);
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = '다시 시도';
        ext.appendChild(el('div', 'snote', err && err.rate ? '요청이 몰렸습니다. 조금 뒤 다시 시도해 주세요.' : '검색 결과를 불러오지 못했습니다.'));
      });
    });
    ext.appendChild(btn);
    body.appendChild(ext);
  }

  function renderExtResults(wrap, res) {
    var head = el('div', 'sgroup-head', '대한성서공회 · 결과 ' + extState.total + '개 (개역개정)');
    wrap.appendChild(head);
    if (!res.items.length) {
      wrap.appendChild(el('div', 'snote', '일치하는 구절이 없습니다.'));
      return;
    }
    var listBox = el('div');
    wrap.appendChild(listBox);
    var moreWrap = el('div', 'smore');
    wrap.appendChild(moreWrap);
    function paint() {
      listBox.innerHTML = '';
      res.items.forEach(function (it) {
        var book = byBsk[it.book] || byCode[(it.book || '').toUpperCase()];
        var item = el('div', 'sitem');
        item.appendChild(el('span', 'sref', it.label ? it.label.replace(/^\d+\.\s*/, '') : it.book + ' ' + it.chap + ':' + it.verse));
        var t = el('span', 'stext');
        t.innerHTML = highlight(it.text, extState.q);
        item.appendChild(t);
        if (book) item.addEventListener('click', function () { closeSheet('searchSheet'); navigate(book.c, it.chap, it.verse); });
        listBox.appendChild(item);
      });
      moreWrap.innerHTML = '';
      if (extState.page < extState.pages) {
        var b = el('button', '', '다음 결과 보기 (' + extState.page + '/' + extState.pages + '쪽)');
        b.type = 'button';
        b.addEventListener('click', function () {
          b.disabled = true;
          b.textContent = '불러오는 중…';
          API.bskSearch(extState.q, extState.page + 1).then(function (next) {
            extState.page = next.page || extState.page + 1;
            extState.pages = next.pages || extState.pages;
            res.items = res.items.concat(next.items);
            paint();
          }).catch(function () { b.disabled = false; b.textContent = '다시 시도'; });
        });
        moreWrap.appendChild(b);
      }
    }
    paint();
  }

  function highlight(text, q) {
    var t = esc(text);
    if (!q) return t;
    var safe = esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try { return t.replace(new RegExp(safe, 'gi'), function (m) { return '<mark>' + m + '</mark>'; }); }
    catch (e) { return t; }
  }

  function searchCached(q) {
    return ST.all().then(function (rows) {
      var hits = [];
      var seen = {};
      var chapters = 0;
      var lq = q.toLowerCase();
      rows.forEach(function (r) {
        var parts = String(r.key).split('|');
        var code = parts[1], chap = +parts[2];
        var rec = r.value || {};
        if (!byCode[code] || !rec.verses) return;
        chapters++;
        rec.verses.forEach(function (v) {
          var k = code + ':' + chap + ':' + v.verse;
          if (seen[k]) return;
          if (String(v.text).toLowerCase().indexOf(lq) >= 0) {
            seen[k] = 1;
            hits.push({ code: code, chap: chap, verse: v.verse, text: v.text, ver: parts[0] });
          }
        });
      });
      hits.sort(function (a, b) {
        return (byCode[a.code].i - byCode[b.code].i) || (a.chap - b.chap) || (a.verse - b.verse);
      });
      return { chapters: chapters, hits: hits };
    });
  }

  /* ───────────────── 설정/설치 ───────────────── */
  function applyTheme() {
    document.documentElement.dataset.theme = S.theme;
    document.documentElement.dataset.fs = String(S.fs);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', S.theme === 'dark' ? '#101419' : (S.theme === 'sepia' ? '#efe4cd' : '#24456e'));
    Array.prototype.forEach.call($('themeSeg').children, function (b) { b.classList.toggle('on', b.dataset.theme === S.theme); });
    Array.prototype.forEach.call($('fsSeg').children, function (b) { b.classList.toggle('on', +b.dataset.fs === S.fs); });
  }

  var deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
  });

  function ua() { return navigator.userAgent || ''; }
  function isKakao() { return /KAKAOTALK/i.test(ua()); }
  function isIOS() {
    return /iPhone|iPad|iPod/i.test(ua()) ||
      (/Macintosh/i.test(ua()) && 'ontouchend' in document);
  }
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  }

  function openInstall() {
    var box = $('installBody');
    box.innerHTML = '';
    if (isStandalone()) {
      box.innerHTML = '<p>이미 홈 화면에서 앱처럼 열리고 있습니다. 😊</p>';
      openSheet('installSheet');
      return;
    }
    if (isKakao()) {
      box.innerHTML =
        '<p>카카오톡 안에서는 앱 설치가 되지 않습니다. 먼저 <b>다른 브라우저로 열어</b> 주세요.</p>' +
        '<ol><li>오른쪽 위 <b>⋯</b> (또는 아래 툴바)를 누릅니다.</li>' +
        '<li><b>다른 브라우저로 열기</b> → <b>Safari</b>(아이폰) 또는 <b>Chrome</b>(안드로이드)을 고릅니다.</li>' +
        '<li>열린 화면에서 다시 <b>앱 설치</b>를 누릅니다.</li></ol>' +
        '<div class="install-note">주소를 복사해 Safari·Chrome 주소창에 붙여 넣어도 됩니다.</div>';
      openSheet('installSheet');
      return;
    }
    if (deferredPrompt) {
      box.innerHTML = '<p>이 기기에 <b>천산 성경</b>을 앱처럼 설치합니다. 홈 화면 아이콘으로 바로 열립니다.</p>';
      var b = el('button', 'primary', '설치하기');
      b.type = 'button';
      b.style.marginTop = '10px';
      b.addEventListener('click', function () {
        var p = deferredPrompt;
        deferredPrompt = null;
        p.prompt();
        p.userChoice.then(function (c) {
          toast(c.outcome === 'accepted' ? '설치를 시작했습니다' : '설치를 취소했습니다');
          closeSheet('installSheet');
        });
      });
      box.appendChild(b);
      openSheet('installSheet');
      return;
    }
    if (isIOS()) {
      box.innerHTML =
        '<p><b>Safari</b>에서 아래 순서로 추가하면 홈 화면 아이콘이 생깁니다.</p>' +
        '<ol><li>화면 아래(또는 위) <b>공유</b> 버튼 <span class="muted">(□↑)</span>을 누릅니다.</li>' +
        '<li>목록에서 <b>홈 화면에 추가</b>를 고릅니다.</li>' +
        '<li>오른쪽 위 <b>추가</b>를 누릅니다.</li></ol>' +
        '<div class="install-note">카카오톡·인스타그램 안에서 열었다면 먼저 Safari로 열어야 합니다.</div>';
      openSheet('installSheet');
      return;
    }
    box.innerHTML =
      '<p><b>Chrome</b>·<b>Edge</b>에서 아래 순서로 설치합니다.</p>' +
      '<ol><li>오른쪽 위 <b>⋮</b> 메뉴를 누릅니다.</li>' +
      '<li><b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 고릅니다.</li>' +
      '<li><b>설치</b>를 누릅니다.</li></ol>' +
      '<div class="install-note">주소창 오른쪽의 설치 아이콘(모니터↓)을 눌러도 됩니다.</div>';
    openSheet('installSheet');
  }

  function refreshCacheInfo() {
    ST.count().then(function (n) {
      $('cacheInfo').textContent = n ? n + '개 장 저장됨' : '아직 없음';
    });
  }

  /* ───────────────── 이벤트 연결 ───────────────── */
  function bind() {
    $('btnToc').addEventListener('click', openToc);
    $('btnSearch').addEventListener('click', openSearch);
    $('btnNotes').addEventListener('click', openNotes);
    $('btnSettings').addEventListener('click', function () {
      applyTheme();
      refreshCacheInfo();
      openSheet('setSheet');
    });
    $('btnPrev').addEventListener('click', function () { var t = neighbor(-1); if (t) navigate(t.code, t.chap); });
    $('btnNext').addEventListener('click', function () { var t = neighbor(1); if (t) navigate(t.code, t.chap); });

    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { closeSheet(b.dataset.close); });
    });
    document.querySelectorAll('.sheet, .overlay').forEach(function (s) {
      s.addEventListener('click', function (e) {
        if (e.target === s) { s.classList.remove('open'); s.setAttribute('aria-hidden', 'true'); sheetStack = []; lockScroll(); }
      });
    });

    document.querySelectorAll('#viewSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.view = +b.dataset.view;
        DEFAULT_VERS.forEach(function (k) {
          if (S.versions.length < S.view && S.versions.indexOf(k) < 0) S.versions.push(k);
        });
        saveSettings();
        updateChrome();
        navigate(S.book, S.chap, S.verse, { keepVerse: true });
      });
    });

    $('btnVersions').addEventListener('click', openVerSheet);
    $('verDone').addEventListener('click', function () {
      S.versions = tempVersions.slice();
      saveSettings();
      updateChrome();
      updateVerLabel();
      closeSheet('verSheet');
      navigate(S.book, S.chap, S.verse, { keepVerse: true });
    });
    $('verReset').addEventListener('click', function () {
      tempVersions = DEFAULT_VERS.slice();
      renderVerList();
    });

    $('vsSave').addEventListener('click', saveVerse);
    $('vsDelete').addEventListener('click', deleteVerse);
    $('vsCopy').addEventListener('click', copyVerse);
    $('vsMemo').addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveVerse(); }
    });

    $('notesSearch').addEventListener('input', function () { renderNotes(); });
    document.querySelectorAll('#notesSort button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.notesSort = b.dataset.sort;
        saveSettings();
        document.querySelectorAll('#notesSort button').forEach(function (x) { x.classList.toggle('on', x === b); });
        renderNotes();
      });
    });
    $('btnExportJson').addEventListener('click', exportJson);
    $('btnExportTxt').addEventListener('click', exportTxt);
    $('btnImportJson').addEventListener('click', function () { $('importFile').click(); });
    $('importFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) importJson(f);
      e.target.value = '';
    });

    $('searchForm').addEventListener('submit', function (e) {
      e.preventDefault();
      runSearch($('searchInput').value);
    });
    $('searchInput').addEventListener('input', function () {
      clearTimeout(runSearch._t);
      var v = $('searchInput').value;
      if (!v.trim()) runSearch('');
      runSearch._t = setTimeout(function () { if (parseRef(v)) runSearch(v); }, 320);
    });

    $('tocFind').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = $('tocFindInput').value;
      var ref = parseRef(v);
      if (!ref) { toast('「창 1:1」처럼 책과 장을 함께 적어 주세요'); return; }
      var c = ref.candidates[0];
      $('tocFindInput').value = '';
      closeSheet('toc');
      navigate(c.code, c.chap, c.verse);
    });
    $('tocOpen').addEventListener('click', function () {
      var code = pick.book, chap = pick.chap;
      closeSheet('toc');
      navigate(code, chap, 1);
    });
    $('tocSelClear').addEventListener('click', function () {
      filter = '';
      if (filterAuto && filterBase) { pick.book = filterBase.book; pick.chap = filterBase.chap; pick.verse = 0; }
      filterBase = null; filterAuto = false;
      renderToc(true);
    });

    document.querySelectorAll('#themeSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.theme = b.dataset.theme;
        saveSettings();
        applyTheme();
      });
    });
    document.querySelectorAll('#fsSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.fs = +b.dataset.fs;
        saveSettings();
        applyTheme();
      });
    });
    $('btnPure').addEventListener('click', function () { setPure(true); });
    $('btnExitPure').addEventListener('click', function () { setPure(false); });
    $('btnInstall2').addEventListener('click', openInstall);
    $('btnInstall').addEventListener('click', openInstall);
    $('btnCacheInfo').addEventListener('click', function () {
      if (!confirm('저장된 본문 캐시를 모두 비울까요?\n메모와 형광펜은 그대로 남습니다.')) return;
      ST.clear().then(function () { refreshCacheInfo(); toast('저장된 본문을 비웠습니다'); });
    });

    $('verseList').addEventListener('click', function (e) {
      var row = e.target.closest('.vrow');
      if (!row) return;
      openVerseSheet(S.book, S.chap, +row.dataset.v);
    });
    $('verseList').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var row = e.target.closest('.vrow');
      if (!row) return;
      e.preventDefault();
      openVerseSheet(S.book, S.chap, +row.dataset.v);
    });

    document.addEventListener('keydown', function (e) {
      if (sheetStack.length) {
        if (e.key === 'Escape') { closeSheet(sheetStack[sheetStack.length - 1]); }
        return;
      }
      if (document.body.classList.contains('pure') && e.key === 'Escape') { setPure(false); return; }
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (e.key === 'ArrowLeft') { var p = neighbor(-1); if (p) navigate(p.code, p.chap); }
      else if (e.key === 'ArrowRight') { var n = neighbor(1); if (n) navigate(n.code, n.chap); }
      else if (e.key === 't') openToc();
      else if (e.key === '/') { e.preventDefault(); openSearch(); }
    });

    window.addEventListener('hashchange', function () {
      var m = location.hash.match(/^#([A-Z0-9]+)\.(\d+)(?:\.(\d+))?/);
      if (!m) return;
      if (m[1] === S.book && +m[2] === S.chap) return;
      navigate(m[1], +m[2], m[3] ? +m[3] : 0);
    });
  }

  function setPure(on) {
    S.pure = on;
    document.body.classList.toggle('pure', on);
    $('btnExitPure').hidden = !on;
    if (on) { closeAllSheets(); toast('순수 읽기 모드 — Esc 또는 아래 버튼으로 나갑니다', 2400); }
  }

  /* 역본 시트 */
  var tempVersions = [];
  function openVerSheet() {
    tempVersions = S.versions.slice();
    var hint = $('verHint');
    hint.textContent = S.view === 1 ? '1단 보기에서는 첫 번째 역본이 본문에 나옵니다'
      : S.view + '단 보기 — 역본 ' + S.view + '개를 골라 나란히 대조합니다';
    renderVerList();
    openSheet('verSheet');
  }
  function renderVerList() {
    var wrap = $('verList');
    wrap.innerHTML = '';
    var defs = [
      { k: 'GAE' }, { k: 'SAENEW' }, { k: 'NKT' }, { k: 'COGNEW' }, { k: 'HAN' }, { k: 'ESV' }, { k: 'THSV11' },
      { k: 'ORIG', name: '원어 (구약 BHS / 신약 NA28 자동)' },
      { k: 'BHS', sub: true }, { k: 'NA28', sub: true }
    ];
    defs.forEach(function (d) {
      var meta = d.k === 'ORIG' ? API.ORIG : API.VERSIONS[d.k];
      var item = el('div', 'ver-item' + (d.sub ? ' orig-indent' : ''));
      var dot = el('i', 'vdot');
      dot.style.background = meta.color;
      item.appendChild(dot);
      item.appendChild(el('span', 'vn', d.name || meta.name));
      if (d.k === 'ESV') item.appendChild(el('span', 'vd', '영어'));
      if (d.k === 'THSV11') item.appendChild(el('span', 'vd', '태국어'));
      if (d.sub) item.appendChild(el('span', 'vd', '개별 선택'));
      var idx = tempVersions.indexOf(d.k);
      var on = idx >= 0;
      if (on) item.classList.add('on');
      // 고른 역본에는 순서(1·2·3)만, 고르지 않은 역본에는 빈 배지 — 예전에는 -1+1 = 0 이 찍혔다
      var check = el('span', 'check' + (on ? '' : ' empty'), on ? String(idx + 1) : '');
      item.appendChild(check);
      item.addEventListener('click', function () {
        var i = tempVersions.indexOf(d.k);
        if (i >= 0) {
          if (tempVersions.length === 1) { toast('역본은 하나 이상 있어야 합니다'); return; }
          tempVersions.splice(i, 1);
        } else {
          if (d.k === 'ORIG' && tempVersions.indexOf('BHS') >= 0 && tempVersions.indexOf('NA28') >= 0) {
            /* 원어를 넣으면 개별 원어는 정리 */
            tempVersions = tempVersions.filter(function (k) { return k !== 'BHS' && k !== 'NA28'; });
          }
          if (tempVersions.length >= 3) tempVersions.shift();
          tempVersions.push(d.k);
        }
        renderVerList();
      });
      wrap.appendChild(item);
    });
    var sub = el('div', 'ver-sub', '역본을 누르면 순서가 정해집니다. 3개까지 고를 수 있습니다.');
    wrap.appendChild(sub);
  }

  /* ───────────────── 시작 ───────────────── */
  function start() {
    applyTheme();
    if (isStandalone()) { $('btnInstall').hidden = true; }
    buildKeypad();
    bind();
    updateChrome();

    var m = location.hash.match(/^#([A-Z0-9]+)\.(\d+)(?:\.(\d+))?/);
    if (m && byCode[m[1]]) {
      navigate(m[1], +m[2], m[3] ? +m[3] : 0);
    } else {
      navigate(S.book, S.chap, S.verse, { keepVerse: true });
    }

    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
