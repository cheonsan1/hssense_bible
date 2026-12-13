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
  var S = {
    book: 'GEN', chap: 1, verse: 0,
    view: 1, versions: DEFAULT_VERS.slice(),
    theme: 'light', fs: 2, pure: false, notesSort: 'recent'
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
  })();
  function saveSettings() {
    ST.saveSettings({
      book: S.book, chap: S.chap, verse: S.verse, view: S.view, versions: S.versions,
      theme: S.theme, fs: S.fs, notesSort: S.notesSort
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
    S.book = code; S.chap = chap;
    if (verse) S.verse = Math.min(Math.max(1, verse), b.v[chap - 1]);
    else if (opts.keepVerse !== true) S.verse = 0;
    saveSettings();
    token++;
    loaded = {};
    lastHeading = '';
    updateChrome();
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

  function neighbor(delta) {
    var b = byCode[S.book];
    var chap = S.chap + delta;
    if (chap < 1) {
      if (b.i === 0) return null;
      var pb = BOOKS[b.i - 1];
      return { code: pb.c, chap: pb.n };
    }
    if (chap > b.n) {
      if (b.i === BOOKS.length - 1) return null;
      var nb = BOOKS[b.i + 1];
      return { code: nb.c, chap: 1 };
    }
    return { code: b.c, chap: chap };
  }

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
      { k: 'GAE' }, { k: 'SAENEW' }, { k: 'NKT' }, { k: 'COGNEW' }, { k: 'HAN' }, { k: 'ESV' },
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
      if (d.sub) item.appendChild(el('span', 'vd', '개별 선택'));
      var idx = tempVersions.indexOf(d.k);
      var on = idx >= 0;
      if (on) item.classList.add('on');
      var check = el('span', 'check', on ? '✓' : String(idx + 1));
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
