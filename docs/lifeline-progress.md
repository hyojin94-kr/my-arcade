# LIFELINE 개발 진행

- 기준 main `2dda5d355cba0801abd6c6a9a0bba3a088846b1a`
- 재사용 소스 `479728c07a76963c76e9f40280702815da4e26c7` ([Draft PR #2](https://github.com/hyojin94-kr/my-arcade/pull/2))
- 개발 브랜치 `feature/lifeline`
- 최신 커밋은 `git log -1 --oneline feature/lifeline`로 확인한다. 원격 기준은 `git ls-remote origin refs/heads/feature/lifeline`로 확인한다.

| 단계 | 상태 | 검증 |
| --- | --- | --- |
| 기존 자산 재사용 및 독립 모듈 | 완료 | main과 원본 브랜치 SHA 확인, JS 회귀 실행 |
| 규칙 엔진 | 진행 예정 | 가변 카드·줄·턴과 저장 감사 |
| 설정 UI 및 프리셋 | 진행 예정 | 규칙 검증 오류 및 저장 복구 |
| 로컬 플레이, NPC와 Mock | 진행 예정 | PC·모바일·두 탭 브라우저 |
| 검토용 서버 SQL | 진행 예정 | 임시 PostgreSQL 권한과 규칙 일치 |

기존 카드, 테이블, 반응형 CSS, 배치 입력, 합성음, 로컬 저장 및 공통 대기실 어댑터를 가져왔다. `lifeline`이라는 카탈로그 ID와 독립 로컬 저장 키를 사용한다. 현재 구현은 원본 프리셋에 고정돼 있다. 운영 마이그레이션 적용과 Pages 배포는 개발 범위 밖이다.

재개 시 저장소를 열고 `git fetch origin` 후 `git switch feature/lifeline`을 실행한다. 원격만 존재하면 `git switch --track origin/feature/lifeline`을 사용한다. `npm ci`와 `npm test` 후 `npm run dev`로 `/games/lifeline/`을 연다. 다음 작업은 방별 규칙 객체를 만드는 것이다.
