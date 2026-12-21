/* 천산 성경 — 오프라인 셸 서비스워커
 * 앱 화면(HTML/CSS/JS/아이콘)만 미리 저장한다. 성경 본문은 IndexedDB 캐시가 담당하고,
 * 출판사·프록시(r.jina.ai)·bolls.life·찬송가(hymn.hanoon.app)·낭독 음원(GitHub Pages 다른 저장소)·
 * 번역(translate.googleapis.com) 요청은 서비스워커가 건드리지 않는다.
 * 같은 도메인의 주석 데이터(/commentary-extractor/data/...)도 건드리지 않는다 —
 * 주석은 js/commentary.js 가 IndexedDB('cb-commentary')에 직접 보관한다.
 */
var V = '10';
var CACHE = 'cb-shell-v' + V;
var ASSETS = [
  './',
  './index.html',
  './app.css?v=' + V,
  './js/store.js?v=' + V,
  './js/api.js?v=' + V,
  './js/app.js?v=' + V,
  './js/hymn.js?v=' + V,
  './js/commentary.js?v=' + V,
  './data/books.js?v=' + V,
  './data/hymns.js?v=' + V,
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return c.addAll(ASSETS).catch(function () {});
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // 본문·프록시·찬송가·음원·번역은 그대로 네트워크로
  if (url.pathname.indexOf('/commentary-extractor/') >= 0) return;   // 주석 데이터는 IndexedDB('cb-commentary')가 담당

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put('./index.html', copy); });
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (r) { return r || caches.match('./'); });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      });
    })
  );
});
