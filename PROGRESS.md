# ARCADE CORE 진행 기록

작업 브랜치 `feature/arcade-core-scalability`. 기준과 Pages 배포 SHA는 `224d551dd007678230ca26908725d3823c586541`이다.

- 기준 검증에서 JavaScript 38개와 임시 PostgreSQL 통합 테스트 1개가 통과했다. 기존 DELUXE V2 기능 커밋은 `main`에 있었으며 V2 작업 브랜치의 추가 커밋은 배포 확인 문서였다.
- `4a071bc`에서 출시 상태와 플레이 모드를 등록 정보에 추가했다. 공용 대기실과 Mock에서 젝스님트 규칙을 분리하고 필요한 게임 모듈을 지연 로드한다.
- 게임별 설정 보존과 페이지 종료 처리를 구현했다. 종료 시 타이머, 연출, 오디오와 구독을 정리하고 지연된 응답의 반영을 막는다.
- DB 다중 게임 라우팅은 [검토용 SQL](docs/sql/arcade-core-multi-game.draft.sql)에 두었다. 임시 PostgreSQL에서 기존 마이그레이션과 함께 검증한다.
- 운영 Pages는 `main`의 루트를 게시한다. Supabase 프로젝트와 기존 마이그레이션은 그대로 사용 중이다.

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
