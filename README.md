# 천산 성경 — 읽기 · 역본 대조 · 메모 (PWA)

천산중앙교회 성경 읽기 앱. 성경 66권을 순서대로 읽고, 여러 역본을 나란히 대조하며,
형광펜과 나만의 메모를 남기고, AI 성우(또는 기기 음성)로 낭독해 듣는 정적 웹앱(PWA)입니다.

- 앱 폴더: `work/bible-study/app/` (정적 파일만, 빌드 없음)
- 저장소: `cheonsan1/hssense_bible` (public) · `main` 브랜치 루트
- 배포: GitHub Pages (Deploy from a branch · `main` / `(root)`)
- 주소: <https://cheonsan1.github.io/hssense_bible/>
- 모든 경로가 상대 경로라 `/hssense_bible/` 하위 경로에서 그대로 동작합니다.

## 화면

| 화면 | 설명 |
| --- | --- |
| 본문 | 1단(한 역본) / 2단 / 3단 대조. 데스크톱은 역본을 열로 나란히, 700px 이하는 절마다 역본을 위아래로 묶은 카드로 보여 줍니다. |
| 목차 | 왼쪽 성경 66권(구약/신약 헤더, 약어·한글명·영문명) · 가운데 장 · 오른쪽 절의 3단. 아래 한글 초성 키패드(ㄱ…ㅎ, ⌫)로 책을 즉시 걸러 냅니다. `창 1:1`, `요 3:16`, `시 23` 같은 장절을 바로 입력해도 됩니다. |
| 절 메모 | 절을 누르면 형광펜 5색(노랑·초록·하늘·분홍·보라) + 메모 작성·수정·삭제. 메모는 기기에 저장됩니다. |
| 모아 보기 | 저장한 메모·형광펜을 최신순/성경순으로 보고 검색. 누르면 그 절로 이동. JSON 백업·복원, 읽기용 TXT 내보내기. |
| 찾기 | 장절 이동, 내 기록 검색, 이미 읽어 저장된 본문 검색, 대한성서공회 실시간 검색(개역개정). |
| 낭독 | 장 제목 아래 「AI 성우로 듣기 / 기기 음성으로 듣기」로 시작. 아래쪽 미니 플레이어에서 재생·일시정지, 이전/다음 절, 배속(0.8·1·1.2·1.5x), 성우 남/여, 진행 바. 지금 읽는 절을 본문에서 표시하고 자동으로 따라 스크롤합니다. |
| 설정 | 테마(라이트·세피아·다크), 글자 크기 4단계, 순수 읽기 모드, 앱 설치, 저장된 본문 캐시 관리. |
| 찬송가 | 상단 툴바 「찬송가」 버튼. 새찬송가 645장을 번호·제목·한글 초성(ㄴㅍㅅ)으로 찾고, 절별 가사·후렴·곡 정보(작사·작곡·조성·박자)·찬송가 해설을 봅니다. 악보는 원문(하눈찬송)에서 엽니다. 최근 본/자주 부른 찬송가와 주제 칩으로도 들어갑니다. |
| 주석 | 장 제목 아래 「주석」 칩. 지금 보고 있는 책·장의 **원문 주석**을 칼빈 · 카일·델리치 · 매튜 헨리 중에서 골라 실시간으로 불러옵니다. 패널이 열린 채로 다음/이전 장, 목차 이동을 하면 주석도 함께 바뀝니다. 「한글 번역」을 누르면 문단부터 차례로 무료 구글 번역으로 옮겨 보여 주고, 옮긴 결과는 기기에 저장합니다. 「구글 번역으로 열기」·「복사」 예비 버튼도 있습니다. |

## 성경 본문을 불러오는 곳

저작권 때문에 본문 파일을 앱에 넣지 않습니다. 화면을 열 때마다 출판사 페이지에서 받아
IndexedDB(`cb-bible` / `chapters`)에 저장하고, 같은 장은 다시 요청하지 않습니다.
읽은 장은 오프라인에서도 열립니다.

| 역본 | 출처 | 방식 |
| --- | --- | --- |
| 개역개정 · 새번역 · 공동번역 개정판 | 대한성서공회 `korbibReadpage.php` | `r.jina.ai` 경유(출판사 페이지에 CORS 헤더가 없음) |
| 새한글성경 (2024) | 대한성서공회 성경플랫폼 `bible.bskorea.or.kr/bible/NKT/{책}.{장}` | `r.jina.ai` 경유(Angular 화면을 렌더해 받음) |
| 개역한글 | bolls.life `get-text/KRV` | JSON 직접 호출(CORS 허용) |
| ESV | Bible Hub `/esv/{book}/{chap}.htm` | `r.jina.ai` 경유 |
| 태국어 표준역 THSV11 | bible.com / YouVersion `bible.com/bible/174/{USFM}.{chap}.THSV11` | `r.jina.ai` 경유(직접 호출은 403) |
| 원어 BHS | catholiclibrary.org `bible/view?chunk.id=…&docId={책}.bhs.html` → 막힌 곳은 bolls.life `get-text/WLC` | `r.jina.ai` 경유 / WLC 는 JSON 직접 호출 |
| 원어 NA28 | bolls.life `get-text/NA28/{40~66}/{chap}/` | JSON 직접 호출(CORS 허용) |

