# 젝스님트 DELUXE 개발 가이드

- 규칙은 `rules.js`, `table.js`, `variants.js`, `items.js`에서 시작한다. NPC 선택과 난이도는 `npc.js`, `npc-levels.js`에 있다. 오프라인 동작은 `play.js`, Mock 경기 투영과 입력은 `mock-room.js`가 담당한다.
- 공용 대기실에서 사용하는 게임 옵션은 `lobby-options.js`, `room-settings.js`, `house-settings.js`에 있다. 제한시간과 연출 속도는 `play-settings.js`에 있다. 화면 전환은 경기 명령이나 재구독을 일으키지 않도록 유지한다.
- 카드 공개, 정렬, 배치, 벌점 연출은 `presentation.js`와 `effects.js`에 있다. `match-events.js`의 다시보기에는 완료 턴의 공개 기록만 사용한다. 라운드와 이벤트 시퀀스는 경기 중 증가하고, 렌더링에서 카드 소유자를 찾을 때는 현재 덱의 이벤트를 참조한다.
- 온라인 입력은 방 잠금 안에서 경기 ID, 좌석, 턴과 마감시간을 검사한다. 타이머·하드코어 모드는 연출 중에도 합법적인 입력을 받아들인다. `pulse`는 좌석 유예 갱신, 입력 마감, NPC 대체에 사용한다. Presence는 접속 상태 표시용이다.
- 기본 로컬 2인 + NPC 4명, 게임별 디자인과 음향, NPC 전략, 기존 저장값을 보존한다. 게임 저장 환경설정은 `preferences.js`에 있다. 기존 JS/SQL 판정과 공개·비공개 응답을 함께 변경할 때는 규칙 경계의 결과를 맞춘다.
- `npm run test:6nimmt`와 `npm run test:mock`을 먼저 실행한다. 서버 규칙·권한 변경에는 `npm run test:sql`, 화면 변경에는 브라우저 테스트를 추가한다. [V2 규칙](../../docs/deluxe-v2-rules.md) · [코드 맵](../../docs/arcade-core.md)
