# LIFELINE 온라인 출시 준비

## 범위와 기준

`feature/lifeline`의 Draft PR #3에서 검증한다. 온라인 구현 기준은 `0857b227a7cfa18dbfc62dee05dc6c0ea2e98e0c`, 기준 `main`과 Pages 배포는 `2dda5d355cba0801abd6c6a9a0bba3a088846b1a`다. GitHub Pages API가 `main` 루트 게시를 반환했다. 해당 커밋의 Supabase Preview는 성공, Phase 2 기준 개발 커밋의 Preview는 건너뜀 상태였다. 기존 프로젝트의 공개 Auth 설정 및 젝스님트 방 목록은 조회 요청에 200을 반환했다. 운영자는 기존 마이그레이션 버전 15개가 `main`과 일치하며, 방·경기 연결 불일치 0건씩, 명령·스냅샷·감정표현·Realtime 확인 성공이라고 보고했다. Free Plan의 운영 백업과 격리 복구, Dashboard의 자동 브랜칭 및 Deploy to production 값은 운영 관리자가 확인할 항목이다. [PR #3](https://github.com/hyojin94-kr/my-arcade/pull/3) · [운영 구성](../README.md#운영-배포)

## 승인 전 격리 환경에서 실행

1. `supabase/config.toml`과 기존 `supabase/migrations/`를 별도 Supabase 작업 디렉터리로 복사한다. `project_id`에 이 로컬 환경만의 이름을 사용한다. 아래 스크립트가 순서가 있는 검토 파일과 Edge 함수를 해당 경로에 복사한다.
2. 해당 디렉터리에서 `supabase start`를 실행하고 필요한 경우 `supabase db reset --local`로 다시 적용한다. `supabase functions serve lifeline-intent --no-verify-jwt --env-file <로컬 설정 파일>`로 후보 서버를 시작한다. 로컬 설정 파일에는 `LIFELINE_ORIGIN=http://127.0.0.1:3000`을 사용한다. 함수는 PostgREST에 호출자 JWT를 보내 검증하고, 서비스 역할 키는 서버 런타임 변수에서만 읽는다.
3. 격리된 관리자 화면에서 LIFELINE의 신규 방 허용 상태로 바꾼다. 관리자 계정 fixture가 없는 로컬 DB는 DB 소유자 세션에서 `delete from arcade_private.creation_blocks where scope='lifeline';`로 테스트할 수 있다.
4. 웹 서버를 열고 로컬 Supabase 공개 키를 `ARCADE_TEST_SUPABASE_ANON_KEY`에 전달한다. 테스트는 사이트의 공개 설정만 루프백으로 대체하며 실제 Auth·REST·Realtime을 호출한다. `--preview`를 생략하면 게임이 후보 서비스 없이 작동하는 경로를 검증한다.

```sh
bash scripts/stage-lifeline-release.sh /path/to/isolated-stack
npm run dev -- --port 3000
python3 tests/lifeline-online.py http://127.0.0.1:3000/ http://127.0.0.1:54321 --preview
python3 tests/online-browser.py http://127.0.0.1:3000/ http://127.0.0.1:54321
```

## 적용 파일과 의존성

| 버전 | 검토 원본 | 적용 내용 |
| --- | --- | --- |
| `20261201000800_arcade_multi_game.sql` | [공통 다중 게임](sql/arcade-core-multi-game.draft.sql) | 방·게임·활성 경기 무결성, 기존 방 채널의 회원 전용 Broadcast 읽기와 감정표현 만료 검증 |
| `20261201000900_lifeline.sql` | [LIFELINE 서버](sql/lifeline.draft.sql) | 게임 등록과 신규 방 기본 차단, 기존 공개 RPC 시그니처 유지 및 `lifeline` 분기, 호출자별 공개 상태와 자기 손패 |
| `20261201001000_lifeline_intent.sql` | [후보 권한](sql/lifeline-release/20261201001000_lifeline_intent.sql) | 후보 수신 정책, 현재 경기·턴·버전·발신자·더미를 검증하는 읽기 전용 권한 함수 |
| `lifeline-intent` | [Edge 함수](sql/lifeline-release/edge/lifeline-intent/index.ts) | 브라우저 입력 필드 검증과 서버 측 비공개 Broadcast |

현재 검토 파일은 `docs/sql/`에 있다. 운영 마이그레이션 경로와 기존 `supabase/config.toml`의 변경은 없다. `00800`의 기존 데이터 외래 키 검증은 무결성 사전 확인과 운영 잠금 시간 검토 이후 별도 승인 작업이다. 새 행과 변경 행에는 즉시 제약이 적용된다.

