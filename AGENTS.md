# MY ARCADE 개발 가이드

## 프로젝트 구조

- `index.html`은 포털, `lobby.html`은 게임 공통 온라인 대기실이다.
- `games/6nimmt/`에는 게임 진입점, 순수 규칙 엔진, 화면 제어, 스타일, 배치 효과가 있다.
- `shared/`에는 포털 등록 정보, 테마, 익명 인증, 방 API, Realtime 수신, Mock 어댑터와 오디오가 있다.
- `supabase/migrations/`는 공통 데이터/RLS, 게임 규칙, RPC로 순서가 나뉜다. 브라우저에는 게임용 함수와 자신에게 허용된 읽기 권한만 부여한다.
- `assets/`는 정적 이미지, `tests/`는 JavaScript 및 PostgreSQL 검증이다.

## 공통 모듈과 신규 게임

1. `games/<id>/index.html`에 게임 진입점을 만든다. 게임 목록과 대기실로 돌아가는 상대경로 링크를 제공한다.
2. `shared/catalog.js`에 게임 ID, 카드 정보, 지원 인원과 모드, 썸네일 및 경로를 추가한다. 포털은 첫 등록 게임을 추천 영역에 표시한다.
3. 대기실에는 `lobbyBackend(mode)`를 사용한다. 어댑터는 `profile`, `nickname`, `snapshot`, `command`, `watch`를 제공한다. 링크의 `game`, `code`, `mode`를 유지한다. `reconcile`로 Realtime 알림을 한 번에 한 스냅샷 요청으로 수렴시킨다. 브라우저 제스처에서 `gameAudio().unlock()`을 호출한다.
4. 온라인 등록 시 새 SQL migration으로 `arcade_games`에 ID와 기본 설정을 등록한다. 해당 게임에 한정된 상태 초기화, 검증, 스냅샷 투영을 서버 디스패치와 Mock 어댑터에 연결한다. 각 경기의 문서 상태와 비공개 좌석 데이터를 분리한다. 게임마다 다른 좌석 제약이 필요하면 게임 ID에 따라 설정 검증기를 선택한다.
5. 오프라인 규칙은 DOM이나 Supabase 의존성 없이 테스트할 수 있어야 한다. SQL과 JavaScript가 동일한 규칙을 유지하도록 배치 순서, 강제 줄 선택, 점수 및 순위 테스트를 갱신한다.

## 배포 및 보안

- GitHub Pages에서 빌드 없이 실행하고, 하위 경로에서 바로 접속할 수 있도록 자산·링크를 상대경로로 작성한다. 이미지와 애니메이션은 브라우저에서 처리한다.
- Supabase 연결은 설정된 온라인 모드에서 지연 로드한다. 익명 인증 및 Presence, RLS와 서버 판정을 사용한다. 방 ID와 일치하는 회원만 구독하고, 게임 명령은 방 잠금과 좌석, 라운드, 경기 ID를 검사한다.
- 게임 전용 Supabase의 공개 Project URL과 Publishable Key만 프런트엔드에 둔다. INNOUT의 리포지토리, 사용자, 키, 인프라를 사용하지 않는다.
- 보유 카드 및 확정 전 선택은 공개 스냅샷이나 Realtime에 넣지 않는다. NPC 함수에는 자기 손패, 공개 보드·기록, 상대 수만 전달한다. 서버 쿼리와 정책은 새 migration 파일에서 수정한다.
- 네트워크 알림은 의미 있는 변경으로 제한한다. 권한 있는 DB 관리자만 만료 정리를 예약한다.

## 운영 자동 배포

- `main`이 GitHub Pages와 Supabase의 운영 소스다. Pages는 `main`의 루트를 게시한다. Supabase는 게임 전용 `arcade-games`의 GitHub Integration으로 루트의 `supabase/`를 읽는다. Deploy to production을 켜고 Automatic branching을 끈 구성을 유지한다.
- 운영에 배포된 SQL은 수정하거나 재실행하지 않는다. 새 버전의 migration을 추가하고 로컬에서 테스트한다. 운영에는 GitHub Integration이 migration 이력에 없는 버전만 적용한다.
- 공개 페이지와 백엔드의 배포 완료 시점은 다를 수 있다. 호환 DB 변경을 먼저 배포하고 적용을 확인한 다음 그 변경을 사용하는 UI를 활성화한다.
- `main`에 반영한 뒤 Pages의 배포 SHA와 Supabase의 Deployments 및 migration 이력을 확인한다. 별도 배포용 GitHub Actions, DB 비밀번호, Secret Key, Service Role Key를 추가하지 않는다. 운영 Auth 설정은 Supabase 대시보드에서 관리한다.
- 실제 검증에는 독립 브라우저 프로필을 사용한다. Mock은 `mode=mock`으로 열고 같은 출처의 두 탭에서 확인한다. 실서버 익명 세션은 방을 만들거나 참가할 때 생성한다.

## 변경 및 검증

- 기존 2인 + NPC 4명, NPC별 난이도·이름, 플레이어 색, 순차 배치와 효과, 소리 토글, 속도, 최종 순위를 보존한다.
- `npm test`로 오프라인 규칙과 Mock을 확인한다. `npm ci && npm run test:sql`로 임시 PostgreSQL에서 RPC와 RLS를 검증한다.
- 포털에서 320px 이상 화면, 키보드, 모바일 터치, 싱글·로컬, 새 탭 두 개를 사용하는 Mock, 직접 URL 접속과 새로고침을 확인한다. 실제 Supabase 환경이 준비된 뒤에는 서로 다른 세션의 Realtime 및 재접속도 확인한다.


## 젝스님트 실시간 입력과 연출

- `arcade_command`의 방 잠금 안에서 서버 마감, 입력, NPC 대체, 방장 이전을 판정한다. 익명 사용자 본인의 `pulse`만 좌석 활동 유예를 갱신한다. Presence는 화면 표시를 위한 신호다.
- `pulse`는 입력 마감, 자동 대체 동작, 좌석 유예 갱신 시에만 실행한다. 30초 유예에서 정상적인 좌석의 갱신은 약 15초 간격이며 점수·상태가 바뀔 때 방 버전을 올린다. 카운트다운 막대는 브라우저에서 그린다. 참가 브라우저가 없으면 다음 복귀 요청에서 진행을 이어간다.
- `presentation.js`는 공개 이벤트를 이용해 공개, 정렬, 카드 비행, 벌점 및 착지를 보여 준다. `match-events.js`의 다시보기는 완료 라운드의 공개 상태와 이벤트만 넘긴다. 서버의 timed input 여유와 느린 연출 최대 시간을 함께 검증한다.
- 회귀 테스트에 동일한 라운드/슬롯의 중복 동작, 서버 만료 후 자동 제출과 강제 줄 선택, 좌석 복귀, 공개 이벤트에 기반한 벌점 및 다시보기를 포함한다.
