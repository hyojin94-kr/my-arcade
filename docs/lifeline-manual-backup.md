# LIFELINE 출시 전 Supabase 수동 백업

기존 Free Plan 프로젝트에서 진행한다. 운영자가 확인한 결과는 `main`과 같은 마이그레이션 15개, 방·경기 연결 불일치 0건씩, 명령·스냅샷·감정표현·Realtime 확인 성공이다. 온라인 개발 기준은 `0857b227a7cfa18dbfc62dee05dc6c0ea2e98e0c`다. 아래 백업을 새 격리 DB에 복원해 확인하고 운영 변경 승인을 받기 전까지 LIFELINE SQL 적용과 운영 배포를 보류한다. [Draft PR #3](https://github.com/hyojin94-kr/my-arcade/pull/3)

## 1. 방법과 복구 범위 확인

| 항목 | 준비물과 복구 방법 |
| --- | --- |
| MY ARCADE 스키마와 데이터 | `public`·`arcade_private`의 테이블, 방·회원·경기·결과·관리자·사용량 데이터, 시퀀스, 함수, 트리거, 소유자, 권한과 행 수준 보안(RLS)을 보존한다. 기본 스키마와 Realtime 설정은 같은 버전의 15개 마이그레이션으로 만들고 아카이브와 대조한다. 운영 전용 변경이 있으면 검토된 별도 SQL이 필요하다. |
| Auth | 사용자 UUID, 이메일·익명 계정, 비밀번호 해시, 연결 신원 및 관리 스키마에서 읽을 수 있는 인증 데이터가 민감한 아카이브에 포함된다. 기본 리허설은 `auth.users`와 `auth.identities`를 복원한다. 세션·토큰·MFA의 연속성은 별도로 검증한다. 기존 세션이 만료되면 재로그인이 필요할 수 있으며 익명 세션을 잃은 계정의 복귀도 따로 확인한다. |
| Supabase 내부 데이터 | `supabase_migrations.schema_migrations`의 버전과 기록을 보존한다. `realtime`은 정의를 보관하고 일시적인 메시지 행은 제외한다. `storage`는 접근 가능한 DB 정의와 메타데이터를 보관한다. Storage 버킷을 쓰고 있다면 실제 파일을 비공개로 별도 복사하고 버킷·경로·개수 및 읽기를 격리 환경에서 대조해야 한다. |
| 역할과 프로젝트 설정 | `roles.sql`은 DB 역할과 멤버십을 보존하며 로그인 비밀번호를 제외한다. 서버 접속 설정, Auth 설정과 서명 키, 공개·관리 키, SMTP·OAuth, Edge 함수 설정·비밀, Storage 파일, Vault 복호화 키와 GitHub 연동은 별개다. Dashboard에서 사용 여부와 복원 담당자, 설정 항목 및 비밀 보관 위치를 개인 운영 기록에 남긴다. 사용 중인 확장·예약 작업·웹훅과 관리 스키마 사용자 정의도 확인한다. 비밀 값은 비밀번호 관리자에 둔다. |

**권장 방법은 `pg_dump`와 `pg_dumpall`이다.** 하나의 `pg_dump` 아카이브와 같은 DB 스냅샷의 검증 결과를 남길 수 있고, 터미널에서 비밀번호 입력을 요청한다. 공식 Supabase CLI 방법도 무료이며 `supabase db dump`에서 역할·스키마·데이터를 각각 출력한다. CLI로 진행할 때는 공식 가이드의 마이그레이션 이력 내보내기와 관리 스키마 사용자 정의 확인을 추가하고, 여러 번의 덤프가 각각 다른 시점을 읽을 수 있음을 고려한다. 아래 리허설 명령은 `pg_dump` 아카이브용이다. 어느 방법이든 백업 이후에 기록된 변경을 복구하려면 새 백업이 필요하다. [Free Plan 백업](https://supabase.com/docs/guides/platform/backups) · [Supabase CLI 백업·복구](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

## 2. 운영 DB에서 백업 파일 만들기

1. 운영 관리자 본인의 신뢰할 수 있는 PC에서 실행한다. PostgreSQL 클라이언트 `psql`, `pg_dump`, `pg_dumpall`, `pg_restore`를 설치한다. PG 버전은 Dashboard에서 확인하고, 도구의 메이저 버전은 서버와 같게 맞춘다. Windows에서는 아래 명령을 Bash가 있는 WSL에서 실행하거나, 다른 운영체제에서는 기본 터미널을 사용한다. 암호화된 디스크에서 저장소와 동기화 폴더 밖의 개인 폴더를 하나 고른다. 백업·복구 과정에서 나오는 SQL, 인증 데이터, DB 비밀번호, 관리 키를 GitHub 파일·PR·댓글과 채팅에 올리지 않는다.
2. 기존 프로젝트를 연다. **Connect**에서 **Direct connection**을 선택한다. IPv6 연결이 안 되면 **Session pooler**를 선택한다. 둘 다 기본 포트는 `5432`다. **Transaction pooler**(`6543`)는 이 작업에서 사용하지 않는다. 프로젝트와 일치하는 호스트·사용자·DB 이름을 확인한다. **Database → Settings → SSL Configuration → Download Certificate**에서 해당 DB의 루트 인증서를 내려받는다. 비밀번호는 기존 운영 DB 비밀번호를 준비하고 모를 경우 담당자에게 확인한다. 데이터베이스 접속 비밀번호는 API 키와 별개다. [Supabase 연결 및 인증서](https://supabase.com/docs/guides/database/connecting-to-postgres)
3. 터미널 두 창에서 아래 설정을 각각 실행한다. 예시 값을 본인의 정보로 바꾸고, `BACKUP_DIR`에는 오늘 작업을 위한 새 폴더의 절대 경로를 쓴다. Direct의 사용자는 일반적으로 `postgres`이고 Session pooler 사용자 이름에는 프로젝트 식별자가 붙는다. 비밀번호는 `-W` 프롬프트에서만 입력한다.

```bash
umask 077
export BACKUP_DIR='/개인/암호화/저장소/arcade-YYYY-MM-DD'
mkdir -p "$BACKUP_DIR"
export PGHOST='Connect에 표시된 호스트'
export PGPORT='5432'
export PGUSER='Connect에 표시된 사용자'
export PGDATABASE='postgres'
export PGSSLMODE='verify-full'
export PGSSLROOTCERT='/인증서/절대/경로/prod-ca.crt'
psql -X -W -v ON_ERROR_STOP=1 -c 'SHOW server_version;'
pg_dump --version
```

4. 먼저 **터미널 A**에서 `psql -XqAt -W -v ON_ERROR_STOP=1`을 실행하고 아래를 붙여 넣는다. 스키마 목록에서 다른 사용자 정의 스키마가 있으면 다음 단계의 `pg_dump`에 `--schema=이름`을 추가한다. Storage 버킷과 추가 확장을 쓴다면 1절에 따라 별도 복구 범위를 정한다. 마지막 줄에 출력되는 스냅샷 ID를 복사한다.

```sql
SELECT nspname FROM pg_namespace
WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'
ORDER BY 1;
SELECT extname, extversion FROM pg_extension ORDER BY 1;
SELECT count(*) AS storage_buckets FROM storage.buckets;
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot();
```

5. **터미널 A**에서 아래 명령으로 출력 파일과 [검증 SQL](sql/lifeline-release/backup-verify.sql)의 절대 경로를 지정한다. 스냅샷을 유지하도록 이 창을 열어 둔다.

```text
\o '/개인/암호화/저장소/arcade-YYYY-MM-DD/source-check.txt'
\i '/코드/저장소/my-arcade/docs/sql/lifeline-release/backup-verify.sql'
\o
```

6. **터미널 B**에서 첫 명령의 `--snapshot`에 복사한 값을 넣고 실행한다. `pg_dump`가 성공하면 **터미널 A**에서 `COMMIT;` 후 `\q`로 닫고, 터미널 B의 나머지 명령을 한 줄씩 성공 여부를 확인하며 실행한다. 덤프가 실패하면 터미널 A를 `ROLLBACK;`과 `\q`로 닫는다. 권한 오류나 읽을 수 없는 관리 테이블이 나오면 CLI 공식 가이드의 데이터 제외 항목을 검토하고 해당 테이블의 사용 여부와 다른 백업 경로를 확인한다. 아카이브가 불완전하면 출시 확인을 보류한다.

```bash
pg_dump -W --format=custom --snapshot='터미널 A에서 복사한 ID' \
  --schema=public --schema=arcade_private --schema=auth --schema=storage \
  --schema=supabase_migrations --schema=realtime --exclude-table-data='realtime.*' \
  --file="$BACKUP_DIR/arcade.dump"
```

```bash
pg_dumpall -W --roles-only --no-role-passwords --file="$BACKUP_DIR/roles.sql"
pg_restore --list "$BACKUP_DIR/arcade.dump" > "$BACKUP_DIR/archive.list"
(
  cd "$BACKUP_DIR" && shasum -a 256 arcade.dump roles.sql source-check.txt archive.list > SHA256SUMS &&
  shasum -a 256 -c SHA256SUMS
)
```

Linux에 `shasum`이 없으면 두 곳의 `shasum -a 256`을 `sha256sum`으로 바꾼다. 네 파일이 모두 `OK`이고 `archive.list`에 앱 테이블, `auth users`, `auth identities`, `supabase_migrations schema_migrations`의 `TABLE DATA` 항목이 있는지 확인한다. 암호화된 별도 보관 위치로 복사하고 같은 체크섬을 확인한다. 보관 일시, 운영 프로젝트 이름, PostgreSQL 버전과 복구 담당자를 개인 기록에 남긴다.

## 3. 새 로컬 DB에서 복구하기

1. Docker와 Supabase CLI를 설치한다. 새 로컬 디렉터리의 `supabase/`에 **`main`의** `config.toml`과 기존 마이그레이션 15개를 복사한다. `config.toml`의 `project_id`는 예를 들어 `my-arcade-recovery`처럼 이 리허설 전용 이름으로 바꾼다. 다른 로컬 Supabase가 켜져 있으면 포트 충돌이 없는지 확인한다. 프로젝트 링크 설정 없이 이 디렉터리에서 `supabase start`, `supabase db reset --local --no-seed`를 실행한다. 터미널에 출력되는 로컬 키도 공유하지 않는다.
2. 아래에서 새 로컬 DB에 앱 데이터·사용자·연결 신원·마이그레이션 원장을 복구한다. 이 단계는 초기 `6nimmt` 행과 로컬 마이그레이션 원장을 교체한다. `127.0.0.1`에 연결하는 명령을 방금 만든 **빈 복구용 환경**에서만 실행한다. 아래 포트는 기본값 `54322`다. 로컬 포트를 바꿨다면 `supabase status`의 DB URL에서 포트만 확인해 수정한다. `VERIFY_SQL`을 저장소 내 검증 파일의 실제 경로로 바꾼다.

```bash
export VERIFY_SQL='/코드/저장소/my-arcade/docs/sql/lifeline-release/backup-verify.sql'
awk '/ TABLE DATA (public|arcade_private) / || / SEQUENCE SET (public|arcade_private) / || / TABLE DATA auth (users|identities) / || / TABLE DATA supabase_migrations schema_migrations /' \
  "$BACKUP_DIR/archive.list" > "$BACKUP_DIR/restore-data.list"
pg_restore --data-only --use-list="$BACKUP_DIR/restore-data.list" \
  --file="$BACKUP_DIR/restore-data.sql" "$BACKUP_DIR/arcade.dump"
```

```bash
PGSSLMODE=disable PGHOSTADDR=127.0.0.1 psql -X -W -v ON_ERROR_STOP=1 \
  -h 127.0.0.1 -p 54322 -U postgres -d postgres --single-transaction \
  -c 'SET LOCAL session_replication_role = replica; DELETE FROM public.arcade_games; DELETE FROM supabase_migrations.schema_migrations;' \
  -f "$BACKUP_DIR/restore-data.sql"

PGSSLMODE=disable PGHOSTADDR=127.0.0.1 psql -XqAt -W -v ON_ERROR_STOP=1 \
  -h 127.0.0.1 -p 54322 -U postgres -d postgres \
  -f "$VERIFY_SQL" > "$BACKUP_DIR/restored-check.txt"
diff -u "$BACKUP_DIR/source-check.txt" "$BACKUP_DIR/restored-check.txt"
```

3. 복구가 성공하면 앱·Auth·원장 행 수와 원장의 버전·내용 지문, 앱 RPC와 RLS 및 권한, Realtime 게시 설정을 대조한다. 기존 마이그레이션 15개가 일치하고 두 방·경기 불일치 집계와 고아 프로필·관리자·연결 신원이 모두 0이어야 한다. 권한과 Realtime 확인 값은 모두 `t`여야 한다. `diff` 결과가 있으면 서버 버전, 마이그레이션, 스키마 사용자 정의, 소유자·권한과 확장 차이를 확인한 뒤 재실행한다. `roles.sql`에는 표준 Supabase 역할도 포함될 수 있으므로 통째로 실행하는 대신, 실제 운영 전용 역할·권한만 확인해서 필요한 설정으로 복원한다.
4. 실제 서비스를 복구할 수 있는지 확인하기 위해 격리된 Supabase URL만 사용하는 앱에서 익명 로그인, 두 브라우저의 젝스님트 방 생성·참가·갱신, 감정표현, 관리자 접근 경계를 검증한다. 운영 계정 자료는 비공개 로컬 환경에만 둔다. 외부 SMTP·OAuth는 운영 비밀 없이 테스트 구성을 사용한다. 복구된 UUID와 기존 프로필·방·관리자 연결을 확인한다. 운영 전용 스키마나 Storage 파일, MFA·세션·Vault를 쓰는 경우 그 항목도 복구해 확인한다. 결과는 파일 경로나 계정 정보 없이 성공 또는 미확인 항목만 기록한다.

   익명 로그인과 젝스님트 두 좌석 흐름은 저장소의 `tests/online-browser.py`로 확인할 수 있다. Python Playwright와 Chromium을 설치하고, 저장소에서 `npm run dev -- --port 3000`을 켠다. 새 터미널에서 아래 값에 `supabase status`의 로컬 Publishable 또는 anon 키만 입력한다. 테스트는 브라우저의 설정을 로컬 API로 대체하고 호스팅 Supabase 요청을 차단한다. Chromium 경로가 다르면 `--chromium`으로 지정한다. 관리자 접근과 복구 계정은 별도로 확인한다.

   ```bash
   ARCADE_TEST_SUPABASE_ANON_KEY='로컬 공개 키' \
     python3 tests/online-browser.py http://127.0.0.1:3000/ http://127.0.0.1:54321
   ```

운영 장애가 발생하면 [출시 문서의 신규 방 차단과 롤백 절차](lifeline-online-release.md#장애-복구)를 사용한다. 문제가 있는 RPC나 데이터만 복구할 수 있는지 먼저 확인한다. 운영 데이터 덮어쓰기나 전체 복원에는 중단 시간, 백업 이후의 변경 손실 범위, 사용자 세션 및 별도 프로젝트 설정 검토와 별도 승인이 필요하다.

## 4. 기존 자동 배포 설정 확인

1. 기존 Supabase Dashboard에서 해당 프로젝트를 선택하고 **Project Settings → Integrations → GitHub Integration**을 연다. 연결 저장소 `hyojin94-kr/my-arcade`, **Working directory** `.`, 프로덕션 브랜치 `main`을 찾는다. **Automatic branching**과 **Deploy to production**의 현재 값을 개인 기록에 적는다. 저장소 기준으로 자동 브랜칭은 꺼져 있어야 한다. 설정 수정·재연결은 승인 후 별도로 진행한다.
2. **Deploy to production**이 켜져 있으면 `main`의 푸시·병합이 Supabase 배포를 시작할 수 있다. 적용 전 마이그레이션이 원장 기준으로 실행되므로, 승인된 SQL 적용 순서를 기존 운영 담당자와 먼저 맞춘다. 꺼져 있으면 별도 승인된 DB 적용 절차를 따른다.
3. GitHub 저장소의 **Settings → Pages**에서 배포 원본을 확인한다. 저장소 기준은 **Deploy from a branch → main → /(root)**다. Supabase 자동 배포와 Pages 자동 게시를 각각 확인한다. [Supabase GitHub Integration](https://supabase.com/docs/guides/deployment/branching/github-integration) · [GitHub Pages 게시 원본](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

운영 관리자는 체크섬, 격리 복구와 서비스 검증의 통과 여부, 원장 15개, 별도 복원이 필요한 항목 및 자동 배포 설정만 공유한다. 확인 후 [운영 적용 순서](lifeline-online-release.md#운영-승인-이후-순서)로 이어간다.