후보 메시지는 `{roomId, matchId, playerId, turn, version, lane}`이다. 브라우저 요청의 발신 좌석은 JWT와 현재 좌석에서 서버가 결정한다. 후보 더미가 실제로 가능한지 검사할 때도 카드나 다른 손패를 응답으로 내보내지 않는다. 브라우저의 직접 Broadcast 쓰기를 거부하고 Edge만 비공개 채널에 게시한다. 첫 후보의 감지는 160ms, 표시 만료는 1.6초다. 이후 후보 변경은 클라이언트에서 약 1초 간격으로 병합한다. Edge에도 토큰별 1초 제한을 두며 이 제한은 함수 인스턴스 안에서 동작한다. 전역 분산 제한과 대규모 부하는 별도 검증 범위다. 후보 전송은 HTTP 요청과 읽기 검증을 사용하며 DB에 기록하지 않는다. 후보가 정지해도 반복 요청을 만들지 않는다.

## 운영 승인 이후 순서

1. [Free Plan 수동 백업 절차](lifeline-manual-backup.md)에 따라 운영 DB를 보관하고 격리된 로컬 환경에서 복구와 서비스 검증을 완료한다. 백업 시점과 복구 담당자를 기록한다. 적용 직전에 기존 프로젝트의 **Database → Migrations**와 [읽기 전용 사전 확인 SQL](sql/lifeline-release/preflight.sql)을 다시 조회한다. 기존 버전 15개가 최신 `main`과 일치하고 두 불일치 집계가 0이며 기존 명령·스냅샷·감정표현 RPC와 `arcade_rooms` Realtime 게시가 있는지 확인한다. 백업·복구 결과나 운영 승인이 없거나 불일치가 있으면 적용을 보류한다.
2. 기존 Supabase GitHub Integration의 작업 경로 `.`, 프로덕션 브랜치 `main`, 꺼진 자동 브랜칭 및 **Deploy to production**의 현재 값을 운영 관리자가 확인한다. 승인 뒤 위 버전명 그대로 `supabase/migrations/`에 추가한다. 프런트엔드보다 DB를 먼저 검증할 수 있도록 승인된 격리 체크아웃에서 관리자가 기존 링크 대상의 `supabase db push --linked --dry-run` 결과를 확인한다. 이 표의 세 버전만 미적용 상태라면 승인된 DB 적용을 진행한다. **Deploy to production**이 켜져 있는 경우 `main` 병합 시 GitHub Integration은 적용 이력을 기준으로 이미 적용된 파일을 건너뛴다.
3. 권한상 SQL Editor로만 진행해야 한다면 위 표의 원본 세 개를 `00800 → 00900 → 01000` 순서로 각각 실행한다. 마이그레이션 원장과 수동 적용 결과를 같은 변경 기록에 남기고, 기존 CLI 관리자가 이미 적용된 세 버전만 원장과 일치시키기 전에는 Integration이나 CLI가 같은 SQL을 다시 적용하지 않도록 한다. 성공 판정은 기존 두 RPC와 젝스님트 방 기능, 승인 전 LIFELINE 신규 방 차단, 후보 정책과 읽기 함수의 존재다.
4. 후보 기능을 출시할 경우 기존 프로젝트에 승인된 `lifeline-intent` 함수를 배포하고, `verify_jwt`를 함수 외부의 게이트웨이에서 끈다. 함수 안의 PostgREST가 실제 JWT와 해당 좌석을 검증한다. 공개 origin은 `https://hyojin94-kr.github.io`다. 운영 브라우저에 서비스 역할 키를 전달하지 않는다. 권한·구독 검증을 통과한 경우에만 `shared/config.js`의 `config`에 `lifelinePreview: true`를 추가한다. 후보 서비스 검증이 더 필요하면 그 플래그를 비워 두고 본 경기 출시를 진행할 수 있다.
5. 운영 관리자 승인 후 외부에 공유하지 않는 로컬 웹 작업 트리에서 LIFELINE 카탈로그의 두 출시 값을 임시로 켜고, 기존 프로젝트의 공개 키로 6nimmt와 LIFELINE 임시 방을 검증한다. 후보 기능도 검증한다면 이 비공개 기간에 Edge 함수의 `LIFELINE_ORIGIN`을 테스트 사이트 주소로 지정하고 검증 직후 운영 origin으로 복원한다. 관리자의 **신규 방 생성 제어**에서 LIFELINE만 허용하고, 두 독립 세션으로 Auth, 카드 제출·보충, 감정표현, 후보 경계, 재대결, 재접속, 방 폐쇄를 확인한다. 테스트가 끝나면 임시 방을 닫고 공개 전에는 다시 차단한다. 확인이 끝난 뒤 `shared/game-catalog.js`의 LIFELINE만 `status:'released'`, `modes.online:true`로 바꾼다. Draft PR #3을 검토 완료 상태로 전환하고 승인·병합한다.
6. Pages 배포 SHA와 운영 진입점, 캐시가 남은 탭과 새 탭을 확인한 다음 관리자에서 LIFELINE 신규 방을 허용한다. 젝스님트와 LIFELINE 방을 동시에 만들어 게임·방·좌석별 투영이 섞이지 않는지, 모바일과 PC에서 같은 경기 상태인지 확인한다. 기존 탭은 캐시 만료 또는 강력 새로고침으로 확인한다.

