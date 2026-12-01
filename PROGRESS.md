# ARCADE CORE 진행 기록

작업 브랜치 `feature/arcade-core-scalability`. 기준과 Pages 배포 SHA는 `224d551dd007678230ca26908725d3823c586541`이다.

- 기준 검증에서 JavaScript 38개와 임시 PostgreSQL 통합 테스트 1개가 통과했다. 기존 DELUXE V2 기능 커밋은 `main`에 있었으며 V2 작업 브랜치의 추가 커밋은 배포 확인 문서였다.
- `4a071bc`에서 출시 상태와 플레이 모드를 등록 정보에 추가했다. 공용 대기실과 Mock에서 젝스님트 규칙을 분리하고 필요한 게임 모듈을 지연 로드한다.
- 게임별 설정 보존과 페이지 종료 처리를 구현했다. 종료 시 타이머, 연출, 오디오와 구독을 정리하고 지연된 응답의 반영을 막는다.
- 최종 JavaScript 41개, 공통·게임·Mock 부분 실행, PostgreSQL 현재 마이그레이션과 SQL 초안, 헤드리스 브라우저, 자동대전 40판을 확인했다. 주요 화면 7장의 픽셀이 일치했다. [전체 결과](docs/arcade-core-review.md)
- DB 다중 게임 라우팅과 제약은 [검토용 SQL](docs/sql/arcade-core-multi-game.draft.sql)에 두고 임시 PostgreSQL에서 기존 마이그레이션과 함께 검증했다.
- 운영 Pages는 `main`의 루트를 게시한다. 운영 Supabase Realtime 실접속, 실제 기기와 긴 부하 검증은 다음 단계다. [온라인 검토](docs/arcade-core-supabase.md)
- 신규 게임의 브라우저 통합 준비는 [코드 맵](docs/arcade-core.md)과 [THE GAME DELUXE 후속 프롬프트](docs/the-game-deluxe-prompt.md)에 기록했다.

다른 PC에서는 아래 명령으로 작업 브랜치를 받아 이어서 확인할 수 있다.

```sh
git fetch origin feature/arcade-core-scalability
git switch --track origin/feature/arcade-core-scalability
npm ci
npm test
npm run test:sql
npm run test:sql:draft
npm run dev -- --port 3000
```

## 최종 검증

`d161e9a`를 기준으로 최신 `main`과의 병합, 정적 자산, SQL 자동 적용 경로를 다시 확인했다. 전환기 캐시에서 이전 JavaScript가 이동된 파일을 요청하며 화면이 열리지 않는 문제를 재현해 호환 URL과 새 진입점을 추가했다. [최종 검증과 롤백 절차](docs/arcade-core-release.md)

## 연결선 DELUXE

`feature/the-game-deluxe`는 Pages 기준 `2dda5d355cba0801abd6c6a9a0bba3a088846b1a`에서 시작했다. 독자 룰과 아트, 게임 화면·튜토리얼·저장 복구·NPC, 공용 Mock, 검토용 서버 SQL을 구현했다. [규칙·검증·재개 방법](docs/linkline.md)

- 고정 시드 10,005판은 오류 0건이었다. 전체 JavaScript 48개, 기존 및 후보 SQL, Chromium 신작·젝스님트 회귀, 격리 환경의 두 게임 온라인 검증을 통과했다. 새 게임은 testing 상태이며 운영 반영 전에는 실제 Supabase 스테이징 검증이 필요하다.
