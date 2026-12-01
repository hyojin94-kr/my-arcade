# LIFELINE

- 독자적인 협력 숫자 카드게임이다. 카탈로그 ID는 `lifeline`이다.
- `rules.js`는 순수 규칙과 정보 투영, `npc.js`는 투영 기반 자동 판단을 맡는다. 다른 게임에서 import하지 않는다.
- `lobby-options.js`와 `mock-room.js`는 ARCADE CORE의 어댑터다. 실서버 판정은 `docs/sql/lifeline.draft.sql`에서 검토한다.
- 출시는 카탈로그의 `testing` 상태와 독립 방 링크로 검증한다. 운영 DB와 Pages 적용은 별도 승인 범위다.
- 게임의 판정, 테스트 명령과 배포 절차는 [게임 문서](../../docs/lifeline-progress.md)에 있다.