## 장애 복구

- 관리자 화면에서 LIFELINE의 신규 방 생성만 차단한다. 관리자 UI가 열리지 않으면 승인된 DB 관리자가 `insert into arcade_private.creation_blocks(scope) values ('lifeline') on conflict do nothing;`으로 같은 조치를 할 수 있다. 전역 차단은 두 게임 모두에 영향을 준다.
- 후보 장애는 `lifelinePreview`를 내리고 필요하면 승인된 운영 조치로 해당 Edge 함수를 중지한다. 경기 진행과 기존 감정표현 경로는 유지할 수 있다.
- 프런트엔드가 원인이면 LIFELINE 출시 플래그를 되돌리거나, Draft PR #3의 병합 커밋에 대한 별도 롤백 PR을 승인해 Pages를 다시 게시한다. 활성 경기와 DB 이력은 보존한다.
- 공개 RPC 자체가 장애 원인이면 백업 및 현재 활성 경기 확인 후 별도 복구 마이그레이션으로 `arcade_command_before_lifeline`·`arcade_snapshot_before_lifeline`의 기존 구현을 공개 RPC로 복원하고 기존 `authenticated` 실행 권한과 PostgREST 스키마 갱신을 확인한다. 언젠가 다시 출시할 수 있도록 적용된 마이그레이션 이력과 LIFELINE 경기 행은 남긴다. 데이터 불일치가 실제로 확인되면 백업에서 필요한 범위만 복원하고 젝스님트 방부터 재검증한다.

## 검증 기록

공식 CLI의 Supabase PostgreSQL 이미지가 Cloud Docker 저장 공간 한도에 걸렸다. 격리된 PostgreSQL 17.12에 GoTrue `v2.186.0`, PostgREST `v14.3`, Supabase Realtime `v2.73.2`를 실제로 연결하고 Deno `2.6.8`에서 같은 후보 함수 소스를 실행했다. 작업 트리의 SQL을 그대로 적용했다. 호스팅 Supabase Edge 및 운영 프로젝트의 DB 적용은 이 검증에 포함되지 않는다.

- 독립 Chromium 세션에서 익명 가입, 방 생성·참가·방장 설정·준비·시작, 혼합 NPC, 초대 코드, 제출·턴 종료·보충, 감정표현·협력 신호, 중도 이탈 대체 및 같은 계정 재접속을 확인했다. 390×844에서 844×390으로 전환해도 손패와 연결이 유지됐다. 9줄 경기의 동시 제출 두 건은 200/409로 분리됐고 결과 및 재대결을 확인했다.
- 실제 비공개 Realtime에서 회원의 수신, 비회원의 구독 거부, 회원의 직접 발신 거부를 확인했다. 후보 함수는 다른 좌석의 요청과 카드 숫자가 추가된 요청을 거부했다. 드래그 확정, 제출 및 재접속으로 후보와 이전 애니메이션이 남지 않았다. 후보 플래그를 끈 경우에도 동일한 경기 흐름을 통과했다.
- 같은 스택의 기존 젝스님트 온라인 브라우저 검증이 통과했다. 젝스님트 방에 LIFELINE ID를 붙인 참가는 거부됐다. JavaScript 47개, 기존 LIFELINE과 Phase 1·2 Chromium, PostgreSQL 기존 마이그레이션과 공통·LIFELINE 후보 통합 검증이 통과했다. 공개 Pages 응답에서 받아 둔 실제 캐시 자산을 로컬에서 재공급한 전환기 브라우저 검증도 통과했다.
- 한 번의 후보 포함 브라우저 시나리오에서 경기 명령 29건, 스냅샷 37건, 후보 함수 HTTP 4건 및 브라우저에서 받은 후보 Broadcast 2건·감정표현 Broadcast 1건을 기록했다. 후보 HTTP에는 의도적으로 실패시킨 입력 2건이 포함된다. 후보를 끈 같은 흐름은 경기 명령 29건, 스냅샷 39건, 후보 HTTP·Broadcast 0건이었다. 각 실행에는 검증용 요청도 포함되며 이 값은 운영 사용량이나 후보로 인한 스냅샷 증감의 추정치가 아니다.
