# 젝스님트 DELUXE V2 개발 진행

- 기준 main `da7303aca596751bda9383e3f91413ebb6e2bf8e`
- 개발 브랜치 `feat/6nimmt-deluxe-v2`
- 기존 프로젝트와 Cron은 유지한다. 운영 Cron 예약은 관리자 권한이 있는 Dashboard에서 확인할 수 있다. [기존 설정 방법](admin-setup.md)

| 순서 | 기능 | 상태 |
| --- | --- | --- |
| 1 | 공통 방 목록, 이름, 공개 범위 | 검증 완료 · PostgreSQL 공개/비공개와 만료 필터, Chromium Mock 참가·XSS 이스케이프 |
| 2 | 방장·관리자 폐쇄, 관리자 일괄 운영 | 검증 완료 · Mock 진행 중 폐쇄 알림, 관리자 UI와 SQL 권한·중복 집계 |
| 3 | 타이머, 하드코어, 모션 접근성 | 검증 완료 · SQL 10초와 레거시 시간, Mock 다음 턴 선입력 및 모션 감소 |
| 4 | NPC 5단계, 정보 격리, 벤치마크 | 구현 중 |
| 5 | 가변 테이블·랜덤 벌점·아이템과 서버 판정 | 대기 |
| 6 | 온라인 통합, 선배포, Pages 검증 | 대기 |

재개할 때 `git switch feat/6nimmt-deluxe-v2`, `npm test`, `npm run test:sql`을 실행한다. SQL과 프런트의 체크포인트를 개별 커밋으로 기록한다.
