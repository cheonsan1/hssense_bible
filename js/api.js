/* 천산 성경 — 본문 불러오기·파싱·캐시
 * 성경 원문은 앱에 넣지 않고, 출판사 페이지에서 실시간으로 받아 IndexedDB에 캐시한다.
 *  - 개역개정·새번역·공동번역 개정판 : 대한성서공회(korbibReadpage.php)
 *  - 새한글성경(2024)                : 대한성서공회 성경플랫폼(bible.bskorea.or.kr/bible/NKT)
 *  - 개역한글                        : bolls.life JSON (CORS 허용, 직접 호출)
 *  - ESV                             : Bible Hub
 *  - BHS·NA28                        : 독일성서공회 die-bibel.de
 * 출판사 페이지는 CORS 헤더가 없어 r.jina.ai 를 거쳐 받는다(프록시가 CORS 를 열어 준다).
 */
window.CB_API = (function () {
  'use strict';

  var VERSIONS = {
    GAE:    { key: 'GAE',    name: '개역개정',        short: '개역개정', src: 'bskorea', code: 'GAE',    lang: 'ko', dir: 'ltr', color: '#2f6bb0' },
    SAENEW: { key: 'SAENEW', name: '새번역',          short: '새번역',   src: 'bskorea', code: 'SAENEW', lang: 'ko', dir: 'ltr', color: '#3f8f6b' },
    COGNEW: { key: 'COGNEW', name: '공동번역 개정판', short: '공동번역', src: 'bskorea', code: 'COGNEW', lang: 'ko', dir: 'ltr', color: '#b8842c' },
    NKT:    { key: 'NKT',    name: '새한글성경',       short: '새한글',   src: 'bsknew',  code: 'NKT',    lang: 'ko', dir: 'ltr', color: '#c2552f' },
    HAN:    { key: 'HAN',    name: '개역한글',        short: '개역한글', src: 'bolls',   code: 'KRV',    lang: 'ko', dir: 'ltr', color: '#7b8695' },
    ESV:    { key: 'ESV',    name: 'ESV',             short: 'ESV',      src: 'biblehub',code: 'esv',    lang: 'en', dir: 'ltr', color: '#8a5cc4' },
    BHS:    { key: 'BHS',    name: '원어 BHS(히브리어)', short: 'BHS',   src: 'diebibel',code: 'BHS',    lang: 'he', dir: 'rtl', color: '#9a6a3c', original: true, testament: 'OT' },
    NA28:   { key: 'NA28',   name: '원어 NA28(헬라어)', short: 'NA28',  src: 'diebibel',code: 'NA28',   lang: 'el', dir: 'ltr', color: '#2b8c8c', original: true, testament: 'NT' }
  };
  var ORIG = { key: 'ORIG', name: '원어', short: '원어', auto: true, color: '#7a5c3a' };

  var memCache = {};
  var JINA_GAP = 3200;           // r.jina.ai 무료 한도(분당 20회)를 넘지 않게 요청 간격을 둔다
  var lastJina = 0;
  var queueTail = Promise.resolve();

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function activeVersion(key, book) {
    if (key === 'ORIG') return book && book.t === 'NT' ? 'NA28' : 'BHS';
    return key;
  }
  function version(key, book) {
    var k = activeVersion(key, book);
    return VERSIONS[k] || VERSIONS.GAE;
  }
  function versionLabel(key, book) {
    if (key === 'ORIG') return book && book.t === 'NT' ? '원어 NA28' : '원어 BHS';
    return (VERSIONS[key] || VERSIONS.GAE).name;
  }

  /* ── 출판사 페이지 ── */
  function chapterUrl(v, book, chap) {
    if (v.src === 'bskorea') {
      return 'https://www.bskorea.or.kr/bible/korbibReadpage.php?version=' + v.code +
        '&book=' + book.b + '&chap=' + chap + '&sec=1';
    }
    if (v.src === 'bsknew') {
      // 성경플랫폼(Angular) — 역본코드/책코드.장  예: /bible/NKT/GEN.1
      return 'https://bible.bskorea.or.kr/bible/' + v.code + '/' + book.c + '.' + chap;
    }
    if (v.src === 'biblehub') {
      return 'https://biblehub.com/' + v.code + '/' + book.h + '/' + chap + '.htm';
    }
    if (v.src === 'diebibel') {
      return 'https://www.die-bibel.de/en/bible/' + v.code + '/' + book.c + '.' + chap;
    }
    return 'https://bolls.life/get-text/' + v.code + '/' + (book.i + 1) + '/' + chap + '/';
  }

  function jina(url, tries) {
    tries = tries || 0;
    var p = queueTail.then(function () {
      var wait = Math.max(0, lastJina + JINA_GAP - Date.now());
      return sleep(wait).then(function () {
        lastJina = Date.now();
        return fetch('https://r.jina.ai/' + url, {
          headers: { 'X-Return-Format': 'html' },
          cache: 'no-store'
        });
      }).then(function (res) {
        if (res.status === 429) { var e = new Error('rate-limit'); e.rate = true; throw e; }
        if (!res.ok) { var e2 = new Error('publisher ' + res.status); e2.status = res.status; throw e2; }
        return res.text();
      });
    });
    queueTail = p.catch(function () {});
    return p.catch(function (err) {
      var retriable = tries < 2 && (err.rate || err.name === 'TypeError' || (err.status && err.status >= 500));
      if (!retriable) throw err;
      return sleep(err.rate ? 7000 : 1500).then(function () { return jina(url, tries + 1); });
    });
  }

  /* ── HTML 파싱 ── */
  function tidy(s) { return String(s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(); }

  function skipSubtree(walker) {
    var sib = walker.nextSibling();
    if (sib) return sib;
    var parent = walker.parentNode();
    while (parent) {
      var next = walker.nextSibling();
      if (next) return next;
      parent = walker.parentNode();
    }
    return null;
  }

  function walkVerses(root, opts) {
    var verses = [], heading = null, current = null;
    var doc = root.ownerDocument;
    var walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    var node = walker.currentNode;
    while (node) {
      if (node.nodeType === 3) {
        if (current) current.text += node.nodeValue || '';
        node = walker.nextNode();
        continue;
      }
      if (node.nodeType === 1) {
        var el = node;
        if (opts.isHeading && opts.isHeading(el)) {
          if (!heading && !current) heading = tidy(el.textContent);
          node = skipSubtree(walker);
          continue;
        }
        if (opts.isMarker(el)) {
          var n = parseInt(tidy(el.textContent), 10);
          if (n > 0 && (!current || n > current.verse)) {
            current = { verse: n, text: '' };
            verses.push(current);
          }
          node = skipSubtree(walker);
          continue;
        }
        if (opts.isSkipped(el)) { node = skipSubtree(walker); continue; }
      }
      node = walker.nextNode();
    }
    var kept = [];
    for (var i = 0; i < verses.length; i++) {
      var t = tidy(verses[i].text);
      if (t) kept.push({ verse: verses[i].verse, text: t });
    }
    return { verses: kept, heading: heading || null };
  }

  function hasClass(el, c) { return el.classList && el.classList.contains(c); }

  function parseBskorea(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var root = doc.querySelector('#tdBible1') || doc.querySelector('.bible_read');
    if (!root) throw new Error('본문 영역을 찾지 못했습니다');
    return walkVerses(root, {
      isMarker: function (el) { return el.tagName === 'SPAN' && hasClass(el, 'number'); },
      isSkipped: function (el) {
        return (el.tagName === 'A' && hasClass(el, 'comment')) ||
          hasClass(el, 'D2') || el.tagName === 'SCRIPT' || el.tagName === 'STYLE';
      },
      isHeading: function (el) { return el.tagName === 'FONT' && hasClass(el, 'smallTitle'); }
    });
  }

  /* 성경플랫폼(bible.bskorea.or.kr) — 한 절의 본문이 여러 <span class="verse"> 로
   * 쪼개져 있고(강조·줄바꿈), 화면에 보이는 절 번호는 <bible-v><sub class="v">1</sub>,
   * 소제목은 <h4>, 각주·관주 자리(ibep-bible-footnote / ibep-bible-cross-reference)는
   * 비어 있는 자리표시자다. span 의 id 는 USFM 원문 절 번호라 화면 번호와 다를 수 있어
   * (말라기 4:1 = NKT.MAL.3.19) 화면에 찍힌 <sub> 번호를 기준으로 묶는다. */
  function parseBskNew(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var root = doc.querySelector('ibep-bible-chapter') || doc.body;
    if (!root) throw new Error('본문 영역을 찾지 못했습니다');
    // 시가서는 줄마다 <bible-q> 블록으로 나뉘고 줄 끝에 공백이 없어, 그대로 이으면
    // 두 단어가 붙는다("목자,내게"). 블록 경계에 공백을 하나씩 넣어 둔다.
    var blocks = root.querySelectorAll('bible-q, bible-p, bible-l, ibep-bible-passage, p');
    for (var i = 0; i < blocks.length; i++) {
      var last = blocks[i].textContent || '';
      if (last && !/\s$/.test(last)) blocks[i].appendChild(doc.createTextNode(' '));
    }
    return walkVerses(root, {
      isMarker: function (el) { return el.tagName === 'SUB' && hasClass(el, 'v'); },
      isSkipped: function (el) {
        return el.tagName === 'IBEP-BIBLE-FOOTNOTE' ||
          el.tagName === 'IBEP-BIBLE-CROSS-REFERENCE' ||
          el.tagName === 'SUP' || el.tagName === 'SCRIPT' || el.tagName === 'STYLE';
      },
      isHeading: function (el) { return el.tagName === 'H4'; }
    });
  }

  function parseBiblehub(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var root = doc.querySelector('div.chap');
    if (!root) throw new Error('본문 영역을 찾지 못했습니다');
    return walkVerses(root, {
      isMarker: function (el) { return el.tagName === 'SPAN' && hasClass(el, 'reftext'); },
      isSkipped: function (el) {
        return hasClass(el, 'footnote') || hasClass(el, 'crossref') || hasClass(el, 'cross') ||
          hasClass(el, 'mainfootnotes') || el.tagName === 'SUP' ||
          el.tagName === 'SCRIPT' || el.tagName === 'STYLE';
      },
      isHeading: function (el) { return el.tagName === 'P' && /heading|hdg/.test(el.className || ''); }
    });
  }

  function parseDiebibel(html, verKey) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var spans = doc.querySelectorAll('span.verse[id^="' + verKey + '."]');
    var verses = [];
    for (var i = 0; i < spans.length; i++) {
      var el = spans[i];
      var id = el.getAttribute('id') || '';
      var num = parseInt(id.slice(id.lastIndexOf('.') + 1), 10);
      if (!(num > 0)) continue;
      var holder = el.querySelector('ibep-verse-text-renderer') || el;
      var notes = holder.querySelectorAll('bible-f, .bible-f, bible-note, .bible-note, sup, .footnote');
      for (var j = 0; j < notes.length; j++) notes[j].parentNode.removeChild(notes[j]);
      var t = tidy(holder.textContent);
      if (t) verses.push({ verse: num, text: t });
    }
    if (!verses.length) throw new Error('본문 영역을 찾지 못했습니다');
    var h = doc.querySelector('h1.bible-chapter-title');
    return { verses: verses, heading: h ? tidy(h.textContent) : null };
  }

  function parseBolls(json) {
    var rows;
    try { rows = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { throw new Error('본문 응답을 읽지 못했습니다'); }
    if (!Array.isArray(rows) || !rows.length) throw new Error('본문이 비어 있습니다');
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i] || {};
      var n = typeof r.verse === 'number' ? r.verse : parseInt(r.verse, 10);
      var t = tidy(String(r.text || '').replace(/<[^>]+>/g, ''));
      if (n > 0 && t) out.push({ verse: n, text: t });
    }
    return { verses: out, heading: null };
  }

  function fetchText(verKey, book, chap) {
    var v = version(verKey, book);
    var url = chapterUrl(v, book, chap);
    if (v.src === 'bolls') {
      return fetch(url).then(function (r) {
        if (!r.ok) { var e = new Error('응답 ' + r.status); e.status = r.status; throw e; }
        return r.text();
      }).then(function (body) {
        var out = parseBolls(body);
        out.url = url; return out;
      });
    }
    return jina(url).then(function (html) {
      var out;
      if (v.src === 'bskorea') out = parseBskorea(html);
      else if (v.src === 'bsknew') {
        try { out = parseBskNew(html, v.code); }
        catch (err) {
          // 프록시가 화면을 다 그리기 전에 받아 온 경우가 있어 한 번 더 받는다
          return jina(url + '?retry=' + Date.now()).then(function (html2) {
            var out2 = parseBskNew(html2, v.code);
            if (!out2.verses.length) throw new Error('절을 하나도 찾지 못했습니다');
            out2.url = url;
            return out2;
          });
        }
      }
      else if (v.src === 'biblehub') out = parseBiblehub(html);
      else out = parseDiebibel(html, v.code);
      if (!out.verses.length) throw new Error('절을 하나도 찾지 못했습니다');
      out.url = url;
      return out;
    });
  }

  function cacheKey(verKey, book, chap) {
    return activeVersion(verKey, book) + '|' + book.c + '|' + chap;
  }

  function getChapter(verKey, book, chap, force) {
    var key = cacheKey(verKey, book, chap);
    if (!force && memCache[key]) return Promise.resolve(memCache[key]);
    var pre = force ? Promise.resolve(null) : window.CB_STORE.get(key);
    return pre.then(function (hit) {
      if (hit && hit.verses && hit.verses.length) {
        memCache[key] = hit;
        return hit;
      }
      return fetchText(verKey, book, chap).then(function (out) {
        var rec = { verses: out.verses, heading: out.heading || null, ts: Date.now(), ver: activeVersion(verKey, book), url: out.url };
        memCache[key] = rec;
        window.CB_STORE.put(key, rec);
        return rec;
      });
    });
  }

  /* ── 대한성서공회 검색 ── */
  function bskSearchUrl(q, page, versionCode) {
    return 'https://www.bskorea.or.kr/bible/korbibSearchlist.php?version=' + (versionCode || 'GAE') +
      '&type=1&keyword1=' + encodeURIComponent(q) + '&keyword2=&range=all&book1=gen&book2=rev' +
      '&fontString=2&fontSize=2&page=' + (page || 1);
  }

  function parseBskSearch(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var out = { total: 0, items: [], page: 1, pages: 1 };
    var txt = tidy(doc.body ? doc.body.textContent : '');
    var mt = txt.match(/결과\s*:\s*([\d,]+)\s*개\s*검색[^0-9]*?(\d+)\s*페이지\s*중\s*(\d+)/);
    if (mt) { out.total = parseInt(mt[1].replace(/,/g, ''), 10); out.pages = parseInt(mt[2], 10); out.page = parseInt(mt[3], 10); }
    var anchors = doc.querySelectorAll('a[href*="korbibReadpage.php"]');
    for (var i = 0; i < anchors.length; i++) {
      var a = anchors[i];
      var href = a.getAttribute('href') || '';
      var book = (href.match(/[?&]book=([a-z0-9]+)/) || [])[1];
      var chap = parseInt((href.match(/[?&]chap=(\d+)/) || [])[1], 10);
      var verse = parseInt((href.match(/[?&]sec=(\d+)/) || [])[1], 10);
      var label = tidy(a.textContent);   // "15. [창세기 37:4]"
      if (!book || !chap) continue;
      var text = '';
      var n = a.nextSibling, guard = 0;
      while (n && guard++ < 8) {
        if (n.nodeType === 1 && n.tagName === 'BR') { n = n.nextSibling; continue; }
        if (n.nodeType === 1 && (n.tagName === 'A' || n.tagName === 'DIV')) break;
        text += n.textContent || '';
        n = n.nextSibling;
      }
      text = tidy(text).replace(/^\d+\.\s*/, '');
      if (!text) continue;
      out.items.push({ book: book, chap: chap, verse: verse || 1, label: label, text: text });
    }
    return out;
  }

  function bskSearch(q, page) {
    var url = bskSearchUrl(q, page);
    return jina(url).then(function (html) {
      var out = parseBskSearch(html);
      out.url = url;
      return out;
    });
  }

  return {
    VERSIONS: VERSIONS, ORIG: ORIG,
    activeVersion: activeVersion, version: version, versionLabel: versionLabel,
    chapterUrl: chapterUrl, fetchText: fetchText, getChapter: getChapter,
    cacheKey: cacheKey, bskSearch: bskSearch, bskSearchUrl: bskSearchUrl
  };
})();
