# MY ARCADE 관리자 설정

관리 페이지는 기존 `arcade-games` Supabase 프로젝트에 연결된다. 관리자 허용 목록이 비어 있으면 운영 기능은 모든 계정에서 잠겨 있다.

## 1. 관리자 이메일 계정 만들기

1. [Supabase Dashboard](https://supabase.com/dashboard)에 로그인하고 **arcade-games** 프로젝트를 연다.
2. 왼쪽 **Authentication → Users**로 이동한다. **Add user → Create new user**를 선택한다.
3. 관리자 이메일과 비밀번호를 직접 입력한다. **Auto Confirm User** 옵션이 보이면 선택한다. 이메일 확인이 필요한 상태라면 확인을 마친 뒤 로그인한다.
4. 생성한 사용자를 열고 **User UID**를 복사한다. 방 코드와 별개인 사용자 UUID다. 관리자 비밀번호와 Supabase 비밀 키는 이 과정에서 공유할 필요가 없다.

## 2. 관리자 UUID 등록

1. 같은 프로젝트에서 **SQL Editor → New query**를 연다.
2. 아래 SQL의 `PASTE-ADMIN-USER-UUID-HERE` 두 군데를 1단계에서 복사한 실제 UUID로 바꾼다. 따옴표는 남긴다.
3. **Run**을 누른다. 마지막 결과가 `registered = true`이면 등록됐다. `false`라면 프로젝트, UUID, 이메일 계정 여부를 확인한다. 기존에 등록된 UUID로 다시 실행해도 행이 중복되지 않는다.

```sql
insert into arcade_private.admin_users (user_id)
select id from auth.users
where id = 'PASTE-ADMIN-USER-UUID-HERE'::uuid
  and email is not null
  and is_anonymous is false
on conflict (user_id) do nothing;

select exists (
  select 1 from arcade_private.admin_users
  where user_id = 'PASTE-ADMIN-USER-UUID-HERE'::uuid
) as registered;
```

접근을 해제할 때는 같은 SQL Editor에서 UUID를 지정한다.

```sql
delete from arcade_private.admin_users
where user_id = 'PASTE-ADMIN-USER-UUID-HERE'::uuid;
```

## 3. 관리자 페이지에서 확인

1. [MY ARCADE 관리자 페이지](https://hyojin94-kr.github.io/my-arcade/admin/)를 연다.
2. 1단계의 이메일과 비밀번호로 **로그인**한다. 서버가 UUID를 확인하고 사용량을 보여 준다. 화면을 쓴 브라우저 탭에 관리자 세션이 저장되며 게임의 익명 세션과 분리된다.
3. 처음에는 **최근 7일** 수치에 배포 이후의 집계만 표시된다. **게임방 → 게임방 조회**를 누르면 현재 기록을 확인할 수 있다. **운영 설정**에서 신규 생성 정책을 확인할 수 있다.
4. 전체 차단 또는 게임별 차단은 새 온라인 방 생성만 막는다. 기존 방 참가, 재접속, 기존 경기 진행과 오프라인 모드는 유지된다.
5. **만료된 방 정리**는 `CLEANUP`, 개별 방 **폐쇄**는 해당 방 코드를 입력한 뒤 확인해야 실행된다. 개별 폐쇄는 방을 즉시 만료시킨다. 다음 만료 방 정리에서 경기 기록이 삭제되며 일별 합계는 남는다.

## 4. 보관 기간과 선택 사항인 자동 정리

방은 마지막 활동 24시간 후 만료된다. **운영 설정 → 정리**에서 한 번에 최대 200개 방을 지운다. 같은 함수가 365일보다 오래된 일별 합계, 30일보다 오래된 오류 유형 집계, 3일이 지난 재전송 식별자도 정리한다.

자동 정리가 필요하면 **Integrations → Cron**을 열어 활성화 상태를 확인한다. 먼저 다음 SQL로 기존 예약을 확인한다. 이미 `arcade_private.cleanup_rooms()`를 호출하는 예약이 있으면 해당 예약을 그대로 사용한다.

```sql
select jobid, jobname, schedule, active, command
from cron.job
where jobname = 'arcade-room-housekeeping'
   or command like '%arcade_private.cleanup_rooms%';
```

조회 결과가 비어 있을 때만 **SQL Editor**에서 다음 SQL을 한 번 실행한다. 매시 17분에 정리를 시작한다.

```sql
select cron.schedule(
  'arcade-room-housekeeping',
  '17 * * * *',
  $job$select arcade_private.cleanup_rooms();$job$
);
```

**Integrations → Cron**에서 예약이 하나인지 확인한다. 예약에는 별도 Supabase 프로젝트나 서버 키가 필요 없다.

## 수치 읽는 법

- 방 생성, 경기 시작·완료·중도 종료, 참가 좌석, 라운드·턴, 평균 완료 시간은 SQL 상태나 결과에서 계산한다. 참가자는 경기마다 센 실제 좌석 합계다. 확인된 이탈과 NPC 대체는 젝스님트 서버의 대체 전환에서 기록한다. 대체가 꺼진 방의 브라우저 종료는 이 통계에 잡히지 않는다.
- RPC는 성공적으로 응답한 방·경기 명령과 직접 스냅샷 요청이다. 내부 스냅샷, 인증·프로필 호출, DB가 예외로 롤백한 요청은 제외한다. 서버 기록 거부는 마감 후 제출 등 JSON 응답에 남은 거부 횟수다. 경기당 RPC는 기간 내 요청이 있던 경기별 요청 수의 평균이다.
- Realtime, 감정표현, 바이트, 오류 표본은 브라우저가 기존 명령에 실어 보낸 값이다. 전송 헤더, 압축, 프로토콜 프레임, 미전송 표본은 포함되지 않는다. 브라우저에서 조작되거나 누락될 수 있다. Supabase 공식 사용량은 Supabase Dashboard에서 따로 확인한다.
