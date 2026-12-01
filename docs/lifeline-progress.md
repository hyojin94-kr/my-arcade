# LIFELINE 개발 진행

- 기준 main `2dda5d355cba0801abd6c6a9a0bba3a088846b1a`
- 재사용 소스 `479728c07a76963c76e9f40280702815da4e26c7` ([Draft PR #2](https://github.com/hyojin94-kr/my-arcade/pull/2))
- 개발 브랜치 `feature/lifeline`
- 최신 커밋은 `git log -1 --oneline feature/lifeline`로 확인한다. 원격 기준은 `git ls-remote origin refs/heads/feature/lifeline`로 확인한다.

| 단계 | 상태 | 검증 |
| --- | --- | --- |
| 기존 자산 재사용 및 독립 모듈 | 완료 | main과 원본 브랜치 SHA 확인, JS 회귀 실행 |
| 규칙 엔진 | 완료 | `node --test tests/lifeline.test.js` 3개 통과 |
| 설정 UI 및 프리셋 | 완료 | Chromium에서 검증 오류, 저장, 새로고침 후 불러오기 및 기본값 복원 확인 |
| 로컬 플레이와 단일 NPC | 완료 | Chromium에서 완료, 복구, 터치와 NPC 턴 검증
| 공통 대기실과 Mock | 완료 | Chromium 두 탭에서 방 생성, 참가, 방장 설정, 준비, 턴 공유, 재접속 검증 |
| 검토용 서버 SQL | 완료 | PGlite에서 규칙·타이머·NPC 판정 일치, 세션별 손패, 방·경기·버전 검증 |

기존 카드, 테이블, 반응형 CSS, 배치 입력, 합성음, 로컬 저장 및 공통 대기실 어댑터를 가져왔다. `lifeline`이라는 카탈로그 ID와 독립 로컬 저장 키를 사용한다. JS 규칙 엔진은 가변 카드, 줄, 턴과 특수 규칙을 지원한다. 로컬 시작 화면과 실제 경기에서 규칙을 읽고, NPC는 자기 손패와 공개 투영만으로 배치한다. 공통 대기실에서 방장이 설정을 저장하고 참가자가 현재 규칙을 볼 수 있다. 검토용 서버 SQL `docs/sql/lifeline.draft.sql`은 Draft PR #2의 SQL 방·리스·정보 투영과 호환 RPC를 재사용한다. `node tests/supabase.pg.js --lifeline-draft --core-draft`가 통과했다. 운영 마이그레이션 적용과 Pages 배포는 개발 범위 밖이다.

재개 시 저장소를 열고 `git fetch origin` 후 `git switch feature/lifeline`을 실행한다. 원격만 존재하면 `git switch --track origin/feature/lifeline`을 사용한다. `npm ci`와 `npm test` 후 `npm run dev`로 `/games/lifeline/`을 연다. 다음 작업은 최종 회귀 검증과 재개 절차를 정리하는 것이다.
