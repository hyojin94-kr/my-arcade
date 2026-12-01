import { DEFAULT_RULES,lanesFor,placement } from './settings.js';

const lanes = lanesFor(DEFAULT_RULES);

const lessons = [
  { title:'상승 줄에 놓기', text:'상승 줄은 맨 위 숫자보다 큰 카드를 받습니다. 14 위에 21을 놓아 보세요.', card:21, tops:[14,36,57], lanes:[0] },
  { title:'하강 줄에 놓기', text:'하강 줄은 맨 위 숫자보다 작은 카드를 받습니다. 57 아래로 42를 이어 보세요.', card:42, tops:[23,36,57], lanes:[2] },
  { title:'교차 줄에서 충전하기', text:'교차 줄에서는 홀수와 짝수가 번갈아 나오며 숫자 차이는 12 이하여야 합니다. 36 옆에 43을 놓으면 공용 충전이 하나 늘어납니다.', card:43, tops:[48,36,39], lanes:[1] },
  { title:'충전으로 되돌리기', text:'충전 하나를 써서 상승·하강과 반대 방향으로 1–6만큼 움직일 수 있습니다. 상승 줄 28을 24로 되돌려 보세요.', card:24, tops:[28,36,22], lanes:[0], charge:1 },
  { title:'최대 세 장, 최소 한 장', text:'한 장만 놓고 턴을 끝낼 수도 있고 최대 세 장을 놓을 수도 있습니다. 어떤 행동이 가능한지 골라 보세요.', options:[['한 장을 놓은 뒤 턴 종료',true],['한 턴에 네 장 제출',false]] },
  { title:'보충과 협력 요청', text:'턴 종료 시 덱에 카드가 있으면 손패를 채웁니다. 숫자를 공개하지 않고 다른 사람의 배치를 도울 수 있습니다.', options:[['교차 줄을 유지해 주세요',true],['제 손패는 18, 32, 53이에요',false]] },
  { title:'덱이 비면 남은 손패만', text:'덱이 비면 보충 없이 계속합니다. 손패가 없는 좌석은 다음 턴부터 건너뜁니다.', options:[['빈 손패 좌석을 건너뛴다',true],['새 덱을 섞어 다시 나눈다',false]] },
  { title:'팀의 모든 카드가 목표', text:'72장을 모두 놓으면 성공입니다. 새 턴에 아무 카드도 놓을 수 없다면 그 시점의 잔여 카드 수가 팀 기록입니다.', options:[['덱과 모든 손패가 비면 성공',true],['드로우 덱만 비어도 성공',false]] },
];

export function startTutorial($, feedback) {
  let index = 0;
  function render() {
    const lesson = lessons[index];
    $('lesson-count').textContent = `연습 ${index+1} / ${lessons.length}`;
    $('lesson-title').textContent = lesson.title;
    $('lesson-copy').textContent = lesson.text;
    $('lesson-back').disabled = index===0;
    $('lesson-next').disabled = true;
    $('lesson-next').hidden = index===lessons.length-1;
    $('lesson-start').hidden = true;
    const answers = lesson.card ? lanes.map((lane,i) => [
      `${lane.icon} ${lane.label} · ${lesson.tops[i]}`,
      lesson.lanes.includes(i) && Boolean(placement(lesson.tops,lesson.charge??0,lesson.card,i)),
    ]) : lesson.options;
    $('lesson-choices').replaceChildren(...answers.map(([label,correct]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button secondary';
      button.textContent = label;
      button.onclick = () => {
        feedback(correct ? '맞았습니다.' : '이 연습의 방향, 카드 간격과 충전 수를 다시 확인하세요.');
        if (!correct) return;
        $('lesson-next').disabled = false;
        if (index===lessons.length-1) $('lesson-start').hidden = false;
      };
      return button;
    }));
  }
  $('lesson-back').onclick = () => { index--; feedback(''); render(); };
  $('lesson-next').onclick = () => { index++; feedback(''); render(); $('lesson-title').setAttribute('tabindex','-1'); $('lesson-title').focus(); };
  render();
}
