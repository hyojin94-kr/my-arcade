# LIFELINE 개발 진행

- 기준 `main`은 `2dda5d355cba0801abd6c6a9a0bba3a088846b1a`다.
- 재사용 기준은 `479728c07a76963c76e9f40280702815da4e26c7`다. [연결선 Draft PR #2](https://github.com/hyojin94-kr/my-arcade/pull/2)
- 개발 브랜치는 `feature/lifeline`이다. 최신 커밋은 `git log -1 --oneline feature/lifeline` 또는 [원격 브랜치](https://github.com/hyojin94-kr/my-arcade/tree/feature/lifeline)에서 확인한다.
- [LIFELINE Draft PR #3](https://github.com/hyojin94-kr/my-arcade/pull/3)은 검토용이다.

| 단계 | 커밋 또는 검증 |
| --- | --- |
| 기존 개발 자산 재사용 및 독립 모듈 | `12a5fab` |
| 가변 규칙 엔진 | `ba68bf9` |
| 커스텀 규칙 편집기와 프리셋 | `b5fb08f` |
| 로컬 플레이와 단일 NPC | `f7861be` |
| ARCADE CORE 대기실과 Mock | `0f2fd08` |
| 검토용 서버 SQL | `b06cca9` |
| 최종 검증과 마무리 | JavaScript 45개, PostgreSQL 운영 마이그레이션 및 두 후보 조합, LIFELINE과 기존 젝스님트 Chromium 검증 통과 |

## 동작 범위

연결선의 카드 디자인, 펠트 테이블, 배치 효과, 터치·드래그·키보드 입력, 반응형 레이아웃, 합성음과 저장·복구를 재사용했다. 카탈로그 ID와 저장 키는 `lifeline`이다. 1–5인 로컬 플레이, 기기를 넘길 때 손패 가림, NPC 혼합 좌석, 팀 결과와 마지막 턴 다시보기를 지원한다. NPC는 자기 손패와 공개 정보만 사용한다.

방장은 카드 범위, 인원별 초기 손패, 보충 시점, 1–9개 줄의 개수·방향·시작 수, 역방향의 정확/범위 조건, 교차의 홀짝과 간격, 턴당 제출 수와 종료 조건, 공용 충전, 협력 신호, 제한시간을 바꿀 수 있다. 로컬과 대기실에서 이름 있는 프리셋을 저장하거나 불러오고 기본값을 복원할 수 있다. 방 참가자는 현재 규칙을 볼 수 있고 경기 시작 후에는 규칙이 고정된다. 검증기는 카드 부족, 좌석과 손패의 충돌, 시작 배치 불가, 어떤 줄에도 도달할 수 없는 카드 범위를 거부한다. 임의로 섞인 손패와 경기 중 선택에 따라 팀이 막힐 수 있다.

[검토 SQL](sql/lifeline.draft.sql)은 기존 방·리스·정보 투영을 활용한다. PGlite의 실제 PostgreSQL 엔진으로 JS와 같은 판정, 타이머 만료, NPC, 재대결, 방장·좌석 권한, 버전·방·경기 격리와 손패 보호를 검증했다. Mock은 같은 브라우저의 여러 탭에서 동기화되며 전체 상태는 테스트용 브라우저 저장소에 있다.

## 검증과 재개

- Chromium에서 기본 시작·결과, 규칙 변경, 프리셋, 저장 복구, 키보드·드래그·터치, 모바일 세로·가로, 두 사람의 손패 가림, NPC와 제한시간을 확인했다.
- Mock 두 탭에서 방 생성·참가·방장 설정·준비·게임 시작·턴 공유·새로고침 후 복구를 확인했다. 방 갱신으로 열어 둔 규칙 안내가 접히던 문제는 공개 안내와 방장 편집기의 열림 상태를 같은 방에서 유지하도록 수정했다.
- 기존 젝스님트의 JavaScript, Chromium 공통 흐름, PostgreSQL 배포 마이그레이션이 통과했다. LIFELINE 후보와 공통 다중 게임 후보를 함께 적용한 임시 DB에서도 기존 젝스님트 검증이 통과했다.
- 남은 온라인 단계는 격리된 Supabase 프로젝트에서 실제 Auth·Realtime과 다중 세션 재접속을 확인하는 것이다. 운영 적용은 별도 검토·승인 이후 단계다.

새 Codex 채팅에서 `hyojin94-kr/my-arcade`를 열고 `git fetch origin`을 실행한다. 이미 로컬 브랜치가 있으면 `git switch feature/lifeline`, 원격만 있으면 `git switch --track origin/feature/lifeline`을 사용한다. 아래 명령으로 재검증하고 직접 진입점 `/games/lifeline/` 또는 Mock `/lobby.html?game=lifeline&mode=mock`을 연다.

```sh
npm ci
npm test
npm run test:sql
node tests/supabase.pg.js --lifeline-draft --core-draft
npm run dev -- --port 3000
```

개발 서버가 실행 중인 상태에서 Chromium 흐름을 확인한다. Pages 하위 경로를 재현하려면 저장소의 상위 디렉터리를 HTTP로 열고 URL에 `/my-arcade/`를 붙인다.

```sh
python3 tests/lifeline-browser.py http://127.0.0.1:3000/
npm run test:browser -- http://127.0.0.1:3000/ --check-core
```

## Phase 1 카드 테이블 개선

기준은 `e8bfcd05ac7972f3f9aac50798f639231a83db39`다. 같은 4줄·5인 설정을 PC, 390×844, 844×390에서 캡처했다. 테이블과 손패가 같은 세로형 카드 앞면을 쓰고 최근 카드 4장까지 오프셋으로 쌓인다. 이어서 테이블과 좌석을 배치한다.

4줄을 같은 행에 놓고 1–9줄에 맞춰 간격을 조정한다. 좌석은 펠트 둘레와 하단 손패에 배치하고, 상단 정보와 카드 뒤집힌 드로우 더미의 자리를 정리했다. 손패·더미·좌석 DOM을 유지하는 렌더러를 연결했다. 기존 LIFELINE Chromium 검증을 통과했고 다음 단계는 포인터 드래그와 Mock 후보 표시다.

마우스와 터치가 같은 포인터 드래그를 사용하고 카드가 합법적인 더미 위에 있을 때 표시가 바뀐다. 취소 시 손패로 돌아간다. Mock 후보는 방·경기별 BroadcastChannel로만 전달하며, 상대에게는 카드 뒷면과 좌석 색상을 표시한다. 기존 브라우저 테스트의 클릭·키보드·드래그·터치가 통과했다. 다음 단계는 확정된 배치와 보충의 순차 연출이다.

공개 경기 기록에 따라 본인·상대·NPC의 카드가 손패·드래그 종료점 또는 좌석에서 출발해 착지한다. 덱과 공개 카드 수로 보충 시점을 복원하고, 본인에게 새로 보인 카드만 뒷면 이동 후 공개한다. 남은 손패 노드를 유지하며 위치만 보간한다. 경기 상태 적용과 연출 대기열은 독립적이다. 기존 Chromium 흐름과 보충 시점·정보 투영 단위 검증이 통과했다. 다음으로 뷰포트별 캡처와 Mock 프리뷰 검증을 마무리한다.
