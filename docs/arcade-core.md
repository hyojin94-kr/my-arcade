# ARCADE CORE 코드 맵

## 실행 흐름과 책임

브라우저는 포털에서 카드 메타데이터와 이미지부터 읽는다. 게임을 여는 일반 링크는 해당 디렉터리의 페이지와 ES 모듈만 읽는다. 대기실은 선택한 게임의 옵션 모듈을 가져오며, Mock 경기 상태는 해당 방이 실제로 만들어지거나 경기 스냅샷을 읽을 때 로드한다. 일반 링크와 직접 접속, 새로고침, 뒤로 가기는 Pages의 기존 하위 경로에서 작동한다.

| 책임 | 코드 |
| --- | --- |
| 포털, 등록 정보, 출시 상태 | [index.html](../index.html), [portal.js](../shared/portal.js), [game-catalog.js](../shared/game-catalog.js) |
| 익명 플레이어와 관리자 세션 | [auth.js](../shared/auth.js), [supabase.js](../shared/supabase.js) |
| 초대 코드·대기실·준비·방장·방 목록 | [lobby.html](../lobby.html), [lobby-page.js](../shared/lobby-page.js), [room-rules.js](../shared/room-rules.js), [lobby.js](../shared/lobby.js), [mock.js](../shared/mock.js) |
| 재접속과 변경 동기화, 감정표현, 사용량 | [realtime.js](../shared/realtime.js), [reactions.js](../shared/reactions.js), [usage.js](../shared/usage.js) |
| 공통 색상·버튼·패널·폼·포커스 | [arcade.css](../shared/arcade.css), [lobby.css](../shared/lobby.css), [dom.js](../shared/dom.js) |
| 레이아웃·전체화면·공통 저장·오디오·종료 | [player-preferences.js](../shared/player-preferences.js), [audio-core.js](../shared/audio-core.js), [page-scope.js](../shared/page-scope.js) |
| 젝스님트 규칙·아이템·NPC·온라인 투영 | [rules.js](../games/6nimmt/rules.js), [items.js](../games/6nimmt/items.js), [npc.js](../games/6nimmt/npc.js), [mock-room.js](../games/6nimmt/mock-room.js) |
| 젝스님트 설정과 타이머 | [lobby-options.js](../games/6nimmt/lobby-options.js), [room-settings.js](../games/6nimmt/room-settings.js), [house-settings.js](../games/6nimmt/house-settings.js), [play-settings.js](../games/6nimmt/play-settings.js), [preferences.js](../games/6nimmt/preferences.js) |
| 젝스님트 화면·카드·기록·튜토리얼·효과 | [play.js](../games/6nimmt/play.js), [game.css](../games/6nimmt/game.css), [presentation.js](../games/6nimmt/presentation.js), [match-events.js](../games/6nimmt/match-events.js), [tutorial.js](../games/6nimmt/tutorial.js), [audio.js](../games/6nimmt/audio.js) |

## 새 게임 등록

1. `games/<id>/index.html`과 게임 전용 CSS, 순수 규칙 엔진을 구현한다. 포털에는 상대경로 링크로 복귀하고, 온라인 지원 시 방 링크는 `roomLink()`로 만든다. 기존 게임 디렉터리와 직접 연결하는 import를 두지 않는다.
2. `shared/game-catalog.js`에 고유 ID, 이름과 설명, 썸네일, 인원 표시와 `seatLimits`, `modes`, `npc`, `tutorial`, `path`, `status`를 등록한다. 사용 가능한 `status`는 `development`, `testing`, `released`다. 게임 실행 진입점은 `path`가 가리키는 HTML이다. 개발·테스트 링크는 직접 연다.
3. 공통 대기실 내 게임별 화면이 필요하면 `loadLobby`에 동적 import를 제공한다. 선택적으로 `mountCreate(container)`가 생성 옵션을 읽는 함수, `mountSettings(container, settings, draft, memberCount, changed)`가 설정을 읽는 함수를 반환한다. `roomSummary`, `directorySummary`, `npcLabel`, `directoryFields`, `protocol`, `finishedPulseDelay`는 사용하는 게임에서 구현한다. 공용 방 데이터에는 최소한 실제 좌석 수 `humans`가 필요하다. NPC를 쓰면 목록은 `npcs`에 제공한다.
4. Mock을 제공하면 `loadMock`에 동적 import를 제공한다. 어댑터는 `createSettings(payload)`, `cleanSettings(payload)`, `start(room)`, `projectMatch(room, viewer)`, `command(room, viewer, action, payload)`를 구현한다. 재대결 부가 상태는 선택적인 `beforeRematch`, `rematch`에서 처리한다. 일반 행동은 필요한 경우 `{ rejected }`를 반환한다. 주기적 상태 유지에는 기존 `{ pulse, persist, match }` 반환을 사용한다. 공용 Mock이 방 단위 원자적 갱신, 준비·방장 검증, 저장과 코드 관리를 담당한다.
5. 공통 환경설정의 기존 키는 레이아웃, 소리 토글, 감정표현을 보존한다. 게임별 데이터는 `gamePreferenceKey(id)`로 버전을 구분한다. 6nimmt는 기존 속도·배치 예상 값을 읽고 새 범위에 기록한다. Mock은 기존 저장 형식을 읽고 방의 `game`과 코드로 상태를 찾아 서로 다른 어댑터의 상태를 섞지 않는다. Mock 원본 저장소에는 디버그 목적으로 전체 상태가 있다.
6. 브라우저 종료 처리는 `createPageScope()`의 신호에 정리 함수를 연결한다. 독립 페이지가 끝날 때 타이머, 구독, 오디오를 해제하고 대기 중인 작업의 UI 적용을 조기에 끝낸다. 뒤로 가기 캐시 복원은 `pageshow`에서 새 스냅샷을 읽는다. JS 모듈 분리와 정적 경로의 페이지 생명주기를 함께 사용한다.
7. 온라인 모드 출시는 게임별 서버 초기화·행동 검증·스냅샷 투영을 승인된 마이그레이션으로 제공한 뒤 진행한다. 데이터 격리 계약은 [Supabase 검토](arcade-core-supabase.md)에 있다.

## 테스트 명령

| 범위 | 실행 |
| --- | --- |
| 전체 JavaScript | `npm test` |
| 공통 인증·등록·환경설정·감정표현·관리자·종료 | `npm run test:core` |
| 젝스님트 규칙·NPC·타이머·변형·아이템 | `npm run test:6nimmt` |
| 방 생성, 두 참가자, 복귀·재대결 | `npm run test:mock` |
| 운영 마이그레이션과 RPC/RLS | `npm run test:sql` |
| 검토 중인 계약의 임시 PostgreSQL 실행 | `npm run test:sql:draft` |
| NPC 자동대전 | `node scripts/benchmark-npc.js --games 40 --seed 20261201` |

Node 22 이상과 Python 3을 사용한다. PostgreSQL 테스트는 `npm ci` 후 실행한다. 헤드리스 UI 검증에는 Python Playwright와 Chromium이 필요하다. 먼저 `npm run dev -- --port 3000`을 실행한 뒤 `npm run test:browser -- http://127.0.0.1:3000/ --check-core`를 호출한다. Chrome 실행 파일은 `--chromium`으로 지정할 수 있으며 화면 비교용 이미지는 `--screenshots <경로>`로 저장한다. Pages 하위 경로를 재현하려면 체크아웃의 상위 디렉터리를 로컬 HTTP 서버로 열고 `/my-arcade/`를 전달한다.
