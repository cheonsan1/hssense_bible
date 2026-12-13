/* 천산 성경 — 저장소
 * 1) IndexedDB 'cb-bible' / 'chapters' : 역본별 장 본문 캐시(오프라인 읽기)
 * 2) localStorage 'cb.notes.v1'       : 형광펜·메모
 * 3) localStorage 'cb.settings.v1'    : 읽던 자리·보기 설정
 */
window.CB_STORE = (function () {
  'use strict';

  var DB_NAME = 'cb-bible', DB_VER = 1, STORE = 'chapters';
  var NOTES_KEY = 'cb.notes.v1';
  var SET_KEY = 'cb.settings.v1';

  var dbPromise = null;
  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      var rq = indexedDB.open(DB_NAME, DB_VER);
      rq.onupgradeneeded = function () {
        var db = rq.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { resolve(null); };
      rq.onblocked = function () { resolve(null); };
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return open().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        var t, req;
        try {
          t = db.transaction(STORE, mode);
          req = fn(t.objectStore(STORE));
        } catch (e) { resolve(null); return; }
        t.oncomplete = function () { resolve(req && 'result' in req ? req.result : true); };
        t.onerror = function () { resolve(null); };
        t.onabort = function () { resolve(null); };
      });
    }).catch(function () { return null; });
  }

  function get(key) {
    return tx('readonly', function (s) { return s.get(key); }).then(function (v) { return v || null; });
  }
  function put(key, value) {
    return tx('readwrite', function (s) { return s.put(value, key); });
  }
  function del(key) {
    return tx('readwrite', function (s) { return s.delete(key); });
  }
  function all() {
    return open().then(function (db) {
      if (!db) return [];
      return new Promise(function (resolve) {
        var out = [];
        var t = db.transaction(STORE, 'readonly');
        var cur = t.objectStore(STORE).openCursor();
        cur.onsuccess = function () {
          var c = cur.result;
          if (c) { out.push({ key: c.key, value: c.value }); c.continue(); }
          else resolve(out);
        };
        cur.onerror = function () { resolve(out); };
      });
    }).catch(function () { return []; });
  }
  function count() {
    return open().then(function (db) {
      if (!db) return 0;
      return new Promise(function (resolve) {
        var t = db.transaction(STORE, 'readonly');
        var rq = t.objectStore(STORE).count();
        rq.onsuccess = function () { resolve(rq.result || 0); };
        rq.onerror = function () { resolve(0); };
      });
    }).catch(function () { return 0; });
  }
  function clear() {
    return tx('readwrite', function (s) { return s.clear(); });
  }

  /* ── 메모/형광펜 ── */
  function loadNotes() {
    try {
      var raw = JSON.parse(localStorage.getItem(NOTES_KEY) || 'null');
      if (raw && raw.items && typeof raw.items === 'object') return raw.items;
    } catch (e) {}
    return {};
  }
  function saveNotes(items) {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify({ v: 1, items: items })); } catch (e) {}
  }
  function noteKey(code, chap, verse) { return code + ':' + chap + ':' + verse; }
  function getNote(items, code, chap, verse) { return items[noteKey(code, chap, verse)] || null; }
  function setNote(items, note) {
    var k = noteKey(note.code, note.chap, note.verse);
    var prev = items[k];
    note.created = (prev && prev.created) || note.created || new Date().toISOString();
    note.updated = new Date().toISOString();
    if (!note.color && !note.memo) delete items[k];
    else items[k] = note;
    saveNotes(items);
    return items[k] || null;
  }
  function removeNote(items, code, chap, verse) {
    delete items[noteKey(code, chap, verse)];
    saveNotes(items);
  }

  /* ── 설정 ── */
  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SET_KEY) || 'null') || {}; } catch (e) { return {}; }
  }
  function saveSettings(s) {
    try { localStorage.setItem(SET_KEY, JSON.stringify(s)); } catch (e) {}
  }

  return {
    get: get, put: put, del: del, all: all, count: count, clear: clear,
    loadNotes: loadNotes, saveNotes: saveNotes, noteKey: noteKey,
    getNote: getNote, setNote: setNote, removeNote: removeNote,
    loadSettings: loadSettings, saveSettings: saveSettings
  };
})();
