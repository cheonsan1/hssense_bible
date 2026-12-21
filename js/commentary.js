/* 천산 성경 — 원문 주석(칼빈 · 카일·델리치 · 매튜 헨리) 실시간 불러오기 + 한글 번역
 * 주석 본문은 앱에 넣지 않고, 같은 GitHub Pages 도메인의 commentary-extractor 저장소에서
 * 지금 보고 있는 책·장만 받아 IndexedDB('cb-commentary')에 보관한다(저장소 용량 증가 0).
 *   https://cheonsan1.github.io/commentary-extractor/data/manifest.json
 *   https://cheonsan1.github.io/commentary-extractor/data/{calvin|kd|mh}/{책슬러그}.json
 * 책별 JSON 형식: { id, commentary, book, name, chapters:[ { n, label, text, [source], [sections] } ] }
 *   - text 안의 "### 소제목" 줄은 소제목, 빈 줄로 문단이 나뉜다.
 *   - 칼빈의 율법·복음서 조화주석 장은 sections 가 따로 있으나 text 에 같은 내용이 들어 있어 text 만 쓴다.
 *   - 카일·델리치의 n=0 은 그 책의 서론(Introduction).
 *
 * 한글 번역은 앱 안에서 무료 구글 번역 엔드포인트로 문단(청크) 단위 순차 변환한다.
 *   POST https://translate.googleapis.com/translate_a/single  (client=gtx&sl=en&tl=ko&dt=t&q=...)
 *   긴 글은 GET 주소가 막히므로 POST 본문으로 보낸다(짧은 조각은 GET 으로 대신 시도).
 *   번역 결과는 주석·책·장 단위로 IndexedDB('cb-commentary' / 'trans')에 저장해 다음에는 즉시 전환된다.
 */
