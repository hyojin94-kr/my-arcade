# LIFELINE

- MY ARCADE의 1–5인 협력 숫자 카드게임이다. 카탈로그 ID와 로컬 저장 키에는 `lifeline`을 사용한다.
- `settings.js`는 방별 규칙의 기본값과 유효성 검증을 관리한다. `rules.js`는 순수 경기 전이와 정보 투영을 담당한다. `npc.js`에는 자기 손패와 공개 정보로 동작하는 단일 전략이 있다.
- `rule-form.js`는 로컬 시작 화면과 대기실에서 사용하는 편집기와 프리셋을 제공한다. `lobby-options.js`와 `mock-room.js`는 ARCADE CORE 어댑터다. 다른 게임에서 직접 import하지 않는다.
- 검토용 온라인 판정은 [LIFELINE SQL](../../docs/sql/lifeline.draft.sql)에 있다. 카탈로그 `testing`과 직접 방 링크로 검증한다.
- 테스트와 재개 절차는 [진행 문서](../../docs/lifeline-progress.md)에 있다.
