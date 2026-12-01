# LIFELINE 개발 진행

- 기준 `main`은 `2dda5d355cba0801abd6c6a9a0bba3a088846b1a`다.
- 재사용 기준은 `479728c07a76963c76e9f40280702815da4e26c7`다. [연결선 Draft PR #2](https://github.com/hyojin94-kr/my-arcade/pull/2)
- 개발 브랜치는 `feature/lifeline`이다. 최신 커밋은 `git log -1 --oneline feature/lifeline` 또는 [원격 브랜치](https://github.com/hyojin94-kr/my-arcade/tree/feature/lifeline)에서 확인한다.
- [LIFELINE Draft PR #3](https://github.com/hyojin94-kr/my-arcade/pull/3)은 검토용이다.

| 단계 | 커밋 또는 검증 |
| --- | --- |
| 기존 개발 자산 재사용 및 독립 모듈 | `12a5fab` |
| 가변 규칙 엔진 | `ba68bf9` |
| 커스텀 규칙 편집기와 프리셋 | `b5fb08f` |
| 로컬 플레이와 단일 NPC | `f7861be` |
| ARCADE CORE 대기실과 Mock | `0f2fd08` |
| 검토용 서버 SQL | `b06cca9` |
| 최종 검증과 마무리 | JavaScript 45개, PostgreSQL 운영 마이그레이션 및 두 후보 조합, LIFELINE과 기존 젝스님트 Chromium 검증 통과 |

## 동작 범위

연결선의 카드 디자인, 펠트 테이블, 배치 효과, 터치·드래그·키보드 입력, 반응형 레이아웃, 합성음과 저장·복구를 재사용했다. 카탈로그 ID와 저장 키는 `lifeline`이다. 1–5인 로컬 플레이, 기기를 넘길 때 손패 가림, NPC 혼합 좌석, 팀 결과와 마지막 턴 다시보기를 지원한다. NPC는 자기 손패와 공개 정보만 사용한다.

방장은 카드 범위, 인원별 초기 손패, 보충 시점, 1–9개 줄의 개수·방향·시작 수, 역방향의 정확/범위 조건, 교차의 홀짝과 간격, 턴당 제출 수와 종료 조건, 공용 충전, 협력 신호, 제한시간을 바꿀 수 있다. 로컬과 대기실에서 이름 있는 프리셋을 저장하거나 불러오고 기본값을 복원할 수 있다. 방 참가자는 현재 규칙을 볼 수 있고 경기 시작 후에는 규칙이 고정된다. 검증기는 카드 부족, 좌석과 손패의 충돌, 시작 배치 불가, 어떤 줄에도 도달할 수 없는 카드 범위를 거부한다. 임의로 섞인 손패와 경기 중 선택에 따라 팀이 막힐 수 있다.

[검토 SQL](sql/lifeline.draft.sql)은 기존 방·리스·정보 투영을 활용한다. PGlite의 실제 PostgreSQL 엔진으로 JS와 같은 판정, 타이머 만료, NPC, 재대결, 방장·좌석 권한, 버전·방·경기 격리와 손패 보호를 검증했다. Mock은 같은 브라우저의 여러 탭에서 동기화되며 전체 상태는 테스트용 브라우저 저장소에 있다.

## 검증과 재개

- Chromium에서 기본 시작·결과, 규칙 변경, 프리셋, 저장 복구, 키보드·드래그·터치, 모바일 세로·가로, 두 사람의 손패 가림, NPC와 제한시간을 확인했다.
- Mock 두 탭에서 방 생성·참가·방장 설정·준비·게임 시작·턴 공유·새로고침 후 복구를 확인했다. 방 갱신으로 열어 둔 규칙 안내가 접히던 문제는 공개 안내와 방장 편집기의 열림 상태를 같은 방에서 유지하도록 수정했다.
- 기존 젝스님트의 JavaScript, Chromium 공통 흐름, PostgreSQL 배포 마이그레이션이 통과했다. LIFELINE 후보와 공통 다중 게임 후보를 함께 적용한 임시 DB에서도 기존 젝스님트 검증이 통과했다.
- 남은 온라인 단계는 격리된 Supabase 프로젝트에서 실제 Auth·Realtime과 다중 세션 재접속을 확인하는 것이다. 운영 적용은 별도 검토·승인 이후 단계다.

새 Codex 채팅에서 `hyojin94-kr/my-arcade`를 열고 `git fetch origin`을 실행한다. 이미 로컬 브랜치가 있으면 `git switch feature/lifeline`, 원격만 있으면 `git switch --track origin/feature/lifeline`을 사용한다. 아래 명령으로 재검증하고 직접 진입점 `/games/lifeline/` 또는 Mock `/lobby.html?game=lifeline&mode=mock`을 연다.

```sh
npm ci
npm test
npm run test:sql
node tests/supabase.pg.js --lifeline-draft --core-draft
npm run dev -- --port 3000
```

개발 서버가 실행 중인 상태에서 Chromium 흐름을 확인한다. Pages 하위 경로를 재현하려면 저장소의 상위 디렉터리를 HTTP로 열고 URL에 `/my-arcade/`를 붙인다.

```sh
python3 tests/lifeline-browser.py http://127.0.0.1:3000/
npm run test:browser -- http://127.0.0.1:3000/ --check-core
```

## Phase 1 카드 테이블 개선

Phase 1의 시작점은 `e8bfcd05ac7972f3f9aac50798f639231a83db39`다. 같은 브랜치와 Draft PR #3에서 작업했다. [전후 및 플레이 장면 캡처](lifeline/phase-1/screens.md)

| 단계 | 작업 커밋 |
| --- | --- |
| 통일된 세로형 카드와 오프셋 스택 | `1af7b1c` |
| 1–9줄 테이블, 4줄 균형 배치, 플레이어 좌석과 드로우 더미 | `70758e5` |
| 마우스·터치 드래그 및 Mock 후보 더미 프리뷰 | `de16f89` |
| 모든 좌석의 제출, 덱 보충 및 손패 재배치 연출 | `1278926` |
| 방향별 구역, 모서리 숫자 및 브라우저 검증 | `4b3b083` |

카드 더미는 최근 카드 4장을 오프셋으로 쌓고 이전 층을 압축해서 표시한다. 전체 공개 기록과 규칙, 저장 키, 기본 손패 순서는 유지된다. 내 좌석은 손패 옆에 표시되며 다른 좌석은 화면 너비와 인원수에 따라 펠트 위쪽과 양옆에 배치된다. 모바일 가로에서는 테이블과 손패가 나란히 놓인다.

드래그 후보 전송은 Mock 방에서만 사용한다. 같은 브라우저의 방·경기별 BroadcastChannel에 `{roomId, matchId, playerId, turn, lane}`을 전송하며, `lane: null`은 정리 상태다. 합법적인 후보가 160ms 유지됐을 때만 보내고, 같은 후보에서의 포인터 이동은 전송하지 않는다. 수신기는 방·경기·현재 턴·멤버·좌석·더미 범위를 검사하고, 프리뷰를 1.6초 후 또는 확인된 행동과 턴 변경 시 제거한다. 후보 확인에 필요한 좌표와 카드 숫자는 브라우저 안에 머무른다. 프리뷰 전송에는 데이터베이스 쓰기, RPC, 폴링과 하트비트가 없다. 같은 출처의 Mock 통신은 운영 온라인 권한을 대신할 수 없으므로, 운영 Supabase 프리뷰 활성화와 권한 실검증은 후속 단계다.

카드 비행은 확정된 공개 기록을 기준으로 재생하며 경기 상태가 먼저 적용된다. 보충 시점과 수량은 공개 덱·좌석 수량과 확정 행동의 차이로 복원한다. 자신의 새 카드만 손패에서 뒤집어 공개하고 다른 좌석에는 카드 뒷면이 이동한다. 순차 연출의 대기열이 길어지면 최신 일부 동작을 재생하며, 새로고침·재접속은 현재 테이블을 바로 복원한다.

### Phase 1 검증과 재개

- JavaScript 47개, 기존 LIFELINE 브라우저, Phase 1 브라우저, 기존 젝스님트 `--check-core` 브라우저, 공통·LIFELINE SQL 후보 조합의 임시 PostgreSQL 검증이 통과했다.
- Chromium 1440×900, 390×844, 844×390에서 4열, 카드 비율과 같은 카드 색상, 실제 마우스·터치 드래그, 취소 복귀, 역방향 강조, 손패 재사용, 덱 보충과 뒤집기, NPC 및 상대 착지를 확인했다.
- Mock 두 탭의 전송 데이터와 중복 억제, 후보 변경과 만료, 추가 카드 필드가 있는 비정상 메시지 거부 및 새로고침 후 중복 재생 방지를 확인했다. 같은 출처에서 이전 커밋으로 만든 경기를 복구하고 프리셋을 불러왔다.
- 재개할 때 `git fetch origin` 및 `git switch feature/lifeline`으로 이어서 작업한다. 실행 중인 개발 서버에 `python3 tests/lifeline-phase1.py http://127.0.0.1:3000/`을 사용한다. `--screenshots <경로>`로 화면을 저장하고, 같은 출처에서 기준 커밋을 별도 하위 경로로 열었다면 `--baseline <URL>`을 함께 실행한다.
- Phase 2에는 최소 제출 수 UI, 더미 hover·터치 기록, 손패 정렬과 보충 카드별 강조, 플레이어별 이전 턴 테두리, 협력 신호와 행동 기록 세부 연동, 상단 및 모바일 최종 마감을 남긴다.

## Phase 2 정보 표시와 플레이 편의성

시작점은 `dc68260095d8a4f518c90f0e7445a91b3de0a412`다. Phase 1의 JavaScript 47개와 Chromium 브라우저 테스트를 기준선에서 다시 실행했다. 현재 카드 층마다 제출자와 턴을 연결했고, 더미별 최근 네 행동을 hover 또는 기록 버튼으로 확인할 수 있다. 다음 작업은 턴 종료 조건과 손패 옵션이다.

본인 차례의 최소 제출·남은 제출 안내와 턴 종료 버튼을 기존 판정 함수에 연결했다. 다른 참가자의 턴에는 자신의 제출 안내를 숨긴다.

손패는 배분 순서가 기본이며 오름차순·내림차순을 개인 환경설정에 기록한다. 이동 중에는 정렬을 잠시 비활성화한다. 카드 공개가 끝나면 새로 추가된 본인 카드에만 짧은 아이보리 강조를 표시한다.

협력 신호를 줄별로 묶고 현재 턴의 실제 잔여 횟수를 표시한다. 최신 신호는 보낸 좌석과 요청한 더미에 같은 색으로 표시되며 짧게 만료된다. 역방향 후보와 착지 기록은 엔진이 확정한 배치 종류에서 가져온다.

1440×900·390×844·844×390에서 실제 플레이 화면을 확인했다. 빈 더미의 자동 hover를 제거하고, 협력 신호 설명은 카드 숫자와 입력 영역을 피하도록 최근 행동 줄에 옮겼다. 기존 회귀와 Phase 2 집중 브라우저에서 두 동작을 확인했다.

### Phase 2 검증과 재개

| 단계 | 작업 커밋 |
| --- | --- |
| 카드별 지속 테두리와 더미 공개 기록 | `a00882c` |
| 최소 제출 및 턴 종료 안내 | `92e67c6` |
| 손패 정렬 및 보충 카드별 강조 | `b51c82d` |
| 협력 신호와 역방향 효과 | `dd2e12f` |
| 반응형 마감과 Phase 2 브라우저 검증 | `c99addd` |

더미 기록은 hover 또는 별도 기록 버튼으로 최근 네 행동을 표시한다. 현재·직전 턴의 카드 층마다 제출자 색이 연결되고, 착지 강조와 별도로 약해진다. 보충 강조는 카드 번호에 연결되며 1초 후 사라진다. 새로고침에서는 현재 손패와 공개 기록만 복원한다. 손패 순서는 같은 게임 환경설정 키의 `handOrder`에 저장한다. 추가 설정이 없는 기존 데이터의 기본값은 배분·보충 순서다.

JavaScript 47개, 기존 LIFELINE 브라우저, Phase 1 및 Phase 2 브라우저, 젝스님트 `--check-core`, 임시 PostgreSQL의 공통·LIFELINE 후보 SQL 조합을 검증했다. 기준 Phase 1의 저장 경기·프리셋을 복구했고, PC와 모바일 세로·가로의 화면을 비교했다. [전후 비교와 Phase 2 실제 플레이 캡처](lifeline/phase-2/screens.md)

`git fetch origin`과 `git switch feature/lifeline` 후 `npm run dev`를 실행한다. `/games/lifeline/`로 진입하거나 `python3 tests/lifeline-phase2.py http://127.0.0.1:3000/`으로 검증한다. `--screenshots <경로>`를 추가하면 WebP 자료를 다시 캡처한다. 남은 온라인 작업은 격리된 Supabase 환경의 Auth·Realtime, 실제 프리뷰 권한과 재접속 및 출시 검증이다.

## 온라인 통합 및 출시 준비

기준 브랜치는 `feature/lifeline`, SHA는 `f507ea5fc4bb1dfe6930b676a587cb9c18e6ffdb`다. GitHub Pages가 `main`의 `2dda5d355cba0801abd6c6a9a0bba3a088846b1a`를 게시 중이며, 해당 커밋의 Supabase Preview 검사는 성공했다. 개발 브랜치의 검사는 건너뛰었다. 운영 Auth 설정과 기존 공개 방 목록은 읽기 요청에 200을 반환했으며, 운영 DB 이력은 현재 자격 증명으로 조회할 수 없다.

서버는 배포 직후 LIFELINE 신규 방을 기본 차단한다. 카드·턴·신호 RPC가 호출자용 경기 투영을 함께 반환하고, 이미 적용한 Realtime 방 revision은 중복 조회를 피한다. 공동 방 채널의 읽기 권한은 회원으로 제한한다. 온라인 후보는 비공개 Realtime 수신과 Edge 검증·전송으로 분리했고, 공개 카탈로그의 기존 개발 상태와 운영 후보 플래그를 유지한다. 현재 격리된 실제 GoTrue·PostgREST·Realtime에서 브라우저를 검증 중이다.

기존 CLI의 DB 이미지 저장 공간 제약을 우회해 격리된 PostgreSQL 17.12, 실제 GoTrue·PostgREST·Supabase Realtime, Deno 후보 함수로 통합 검증을 완료했다. 별도 Chromium 세션에서 LIFELINE과 젝스님트 온라인, 9줄, 이탈·재접속, 비회원 구독과 직접 발신 거부가 확인됐다. 후보 기능을 끈 경기와 실제 Pages 자산을 사용한 캐시 전환기도 통과했다. [격리 실행, 적용 순서, 측정 및 롤백](lifeline-online-release.md)

현재 대상은 동일 Draft PR #3이며 검토 SQL과 Edge 소스는 `docs/sql/`에 있다. `bash scripts/stage-lifeline-release.sh <격리 작업 디렉터리>`로 로컬 적용 파일을 만들 수 있다.

## Free Plan 수동 백업 준비

온라인 구현 기준은 `0857b227a7cfa18dbfc62dee05dc6c0ea2e98e0c`다. 운영 관리자가 기존 마이그레이션 15개 버전이 `main`과 일치하며 `inconsistent_room_game`과 `inconsistent_active_match`가 각각 0이고, `command_ok`, `snapshot_ok`, `reactions_ok`, `realtime_ok`가 모두 참이라고 확인했다.

PostgreSQL 17.12의 격리된 DB 두 개에서 합성 Auth 사용자·연결 신원·관리자와 진행 중인 젝스님트 경기를 사용했다. 동일 스냅샷 기준의 `pg_dump`, 역할 덤프, 체크섬 검증과 선택 복원을 실행했다. 원본과 복원본의 앱·Auth 행 수, 15개 마이그레이션 기록, RPC, RLS, 권한, Realtime 게시 설정이 일치했다. 복원된 경기 스냅샷과 관리자 RPC가 응답했다. `npm test` 47개와 `npm run test:sql`도 통과했다. 복구 리허설 범위는 합성 데이터의 DB 복구다. 실제 운영 백업 파일, 호스팅 프로젝트 설정, Storage 파일 및 기존 Auth 세션의 복구 결과는 아직 확인할 수 없다.

운영 관리자는 [수동 백업·격리 복구 절차](lifeline-manual-backup.md)에 따라 체크섬, 복구 검증 및 기존 GitHub Integration 설정을 확인한다. 확인과 명시적 운영 승인 후에 [운영 적용 순서](lifeline-online-release.md#운영-적용-및-배포-순서)로 이어간다.

## 프로토타입 운영 적용 준비

이번 배포는 전체 운영 백업과 격리 복구 확인을 선행 조건으로 두지 않는다. 운영 관리자가 GitHub Integration의 기존 저장소, 작업 경로 `.`, 프로덕션 브랜치 `main`, Deploy to production 켜짐, 자동 브랜칭 비활성, 브랜치 한도 0을 확인했다. 운영 검증 뒤 프런트엔드와 정식 마이그레이션 파일을 함께 병합하는 순서다.

운영 DB 권한이 없는 환경에서 실행할 수 있도록 [SQL Editor 적용 파일](sql/lifeline-release/apply-from-sql-editor.sql)을 준비했다. 15개 기존 버전과 데이터 무결성을 확인하고 활성 경기가 있거나 필요한 잠금을 얻지 못하면 중단한다. 세 SQL과 원장 기록을 한 트랜잭션으로 적용한다. 격리 PostgreSQL에서 활성 경기 차단, 마지막 원장 기록 오류 발생 시 전체 롤백, 정상 적용, 중복 실행 차단을 검증했다. Supabase CLI dry-run은 적용 전 세 파일을, 적용 후에는 미적용 파일이 없음을 반환했다. 이 단계의 운영 SQL과 Edge 적용과 실제 온라인 검증은 대기 중이다. [운영 적용 순서](lifeline-online-release.md#운영-적용-및-배포-순서)

### GitHub Integration으로 백엔드 선배포

기존 Supabase GitHub Integration으로 백엔드를 먼저 적용하기 위해 [PR #4](https://github.com/hyojin94-kr/my-arcade/pull/4)를 `main`의 `c279c63ffdc0b15bc6a82ab6652cbc74fcf92b0c`로 병합했다. 이 PR에는 세 마이그레이션과 Edge 함수만 있다. Pages는 해당 커밋 게시에 성공했다. LIFELINE 포털 공개는 Draft PR #3에서 대기한다.

첫 자동 적용은 진행 중인 젝스님트 경기 때문에 첫 마이그레이션 `00800`에서 중단됐다. 공개 젝스님트 방 목록에서 진행 상태 1개를 확인했다. 실제 경기가 종료되면 GitHub Integration을 재시도한다. SQL Editor 적용과 백업 리허설은 생략한다.

운영자가 해당 방을 종료한 뒤 공개 진행 방 0개를 확인했다. Supabase 검사 API 재요청은 권한상 불가해 `main`의 `bcb2b8d998fc9f1bff4f151518c0e2b5016665a7`로 Integration을 다시 실행했다. Supabase와 Pages 검사가 성공했다. 운영 Edge 함수는 정식 origin 사전 요청에 204, 인증 없는 POST에 401, 다른 origin에 403을 반환했다. SQL Editor는 사용하지 않았다.

운영 관리자가 LIFELINE 신규 방만 허용했다. Draft PR #3 프런트엔드로 운영 Supabase를 검증했다. PC·모바일 독립 브라우저에서 익명 로그인, 방 생성·참가, 설정·준비·혼합 NPC, 제출·턴 종료·보충, 신호·감정표현, 중도 이탈·재접속, 게임 결과·재대결·방 폐쇄를 확인했다. 다른 참가자의 손패와 덱이 응답에 없었고, 젝스님트 방에 LIFELINE으로 참가하는 요청은 거절됐다. 같은 카드의 동시 제출은 200과 409로 나뉘었다.

후보 프리뷰는 참가자의 수신, 비회원 구독 및 직접 발신 거절, 잘못된 발신자와 카드 필드 거절, 배치 후 정리를 운영에서 확인했다. 테스트 1회에서 명령 RPC 32건, 스냅샷 34건, 후보 HTTP 4건, 수신한 후보 Broadcast 2건과 감정표현 1건을 기록했다. 여기에는 검증용 요청도 포함된다. 생성한 임시 방을 닫았다.

기존 젝스님트는 운영 Supabase에서 독립 익명 계정 2개로 비공개 방 생성·참가, 준비·시작, 각자 손패 및 카드 제출, 같은 경기 단계, 방 폐쇄를 확인했다. [프런트엔드 PR #3](https://github.com/hyojin94-kr/my-arcade/pull/3)을 병합해 포털 카탈로그와 온라인 대기실을 공개하고 검증을 마친 후보 프리뷰를 켰다.
