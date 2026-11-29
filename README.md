# MY ARCADE

개인 웹게임 아케이드. 첫 게임은 첨부 HTML을 이식한 **젝스님트 DELUXE**입니다. 사이트는 GitHub Pages에 배포할 수 있는 정적 HTML, CSS 및 ES 모듈로 구성됩니다.

## 로컬 실행

Node.js 22 이상과 Python 3으로 저장소 루트에서 실행합니다.

```sh
npm run dev
```

[http://127.0.0.1:3000/](http://127.0.0.1:3000/)에서 게임을 선택합니다. 게임과 Mock 대기실을 실행하는 데는 npm 패키지 설치가 필요 없습니다. 게임 페이지에서 기본값인 로컬 2인 + NPC 4명 또는 싱글 1인 + NPC 5명을 선택할 수 있습니다. 오프라인 모드는 배포 페이지를 연 뒤 Supabase 없이 동작합니다.

## Mock 온라인 플레이

1. 메인 화면에서 **온라인 체험**으로 이동하고 닉네임을 입력해 방을 만듭니다.
2. 초대 링크를 복사하고 **같은 브라우저 프로필의 새 빈 탭**에 붙여 넣습니다. 같은 출처의 탭끼리 저장소를 공유하며, 탭별 닉네임과 참가자 ID는 새로고침 후에도 유지됩니다.
3. 두 번째 탭에서도 닉네임을 입력한 뒤 참가합니다. 방장이 실제 인원과 NPC 이름·난이도를 저장할 수 있습니다.
4. 모든 실제 참가자가 준비한 뒤 방장이 게임을 시작합니다. 결과 화면에서 대기실로 돌아가 방장이 재대결을 열 수 있습니다.

Mock은 HTTPS 또는 localhost에서 Web Locks를 지원하는 브라우저가 필요합니다. Mock은 브라우저에 전체 게임 데이터를 저장하는 개발용 환경입니다. 실제 참가자 간 연결과 비공개 데이터 보호는 Supabase 모드로 검증합니다.

## Supabase 설정

1. Supabase Free에 게임 전용 `arcade-games` 프로젝트를 생성합니다.
2. Authentication에서 Anonymous Sign-Ins를 켭니다. URL Configuration의 Site URL에는 GitHub Pages의 **리포지토리 하위 주소 전체**를 넣습니다. 공개 운영 시 익명 가입량에 맞춰 Supabase Auth 제한 및 CAPTCHA를 검토할 수 있습니다.
3. Supabase CLI 권한으로 게임 전용 프로젝트에 연결 후 마이그레이션을 적용합니다.

   ```sh
   supabase login
   supabase link --project-ref YOUR_ARCADE_PROJECT_REF
   supabase db push
   ```

   마이그레이션은 방과 참가자 테이블, 좌석별 비공개 상태, 행동 및 결과 기록, 방 멤버십 RLS, 멤버 전용 Presence 정책과 Realtime publication을 설정합니다. SQL 편집기에서도 migration 번호 순서대로 적용할 수 있습니다.
4. [shared/config.js](shared/config.js)에 Connect 또는 Settings의 **Project URL**과 **Publishable Key**를 입력합니다. URL 형식은 `https://<project-ref>.supabase.co`, 키는 `sb_publishable_…`입니다. DB 비밀번호, `sb_secret_…` 및 `service_role`은 CLI 또는 서버 비밀 저장소에서만 사용합니다.
5. 변경분을 Pages 배포 브랜치에 반영하고 서로 다른 브라우저 프로필 또는 두 기기에서 회원 생성, 방 참가, 게임 종료, 연결 복구를 확인합니다. 주소의 `mode=online`으로 실제 모드인지 확인할 수 있고, `mode=mock`은 구성 후에도 별도로 선택할 수 있습니다.
6. 만료 데이터의 자동 삭제를 원하면 Supabase Cron에서 `select arcade_private.cleanup_rooms();`를 매시간 실행합니다. 마지막 서버 상태 변경 이후 24시간이 지난 방은 참가와 진행이 만료되며, 정리 작업은 연결된 경기·수패·행동·결과도 함께 삭제합니다.

한 판에 대한 상태 변경은 방 단위 서버 트랜잭션에서 처리합니다. 방 변경 알림을 받으면 참가자별 스냅샷을 가져오고, 브라우저가 카드 배치를 재생합니다. Presence는 대기실에 표시하는 접속 신호입니다. 판정과 참가 권한은 데이터베이스가 검증합니다. 새로고침 또는 일시적 단절 후에는 기존 익명 세션과 방 링크로 복귀합니다. 연결이 끊긴 참가자가 돌아올 때까지 그 사람의 카드 및 줄 입력을 기다립니다. 세션 저장소를 삭제하면 같은 좌석을 다시 인증할 수 없습니다.

## GitHub Pages 배포

GitHub 저장소에서 **Settings → Pages → Build and deployment → Deploy from a branch**를 선택하고 `main`, `/ (root)`를 저장합니다. `.nojekyll`을 포함해 정적 파일을 그대로 게시합니다. 이미 Pages가 이 브랜치를 가리키면 소스 반영 후 GitHub가 자동 배포합니다. 앱에는 빌드나 별도 GitHub Actions 워크플로가 필요 없습니다.

예상 공개 주소는 `https://hyojin94-kr.github.io/my-arcade/`입니다. 정적 진입점은 메인 `/`, 대기실 `/lobby.html`, 게임 `/games/6nimmt/`이며, 상대경로와 쿼리 문자열을 사용합니다. Pages 주소에서 게임 URL을 직접 열거나 새로고침해도 동일한 진입점이 실행됩니다.

## 로컬 검증

```sh
npm test
npm ci
npm run test:sql
```

`npm test`는 규칙, 전체 경기 진행, 은닉과 중복 입력, NPC 난이도, Mock 방 흐름을 검증합니다. `npm run test:sql`은 임시 PostgreSQL(PGlite)에 마이그레이션을 그대로 적용하고, Supabase의 인증·Realtime 스키마를 흉내 내 실제 SQL 권한과 RPC를 검사합니다. Supabase WebSocket 연결, 호스팅 서비스의 JWT 및 계정 설정은 실제 프로젝트 연결 후 별도로 검증해야 합니다.

[개발 가이드](AGENTS.md) · [작업 내역과 제한 사항](docs/implementation.md)
