# MY ARCADE 개발 가이드

- GitHub Pages에서 실행하는 정적 HTML/CSS와 브라우저 ES 모듈이다. 포털은 `index.html`, 대기실은 `lobby.html`, 게임은 `games/<id>/index.html`에서 시작한다. 링크와 자산 경로는 Pages 하위 경로에서도 열리도록 상대경로로 쓴다.
- 게임 등록과 출시 상태는 `shared/game-catalog.js`에서 관리한다. 신규 게임은 독립 디렉터리에 구현하고 등록 항목에 정적 진입점과 필요한 대기실·Mock 로더를 연결한다. 포털은 `released` 게임만 공개한다. [등록 절차와 코드 맵](docs/arcade-core.md)
- 공통 인증과 방 RPC는 `shared/{auth,lobby,supabase}.js`, 연결·재동기화는 `shared/{realtime,reactions}.js`에 있다. 공통 UI와 설정은 `shared/{arcade.css,player-preferences.js,page-scope.js}`에 있다. 게임별 규칙, NPC, 아이템, 경기 설정, 비공개 정보 투영은 게임 모듈이 맡는다.
- 변경할 게임의 `AGENTS.md`와 진입점부터 읽고, 빌드·테스트·호출 경로가 직접 연결된 모듈을 추가로 확인한다. 게임 간 import를 두지 않는다. 공용 모듈에서 게임으로 향하는 연결은 카탈로그의 지연 로더를 사용한다. 기존 게임의 URL, 저장 키 호환성, 디자인, 룰을 보존한다.
- `npm ci` 후 `npm test`로 전체 JavaScript를 확인한다. `npm run test:core`, `npm run test:6nimmt`, `npm run test:mock`으로 좁혀 실행할 수 있다. 공통 동작 변경은 전체 테스트와 브라우저 흐름을 확인한다. `npm run test:sql`은 배포 대상 SQL, `npm run test:sql:draft`는 임시 DB의 추가 초안을 검증한다. 브라우저 명령은 코드 맵에 있다.
- 온라인 경기의 권한과 행동은 서버가 검증한다. 유저 본인만 자기 손패와 비공개 정보를 읽으며 NPC는 자기 손패와 공개 정보를 사용한다. 익명 플레이어와 관리자 세션은 분리한다. 브라우저에는 게임 전용 프로젝트의 공개 URL과 Publishable Key만 둔다.
- Pages와 운영 Supabase의 배포 소스는 `main`이다. Supabase GitHub Integration은 루트의 `supabase/`를 읽으며 자동 브랜칭은 끈다. 이미 배포된 SQL은 편집하거나 수동으로 재실행하지 않는다. 승인 전에는 검토 SQL을 `docs/sql/`에 둔다. 호환 DB를 먼저 검증하고 프런트엔드를 이어서 검증한다. 별도 운영 비밀 값이나 배포 워크플로를 추가하지 않는다. [운영 설정](README.md#운영-배포) · [관리자 인수인계](docs/admin-setup.md)
- 안정적인 배포 URL의 모듈을 이동하거나 내보내는 이름과 데이터 형식을 바꿀 때는 직전 배포의 캐시 호환 모듈을 유지하고 `tests/browser.py --previous-url`로 전환기를 검증한다. 기존 호환 진입점은 신규 코드에서 사용하지 않는다.
