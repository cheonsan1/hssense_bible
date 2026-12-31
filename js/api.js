/* 천산 성경 — 본문 불러오기·파싱·캐시
 * 성경 원문은 앱에 넣지 않고, 출판사 페이지에서 실시간으로 받아 IndexedDB에 캐시한다.
 *  - 개역개정·새번역·공동번역 개정판 : 대한성서공회(korbibReadpage.php)
 *  - 새한글성경(2024)                : 대한성서공회 성경플랫폼(bible.bskorea.or.kr/bible/NKT)
 *  - 개역한글                        : bolls.life JSON (CORS 허용, 직접 호출)
 *  - ESV                             : Bible Hub
 *  - 원어 BHS(히브리어)              : catholiclibrary.org BHS (r.jina.ai 경유) →
 *                                      없거나 내용이 빠진 책(전도서·아가·말라기, 2대하 36장)은 bolls.life WLC
 *                                      히브리어 원문 장·절 번호를 한국어(개신교) 번호에 맞춰 보여 준다(BHS_MAP).
 *  - 원어 NA28(헬라어)               : bolls.life JSON (CORS 허용, 직접 호출)
 *  - 태국어 표준역 THSV11           : bible.com / YouVersion (r.jina.ai 경유)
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
    THSV11: { key: 'THSV11', name: '태국어 표준역 THSV11', short: 'THSV11', src: 'biblecom', code: 'THSV11', lang: 'th', dir: 'ltr', color: '#b5487a' },
    BHS:    { key: 'BHS',    name: '원어 BHS(히브리어)', short: 'BHS',   src: 'cathlib', code: 'BHS',    lang: 'he', dir: 'rtl', color: '#9a6a3c', original: true, testament: 'OT' },
    NA28:   { key: 'NA28',   name: '원어 NA28(헬라어)', short: 'NA28',  src: 'bolls',   code: 'NA28',   lang: 'el', dir: 'ltr', color: '#2b8c8c', original: true, testament: 'NT' }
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
    if (v.src === 'biblecom') {
      return 'https://www.bible.com/bible/174/' + book.c + '.' + chap + '.' + v.code;
    }
    if (v.src === 'cathlib') {
      var ocs = bhsOrgChaps(book.c, chap);
      if (bhsUseWlc(book.c, ocs[0]) || !CATHLIB[book.c]) return wlcUrl(book.c, ocs[0]);
      return cathlibUrl(book.c, ocs[0]);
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

  /* ---------- BHS(히브리어) 장·절 번호 ↔ 개신교(한국어·영어) 번호 맞춤표
   * 원천: Copenhagen Alliance versification-specification (eng → org, CC BY-SA 4.0)
   *   - max : 개신교 번호 기준 장별 절 수
   *   - rule: [개신교 장, 시작절, 끝절, 히브리어 장, 시작절] — 같은 길이의 절끼리 1:1
   * 규칙에 없는 절은 번호가 같고, 히브리어에만 있는 절(시편 표제 등)은 번호 없이 들어간다. */
  var BHS_MAP = {
    GEN: { max: [31,25,24,26,32,22,24,22,29,32,32,20,18,24,21,16,27,33,38,18,34,24,20,67,34,35,46,22,35,43,55,32,20,31,29,43,36,30,23,23,57,38,34,34,28,34,31,22,33,26], rules: [[31,55,55,32,1],[32,1,32,32,2]] },
    EXO: { max: [22,25,22,31,23,30,25,32,35,29,10,51,22,31,27,36,16,27,25,26,36,31,33,18,40,37,21,43,46,38,18,35,23,35,35,38,29,31,43,38], rules: [[8,1,4,7,26],[8,5,32,8,1],[22,1,1,21,37],[22,2,31,22,1]] },
    LEV: { max: [17,16,17,35,19,30,38,36,24,20,47,8,59,57,33,34,16,30,37,27,24,33,44,23,55,46,34], rules: [[6,1,7,5,20],[6,8,30,6,1]] },
    NUM: { max: [54,34,51,49,31,27,89,26,23,36,35,16,33,45,41,50,13,32,22,29,35,41,30,25,18,65,23,31,40,16,54,42,56,29,34,13], rules: [[16,36,50,17,1],[17,1,13,17,16],[29,40,40,30,1],[30,1,16,30,2]] },
    DEU: { max: [46,37,29,49,33,25,26,20,29,22,32,32,18,29,23,22,20,22,21,20,23,30,25,22,19,19,26,68,29,20,30,52,29,12], rules: [[12,32,32,13,1],[13,1,18,13,2],[22,30,30,23,1],[23,1,25,23,2],[29,1,1,28,69],[29,2,29,29,1]] },
    JOS: { max: [18,24,17,24,15,27,26,35,27,43,23,24,33,15,63,10,18,28,51,9,45,34,16,33], rules: [] },
    JDG: { max: [36,23,31,24,31,40,25,35,57,18,40,15,25,20,20,31,13,31,30,48,25], rules: [] },
    RUT: { max: [22,23,18,22], rules: [] },
    '1SA': { max: [28,36,21,22,12,21,17,22,27,27,15,25,23,52,35,23,58,30,24,42,15,23,29,22,44,25,12,25,11,31,13], rules: [[20,42,42,21,1],[21,1,15,21,2],[23,29,29,24,1],[24,1,22,24,2]] },
    '2SA': { max: [27,32,39,12,25,23,29,18,13,19,27,31,39,33,37,23,29,33,43,26,22,51,39,25], rules: [[18,33,33,19,1],[19,1,43,19,2]] },
    '1KI': { max: [53,46,28,34,18,38,51,66,28,29,43,33,34,31,34,34,24,46,21,43,29,53], rules: [[4,21,34,5,1],[5,1,18,5,15],[22,43,53,22,44]] },
    '2KI': { max: [18,25,27,44,27,33,20,29,37,36,21,21,25,29,38,20,41,37,37,21,26,20,37,20,30], rules: [[11,21,21,12,1],[12,1,21,12,2]] },
    '1CH': { max: [54,55,24,43,26,81,40,40,44,14,47,40,14,17,29,43,27,17,19,8,30,19,32,31,31,32,34,21,30], rules: [[6,1,15,5,27],[6,16,81,6,1],[12,4,40,12,5]] },
    '2CH': { max: [17,18,17,22,14,42,22,18,31,19,23,16,22,15,19,14,19,34,11,37,20,12,21,27,28,23,9,27,36,27,21,33,25,33,27,23], rules: [[2,1,1,1,18],[2,2,18,2,1],[14,1,1,13,23],[14,2,15,14,1]] },
    EZR: { max: [11,70,13,24,17,22,28,36,15,44], rules: [] },
    NEH: { max: [11,20,32,23,19,19,73,18,38,39,36,47,31], rules: [[4,1,6,3,33],[4,7,23,4,1],[7,69,73,7,68],[9,38,38,10,1],[10,1,39,10,2]] },
    EST: { max: [22,23,15,17,14,14,10,17,32,3], rules: [] },
    JOB: { max: [22,13,26,21,27,30,21,22,35,22,20,25,28,22,35,22,16,21,29,29,34,30,17,25,6,14,23,28,25,31,40,22,33,37,16,33,24,41,30,24,34,17], rules: [[41,1,8,40,25],[41,9,34,41,1]] },
    PSA: { max: [6,12,8,8,12,10,17,9,20,18,7,8,6,7,5,11,15,50,14,9,13,31,6,10,22,12,14,9,11,12,24,11,22,22,28,12,40,22,13,17,13,11,5,26,17,11,9,14,20,23,19,9,6,7,23,13,11,11,17,12,8,12,11,10,13,20,7,35,36,5,24,20,28,23,10,12,20,72,13,19,16,8,18,12,13,17,7,18,52,17,16,15,5,23,11,13,12,9,9,5,8,28,22,35,45,48,43,13,31,7,10,10,9,8,18,19,2,29,176,7,8,9,4,8,5,6,5,6,8,8,3,18,3,3,21,26,9,8,24,13,10,7,12,15,21,10,20,14,9,6], rules: [[3,0,8,3,1],[4,0,8,4,1],[5,0,12,5,1],[6,0,10,6,1],[7,0,17,7,1],[8,0,9,8,1],[9,0,20,9,1],[12,0,8,12,1],[13,0,5,13,1],[18,0,50,18,1],[19,0,14,19,1],[20,0,9,20,1],[21,0,13,21,1],[22,0,31,22,1],[30,0,12,30,1],[31,0,24,31,1],[34,0,22,34,1],[36,0,12,36,1],[38,0,22,38,1],[39,0,13,39,1],[40,0,17,40,1],[41,0,13,41,1],[42,0,11,42,1],[44,0,26,44,1],[45,0,17,45,1],[46,0,11,46,1],[47,0,9,47,1],[48,0,14,48,1],[49,0,20,49,1],[51,0,0,51,2],[51,1,19,51,3],[52,0,0,52,2],[52,1,9,52,3],[53,0,6,53,1],[54,0,0,54,2],[54,1,7,54,3],[55,0,23,55,1],[56,0,13,56,1],[57,0,11,57,1],[58,0,11,58,1],[59,0,17,59,1],[60,0,0,60,2],[60,1,12,60,3],[61,0,8,61,1],[62,0,12,62,1],[63,0,11,63,1],[64,0,10,64,1],[65,0,13,65,1],[67,0,7,67,1],[68,0,35,68,1],[69,0,36,69,1],[70,0,5,70,1],[75,0,10,75,1],[76,0,12,76,1],[77,0,20,77,1],[80,0,19,80,1],[81,0,16,81,1],[83,0,18,83,1],[84,0,12,84,1],[85,0,13,85,1],[88,0,18,88,1],[89,0,52,89,1],[92,0,15,92,1],[102,0,28,102,1],[108,0,13,108,1],[140,0,13,140,1],[142,0,7,142,1]] },
    PRO: { max: [33,22,35,27,23,35,27,36,18,32,31,28,25,35,33,33,28,24,29,30,31,29,35,34,28,28,27,28,27,33,31], rules: [] },
    ECC: { max: [18,26,22,16,20,12,29,17,18,20,10,14], rules: [[5,1,1,4,17],[5,2,20,5,1]] },
    SNG: { max: [17,17,11,16,16,13,13,14], rules: [[6,13,13,7,1],[7,1,13,7,2]] },
    ISA: { max: [31,22,26,6,30,13,25,22,21,34,16,6,22,32,9,14,14,7,25,6,17,25,18,23,12,21,13,29,24,33,9,20,24,17,10,22,38,22,8,31,29,25,28,28,25,13,15,22,26,11,23,15,12,17,13,12,21,14,21,22,11,12,19,12,25,24], rules: [[9,1,1,8,23],[9,2,21,9,1],[64,2,12,64,1]] },
    JER: { max: [19,37,25,31,31,30,34,22,26,25,23,17,27,22,21,21,27,23,15,18,14,30,40,10,38,24,22,17,32,24,40,44,26,22,19,32,21,28,18,16,18,22,13,30,5,28,7,47,39,46,64,34], rules: [[9,1,1,8,23],[9,2,26,9,1]] },
    LAM: { max: [22,22,66,22,22], rules: [] },
    EZK: { max: [28,10,27,17,17,14,27,18,11,22,25,28,23,23,8,63,24,32,14,49,32,31,49,27,17,21,36,26,21,26,18,32,33,31,15,38,28,23,29,49,26,20,27,31,25,24,23,35], rules: [[20,45,46,21,1],[20,47,47,21,3],[20,48,49,21,4],[21,1,32,21,6]] },
    DAN: { max: [21,49,30,37,31,28,28,27,27,21,45,13], rules: [[4,1,3,3,31],[4,4,37,4,1],[5,31,31,6,1],[6,1,28,6,2]] },
    HOS: { max: [11,23,5,19,15,11,16,14,17,15,12,14,16,9], rules: [[1,10,11,2,1],[2,1,23,2,3],[11,12,12,12,1],[12,1,14,12,2],[13,16,16,14,1],[14,1,9,14,2]] },
    JOL: { max: [20,32,21], rules: [[2,28,32,3,1],[3,1,21,4,1]] },
    AMO: { max: [15,16,15,13,27,14,17,14,15], rules: [] },
    OBA: { max: [21], rules: [] },
    JON: { max: [17,10,10,11], rules: [[1,17,17,2,1],[2,1,10,2,2]] },
    MIC: { max: [16,13,12,13,15,16,20], rules: [[5,1,1,4,14],[5,2,15,5,1]] },
    NAM: { max: [15,13,19], rules: [[1,15,15,2,1],[2,1,13,2,2]] },
    HAB: { max: [17,20,19], rules: [] },
    ZEP: { max: [18,15,20], rules: [] },
    HAG: { max: [15,23], rules: [] },
    ZEC: { max: [21,13,10,14,11,15,14,23,17,12,17,14,9,21], rules: [[1,18,21,2,1],[2,1,13,2,5]] },
    MAL: { max: [14,17,18,6], rules: [[4,1,6,3,19]] }
  };

  /* catholiclibrary.org BHS 문서: USFM → [docId, 첫 장 chunk.id]. 장이 하나 늘 때마다 chunk.id 가 2씩 커진다. */
  var CATHLIB = {
    GEN: ['Gen', 3], EXO: ['Exod', 103], LEV: ['Lev', 183], NUM: ['Num', 237], DEU: ['Deut', 309],
    JOS: ['Josh', 377], JDG: ['Judg', 425], RUT: ['Ruth', 467], '1SA': ['1Sam', 475], '2SA': ['2Sam', 537],
    '1KI': ['1Kgs', 585], '2KI': ['2Kgs', 629], '1CH': ['1Chr', 679], '2CH': ['2Chr', 737], EZR: ['Ezra', 807],
    NEH: ['Neh', 827], EST: ['Esth', 853], JOB: ['Job', 873], PSA: ['Ps', 957], PRO: ['Prov', 1257],
    ECC: ['Eccl', 1319], SNG: ['Song', 1343], ISA: ['Isa', 1359], JER: ['Jer', 1491], LAM: ['Lam', 1595],
    EZK: ['Ezek', 1605], DAN: ['Dan', 1701], HOS: ['Hos', 1725], JOL: ['Joel', 1753], AMO: ['Amos', 1761],
    OBA: ['Obad', 1779], JON: ['Jonah', 1781], MIC: ['Mic', 1789], NAM: ['Nah', 1803], HAB: ['Hab', 1809],
    ZEP: ['Zeph', 1815], HAG: ['Hag', 1821], ZEC: ['Zech', 1825], MAL: ['Mal', 1853]
  };
  /* catholiclibrary.org 에서는 전도서·아가·말라기가 어느 장을 열어도 같은 장(전도서 2장·아가 2장·말라기 2장)만
     돌려주어 본문을 믿을 수 없다. 이 책들과 catholiclibrary.org 에 없는 장(2대하 36장)은 bolls.life 의 WLC 로 받는다. */
  var CATHLIB_WLC = { ECC: 1, SNG: 1, MAL: 1 };
  var CATHLIB_MISSING_FROM = { '2CH': 36 };

  var BOOK_NO = {};
  (window.CB_BOOKS || []).forEach(function (b, i) { BOOK_NO[b.c] = i + 1; });

  function pad8(n) { var s = String(n); while (s.length < 8) s = '0' + s; return s; }
  function bhsUseWlc(code, orgChap) {
    return !!CATHLIB_WLC[code] || (CATHLIB_MISSING_FROM[code] && orgChap >= CATHLIB_MISSING_FROM[code]);
  }
  function cathlibUrl(code, orgChap) {
    var e = CATHLIB[code];
    if (!e) return '';
    return 'https://catholiclibrary.org/bible/view?chunk.id=' + pad8(e[1] + 2 * (orgChap - 1)) +
      '&docId=' + e[0] + '.bhs.html';
  }
  function wlcUrl(code, orgChap) {
    return 'https://bolls.life/get-text/WLC/' + BOOK_NO[code] + '/' + orgChap + '/';
  }
  /* 개신교(한국어) 번호의 절 → 히브리어(원문) 장·절 (규칙에 없으면 번호 그대로) */
  function bhsEngRule(code, ec, ev) {
    var m = BHS_MAP[code]; if (!m) return null;
    var rs = m.rules;
    for (var i = 0; i < rs.length; i++) {
      var r = rs[i];
      if (r[0] === ec && ev >= r[1] && ev <= r[2]) return [r[3], r[4] + (ev - r[1])];
    }
    return null;
  }
  function bhsEngToOrg(code, ec, ev) {
    var r = bhsEngRule(code, ec, ev);
    return r || [ec, ev];
  }
  /* 히브리어 장·절 → 개신교 번호의 장·절. 개신교 쪽에 번호가 없는 절(시편 표제 등)은 null. */
  function bhsOrgToEng(code, oc, ov) {
    var m = BHS_MAP[code]; if (!m) return null;
    var rs = m.rules;
    for (var i = 0; i < rs.length; i++) {
      var r = rs[i];
      if (r[3] === oc && ov >= r[4] && ov <= r[4] + (r[2] - r[1])) return [r[0], r[1] + (ov - r[4])];
    }
    if (oc >= 1 && oc <= m.max.length && ov >= 1 && ov <= m.max[oc - 1] && !bhsEngRule(code, oc, ov)) return [oc, ov];
    return null;
  }
  /* 한 장(개신교 번호)을 그리는 데 필요한 히브리어 장 번호 목록(오름차순) */
  function bhsOrgChaps(code, chap) {
    var m = BHS_MAP[code];
    if (!m || chap < 1 || chap > m.max.length) return [chap];
    var need = [], out = [];
    var mx = m.max[chap - 1];
    for (var v = 1; v <= mx; v++) {
      var oc = bhsEngToOrg(code, chap, v)[0];
      if (!need[oc]) { need[oc] = 1; out.push(oc); }
    }
    out.sort(function (a, b) { return a - b; });
    return out.length ? out : [chap];
  }

  /* ── BHS(catholiclibrary.org) · WLC(bolls.life) · THSV11(bible.com) 파싱 ── */
  function parseCathlib(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var box = doc.querySelector('#doctexts .content') || doc.querySelector('div.content');
    if (!box) throw new Error('본문 영역을 찾지 못했습니다');
    var h3 = box.querySelector('h3');
    var refs = box.querySelectorAll('span.verseref');
    var verses = [];
    for (var i = 0; i < refs.length; i++) {
      var ref = refs[i];
      var id = ref.getAttribute('verseID') || '';
      var m = /\.(\d+)\.(\d+)$/.exec(id);
      var num = m ? parseInt(m[2], 10) : 0;
      if (!num) {
        var vn = ref.querySelector('span.versenum');
        num = vn ? parseInt(tidy(vn.textContent), 10) || 0 : 0;
      }
      if (!num) continue;
      var vEl = ref.querySelector('span.verse') || ref;
      var txt = tidy(vEl.textContent);
      if (txt) verses.push({ verse: num, text: txt });
    }
    return { verses: verses, heading: h3 ? tidy(h3.textContent) : null };
  }

  /* NA28(bolls.life) 본문에서 비평 기호(<sup>⸀</sup> · <sup>°</sup> 등)는 뺀다.
   * 단어를 묶는 대괄호([ … ])는 NA28 본문 표기이므로 그대로 둔다. */
  function cleanNa28(html) {
    return String(html)
      .replace(/<sup>([\s\S]*?)<\/sup>/g, function (all, inner) {
        var plain = inner.replace(/<[^>]+>/g, ''), keep = '';
        for (var i = 0; i < plain.length; i++) {
          var ch = plain.charAt(i);
          if (ch === '[' || ch === ']') keep += ch;
        }
        return keep;
      })
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/ +([.,·;:!?])/g, '$1');
  }

  /* bible.com(YouVersion) — 클래스 접두어(cat7xG_)는 바뀔 수 있어 뒷부분만 본다.
   * div.…_chapter[data-usfm="PSA.1"] 안의 span.…_verse[data-usfm="PSA.1.1"] 마다
   * …_label(절 번호) · …_content(본문) · …_note(각주·관주) 가 들어 있다.
   * 한 절이 여러 줄(q1/q2)로 나뉘면 같은 data-usfm 의 span 이 줄마다 이어진다. */
  function yvKinds(el) {
    var out = {};
    if (!el || !el.getAttribute) return out;
    var parts = (el.getAttribute('class') || '').split(/\s+/);
    for (var i = 0; i < parts.length; i++) {
      var c = parts[i].replace(/^[A-Za-z0-9]+_/, '');
      if (c) out[c] = 1;
    }
    return out;
  }
  function findYvChapter(doc, bookCode, chap) {
    var usfm = bookCode + '.' + chap;
    var cands = doc.querySelectorAll('[data-usfm="' + usfm + '"]');
    for (var i = 0; i < cands.length; i++) {
      if (/chapter/i.test(cands[i].getAttribute('class') || '')) return cands[i];
    }
    for (var j = 0; j < cands.length; j++) {
      if (cands[j].querySelector && cands[j].querySelector('[data-usfm^="' + usfm + '."]')) return cands[j];
    }
    return null;
  }
  function parseYouversion(html, book, chap) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var root = findYvChapter(doc, book.c, chap);
    if (!root) throw new Error('본문 영역을 찾지 못했습니다');
    var h1 = doc.querySelector('h1');
    var acc = {}, order = [];
    var divs = root.children || [];
    for (var i = 0; i < divs.length; i++) {
      var vs = divs[i].querySelectorAll ? divs[i].querySelectorAll('[data-usfm]') : [];
      for (var j = 0; j < vs.length; j++) {
        var vspan = vs[j];
        if (!yvKinds(vspan).verse) continue;
        var m = /\.(\d+)$/.exec(vspan.getAttribute('data-usfm') || '');
        if (!m) continue;
        var n = parseInt(m[1], 10);
        var txt = '', kids = vspan.children || [];
        for (var k = 0; k < kids.length; k++) {
          var ck = yvKinds(kids[k]);
          if (ck.label || ck.note) continue;
          txt += ' ' + (kids[k].textContent || '');
        }
        txt = tidy(txt);
        if (!txt) continue;
        if (acc[n] === undefined) { acc[n] = ''; order.push(n); }
        acc[n] = tidy(acc[n] + ' ' + txt);
      }
    }
    var verses = [];
    order.sort(function (a, b) { return a - b; });
    for (var q = 0; q < order.length; q++) verses.push({ verse: order[q], text: acc[order[q]] });
    return { verses: verses, heading: h1 ? tidy(h1.textContent) : null };
  }

  /* BHS: 히브리어 원문 장을 catholiclibrary.org 에서, 안 되면 bolls.life WLC 에서 읽는다 */
  function loadCathlibOrg(book, orgChap) {
    var url = cathlibUrl(book.c, orgChap);
    if (!url) return Promise.reject(new Error('본문 영역을 찾지 못했습니다'));
    return jina(url).then(function (html) {
      var out = parseCathlib(html);
      if (!out.verses.length) throw new Error('본문 영역을 찾지 못했습니다');
      return { provider: 'cathlib', url: url, verses: out.verses };
    });
  }
  function loadWlcOrg(book, orgChap) {
    var url = wlcUrl(book.c, orgChap);
    return fetch(url).then(function (r) {
      if (!r.ok) { var e = new Error('응답 ' + r.status); e.status = r.status; throw e; }
      return r.text();
    }).then(function (body) {
      var out = parseBolls(body, false);
      if (!out.verses.length) throw new Error('본문 영역을 찾지 못했습니다');
      return { provider: 'wlc', url: url, verses: out.verses };
    });
  }
  function fetchBhs(book, chap) {
    var m = BHS_MAP[book.c];
    if (!m) return Promise.reject(new Error('본문 영역을 찾지 못했습니다'));
    if (chap < 1 || chap > m.max.length) return Promise.reject(new Error('절을 하나도 찾지 못했습니다'));
    var ocs = bhsOrgChaps(book.c, chap);
    return Promise.all(ocs.map(function (oc) {
      if (bhsUseWlc(book.c, oc) || !CATHLIB[book.c]) return loadWlcOrg(book, oc);
      return loadCathlibOrg(book, oc).catch(function () { return loadWlcOrg(book, oc); });
    })).then(function (list) {
      var acc = {};
      list.forEach(function (src, k) {
        var oc = ocs[k];
        src.verses.forEach(function (v) {
          var e = bhsOrgToEng(book.c, oc, v.verse);
          if (e && e[0] === chap && e[1] >= 1) {
            if (acc[e[1]] === undefined) acc[e[1]] = '';
            acc[e[1]] = tidy(acc[e[1]] + ' ' + v.text);
          }
        });
      });
      var verses = [];
      Object.keys(acc).forEach(function (k) { verses.push({ verse: +k, text: acc[k] }); });
      verses.sort(function (a, b) { return a.verse - b.verse; });
      if (!verses.length) throw new Error('절을 하나도 찾지 못했습니다');
      return { verses: verses, heading: null, url: list[0].url };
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

  function parseBolls(json, na28) {
    var rows;
    try { rows = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { throw new Error('본문 응답을 읽지 못했습니다'); }
    if (!Array.isArray(rows) || !rows.length) throw new Error('본문이 비어 있습니다');
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i] || {};
      var n = typeof r.verse === 'number' ? r.verse : parseInt(r.verse, 10);
      var raw = String(r.text || '');
      var t = tidy(na28 ? cleanNa28(raw) : raw.replace(/<[^>]+>/g, ''));
      if (n > 0 && t) out.push({ verse: n, text: t });
    }
    return { verses: out, heading: null };
  }

  function fetchText(verKey, book, chap) {
    var v = version(verKey, book);
    if (v.src === 'cathlib') return fetchBhs(book, chap);
    var url = chapterUrl(v, book, chap);
    if (v.src === 'bolls') {
      return fetch(url).then(function (r) {
        if (!r.ok) { var e = new Error('응답 ' + r.status); e.status = r.status; throw e; }
        return r.text();
      }).then(function (body) {
        var out = parseBolls(body, v.code === 'NA28');
        out.url = url; return out;
      });
    }
    if (v.src === 'biblecom') {
      return jina(url).then(function (html) {
        var out = parseYouversion(html, book, chap);
        if (!out.verses.length) throw new Error('절을 하나도 찾지 못했습니다');
        out.url = url;
        return out;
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
      else throw new Error('본문 영역을 찾지 못했습니다');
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