`r.jina.ai` 무료 한도(분당 20회)를 넘지 않도록 요청을 한 줄로 세우고 3.2초 간격을 둡니다.
그래서 3단 대조를 처음 열 때는 역본마다 차례로 채워집니다(이미 읽은 장은 즉시).
새한글성경 화면은 한 절이 여러 `<span class="verse">` 로 쪼개져 있고(강조·시가서 줄바꿈),
화면 절 번호는 `<sub class="v">`, 소제목은 `<h4>` 에 있습니다. span 의 id 는 USFM 원문
절 번호라 화면 번호와 다른 경우가 있어(말라기 4:1 = `NKT.MAL.3.19`) 화면에 찍힌 번호로
묶고, 문단·시가 줄 경계에는 공백을 넣어 두 단어가 붙지 않게 했습니다
(`js/api.js` `parseBskNew`).

파싱은 `work/tongdok/app/app.js`(대한성서공회·Bible Hub, 각주 제거) 방식을 따르고,
BHS(catholiclibrary.org `span.verseref[verseID]` · WLC JSON) · NA28(bolls.life JSON) ·
THSV11(bible.com `data-usfm`, 한 절이 여러 줄(q1/q2)로 나뉨, 각주·관주 제외)은 `js/api.js` 에서 파싱합니다.

- **BHS 소스**: catholiclibrary.org 의 BHS 를 먼저 쓰고, 그 사이트에서 본문이 비거나 잘못 나오는
  곳(전도서 · 아가 · 말라기 — 어느 장을 열어도 같은 장만 돌려줌 — 과 빠져 있는 2대하 36장)은
  bolls.life 의 WLC 로 대신 받습니다.
- **BHS 장·절 번호**: 히브리어 원문의 장·절 번호를 한국어(개신교) 번호에 맞춰 보여 줍니다
  (`BHS_MAP`; Copenhagen Alliance versification-specification `eng → org`, CC BY-SA 4.0).
  시편 표제처럼 한국어 성경에서 번호가 없는 절은 화면에 넣지 않습니다.
- **NA28**: bolls.life 본문의 비평 기호(`<sup>⸀</sup>` 등)는 빼고, 단어를 묶는 대괄호 `[ ]`는 그대로 둡니다.

## 낭독 (AI 성우 MP3 + 기기 음성)

- **AI 성우**: 통독 5기 앱이 GitHub Pages에 올려 둔 개역개정 음원을 그대로 스트리밍합니다 —
  `cheonsan1/tongdok-audio-1`(창세기 1장 ~ 여호수아 15장), `tongdok-audio-2`(여호수아 16장 ~ 역대하 25장),
  `tongdok-audio-3`(역대하 26장 ~ 이사야 50장), `tongdok-audio-4`(이사야 51장 ~ 마가복음 6장),
  `tongdok-audio-5`(마가복음 7장 ~ 요한계시록 22장), 장마다 남/여 2종(`GAE_{책코드}_{장3자리}_{f|m}.mp3`),
  전 66권 모두 1,189장입니다(`cheonsan1/cheonsan-tongdok-5gi`의 `audio/manifest.json`과 같은 구간).
- **기기 음성 대체**: 음원이 없는 장이나 불러오지 못한 장은 같은 플레이어가 Web Speech API로
  개역개정 본문을 절 하나씩 읽습니다. 플레이어 안내 문구에 `AI 성우` / `기기 음성(대체)`로 구분해 표시합니다.
- **음원을 늘릴 때**: `js/app.js` 맨 위 `AUDIO.sources` 에 구간을 한 줄 더하면 됩니다
  (`from`·`to`는 `책코드.장`). 그 장부터 자동으로 AI 성우로 재생됩니다.
- **절 표시**: 음원은 개역개정 기준이라, 절마다 글자 수를 비중으로 잡아 재생 시간을 절 구간으로 나눠
  (`marks[절번]`) 지금 읽는 절을 표시합니다. 원어(BHS·NA28)나 ESV만 보고 있을 때는 절 행에 그대로 표시하고,
  플레이어에 「개역개정 낭독」이라고 알려 줍니다.
