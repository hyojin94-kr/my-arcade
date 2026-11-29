# MY ARCADE

개인 웹게임 아케이드. 첫 게임은 첨부 HTML을 이식한 **젝스님트 DELUXE**입니다. 사이트는 GitHub Pages에 배포할 수 있는 정적 HTML, CSS 및 ES 모듈로 구성됩니다.

## 로컬 실행

Node.js 22 이상과 Python 3으로 저장소 루트에서 실행합니다.

```sh
npm run dev
```

[http://127.0.0.1:3000/](http://127.0.0.1:3000/)에서 게임을 선택합니다. 게임과 Mock 대기실을 실행하는 데는 npm 패키지 설치가 필요 없습니다. 게임 페이지에서 기본값인 로컬 2인 + NPC 4명 또는 싱글 1인 + NPC 5명을 선택할 수 있습니다. 오프라인 모드는 배포 페이지를 연 뒤 Supabase 없이 동작합니다.

## 실제 온라인 플레이

[MY ARCADE](https://hyojin94-kr.github.io/my-arcade/)의 **온라인 대기실**에서 닉네임을 입력한 뒤 방을 만들거나 초대 코드로 참가합니다. 온라인 모드는 최초 방 만들기나 참가 시 익명 세션을 만듭니다. 실제 두 자리 이상을 서로 다른 브라우저 프로필이나 기기에서 채우고, 모든 참가자가 준비하면 방장이 경기를 시작합니다. 같은 브라우저 프로필의 일반 탭은 하나의 익명 세션을 공유합니다.

### v1.2 카드 연출과 경기 옵션

- 방장 또는 싱글·로컬 플레이어는 제한시간 없음(기본), 10·15·20·30·60초를 선택할 수 있습니다. 시간 만료 시 남은 유효 카드에서 자동 제출하며, 강제 줄 선택은 가장 싼 줄을 가져갑니다.
- 카드는 뒷면에서 동시에 뒤집힌 뒤 숫자순으로 움직이고, 공개 영역에서 실제 슬롯까지 이동합니다. 벌점은 기존 줄의 카드가 점수 명패로 모인 뒤 표시됩니다.
- **라운드별 벌점 기록**에는 획득 카드와 원인이 표시됩니다. **마지막 턴 다시보기**의 재생 중에도 실제 경기와 카운트다운은 계속됩니다.
- 온라인·Mock에서 **이탈 좌석 NPC 자동 대체**를 켜면 유예시간(기본 30초)이 지나거나 선수가 경기에서 명시적으로 나갈 때 보통 NPC가 같은 좌석을 이어받습니다. 같은 익명 세션으로 복귀하면 기존 카드 확정을 보존한 채 제어권이 돌아옵니다. 방장이 떠나면 활성 참가자가 방을 이어받습니다. 종료된 경기에서 이탈 좌석을 일반 NPC로 채워 재대결할 수 있습니다.

## Mock 체험

1. 메인 화면에서 **온라인 대기실 → Mock 체험**을 선택하고 닉네임을 입력해 방을 만듭니다.
2. 초대 링크를 복사하고 **같은 브라우저 프로필의 새 빈 탭**에 붙여 넣습니다. 같은 출처의 탭끼리 저장소를 공유하며, 탭별 닉네임과 참가자 ID는 새로고침 후에도 유지됩니다.
3. 두 번째 탭에서도 닉네임을 입력한 뒤 참가합니다. 방장이 실제 인원과 NPC 이름·난이도를 저장할 수 있습니다.
4. 모든 실제 참가자가 준비한 뒤 방장이 게임을 시작합니다. 결과 화면에서 대기실로 돌아가 방장이 재대결을 열 수 있습니다.

Mock은 HTTPS 또는 localhost에서 Web Locks를 지원하는 브라우저가 필요합니다. Mock은 브라우저에 전체 게임 데이터를 저장하는 개발용 환경입니다. 실제 참가자 간 연결과 비공개 데이터 보호는 Supabase 모드로 검증합니다.

## 운영 배포

| 서비스 | 프로덕션 설정 | 변경 반영 |
| --- | --- | --- |
| GitHub Pages | `hyojin94-kr/my-arcade`의 `main`, `/ (root)` | GitHub의 브랜치 기반 Pages 게시 |
| Supabase Free | `arcade-games`, working directory `.`, production branch `main`, Deploy to production 켜짐, Automatic branching 꺼짐 | Supabase GitHub Integration이 미적용 migration을 순서대로 적용 |

정적 페이지의 진입점은 `/`, `/lobby.html`, `/games/6nimmt/`입니다. 모든 경로는 Pages의 리포지토리 하위 주소에서 열립니다. `.nojekyll`을 유지합니다. 별도 배포 워크플로와 프로덕션용 CI 비밀 값은 필요 없습니다. Pages와 Supabase는 별개의 배포이므로 스키마 의존성이 있는 기능은 먼저 호환되는 DB 변경이 배포됐는지 확인한 뒤 프런트엔드를 전환합니다.

### 마이그레이션 관리

- 파일을 추가할 때는 `supabase/migrations/`에 더 높은 버전 번호를 사용합니다. 운영 배포 대상이 된 migration은 원본을 유지하고 수정 사항은 새 파일로 추가합니다.
- `main` 반영 전 `npm test`와 `npm run test:sql`을 실행합니다. 배포 후 GitHub **Deployments**에서 Pages의 커밋을, Supabase **Deployments** 및 **Database → Migrations**에서 해당 변경의 상태와 적용 버전을 확인합니다.
- 운영 변경은 GitHub Integration을 단일 경로로 사용합니다. 같은 SQL을 SQL Editor나 수동 `supabase db push`로 중복 실행하면 마이그레이션 이력과 실제 스키마가 어긋날 수 있습니다. v1.2 초기 버전은 `20261130000100_6nimmt_live_play.sql`이며 기존 3개 버전 위에 적용됩니다.
- 운영의 Anonymous Sign-Ins와 Site URL은 게임 프로젝트의 Authentication 설정에서 관리합니다. 저장소의 `supabase/config.toml`은 로컬 CLI용입니다. 프런트엔드에는 [공개 Project URL과 Publishable Key](shared/config.js)만 사용합니다.
- 마지막 동작 이후 24시간이 지나면 방이 만료됩니다. DB 관리자가 Supabase Cron에 `select arcade_private.cleanup_rooms()`를 예약하면 만료된 방과 경기 데이터를 주기적으로 삭제할 수 있습니다.

한 판의 상태 변경은 방 단위 트랜잭션으로 처리합니다. 방 변경 알림 뒤에 참가자별 스냅샷을 읽고 각 브라우저가 카드 배치를 재생합니다. 일시적 단절 후 기존 익명 세션과 방 링크로 복귀합니다. 세션 저장소를 삭제하면 같은 좌석을 다시 인증할 수 없습니다. 자동 대체가 꺼진 방에서 연결이 끊긴 참가자의 입력이 필요하면 복귀를 기다립니다.

[Supabase GitHub Integration 가이드](https://supabase.com/docs/guides/deployment/branching/github-integration)

## 로컬 검증

```sh
npm test
npm ci
npm run test:sql
```

`npm test`는 규칙, 전체 경기 진행, 은닉과 중복 입력, NPC 난이도, Mock 방 흐름을 검증합니다. `npm run test:sql`은 임시 PostgreSQL(PGlite)에 마이그레이션을 그대로 적용하고, Supabase의 인증·Realtime 스키마를 흉내 내 실제 SQL 권한과 RPC를 검사합니다. 운영 검증은 독립 브라우저 프로필 두 개에서 초대 링크를 사용해 진행합니다. 참가자별 비공개 손패, 턴 변경, 새로고침 복귀와 재대결을 확인합니다.

[개발 가이드](AGENTS.md) · [작업 내역과 제한 사항](docs/implementation.md)