window.CB_COMMENTARY = (function () {
  'use strict';

  var BASE = 'https://cheonsan1.github.io/commentary-extractor/';
  var DATA = BASE + 'data/';
  var EXTRACTOR = BASE + '?lang=ko';
  var TRANSLATE = 'https://translate.googleapis.com/translate_a/single';
  var GOOGLE_WEB = 'https://translate.google.com/?sl=en&tl=ko&op=translate&text=';
  var DB_NAME = 'cb-commentary', DB_VER = 1;
  var MAX_CHUNK = 4500;      // 한 번에 보내는 최대 글자 수(구글 무료 엔드포인트 한도 약 5,000자)
  var MAX_SEG = 1400;        // POST 가 막혔을 때 GET 으로 나눠 보내는 조각 길이

  /* 66권 매핑: hssense_bible 책 코드(data/books.js 의 c) → commentary-extractor 책 슬러그
   * 66권 전부를 work/hssense-bible-verify/verify_mapping.py 로 전수 검증한다. */
  var SLUG = { GEN:'genesis', EXO:'exodus', LEV:'leviticus', NUM:'numbers', DEU:'deuteronomy', JOS:'joshua', JDG:'judges',
    RUT:'ruth', '1SA':'1samuel', '2SA':'2samuel', '1KI':'1kings', '2KI':'2kings', '1CH':'1chronicles', '2CH':'2chronicles',
    EZR:'ezra', NEH:'nehemiah', EST:'esther', JOB:'job', PSA:'psalms', PRO:'proverbs', ECC:'ecclesiastes', SNG:'song',
    ISA:'isaiah', JER:'jeremiah', LAM:'lamentations', EZK:'ezekiel', DAN:'daniel', HOS:'hosea', JOL:'joel', AMO:'amos',
    OBA:'obadiah', JON:'jonah', MIC:'micah', NAM:'nahum', HAB:'habakkuk', ZEP:'zephaniah', HAG:'haggai', ZEC:'zechariah',
    MAL:'malachi', MAT:'matthew', MRK:'mark', LUK:'luke', JHN:'john', ACT:'acts', ROM:'romans', '1CO':'1corinthians',
    '2CO':'2corinthians', GAL:'galatians', EPH:'ephesians', PHP:'philippians', COL:'colossians', '1TH':'1thessalonians',
    '2TH':'2thessalonians', '1TI':'1timothy', '2TI':'2timothy', TIT:'titus', PHM:'philemon', HEB:'hebrews', JAS:'james',
    '1PE':'1peter', '2PE':'2peter', '1JN':'1john', '2JN':'2john', '3JN':'3john', JUD:'jude', REV:'revelation' };

  var ORDER = ['calvin', 'kd', 'mh'];
  /* manifest 를 못 받았을 때(첫 오프라인 등) 쓰는 최소 정보. books 는 manifest 와 같은 목록이다. */
  var META = {
    calvin: { tab: '칼빈', name: '칼빈 주석', full: "Calvin's Commentaries",
      books: ['genesis','exodus','leviticus','numbers','deuteronomy','joshua','psalms','isaiah','jeremiah','lamentations','ezekiel','daniel','hosea','joel','amos','obadiah','jonah','micah','nahum','habakkuk','zephaniah','haggai','zechariah','malachi',
        'matthew','mark','luke','john','acts','romans','1corinthians','2corinthians','galatians','ephesians','philippians','colossians','1thessalonians','2thessalonians','1timothy','2timothy','titus','philemon','hebrews','james','1peter','2peter','1john','jude'] },
    kd: { tab: '카일·델리치', name: '카일·델리치 구약주석', full: 'Keil & Delitzsch Commentary on the Old Testament',
      books: ['genesis','exodus','leviticus','numbers','deuteronomy','joshua','judges','ruth','1samuel','2samuel','1kings','2kings','1chronicles','2chronicles','ezra','nehemiah','esther','job','psalms','proverbs','ecclesiastes','song','isaiah','jeremiah',
        'lamentations','ezekiel','daniel','hosea','joel','amos','obadiah','jonah','micah','nahum','habakkuk','zephaniah','haggai','zechariah','malachi'] },
    mh: { tab: '매튜 헨리', name: '매튜 헨리 주석', full: "Matthew Henry's Commentary on the Whole Bible",
      books: ['genesis','exodus','leviticus','numbers','deuteronomy','joshua','judges','ruth','1samuel','2samuel','1kings','2kings','1chronicles','2chronicles','ezra','nehemiah','esther','job','psalms','proverbs','ecclesiastes','song','isaiah','jeremiah',
        'lamentations','ezekiel','daniel','hosea','joel','amos','obadiah','jonah','micah','nahum','habakkuk','zephaniah','haggai','zechariah','malachi','matthew','mark','luke','john','acts','romans','1corinthians','2corinthians','galatians',
        'ephesians','philippians','colossians','1thessalonians','2thessalonians','1timothy','2timothy','titus','philemon','hebrews','james','1peter','2peter','1john','2john','3john','jude','revelation'] }
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function toast(msg, ms) {
    if (window.CB_UI && window.CB_UI.toast) window.CB_UI.toast(msg, ms);
  }
  function isAbort(err) { return !!(err && (err.name === 'AbortError' || err.aborted)); }
  function abortError() { var e = new Error('aborted'); e.name = 'AbortError'; return e; }

  /* ───────────────── 상태 ───────────────── */
  var S = {
    open: false, c: 'calvin', lang: 'en', intro: false,
    cur: { code: null, chap: 1 },
    loadToken: 0, transRun: 0, ctrl: null,
    status: 'idle',          // idle | loading | ready | missing-book | missing-chapter | error | empty
    transState: 'idle',      // idle | loading | done | error
    transError: null
  };
  // 지금 화면에 올라온 장의 자료
  var C = {
    key: null, c: null, slug: null, book: null, chapRec: null, chapNum: 0,
    blocks: null, srcLen: 0, chunks: null, chunkOut: null, blockOut: {}, blockDone: {}, els: [],
    transFinal: null
  };
  var transCache = {};       // key → { srcLen, blocks, complete:true } (메모리)
  var bookMem = {};          // 'c|slug' → 책 JSON
  var manifestMem = null, manifestPromise = null;

  /* ───────────────── IndexedDB('cb-commentary') ───────────────── */
  var dbPromise = null;
  function db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      var rq;
      try { rq = indexedDB.open(DB_NAME, DB_VER); } catch (e) { resolve(null); return; }
      rq.onupgradeneeded = function () {
        var d = rq.result;
        if (!d.objectStoreNames.contains('books')) d.createObjectStore('books');
        if (!d.objectStoreNames.contains('trans')) d.createObjectStore('trans');
      };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { resolve(null); };
      rq.onblocked = function () { resolve(null); };
    });
    return dbPromise;
  }
  function idbGet(store, key) {
    return db().then(function (d) {
      if (!d) return null;
      return new Promise(function (resolve) {
        try {
          var rq = d.transaction(store, 'readonly').objectStore(store).get(key);
          rq.onsuccess = function () { resolve(rq.result == null ? null : rq.result); };
          rq.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    }).catch(function () { return null; });
  }
  function idbPut(store, key, val) {
    return db().then(function (d) {
      if (!d) return false;
      return new Promise(function (resolve) {
        try {
          var t = d.transaction(store, 'readwrite');
          t.objectStore(store).put(val, key);
          t.oncomplete = function () { resolve(true); };
          t.onerror = function () { resolve(false); };
          t.onabort = function () { resolve(false); };
        } catch (e) { resolve(false); }
      });
    }).catch(function () { return false; });
  }

  /* ───────────────── 책·주석 정보 ───────────────── */
  function bookByCode(code) {
    var list = window.CB_BOOKS || [];
    for (var i = 0; i < list.length; i++) if (list[i].c === code) return list[i];
    return null;
  }
  function slugOf(code) { return SLUG[code] || null; }
  function metaOf(c, man) {
    var base = META[c] || { tab: c, name: c, full: '', books: [] };
    if (man && Array.isArray(man.commentaries)) {
      for (var i = 0; i < man.commentaries.length; i++) {
        var m = man.commentaries[i];
        if (m && m.id === c) return { tab: base.tab, name: m.name || base.name, full: m.full || base.full, books: base.books, raw: m };
      }
    }
    return base;
  }
  function manifestBook(man, c, slug) {
    if (!man || !Array.isArray(man.commentaries)) return null;
    for (var i = 0; i < man.commentaries.length; i++) {
      var m = man.commentaries[i];
      if (!m || m.id !== c) continue;
      var bs = m.books || [];
      for (var j = 0; j < bs.length; j++) if (bs[j] && bs[j].id === slug) return bs[j];
    }
    return null;
  }
  function bookHas(c, slug, man) {
    if (!slug) return false;
    if (man) return !!manifestBook(man, c, slug);
    return (META[c] && META[c].books.indexOf(slug) >= 0);
  }
  function chapHas(c, slug, n, man) {
    if (!bookHas(c, slug, man)) return false;
    var mb = man ? manifestBook(man, c, slug) : null;
    if (mb && Array.isArray(mb.nums)) return mb.nums.indexOf(n) >= 0;
    if (n === 0) return c === 'kd';
    return true;
  }
  function chapRangeText(c, slug, man) {
    var mb = man ? manifestBook(man, c, slug) : null;
    if (!mb || !Array.isArray(mb.nums)) return '';
    var nums = mb.nums.filter(function (n) { return n > 0; }).sort(function (a, b) { return a - b; });
    if (!nums.length) return '';
    var contiguous = true;
    for (var i = 1; i < nums.length; i++) if (nums[i] !== nums[i - 1] + 1) { contiguous = false; break; }
    if (contiguous) return nums[0] + '~' + nums[nums.length - 1] + '장';
    return nums.slice(0, 12).join(', ') + (nums.length > 12 ? ' …' : '') + '장';
  }

  function getManifest() {
    if (manifestMem) return Promise.resolve(manifestMem);
    if (manifestPromise) return manifestPromise;
    manifestPromise = idbGet('books', 'manifest').then(function (rec) {
      if (rec && rec.data && Array.isArray(rec.data.order) && rec.data.order.length === 66) {
        manifestMem = rec.data; return manifestMem;
      }
      return fetchJson(DATA + 'manifest.json').then(function (data) {
        if (!data || !Array.isArray(data.order) || !Array.isArray(data.commentaries)) { var e = new Error('manifest 형식 오류'); e.bad = true; throw e; }
        manifestMem = data;
        idbPut('books', 'manifest', { data: data, ts: Date.now() });
        return data;
      });
    }).catch(function () { manifestPromise = null; return null; });
    return manifestPromise;
  }
  function fetchJson(url, signal) {
    return fetch(url, { cache: 'no-store', signal: signal }).then(function (res) {
      if (!res.ok) { var e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
      return res.json();
    }, function (err) {
      if (isAbort(err)) throw err;
      var e = new Error('network'); e.network = true;
      e.offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
      throw e;
    });
  }
  function getBook(c, slug) {
    var key = c + '|' + slug;
    if (bookMem[key]) return Promise.resolve(bookMem[key]);
    return idbGet('books', key).then(function (rec) {
      if (rec && rec.data && Array.isArray(rec.data.chapters)) { bookMem[key] = rec.data; return rec.data; }
      return fetchJson(DATA + c + '/' + slug + '.json').then(function (data) {
        if (!data || !Array.isArray(data.chapters)) { var e = new Error('주석 파일 형식 오류'); e.bad = true; throw e; }
        bookMem[key] = data;
        idbPut('books', key, { data: data, ts: Date.now() });
        return data;
      });
    });
  }

  /* ───────────────── 원문 텍스트 → 문단 블록 ─────────────────
   * 빈 줄로 문단을 나누고, "### " 로 시작하는 줄은 소제목(h)으로 둔다. */
  function parseBlocks(text) {
    var out = [], buf = [];
    function flush() {
      if (buf.length) {
        var t = buf.join('\n').trim();
        if (t) out.push({ t: 'p', text: t });
        buf = [];
      }
    }
    var lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (ln.slice(0, 4) === '### ') { flush(); var h = ln.slice(4).trim(); if (h) out.push({ t: 'h', text: h }); }
      else if (!ln.trim()) flush();
      else buf.push(ln);
    }
    flush();
    return out;
  }

  function splitBlank(s) {
    return String(s || '').split(/\n\s*\n/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  // 한 문단이 너무 길면 문장(또는 단어) 경계에서 MAX_SEG 안팎으로 나눈다
  function splitLong(text, maxLen) {
    var out = [], rest = text;
    while (rest.length > maxLen) {
      var cut = rest.slice(0, maxLen);
      var at = cut.lastIndexOf('. ');
      if (at < maxLen * 0.5) at = cut.lastIndexOf('; ');
      if (at < maxLen * 0.5) at = cut.lastIndexOf(' ');
      if (at < maxLen * 0.3) at = maxLen - 1;
      out.push(rest.slice(0, at + 1).trim());
      rest = rest.slice(at + 1).trim();
    }
    if (rest.trim()) out.push(rest.trim());
    return out;
  }

  /* 번역 청크: 문단 몇 개를 4,500자 안에서 묶는다. 너무 긴 문단은 조각내어 각각 한 청크로 둔다. */
  function buildChunks(blocks) {
    var chunks = [], cur = null;
    function flush() { if (cur && cur.units.length) { cur.text = cur.units.map(function (u) { return u.text; }).join('\n\n'); chunks.push(cur); } cur = null; }
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var t = b.text || '';
      if (!t) continue;
      if (t.length > MAX_CHUNK) {
        flush();
        var segs = splitLong(t, MAX_CHUNK - 120);
        for (var k = 0; k < segs.length; k++) {
          var seg = { units: [{ block: i, text: segs[k] }], text: segs[k] };
          chunks.push(seg);
        }
        continue;
      }
      if (!cur || cur.len + t.length + 2 > MAX_CHUNK) { flush(); cur = { units: [], len: 0, text: '' }; }
      cur.units.push({ block: i, text: t });
      cur.len += t.length + 2;
    }
    flush();
    return chunks;
  }

  /* ───────────────── 화면 그리기 ───────────────── */
  function setStatus(text) { var s = $('commStatusText'); if (s) s.textContent = text; }
  function showProgress(done, total) {
    var box = $('commStatus');
    if (!box) return;
    if (done == null) { box.hidden = true; return; }
    box.hidden = false;
    setStatus('한글 번역 중… ' + done + '/' + total);
    var bar = $('commBar');
    if (bar) bar.style.width = (total ? Math.round(done / total * 100) : 0) + '%';
  }
  function hideProgress() { var box = $('commStatus'); if (box) box.hidden = true; }
  function showNote(text) {
    var n = $('commNote');
    if (!n) return;
    if (!text) { n.hidden = true; n.textContent = ''; return; }
    n.textContent = text; n.hidden = false;
  }
  function clearAlert() { var a = $('commAlert'); if (a) { a.innerHTML = ''; a.hidden = true; } }

  function renderBlocks(blocks, lang, pending) {
    var body = $('commBody');
    if (!body) return;
    body.innerHTML = '';
    body.setAttribute('lang', pending ? 'en' : (lang === 'ko' ? 'ko' : 'en'));
    body.setAttribute('aria-busy', pending ? 'true' : 'false');
    C.els = [];
    var frag = document.createDocumentFragment();
    blocks.forEach(function (b, i) {
      var node = document.createElement(b.t === 'h' ? 'h3' : 'p');
      node.className = (b.t === 'h' ? 'comm-h' : 'comm-p') + (pending ? ' pending' : '');
      node.dataset.i = String(i);
      node.textContent = b.text;
      C.els[i] = node;
      frag.appendChild(node);
    });
    body.appendChild(frag);
    body.scrollTop = 0;
  }
  function renderSource() {
    if (!C.blocks) return;
    renderBlocks(C.blocks, 'en', false);
  }
  function showLoading() {
    var body = $('commBody');
    if (!body) return;
    body.setAttribute('lang', 'ko');
    body.removeAttribute('aria-busy');
    body.innerHTML = '<div class="comm-loading"><span class="spinner"></span><span>주석을 불러오는 중…</span></div>';
  }
  function showMessage(html) {
    var body = $('commBody');
    if (!body) return;
    body.removeAttribute('aria-busy');
    body.innerHTML = html;
    body.scrollTop = 0;
  }

  /* ───────────────── 장 불러오기 ───────────────── */
  function updateTabs() {
    var tabs = document.querySelectorAll('#commTabs button');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].dataset.c === S.c;
      tabs[i].classList.toggle('on', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }
  function updateLangSeg() {
    var bs = document.querySelectorAll('#commLang button');
    for (var i = 0; i < bs.length; i++) {
      var on = bs[i].dataset.lang === S.lang;
      bs[i].classList.toggle('on', on);
      bs[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  function updateChip() {
    var b = $('btnCommentary');
    if (!b) return;
    b.classList.toggle('on', S.open);
    b.setAttribute('aria-expanded', S.open ? 'true' : 'false');
  }
  function setHeader(meta) {
    var b = bookByCode(S.cur.code);
    var ref = b ? (S.intro ? b.k + ' 서론' : b.k + ' ' + S.cur.chap + '장') : '';
    var r = $('commRef'); if (r) r.textContent = ref;
    var s = $('commSub'); if (s) s.textContent = meta ? (meta.name + (meta.full ? ' · ' + meta.full : '')) : '';
    var ib = $('commIntro');
    if (ib) ib.textContent = S.intro ? '본문' : '서론';
  }

  function load() {
    var my = ++S.loadToken;
    abortTrans();
    clearAlert(); hideProgress(); showNote('');
    var code = S.cur.code, chap = S.cur.chap, c = S.c;
    var book = bookByCode(code);
    var slug = slugOf(code);
    if (!book || !slug) { S.status = 'error'; showMessage('<div class="comm-empty"><b>성경 책을 찾지 못했습니다.</b></div>'); return; }
    var meta = metaOf(c, null);
    setHeader(meta);
    var ib = $('commIntro'); if (ib) ib.hidden = true;
    S.status = 'loading';
    showLoading();

    getManifest().then(function (man) {
      if (my !== S.loadToken) return;
      meta = metaOf(c, man);
      setHeader(meta);
      var canIntro = (c === 'kd') && bookHas(c, slug, man) && chapHas(c, slug, 0, man);
      if (ib) { ib.hidden = !canIntro; ib.textContent = S.intro ? '본문' : '서론'; }

      if (!bookHas(c, slug, man)) { showNotAvailable('book', c, book, slug, chap, man); return; }
      var chapNum = S.intro ? 0 : chap;
      if (!chapHas(c, slug, chapNum, man)) { showNotAvailable('chapter', c, book, slug, chapNum, man); return; }

      getBook(c, slug).then(function (data) {
        if (my !== S.loadToken) return;
        var rec = null;
        for (var i = 0; i < data.chapters.length; i++) if (data.chapters[i].n === chapNum) { rec = data.chapters[i]; break; }
        if (!rec) { showNotAvailable('chapter', c, book, slug, chapNum, man); return; }
        var blocks = parseBlocks(rec.text);
        if (!blocks.length) {
          S.status = 'empty';
          showMessage('<div class="comm-empty"><b>' + esc(book.k + ' ' + chapNum + '장') + '의 주석이 비어 있습니다.</b><p>다른 주석이나 다른 장을 선택해 주세요.</p></div>');
          return;
        }
        C.key = c + '|' + slug + '|' + chapNum;
        C.c = c; C.slug = slug; C.book = data; C.chapRec = rec; C.chapNum = chapNum;
        C.blocks = blocks; C.srcLen = rec.text.length;
        C.chunks = null; C.chunkOut = null; C.blockOut = {}; C.blockDone = {}; C.transFinal = null;
        S.status = 'ready';
        if (S.lang === 'ko') showKorean(); else renderSource();
      }).catch(function (err) {
        if (my !== S.loadToken) return;
        if (err && err.status === 404) { showNotAvailable('book', c, book, slug, chap, man); return; }
        if (err && err.bad) { S.status = 'error'; showMessage('<div class="comm-empty"><b>주석 파일을 읽지 못했습니다.</b><p>' + esc(err.message) + '</p></div>'); return; }
        showLoadError(err);
      });
    });
  }

  function showNotAvailable(kind, c, book, slug, chapNum, man) {
    S.status = kind === 'book' ? 'missing-book' : 'missing-chapter';
    var meta = metaOf(c, man);
    var tab = meta.tab;
    var alts = ORDER.filter(function (x) {
      if (x === c || !bookHas(x, slug, man)) return false;
      if (kind === 'chapter') return chapHas(x, slug, chapNum, man);
      return true;
    });
    var altBtns = alts.map(function (x) {
      return '<button class="ghost" type="button" data-alt="' + x + '">' + esc(META[x].tab) + ' 보기</button>';
    }).join('');
    var names = alts.map(function (x) { return META[x].tab; });
    var html = '';
    if (kind === 'book') {
      var tail = names.length ? names.join(' 또는 ') + '를 선택해 주세요.' : '다른 장을 선택해 주세요.';
      html = '<div class="comm-empty" role="status">' +
        '<b>' + esc(tab) + ' 주석에는 이 책(' + esc(book.k) + ')이 수록되어 있지 않습니다.</b>' +
        '<p>' + esc(tail) + '</p>' +
        (altBtns ? '<div class="comm-alt">' + altBtns + '</div>' : '') +
        '<p class="muted small">' + esc(tab) + ' 주석에는 ' + (META[c].books.length) + '권이 들어 있습니다.</p>' +
        '</div>';
    } else {
      var range = chapRangeText(c, slug, man);
      html = '<div class="comm-empty" role="status">' +
        '<b>' + esc(tab) + ' 주석에는 ' + esc(book.k + ' ' + chapNum + '장') + '이 수록되어 있지 않습니다.</b>' +
        (range ? '<p>' + esc(tab) + ' 주석의 ' + esc(book.k) + ' 수록 범위는 ' + esc(range) + '입니다.</p>' : '') +
        (names.length ? '<p>' + esc(names.join(' 또는 ')) + '를 선택해 주세요.</p>' : '') +
        (altBtns ? '<div class="comm-alt">' + altBtns + '</div>' : '') +
        '</div>';
    }
    showMessage(html);
  }

  function showLoadError(err) {
    S.status = 'error';
    var offline = err && err.offline;
    var msg = offline
      ? '오프라인 상태입니다. 이미 열어 본 주석만 표시할 수 있습니다.'
      : '주석을 불러오지 못했습니다. 네트워크에 연결되어 있는지 확인해 주세요.';
    var html = '<div class="comm-empty" role="alert">' +
      '<b>' + esc(msg) + '</b>' +
      (offline ? '<p>인터넷에 연결되면 「다시 시도」를 눌러 주세요.</p>'
               : '<p class="muted small">' + esc((err && err.status ? 'HTTP ' + err.status : '') || (err && err.message) || '') + '</p>') +
      '<div class="comm-alt"><button class="ghost" type="button" data-act="reload">다시 시도</button></div>' +
      '<p class="muted small">주석 원문은 <a href="' + EXTRACTOR + '" target="_blank" rel="noopener">commentary-extractor</a>에서 직접 열 수도 있습니다.</p>' +
      '</div>';
    showMessage(html);
  }

  /* ───────────────── 한글 번역 ───────────────── */
  function netErr() {
    var e = new Error('network'); e.network = true;
    e.offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
    return e;
  }
  function parseTranslate(j) {
    if (!j || !Array.isArray(j[0])) { var e = new Error('번역 응답을 읽지 못했습니다'); e.bad = true; throw e; }
    var out = '';
    for (var i = 0; i < j[0].length; i++) {
      var seg = j[0][i];
      if (seg && typeof seg[0] === 'string') out += seg[0];
    }
    return out;
  }
  function postTranslate(text, signal) {
    return fetch(TRANSLATE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: 'client=gtx&sl=en&tl=ko&dt=t&q=' + encodeURIComponent(text),
      cache: 'no-store', signal: signal
    }).then(function (res) {
      if (!res.ok) { var e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
      return res.json();
    }).then(parseTranslate).catch(function (err) {
      if (isAbort(err)) throw err;
      if (err && err.name === 'TypeError') throw netErr();
      throw err;
    });
  }
  function getTranslateOnce(text, signal) {
    var url = TRANSLATE + '?client=gtx&sl=en&tl=ko&dt=t&q=' + encodeURIComponent(text);
    return fetch(url, { cache: 'no-store', signal: signal }).then(function (res) {
      if (!res.ok) { var e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
      return res.json();
    }).then(parseTranslate).catch(function (err) {
      if (isAbort(err)) throw err;
      if (err && err.name === 'TypeError') throw netErr();
      throw err;
    });
  }
  // POST 가 막힌 환경(일부 프록시·CORS)에서만: 짧은 조각으로 나눠 GET 으로 보낸다
  function getTranslateLong(text, signal) {
    var nl = (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (nl) return Promise.reject(netErr());
    var paras = splitBlank(text), groups = [], cur = '';
    paras.forEach(function (p) {
      if (cur && cur.length + p.length + 2 > MAX_SEG) { groups.push(cur); cur = ''; }
      cur = cur ? cur + '\n\n' + p : p;
    });
    if (cur) groups.push(cur);
    var out = [], i = 0;
    function step() {
      if (i >= groups.length) return Promise.resolve(out.join('\n\n'));
      if (signal && signal.aborted) return Promise.reject(abortError());
      return getTranslateOnce(groups[i++], signal).then(function (t) { out.push(String(t).trim()); return step(); });
    }
    return step();
  }
  function translateText(text, signal) {
    var attempt = 0;
    function run() {
      if (signal && signal.aborted) return Promise.reject(abortError());
      return postTranslate(text, signal).catch(function (err) {
        if (isAbort(err)) throw err;
        if (err && err.network) return getTranslateLong(text, signal);
        throw err;
      }).catch(function (err) {
        if (isAbort(err)) throw err;
        var retriable = (err && err.status === 429) || (err && err.status >= 500) || (err && err.network);
        if (!retriable || attempt >= 2) throw err;
        attempt++;
        var wait = (err && err.status === 429) ? 2500 * attempt : 1000 * attempt;
        return sleep(wait).then(function () {
          if (signal && signal.aborted) throw abortError();
          return run();
        });
      });
    }
    return run();
  }
  function errorMessage(err) {
    if (err && err.offline) return '오프라인 상태입니다. 한글 번역은 인터넷에 연결돼 있을 때만 만들 수 있습니다.';
    if (err && err.status === 429) return '구글 번역이 잠시 요청을 제한했습니다(429 Too Many Requests). 잠시 뒤 「다시 시도」를 눌러 주세요.';
    if (err && err.status >= 500) return '구글 번역 서버가 잠시 응답하지 않습니다(HTTP ' + err.status + '). 잠시 뒤 「다시 시도」를 눌러 주세요.';
    if (err && err.network) return '구글 번역에 연결하지 못했습니다. 네트워크를 확인해 주세요.';
    if (err && err.status) return '구글 번역 요청이 거절되었습니다(HTTP ' + err.status + ').';
    return '알 수 없는 이유로 번역하지 못했습니다' + (err && err.message ? ' (' + err.message + ')' : '') + '.';
  }
  function showTransError() {
    var box = $('commAlert');
    if (!box) return;
    var msg = S.transError ? S.transError.message : '';
    box.hidden = false;
    box.innerHTML = '<div class="comm-fail" role="alert">' +
      '<b>한글 번역을 불러오지 못했습니다</b>' +
      '<div class="why">' + esc(msg) + '</div>' +
      '<p class="comm-fail-help">이미 옮긴 부분은 그대로 두었습니다. 원문으로 계속 읽거나, 「구글 번역으로 열기」·「복사」로 옮겨 볼 수 있습니다.</p>' +
      '<div class="comm-fail-actions">' +
      '<button class="ghost" type="button" data-act="retry">다시 시도</button>' +
      '<button class="ghost" type="button" data-act="en">원문 보기</button>' +
      '</div></div>';
  }
  function abortTrans() {
    S.transRun++;
    if (S.ctrl) { try { S.ctrl.abort(); } catch (e) {} S.ctrl = null; }
    if (S.transState === 'loading') S.transState = 'idle';
    hideProgress();
  }
  function savePartial(key) {
    if (!C.chunkOut) return;
    idbPut('trans', key, { srcLen: C.srcLen, chunks: C.chunkOut.slice(), complete: false, ts: Date.now() });
  }

  /* 번역된 청크 하나를 현재 화면(문단 블록)에 반영 */
  function applyChunkResult(i, raw) {
    var ch = C.chunks && C.chunks[i];
    if (!ch) return;
    var out = String(raw == null ? '' : raw).trim();
    var pieces = null;
    if (ch.units.length === 1) pieces = [out];
    else {
      pieces = splitBlank(out);
      if (pieces.length !== ch.units.length) {
        var alt = out.split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
        if (alt.length === ch.units.length) pieces = alt;
      }
    }
    // 문단 수가 어긋나면 내용을 잃지 않도록 첫 문단에 합쳐 넣는다
    if (!pieces) pieces = ch.units.map(function (u, k) { return k === 0 ? out : ''; });
    var touched = {};
    for (var k = 0; k < ch.units.length; k++) {
      var b = ch.units[k].block;
      var piece = pieces[k];
      if (piece) C.blockOut[b] = C.blockOut[b] ? (C.blockOut[b] + ' ' + piece) : piece;
      touched[b] = true;
    }
    Object.keys(touched).forEach(function (b) {
      C.blockDone[b] = true;
      var elx = C.els[+b];
      if (!elx) return;
      elx.textContent = C.blockOut[b] || '';
      elx.hidden = !C.blockOut[b];
      elx.classList.remove('pending');
    });
  }

  function finishTranslation(run, key) {
    if (run !== S.transRun || S.lang !== 'ko' || C.key !== key) return;
    var blocks = [];
    for (var i = 0; i < C.blocks.length; i++) {
      var t = (C.blockOut[i] || '').trim();
      if (t) blocks.push({ t: C.blocks[i].t, text: t });
    }
    C.transFinal = blocks;
    S.transState = 'done';
    hideProgress();
    var body = $('commBody');
    if (body) { body.setAttribute('lang', 'ko'); body.setAttribute('aria-busy', 'false'); }
    showNote('구글 번역으로 옮긴 한글입니다 · 이 기기에 저장되어 다음에는 바로 열립니다');
    var rec = { srcLen: C.srcLen, chunks: C.chunkOut.slice(), blocks: blocks, complete: true, ts: Date.now() };
    transCache[key] = rec;
    idbPut('trans', key, rec);
  }
  function failTranslation(run, key, err) {
    if (run !== S.transRun || S.lang !== 'ko' || C.key !== key) return;
    S.transState = 'error';
    hideProgress();
    S.transError = { key: key, message: errorMessage(err) };
    showTransError();
  }

  function showKorean() {
    if (!C.blocks) return;
    abortTrans();
    clearAlert(); hideProgress(); showNote('');
    var key = C.key, srcLen = C.srcLen;
    S.transError = null;
    var mem = transCache[key];
    if (mem && mem.complete && mem.srcLen === srcLen) {
      C.transFinal = mem.blocks;
      S.transState = 'done';
      renderBlocks(mem.blocks, 'ko', false);
      showNote('구글 번역으로 옮긴 한글입니다 · 이 기기에 저장되어 다음에는 바로 열립니다');
      return;
    }
    C.transFinal = null;
    C.blockOut = {}; C.blockDone = {};
    C.chunks = buildChunks(C.blocks);
    C.chunkOut = new Array(C.chunks.length);
    renderBlocks(C.blocks, 'en', true);     // 옮기는 동안에는 원문을 흐리게 두고 문단부터 채운다
    showProgress(0, C.chunks.length);
    var run = ++S.transRun;
    S.transState = 'loading';
    S.ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var signal = S.ctrl ? S.ctrl.signal : undefined;

    idbGet('trans', key).then(function (rec) {
      if (run !== S.transRun || S.lang !== 'ko' || C.key !== key) return true;
      if (!rec || rec.srcLen !== srcLen) return false;
      if (rec.complete && rec.blocks) {
        transCache[key] = rec; C.transFinal = rec.blocks; S.transState = 'done';
        renderBlocks(rec.blocks, 'ko', false);
        showNote('구글 번역으로 옮긴 한글입니다 · 이 기기에 저장되어 다음에는 바로 열립니다');
        return true;
      }
      if (Array.isArray(rec.chunks) && rec.chunks.length === C.chunks.length) {
        for (var i = 0; i < rec.chunks.length; i++) {
          if (rec.chunks[i]) { C.chunkOut[i] = rec.chunks[i]; applyChunkResult(i, rec.chunks[i]); }
        }
      }
      return false;
    }).catch(function () { return false; }).then(function (done) {
      if (done || run !== S.transRun || S.lang !== 'ko' || C.key !== key) return;
      continueTranslation(run, signal, key);
    });
  }

  function continueTranslation(run, signal, key) {
    var total = C.chunks.length;
    var step = function () {
      if (run !== S.transRun || S.lang !== 'ko' || C.key !== key) return;
      var idx = -1, done = 0;
      for (var k = 0; k < total; k++) { if (C.chunkOut[k]) done++; else if (idx < 0) idx = k; }
      if (idx < 0) { finishTranslation(run, key); return; }
      showProgress(done, total);
      translateText(C.chunks[idx].text, signal).then(function (text) {
        if (run !== S.transRun || S.lang !== 'ko' || C.key !== key) return;
        C.chunkOut[idx] = text;
        applyChunkResult(idx, text);
        savePartial(key);
        step();
      }).catch(function (err) {
        if (isAbort(err) || run !== S.transRun || S.lang !== 'ko' || C.key !== key) return;
        failTranslation(run, key, err);
      });
    };
    step();
  }

  /* ───────────────── 표시 중인 글 모으기·복사·구글 번역 ───────────────── */
  function displayedBlocks(ko) {
    if (!C.blocks) return [];
    if (!ko) return C.blocks;
    if (C.transFinal && C.transFinal.length) return C.transFinal;
    var out = [];
    C.blocks.forEach(function (b, i) {
      if (C.blockDone[i]) { if (C.blockOut[i]) out.push({ t: b.t, text: C.blockOut[i] }); }
      else out.push(b);
    });
    return out;
  }
  function blocksToText(blocks, markHead) {
    return blocks.map(function (b) { return (b.t === 'h' && markHead ? '## ' : '') + b.text; }).join('\n\n');
  }
  function buildCopyText(ko) {
    var b = bookByCode(S.cur.code);
    var ref = b ? (S.intro ? b.k + ' 서론' : b.k + ' ' + S.cur.chap + '장') : '';
    var meta = metaOf(S.c, manifestMem);
    var translated = ko && (C.transFinal || Object.keys(C.blockDone).length > 0);
    var head = ref + ' · ' + meta.name + (translated ? ' (한글 번역 · 구글 번역)' : ' (영문 원문)');
    if (C.chapRec && C.chapRec.label) head += ' — ' + C.chapRec.label;
    var foot = '— 천산 성경 · https://cheonsan1.github.io/hssense_bible/ · 원문: ' + BASE;
    return head + '\n\n' + blocksToText(displayedBlocks(ko), false) + '\n\n' + foot;
  }
  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
      }
    } catch (e) {}
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }
  function takeHead(text, max) {
    if (text.length <= max) return text;
    var cut = text.slice(0, max);
    var m = cut.match(/[\s\S]*[.!?。？！]\s/);
    if (m && m[0].length > max * 0.6) return m[0].trim();
    var sp = cut.lastIndexOf(' ');
    return (sp > max * 0.5 ? cut.slice(0, sp) : cut).trim();
  }
  function openGoogleTranslate() {
    if (!C.blocks) { toast('표시할 주석이 없습니다'); return; }
    var eng = blocksToText(C.blocks, false);
    var head = takeHead(eng, 1500);
    var url = GOOGLE_WEB + encodeURIComponent(head);
    try {
      var w = window.open(url, '_blank');
      if (w) { try { w.opener = null; } catch (e) {} }
    } catch (e) {}
    copyText(buildCopyText(false)).then(function (ok) {
      if (ok) toast('앞부분을 구글 번역 페이지로 열었습니다. 전체 원문은 클립보드에 복사해 두었습니다', 3400);
      else toast('앞부분을 구글 번역 페이지로 열었습니다. 전체 내용은 「복사」 버튼으로 옮겨 주세요', 3400);
    });
  }
  function copyDisplayed() {
    if (!C.blocks) { toast('복사할 주석이 없습니다'); return; }
    var ko = S.lang === 'ko';
    var payload = buildCopyText(ko);
    copyText(payload).then(function (ok) {
      var what = ko ? '한글 번역' : '원문 주석';
      toast(ok ? what + '을 복사했습니다' : '복사하지 못했습니다. 길게 눌러 직접 선택해 주세요', 2200);
    });
  }

  /* ───────────────── 열기·닫기·전환 ───────────────── */
  function open() {
    if (S.open) return;
    S.open = true;
    var p = $('commPanel'), sc = $('commScrim');
    if (p) { p.classList.add('open'); p.setAttribute('aria-hidden', 'false'); }
    if (sc) sc.classList.add('show');
    document.body.classList.add('comm-open');
    updateChip();
    load();
  }
  function close() {
    if (!S.open) return;
    S.open = false;
    abortTrans();
    var p = $('commPanel'), sc = $('commScrim');
    if (p) { p.classList.remove('open'); p.setAttribute('aria-hidden', 'true'); }
    if (sc) sc.classList.remove('show');
    document.body.classList.remove('comm-open');
    updateChip();
  }
  function onNavigate(code, chap) {
    S.cur = { code: code, chap: chap };
    S.intro = false;
    updateChip();
    if (S.open) load();
  }
  function setCommentary(c) {
    if (ORDER.indexOf(c) < 0 || S.c === c) return;
    S.c = c; S.intro = false;
    updateTabs();
    if (S.open) load();
  }
  function toggleIntro() {
    if (S.c !== 'kd') return;
    S.intro = !S.intro;
    if (S.open) load();
  }
  function setLang(lang) {
    if (lang !== 'en' && lang !== 'ko') return;
    if (S.lang === lang) return;
    S.lang = lang;
    updateLangSeg();
    clearAlert();
    if (S.lang === 'en') { abortTrans(); showNote(''); if (C.blocks) renderSource(); return; }
    showKorean();
  }

  /* ───────────────── 이벤트 ───────────────── */
  function bind() {
    var p = $('commPanel');
    if (!p) return;
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('#btnCommentary')) { if (S.open) close(); else open(); return; }
      if (!t.closest('#commPanel')) return;
      if (t.closest('#commClose')) { close(); return; }
      var tab = t.closest('#commTabs button');
      if (tab) { setCommentary(tab.dataset.c); return; }
      var lb = t.closest('#commLang button');
      if (lb) { setLang(lb.dataset.lang); return; }
      if (t.closest('#commIntro')) { toggleIntro(); return; }
      if (t.closest('#commGoogle')) { openGoogleTranslate(); return; }
      if (t.closest('#commCopy')) { copyDisplayed(); return; }
      var act = t.closest('[data-act]');
      if (act) {
        var a = act.dataset.act;
        if (a === 'retry') { clearAlert(); showKorean(); }
        else if (a === 'en') setLang('en');
        else if (a === 'reload') load();
        return;
      }
      var alt = t.closest('[data-alt]');
      if (alt) { setCommentary(alt.dataset.alt); return; }
    });
    var sc = $('commScrim');
    if (sc) sc.addEventListener('click', close);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !S.open) return;
      if (document.querySelector('.sheet.open, .overlay.open')) return;   // 먼저 열린 시트가 닫힌 뒤에
      close();
    });
  }

  function state() {
    var body = $('commBody');
    var txt = body ? (body.textContent || '') : '';
    var hangul = txt.match(/[가-힣]/g);
    var pending = body ? body.querySelectorAll('.pending').length : 0;
    var done = 0;
    if (C.chunkOut) for (var i = 0; i < C.chunkOut.length; i++) if (C.chunkOut[i]) done++;
    return {
      open: S.open, c: S.c, lang: S.lang, intro: S.intro, code: S.cur.code, chap: S.cur.chap,
      status: S.status, transState: S.transState,
      ref: ($('commRef') || {}).textContent || '',
      sub: ($('commSub') || {}).textContent || '',
      paragraphs: body ? body.querySelectorAll('.comm-p, .comm-h').length : 0,
      pending: pending,
      total: C.chunks ? C.chunks.length : 0,
      done: done,
      cached: !!(C.key && transCache[C.key] && transCache[C.key].complete),
      hasKo: !!C.transFinal,
      progressText: ($('commStatusText') || {}).textContent || '',
      error: S.transError ? S.transError.message : '',
      firstText: ((body && body.querySelector('.comm-p, .comm-h')) || {}).textContent || '',
      hangul: hangul ? hangul.length : 0,
      bodyHtml: body ? body.innerHTML.slice(0, 400) : ''
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  return {
    open: open, close: close, isOpen: function () { return S.open; },
    onNavigate: onNavigate, setLang: setLang, setCommentary: setCommentary, toggleIntro: toggleIntro,
    state: state,
    parseBlocks: parseBlocks, buildChunks: buildChunks,
    SLUG: SLUG, META: META, ORDER: ORDER,
    urls: { base: BASE, data: DATA, extractor: EXTRACTOR, translate: TRANSLATE, googleWeb: GOOGLE_WEB }
  };
})();