- **아이폰**: DOM에 붙인 `<audio playsinline>` 요소로 재생하고, 기기 음성은 절 하나씩 끊어 읽습니다(iOS 15초 끊김 회피).
  무음 스위치가 켜져 있으면 소리가 나지 않으니 플레이어가 안내합니다.

## 찬송가 (새찬송가 645장)

가사·곡 정보도 저작권이 있어 앱에 넣지 않습니다. 목차(번호·제목·주제)만 `data/hymns.js`(약 47KB)에
두고, 찬송가를 열 때마다 `hymn.hanoon.app` 페이지에서 가사를 받아 `localStorage`(`cb.hymns.cache.v1`, 120장)에
저장합니다. 하눈찬송 페이지는 `access-control-allow-origin: *` 라서 `r.jina.ai` 없이 직접 받습니다.

- 목차 원본: <https://hymn.hanoon.app/ko/hymn/new/> (645장 번호·제목·주제)
- 가사·곡 정보: `https://hymn.hanoon.app/ko/hymn/new/{번호}/` → `#lyrics-section article.lyrics-verse`,
  `[data-hymn-meta] dl`, `[data-hymn-commentary]`, `[data-hymn-summary]`
- 후렴: 원문은 후렴을 따로 표시하지 않고 절 끝에 붙여 둡니다. 절마다 끝에 똑같이 붙는 줄을 찾아
  (413장 `내 영혼 평안해`) 「후렴」으로 따로 묶어 보여 줍니다(`splitRefrain`).
- 악보: 하눈찬송은 악보 그림을 `hymn-media.hanoon.app/api/sign`(Origin 이 hymn.hanoon.app 인 요청만 허용)으로
  서명해 내려 주고, 서명 없는 주소는 403 입니다. 그래서 악보 그림은 앱에 담지 않고
  「하눈찬송에서 악보 열기」로 원문 페이지를 엽니다(악보 4종·반주 5종·MIDI 안내).
- 최근 본·자주 부른 찬송가는 이 기기(`cb.hymns.recent.v1`·`cb.hymns.freq.v1`)에만 저장합니다.
- 낭독(AI 성우)이 켜져 있을 때 찬송가를 열면 낭독을 멈추고 엽니다.

## 주석 (칼빈 · 카일·델리치 · 매튜 헨리)과 한글 번역

주석 원문도 앱에 넣지 않습니다. 같은 GitHub Pages 도메인의 `cheonsan1/commentary-extractor` 저장소에 있는
책별 JSON을 지금 보고 있는 책·장에 맞춰 그때그때 받아 IndexedDB(`cb-commentary`)에 보관합니다.
**`hssense_bible` 저장소 용량은 늘지 않습니다**(주석 데이터는 복사·커밋하지 않음).

- 데이터: <https://cheonsan1.github.io/commentary-extractor/data/> — `manifest.json`(보유 책·장 목록),
  `calvin/{책}.json`(칼빈 48권), `kd/{책}.json`(카일·델리치 구약 39권, 각 권 `n: 0`은 서론),
  `mh/{책}.json`(매튜 헨리 66권). 같은 도메인이라 CORS 없이 직접 받습니다.
- 책 슬러그: `js/commentary.js`의 `SLUG` 표(66권)가 `data/books.js`의 책 코드 → 주석 슬러그를 잇습니다
  (예: `GEN→genesis`, `1SA→1samuel`, `SNG→song`). 66권 전수 매핑은 `work/hssense-bible-verify/verify_mapping.py`로 검증합니다.
- 책별 JSON의 `chapters[].text`를 빈 줄로 문단 나누고 `### ` 줄은 소제목으로 그립니다.
  칼빈의 조화주석 장(출·레·민·신·마·막·눅)은 `sections`가 따로 있으나 `text`에 같은 내용이 들어 있습니다.
  칼빈 에스겔은 20장까지, 칼빈은 룻기·사무엘·열왕·역대·에스라·느헤미야·에스더·욥·잠언·전도서·아가가 없고,
  카일·델리치는 구약만 있습니다 — 없는 책·장은 안내 문구와 함께 다른 주석으로 바로 가는 버튼을 보여 줍니다.
- **한글 번역**: 「원문 / 한글 번역」 토글. `https://translate.googleapis.com/translate_a/single`
  (`client=gtx&sl=en&tl=ko&dt=t`, POST 본문으로 보내 4,500자 안팎 청크로 순차 요청)로 문단을 옮깁니다.
  - 번역 중에는 원문이 흐리게 보이고, 먼저 옮긴 문단부터 한국어로 채워집니다(진행률 `한글 번역 중… 3/17`).
  - 완료된 장은 IndexedDB(`cb-commentary` / `trans`, 키 `주석|책|장`)에 저장해 다음에 누르면 즉시 전환됩니다.
  - 네트워크 오류·429 제한이면 안내와 「다시 시도」·「원문 보기」를 보여 주고, 「구글 번역으로 열기」
    (앞부분 1,500자를 구글 번역 페이지로 보내고 전체 원문을 클립보드에 복사)와 「복사」를 함께 둡니다.
