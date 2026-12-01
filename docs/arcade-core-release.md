# ARCADE CORE 최종 검증과 배포 절차

검증을 시작한 Draft PR은 #1, 헤드는 `d161e9a`, 기준 `main`과 운영 Pages의 배포 SHA는 `224d551dd007678230ca26908725d3823c586541`이었다. 두 브랜치의 병합 트리를 로컬에서 생성해 충돌이 없는 것을 확인했다. [Draft PR #1](https://github.com/hyojin94-kr/my-arcade/pull/1) · [Pages 배포 이력](https://github.com/hyojin94-kr/my-arcade/deployments)

## 발견한 배포 문제와 수정

운영 Pages는 기존 JavaScript에 `Cache-Control: max-age=600`을 반환한다. 기존 젝스님트 `play.js`가 캐시에 남고 서버가 `d161e9a`로 바뀌는 상황을 브라우저에서 재현했다. 이동된 `shared/house-settings.js`와 `shared/play-settings.js`에 404가 발생하고 게임 설정 화면이 열리지 않았다. 기존 포털의 카탈로그 배열 형식, 대기실 HTML, 소리·설정 및 Mock의 이전 import도 전환기에 호환이 필요했다.

이전 URL에는 호환 모듈을 제공하고 새 진입점은 별도 파일명을 사용한다. 기존 대기실 HTML이 캐시에 남으면 새 대기실 진입점이 그 HTML에서 필요한 위치를 준비한다. 젝스님트 속도·배치 예상은 이전 버전에도 읽히도록 호환 키에 반영한다. 새 게임은 코드 맵의 공용 모듈과 등록 경로를 사용한다. [코드 맵](arcade-core.md)

## 확인한 범위

- 현행 JavaScript 41개, PostgreSQL 마이그레이션 통합 검증 및 검토용 SQL을 명시적으로 적용한 임시 DB 검증을 실행했다.
- `/my-arcade/`에서 싱글, 로컬, 튜토리얼, 두 탭 Mock, 새로고침과 방 폐쇄를 테스트했다. 포털, 게임 설정, 싱글, 모바일 세로·가로, Mock 진입, 방장 설정 화면 7장의 픽셀이 기준과 일치했다. 방 코드는 마스킹했다.
- 이전 포털·게임·튜토리얼·설정 스크립트, 이전 대기실 HTML 및 이전 대기실·Mock 스크립트가 혼재한 여섯 경우에서 필요한 화면과 동작을 확인했다.
- 운영 Supabase의 공개 Auth 설정과 공개 방 목록을 읽기 전용 HTTP 요청으로 확인했다. 익명 사용자 기능이 활성화되어 있고 두 요청 모두 200을 반환했다.
- 실제 Supabase JS SDK를 독립 브라우저 세션 두 개에서 실행했다. 로컬 Auth와 Realtime 전송을 모의하고, REST 명령은 최신 `main`의 마이그레이션만 적용한 임시 PostgreSQL에 연결했다. 방 생성·시작, 참가자별 다른 손패, 새로고침 복귀, 카드 제출, 감정표현과 폐쇄를 확인했다. Docker 저장 공간과 이미지 요청 제한으로 전체 Supabase 로컬 스택 구동은 완료하지 못했다. 운영 서비스의 인증과 Realtime 실제 세션은 별도 검증 범위다.
- 별도 작업 트리에서 이 PR 전체를 되돌려 `224d551`의 파일 트리와 일치하는 것을 확인했다.

온라인 검증 시나리오는 `tests/online-browser.py`에서 실행한다. 임시 Supabase 스택과 웹 서버를 `127.0.0.1`에 열고, 로컬 공개 키를 `ARCADE_TEST_SUPABASE_ANON_KEY`에 전달한다. 두 위치를 각각 사이트 URL과 Supabase URL 인자로 사용한다. [온라인 브라우저 검증](../tests/online-browser.py)

## 승인 후 배포

1. 최신 `main`과 PR 헤드를 다시 비교하고, GitHub Pages의 게시 소스가 `main`의 루트인지 확인한다. GitHub Actions는 Pages 내장 배포를 사용한다. 운영 Supabase GitHub Integration의 마이그레이션 입력은 `supabase/migrations/`다. 이 PR에서 그 경로 및 `supabase/config.toml`에 대한 차이는 0개다. `docs/sql/`의 초안은 검토 파일이다. GitHub의 Supabase Preview 검사 상태는 `SKIPPED`였다.
2. 승인된 병합의 Pages 배포가 성공하면 GitHub Deployments와 `/my-arcade/`, `lobby.html`, `games/6nimmt/`, 튜토리얼을 확인한다. 캐시가 있는 탭과 새 탭에서 각각 열고, 공개 온라인 대기실 목록이 표시되는지 확인한다. 운영 Auth로 실제 방을 만드는 검증은 별도 승인 후 수행한다.
3. 필요한 경우 첫 배포 내용이 정상적으로 제공된 시점과 600초 캐시 만료 후의 동작을 비교한다. 단순 새로고침으로 오래된 모듈이 남으면 강력 새로고침이나 새 브라우저 컨텍스트로 확인한다. 운영 Supabase 마이그레이션 이력은 대시보드의 조회만 사용한다.

## 롤백

- Pages 배포 또는 온라인 회귀가 확인되면 최신 `main`에서 롤백 브랜치를 열고 이 PR의 병합 커밋을 `git revert -m 1 <merge-sha>`로 되돌린다. 스쿼시 병합이었다면 스쿼시 커밋 하나를 `git revert <squash-sha>`로 되돌린다. 후속 커밋이 존재하면 대상 PR에 해당하는 변경만 되돌린다.
- 롤백 PR을 승인한 뒤 Pages가 롤백 커밋을 게시했는지 확인한다. 정적 자산은 캐시 만료 또는 강력 새로고침 후 다시 확인한다. 이 PR에는 운영용 마이그레이션이 0개이므로 복구 범위는 Git과 Pages다. 이미 진행 중인 방은 기존 초대 링크와 브라우저 세션을 사용한다.
