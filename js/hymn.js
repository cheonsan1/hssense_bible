/* 천산 성경 — 새찬송가 645장 (목차 검색·가사·곡 정보)
 * 가사·곡 정보·악보는 앱에 담지 않고, 열 때마다 hymn.hanoon.app 에서 받아
 * localStorage 에 캐시한다(성경 본문과 같은 방식). 목차(번호·제목·주제)는 data/hymns.js.
 *   https://hymn.hanoon.app/ko/hymn/new/{번호}/   ← CORS 허용(access-control-allow-origin: *)
 */
window.CB_HYMN = (function () {
  'use strict';

  var DATA = window.CB_HYMNS || { items: [] };
  var SRC = DATA.src || 'https://hymn.hanoon.app/ko/hymn/new/';
  var CACHE_KEY = 'cb.hymns.cache.v1';
  var RECENT_KEY = 'cb.hymns.recent.v1';
  var FREQ_KEY = 'cb.hymns.freq.v1';
  var CACHE_MAX = 120;
  var PAGE = 60;              // 목록을 한 번에 그리는 줄 수(스크롤하면 이어서 그린다)

  var CHOS = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function tidy(s) { return String(s == null ? '' : s).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim(); }
  function initials(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xAC00 && c <= 0xD7A3) out += CHOS[Math.floor((c - 0xAC00) / 588)];
    }
    return out;
  }
  function norm(s) {
    return String(s || '').toLowerCase().replace(/[\s\u00a0]+/g, '')
      .replace(/[·.\-_,~"'’“”()\[\]{}<>\/\\:;!?]/g, '');
  }
  function pad3(n) { return (n < 10 ? '00' : n < 100 ? '0' : '') + n; }
  function hymnUrl(n) { return SRC + n + '/'; }

  /* ───────── 목차 ───────── */
  var LIST = DATA.items.map(function (row, i) {
    var tags = String(row[1] || '').split(',').filter(Boolean);
    return {
      n: i + 1, t: row[0], tags: tags,
      nt: norm(row[0]), cho: initials(row[0]).replace(/\s+/g, ''),
      tagN: tags.map(norm).join('|')
    };
  });
  var BY_N = {};
  LIST.forEach(function (m) { BY_N[m.n] = m; });

  function search(q) {
    var raw = String(q == null ? '' : q).trim();
    if (!raw) return LIST;
    var digits = raw.replace(/[^\d]/g, '');
    var onlyCho = /^[ㄱ-ㅎ]+$/.test(raw.replace(/\s+/g, ''));
    var nq = norm(raw), pick = [];

    LIST.forEach(function (m) {
      var s = -1;
      if (digits && /^[\d\s]+$/.test(raw)) {
        if (String(m.n) === digits) s = 0;
        else if (String(m.n).indexOf(digits) === 0) s = 6;
      }
      if (s < 0 && onlyCho) {
        var at = m.cho.indexOf(raw.replace(/\s+/g, ''));
        if (at === 0) s = 1; else if (at > 0) s = 2;
      }
      if (s < 0 && nq) {
        var p = m.nt.indexOf(nq);
        if (p === 0) s = 3; else if (p > 0) s = 4;
        else if (m.tagN.indexOf(nq) >= 0) s = 5;
      }
      if (s >= 0) pick.push({ m: m, s: s });
    });
    pick.sort(function (a, b) { return (a.s - b.s) || (a.m.n - b.m.n); });
    return pick.map(function (x) { return x.m; });
  }

  /* ───────── 캐시·최근·자주 ───────── */
  function readJson(key, fallback) {
    try {
      var v = JSON.parse(localStorage.getItem(key) || 'null');
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function writeJson(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {}
  }
  function cacheGet(n) {
    var box = readJson(CACHE_KEY, { v: 1, items: {} });
    var rec = (box.items || {})[n];
    return rec && rec.lyrics ? rec : null;
  }
  function cachePut(n, rec) {
    var box = readJson(CACHE_KEY, { v: 1, items: {} });
    box.v = 1;
    box.items = box.items || {};
    box.items[n] = rec;
    var keys = Object.keys(box.items);
    if (keys.length > CACHE_MAX) {
      keys.sort(function (a, b) { return (box.items[a].ts || 0) - (box.items[b].ts || 0); });
      keys.slice(0, keys.length - CACHE_MAX).forEach(function (k) { delete box.items[k]; });
    }
    writeJson(CACHE_KEY, box);
  }
  function recent() { return readJson(RECENT_KEY, []).filter(function (n) { return !!BY_N[n]; }); }
  function pushRecent(n) {
    var r = recent().filter(function (x) { return x !== n; });
    r.unshift(n);
    writeJson(RECENT_KEY, r.slice(0, 12));
  }
  function freqBump(n) {
    var f = readJson(FREQ_KEY, {});
    f[n] = (f[n] || 0) + 1;
    writeJson(FREQ_KEY, f);
  }
  function freqMap() { return readJson(FREQ_KEY, {}); }
  function freqTop(min) {
    var f = freqMap(), rows = [];
    Object.keys(f).forEach(function (k) {
      var n = +k;
      if (BY_N[n] && f[k] >= (min || 1)) rows.push({ n: n, c: f[k] });
    });
    rows.sort(function (a, b) { return (b.c - a.c) || (a.n - b.n); });
    return rows.slice(0, 6).map(function (r) { return r.n; });
  }

  /* ───────── 원문 받기·파싱 ───────── */
  function parseDetail(html, n) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var head = doc.querySelector('[data-hymn-title]') || doc.querySelector('h1');
    var title = tidy(head ? head.textContent : '').replace(/^\d+\s*장\s*[—–-]\s*/, '');
    var rec = {
      n: n, title: title || (BY_N[n] ? BY_N[n].t : ''),
      en: '', summary: '', lyrics: [], meta: [], tags: [], commentary: [],
      scores: 0, accomp: [], unified: '', checked: '', ts: Date.now()
    };

    var enLink = doc.querySelector('a[data-hymn-language-link]');
    if (enLink) rec.en = tidy(enLink.getAttribute('title') || '');

    var sum = doc.querySelector('[data-hymn-summary]');
    if (sum) rec.summary = tidy(sum.textContent);

    var arts = doc.querySelectorAll('#lyrics-section article.lyrics-verse');
    for (var i = 0; i < arts.length; i++) {
      var a = arts[i];
      var noEl = a.querySelector('.lyrics-verse-number');
      var p = a.querySelector('.lyrics-text') || a.querySelector('p');
      var label = tidy(noEl ? (noEl.getAttribute('aria-label') || noEl.textContent) : '');
      var num = parseInt(tidy(noEl ? noEl.textContent : '').replace(/[^\d]/g, ''), 10);
      if (!num) num = i + 1;
      var body = p ? String(p.textContent || '').replace(/\u00a0/g, ' ') : '';
      var lines = body.split('\n').map(function (l) { return l.replace(/\s+$/, ''); })
        .filter(function (l, k, arr) { return !(l.trim() === '' && (k === 0 || k === arr.length - 1)); });
      while (lines.length && !lines[0].trim()) lines.shift();
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      if (!lines.length) continue;
      rec.lyrics.push({ no: num, label: label || (num + '절'), lines: lines });
    }

    var dl = doc.querySelector('[data-hymn-meta] dl');
    if (dl) {
      var kids = dl.children;
      for (var j = 0; j < kids.length; j++) {
        var k = kids[j];
        if (k.tagName === 'DT') {
          var dd = k.nextElementSibling;
          var v = tidy(dd ? dd.textContent : '');
          var key = tidy(k.textContent);
          if (key && v) rec.meta.push({ k: key, v: v });
        }
      }
    }

    var tagLinks = doc.querySelectorAll('.hymn-detail-tags a');
    for (var t = 0; t < tagLinks.length; t++) {
      var tv = tidy(tagLinks[t].textContent).replace(/^#/, '');
      if (tv) rec.tags.push(tv);
    }
    if (!rec.tags.length && BY_N[n]) rec.tags = BY_N[n].tags.slice();

    var com = doc.querySelectorAll('[data-hymn-commentary] p');
    for (var c = 0; c < com.length; c++) {
      var ct = tidy(com[c].textContent);
      if (ct) rec.commentary.push(ct);
    }

    rec.scores = doc.querySelectorAll('[data-media-path]').length;
    var audio = doc.querySelector('[data-audio-config]');
    if (audio) {
      try {
        var cfg = JSON.parse(audio.getAttribute('data-audio-config') || '{}');
        rec.accomp = (cfg.versions || []).map(function (v) { return v.label; });
      } catch (e) {}
    }
    var uni = doc.querySelector('a[href*="/ko/hymn/unified/"]');
    if (uni) {
      rec.unified = tidy(uni.textContent).replace(/\s*↗?$/, '');
      var uh = uni.getAttribute('href') || '';
      rec.unifiedUrl = uh ? ('https://hymn.hanoon.app' + uh) : '';
    }
    var checked = doc.querySelector('[data-hymn-meta] time');
    if (checked) rec.checked = checked.getAttribute('datetime') || tidy(checked.textContent);
    return rec;
  }

  function get(n, force) {
    var cached = force ? null : cacheGet(n);
    if (cached) return Promise.resolve(cached);
    return fetch(hymnUrl(n), { cache: 'no-store' }).then(function (res) {
      if (!res.ok) { var e = new Error('응답 ' + res.status); e.status = res.status; throw e; }
      return res.text();
    }).then(function (html) {
      var rec = parseDetail(html, n);
      if (!rec.lyrics.length) throw new Error('가사를 찾지 못했습니다');
      cachePut(n, rec);
      return rec;
    });
  }

  /* ───────── 화면 ───────── */
  var U = null;                  // 열려 있는 화면 상태
  var openedOnce = false;

  function ui() {
    if (U) return U;
    U = {
      sheet: $('hymnSheet'), list: $('hymnList'), home: $('hymnHome'), input: $('hymnInput'),
      clear: $('hymnClear'), listView: $('hymnListView'), detailView: $('hymnDetail'),
      back: $('hymnBack'), sub: $('hymnHeadSub'), body: $('hymnBody'), scroll: $('hymnListScroll'),
      lyrics: $('hymnLyrics'), score: $('hymnScore'),
      num: $('hymnNum'), title: $('hymnTitle'), tags: $('hymnTags'),
      prev: $('hymnPrev'), next: $('hymnNext'), tabs: $('hymnTabs'),
      q: '', results: LIST, shown: 0, cur: 0, tab: 'lyrics', token: 0, loading: false
    };
    return U;
  }

  function lockBody() {
    var any = document.querySelector('.overlay.open, .sheet.open');
    document.body.style.overflow = any ? 'hidden' : '';
  }

  function open() {
    var u = ui();
    u.q = '';
    u.input.value = '';
    u.clear.hidden = true;
    showList();
    if (window.CB_UI && CB_UI.openSheet) CB_UI.openSheet('hymnSheet');
    else { u.sheet.classList.add('open'); u.sheet.setAttribute('aria-hidden', 'false'); lockBody(); }
    openedOnce = true;
  }
  function close() {
    var u = ui();
    showList();
    if (window.CB_UI && CB_UI.closeSheet) CB_UI.closeSheet('hymnSheet');
    else { u.sheet.classList.remove('open'); u.sheet.setAttribute('aria-hidden', 'true'); lockBody(); }
    if (u.input) u.input.blur();
  }

  function stopReading() {
    var p = window.CB_PLAYER;
    try {
      if (p && p.state && p.state().visible) {
        p.stop();
        if (window.CB_UI && CB_UI.toast) CB_UI.toast('낭독을 멈추고 찬송가를 엽니다', 1800);
      }
    } catch (e) {}
  }

  function showList() {
    var u = ui();
    u.detailView.hidden = true;
    u.listView.hidden = false;
    u.back.hidden = true;
    u.sub.textContent = '새찬송가 645장';
    renderHome();
    renderList(search(u.input.value), true);
  }

  /* 홈: 최근 본 · 자주 부르는 · 주제 */
  function chip(num) {
    var m = BY_N[num];
    if (!m) return null;
    var b = el('button', 'hy-chip', String(m.n) + ' ' + m.t);
    b.type = 'button';
    b.addEventListener('click', function () { openHymn(m.n); });
    return b;
  }
  function renderHome() {
    var u = ui();
    u.home.innerHTML = '';
    var rec = recent(), freq = freqTop(2);      // 두 번 이상 부른 찬송가가 있을 때만
    if (rec.length) {
      var w = el('div', 'hy-home-row');
      w.appendChild(el('div', 'hy-home-label', '최근 본 찬송가'));
      var box = el('div', 'hy-chips');
      rec.slice(0, 6).forEach(function (n) { var c = chip(n); if (c) box.appendChild(c); });
      w.appendChild(box);
      u.home.appendChild(w);
    }
    if (freq.length) {
      var w2 = el('div', 'hy-home-row');
      w2.appendChild(el('div', 'hy-home-label', '자주 부르는 찬송가'));
      var box2 = el('div', 'hy-chips');
      freq.slice(0, 6).forEach(function (n) { var c = chip(n); if (c) box2.appendChild(c); });
      w2.appendChild(box2);
      u.home.appendChild(w2);
    }
    var themes = ['예배', '성도의 생애', '그리스도인의 삶', '평안과 위로', '구원', '전도와 선교', '감사와 기도', '행사와 절기'];
    var w3 = el('div', 'hy-home-row');
    w3.appendChild(el('div', 'hy-home-label', '주제로 찾기'));
    var box3 = el('div', 'hy-chips');
    themes.forEach(function (t) {
      var b = el('button', 'hy-chip theme', t);
      b.type = 'button';
      b.addEventListener('click', function () {
        u.input.value = t;
        u.clear.hidden = false;
        renderList(search(t), true);
      });
      box3.appendChild(b);
    });
    w3.appendChild(box3);
    u.home.appendChild(w3);
  }

  function row(m) {
    var b = el('button', 'hy-row');
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.dataset.n = String(m.n);
    b.appendChild(el('span', 'hy-row-n', String(m.n)));
    var mid = el('span', 'hy-row-t');
    mid.appendChild(el('span', 'hy-row-title', m.t));
    if (m.tags.length) mid.appendChild(el('span', 'hy-row-tag', m.tags.slice(0, 2).join(' · ')));
    b.appendChild(mid);
    var chev = document.createElement('span');
    chev.className = 'hy-row-go';
    chev.textContent = '›';
    b.appendChild(chev);
    b.addEventListener('click', function () { openHymn(m.n); });
    return b;
  }

  function renderList(items, reset) {
    var u = ui();
    u.results = items;
    if (reset) { u.list.innerHTML = ''; u.shown = 0; }
    if (!items.length) {
      u.list.innerHTML = '';
      u.list.appendChild(el('div', 'hy-empty', '찾는 찬송가가 없습니다. 번호·제목·초성(예: ㄴㅍㅅ)으로 다시 찾아보세요.'));
      return;
    }
    var frag = document.createDocumentFragment();
    var end = Math.min(items.length, u.shown + PAGE);
    for (var i = u.shown; i < end; i++) frag.appendChild(row(items[i]));
    u.list.appendChild(frag);
    u.shown = end;
    if (u.shown < items.length) {
      var more = el('div', 'hy-more', '더 보기 · ' + (items.length - u.shown) + '장');
      more.addEventListener('click', function () { renderList(u.results, false); });
      u.list.appendChild(more);
    }
  }

  /* 절 공통 후렴 찾기 — 절마다 끝에 같은 줄이 붙는 찬송가가 많다(예: 413장 '내 영혼 평안해') */
  function splitRefrain(verses) {
    if (verses.length < 2) return { verses: verses, refrain: null };
    var common = verses[0].lines.slice();
    for (var i = 1; i < verses.length; i++) {
      var a = common, b = verses[i].lines, k = 0;
      while (k < a.length && k < b.length && a[a.length - 1 - k] === b[b.length - 1 - k]) k++;
      common = a.slice(a.length - k);
      if (!common.length) return { verses: verses, refrain: null };
    }
    var chars = common.join('').replace(/\s/g, '').length;
    if (chars < 8) return { verses: verses, refrain: null };       // '아멘' 한 줄은 후렴으로 보지 않는다
    var body = [];
    for (var j = 0; j < verses.length; j++) {
      var lines = verses[j].lines.slice(0, verses[j].lines.length - common.length);
      if (!lines.length) return { verses: verses, refrain: null };
      body.push({ no: verses[j].no, label: verses[j].label, lines: lines });
    }
    return { verses: body, refrain: common };
  }

  function lyricBlock(v) {
    var wrap = el('article', 'hy-verse');
    wrap.appendChild(el('div', 'hy-vno', v.label || v.no + '절'));
    var p = el('p', 'hy-text');
    v.lines.forEach(function (line, i) {
      if (i) p.appendChild(document.createElement('br'));
      p.appendChild(document.createTextNode(line));
    });
    wrap.appendChild(p);
    return wrap;
  }

  function renderLyrics(rec) {
    var u = ui();
    var sp = splitRefrain(rec.lyrics);
    u.lyrics.innerHTML = '';
    sp.verses.forEach(function (v) { u.lyrics.appendChild(lyricBlock(v)); });
    if (sp.refrain) {
      var box = el('div', 'hy-refrain');
      box.appendChild(el('div', 'hy-vno', '후렴'));
      var p = el('p', 'hy-text');
      sp.refrain.forEach(function (line, i) {
        if (i) p.appendChild(document.createElement('br'));
        p.appendChild(document.createTextNode(line));
      });
      box.appendChild(p);
      u.lyrics.appendChild(box);
    }
    if (rec.summary) u.lyrics.appendChild(el('p', 'hy-summary', rec.summary));
    var note = el('p', 'hy-source');
    note.appendChild(document.createTextNode('가사·곡 정보 출처 · 하눈찬송(hymn.hanoon.app)'));
    u.lyrics.appendChild(note);
  }

  function renderScore(rec) {
    var u = ui();
    u.score.innerHTML = '';
    var lead = el('div', 'hy-score-card');
    lead.appendChild(el('div', 'hy-score-h', '악보'));
    lead.appendChild(el('p', 'hy-score-note',
      '하눈찬송은 악보 그림을 다른 앱에서 직접 불러가지 못하게 막아 두었습니다. 아래 버튼을 누르면 이 찬송가의 악보를 원문에서 바로 볼 수 있습니다.'));
    var kinds = [];
    var accomp = rec.accomp.filter(function (l) { return !/midi/i.test(l); });
    if (rec.scores) kinds.push('악보 ' + rec.scores + '종');
    if (accomp.length) kinds.push('반주 ' + accomp.length + '종');
    if (rec.accomp.length > accomp.length) kinds.push('MIDI');
    if (kinds.length) lead.appendChild(el('div', 'hy-kinds', kinds.join(' · ')));
    var a = document.createElement('a');
    a.className = 'hy-open';
    a.href = hymnUrl(rec.n) + '#score-heading';
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = '하눈찬송에서 악보 열기 ↗';
    lead.appendChild(a);
    u.score.appendChild(lead);

    if (rec.meta.length || rec.en) {
      var m = el('div', 'hy-meta-card');
      m.appendChild(el('div', 'hy-score-h', '곡 정보'));
      var dl = el('dl', 'hy-dl');
      if (rec.en) {
        dl.appendChild(el('dt', null, '영어 제목'));
        dl.appendChild(el('dd', null, rec.en));
      }
      rec.meta.forEach(function (kv) {
        dl.appendChild(el('dt', null, kv.k));
        dl.appendChild(el('dd', null, kv.v));
      });
      m.appendChild(dl);
      u.score.appendChild(m);
    }
    if (rec.commentary.length) {
      var c = el('div', 'hy-meta-card');
      c.appendChild(el('div', 'hy-score-h', '찬송가 해설'));
      rec.commentary.forEach(function (p) { c.appendChild(el('p', 'hy-commentary', p)); });
      u.score.appendChild(c);
    }
    var links = el('div', 'hy-links');
    var a2 = document.createElement('a');
    a2.href = hymnUrl(rec.n);
    a2.target = '_blank';
    a2.rel = 'noopener';
    a2.textContent = '원문 페이지 열기';
    links.appendChild(a2);
    if (rec.unified) {
      links.appendChild(el('span', 'hy-link-sep', '·'));
      if (rec.unifiedUrl) {
        var a3 = document.createElement('a');
        a3.href = rec.unifiedUrl;
        a3.target = '_blank';
        a3.rel = 'noopener';
        a3.textContent = rec.unified + ' ↗';
        links.appendChild(a3);
      } else links.appendChild(el('span', null, rec.unified));
    }
    u.score.appendChild(links);
    if (rec.checked) u.score.appendChild(el('p', 'hy-source', '곡 정보 확인일 ' + rec.checked));
  }

  function setTab(tab) {
    var u = ui();
    u.tab = tab;
    Array.prototype.forEach.call(u.tabs.children, function (b) {
      b.classList.toggle('on', b.dataset.tab === tab);
    });
    u.lyrics.hidden = tab !== 'lyrics';
    u.score.hidden = tab !== 'score';
    u.body.scrollTop = 0;
  }

  function paintMeta(rec) {
    var u = ui();
    var m = BY_N[rec.n] || { n: rec.n, t: rec.title, tags: [] };
    u.num.textContent = rec.n;
    u.title.textContent = m.t || rec.title;
    u.tags.innerHTML = '';
    (rec.tags.length ? rec.tags : m.tags).slice(0, 4).forEach(function (t) {
      u.tags.appendChild(el('span', 'hy-tag', '#' + t));
    });
    var pv = BY_N[rec.n - 1], nx = BY_N[rec.n + 1];
    u.prev.hidden = !pv;
    u.next.hidden = !nx;
    if (pv) u.prev.textContent = '‹ ' + pv.n + '장';
    if (nx) u.next.textContent = nx.n + '장 ›';
    u.sub.textContent = rec.n + '장 · ' + (m.t || rec.title);
  }

  function openHymn(n) {
    var u = ui();
    n = Math.min(Math.max(1, +n || 1), LIST.length);
    var meta = BY_N[n];
    if (!meta) return;
    stopReading();
    u.cur = n;
    u.detailView.hidden = false;
    u.listView.hidden = true;
    u.back.hidden = false;
    u.num.textContent = n;
    u.title.textContent = meta.t;
    u.tags.innerHTML = '';
    meta.tags.slice(0, 4).forEach(function (t) { u.tags.appendChild(el('span', 'hy-tag', '#' + t)); });
    u.sub.textContent = n + '장 · ' + meta.t;
    var pv = BY_N[n - 1], nx = BY_N[n + 1];
    u.prev.hidden = !pv; u.next.hidden = !nx;
    if (pv) u.prev.textContent = '‹ ' + pv.n + '장';
    if (nx) u.next.textContent = nx.n + '장 ›';

    u.lyrics.innerHTML = '';
    u.score.innerHTML = '';
    u.lyrics.appendChild(el('div', 'hy-loading', '가사를 불러오는 중…'));
    setTab('lyrics');
    pushRecent(n);
    freqBump(n);

    var my = ++u.token;
    get(n).then(function (rec) {
      if (my !== u.token) return;
      paintMeta(rec);
      renderLyrics(rec);
      renderScore(rec);
      u.loading = false;
    }).catch(function (err) {
      if (my !== u.token) return;
      u.lyrics.innerHTML = '';
      var box = el('div', 'hy-fail');
      box.appendChild(el('p', null, '가사를 불러오지 못했습니다.' + (navigator.onLine === false ? ' (오프라인)' : '')));
      var again = el('button', 'ghost', '다시 불러오기');
      again.type = 'button';
      again.addEventListener('click', function () { openHymn(n); });
      box.appendChild(again);
      var link = document.createElement('a');
      link.href = hymnUrl(n);
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'hy-fail-link';
      link.textContent = '하눈찬송에서 직접 열기 ↗';
      box.appendChild(link);
      u.lyrics.appendChild(box);
      u.score.innerHTML = '';
      renderScore({ n: n, scores: 0, accomp: [], meta: [], commentary: [] });
    });
  }

  /* ───────── 테스트용 훅 ───────── */
  function state() {
    var u = ui();
    return {
      open: u.sheet.classList.contains('open'),
      view: u.detailView.hidden ? 'list' : 'detail',
      cur: u.cur, tab: u.tab,
      results: u.results.length,
      shown: u.shown,
      verses: u.lyrics.querySelectorAll('.hy-verse').length,
      refrain: !!u.lyrics.querySelector('.hy-refrain'),
      title: u.title.textContent
    };
  }

  function bind() {
    var u = ui();
    var btn = $('btnHymn');
    if (btn) btn.addEventListener('click', open);
    $('hymnClose').addEventListener('click', close);
    u.back.addEventListener('click', showList);

    u.input.addEventListener('input', function () {
      u.clear.hidden = !u.input.value;
      renderList(search(u.input.value), true);
      u.scroll.scrollTop = 0;
    });
    u.input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var one = search(u.input.value);
      if (one.length) openHymn(one[0].n);
    });
    u.clear.addEventListener('click', function () {
      u.input.value = '';
      u.clear.hidden = true;
      renderList(search(''), true);
      u.input.focus();
    });

    u.prev.addEventListener('click', function () { if (u.cur > 1) openHymn(u.cur - 1); });
    u.next.addEventListener('click', function () { if (u.cur < LIST.length) openHymn(u.cur + 1); });
    Array.prototype.forEach.call(u.tabs.children, function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.tab); });
    });

    u.scroll.addEventListener('scroll', function () {
      if (u.shown >= u.results.length) return;
      if (u.scroll.scrollTop + u.scroll.clientHeight >= u.scroll.scrollHeight - 240) renderList(u.results, false);
    });

    // 상세 화면에서 Esc → 목록으로 (앱의 시트 닫기보다 먼저)
    document.addEventListener('keydown', function (e) {
      if (!u.sheet.classList.contains('open')) return;
      if (e.key === 'Escape' && !u.detailView.hidden) {
        e.stopPropagation();
        showList();
      }
    }, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  return {
    open: open, close: close, openHymn: openHymn, search: search,
    list: LIST, get: get, state: state, splitRefrain: splitRefrain, url: hymnUrl
  };
})();