- 서비스워커(`sw.js`)는 `/commentary-extractor/` 요청을 가로채지 않습니다(주석 캐시는 `js/commentary.js`가 담당).

## 파일

```
app/
  index.html            화면 뼈대(툴바·목차·시트들)
  app.css               테마·본문·목차·시트 스타일
  js/store.js           IndexedDB 본문 캐시 + localStorage 메모/설정
  js/api.js             역본 정의·URL·r.jina.ai 큐·파서·대한성서공회 검색
  js/app.js             화면 로직(목차·대조·메모·검색·백업·PWA 설치 안내)
  js/hymn.js            찬송가 화면(목차 검색·가사·곡 정보) · hymn.hanoon.app 파서·캐시
  js/commentary.js      원문 주석(칼빈·카일·델리치·매튜 헨리) · 한글 번역(무료 구글 번역)·캐시
  data/books.js         66권 목차 데이터(권별 장 수·장별 절 수만, 본문 없음)
  data/hymns.js         새찬송가 645장 목차(번호·제목·주제만, 가사/악보 없음)
  sw.js                 오프라인 셸 캐시
  manifest.webmanifest  PWA 매니페스트
  icons/                앱 아이콘(SVG·192·512·maskable·apple-touch)
tests/test_app.py       Playwright 전체 검증(실제 본문 로딩 포함)
tests/test_live.py      배포본 라이브 검증(200·목차·3단 대조·PWA·오프라인·콘솔 오류)
tests/test_live_audio.py  배포본 낭독 검증(AI 성우 재생·절 표시·기기 음성 대체·역본 배지·가로 넘침)
tests/test_hymn.py     찬송가 검증(검색·가사·후렴·곡 정보·악보 링크·낭독 충돌·가로 넘침)
report-images/          검증 스크린샷
```

## 로컬에서 열기

```bash
cd work/bible-study/app
python3 -m http.server 8000
# http://localhost:8000/
```

## 검증

```bash
cd work/bible-study
LD_LIBRARY_PATH=/workspace/.browserlibs/usr/lib/x86_64-linux-gnu python3 tests/test_app.py
# 배포본 검증
LD_LIBRARY_PATH=/workspace/.browserlibs/usr/lib/x86_64-linux-gnu python3 tests/test_live.py https://cheonsan1.github.io/hssense_bible/
# 배포본 낭독 검증(스크린샷 report-images-live/audio-*.png)
LD_LIBRARY_PATH=/workspace/.browserlibs/usr/lib/x86_64-linux-gnu python3 tests/test_live_audio.py https://cheonsan1.github.io/hssense_bible/
# 찬송가 검증(스크린샷 report-images-live/hymn-*.png)
LD_LIBRARY_PATH=/workspace/.browserlibs/usr/lib/x86_64-linux-gnu python3 tests/test_hymn.py https://cheonsan1.github.io/hssense_bible/
```

390×844(아이폰)와 1280×800에서 목차 66권·초성 필터, 개역개정·새번역·BHS(원어)·ESV·
NA28 로딩, 3단/2단 정렬, 메모·형광펜·백업/복원, 검색(내 기록·저장 본문·대한성서공회),
테마·글자 크기·순수 읽기·설치 안내, 오프라인 재열기, 콘솔 오류 0건을 확인합니다.

## 알아 둘 것

- 메모·형광펜·설정은 이 기기의 브라우저 저장소(localStorage)에 있습니다. 기기를 바꾸거나
  앱 데이터를 지우면 사라지므로 JSON 백업을 권합니다.
- 파일을 고쳐 다시 올릴 때는 `sw.js`의 `CACHE` 이름(`cb-shell-v9` → `v10` …)과 `index.html`의
  `?v=` 쿼리(`?v=9` → `?v=10`)를 함께 올려야 이미 설치한 사람이 새 화면을 받습니다. 지금은 `v12`(BHS·NA28 대체 경로, 태국어 표준역 THSV11 추가).
- 성경 본문 저작권은 각 출판사(대한성서공회·Thailand Bible Society·Crossway 등)에 있습니다.
  개인 묵상용으로 읽고, 본문을 대량으로 복제·배포하지 않습니다.
- 앱 아이콘·글꼴은 기기 기본 글꼴을 사용합니다(Noto Serif CJK가 있으면 명조로 보입니다).
