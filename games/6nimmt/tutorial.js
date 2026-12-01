import { advanceRound, bull, chooseNpcCard, createMatch, matchView, resolve, rowScore, submitCard, submitRow, targetRow } from './rules.js';
import { accent, cardBody, createPresenter } from './presentation.js';
import { predictPlacement } from './strategy.js';
import { sixNimmtAudio } from './audio.js';
import { createPageScope } from '../../shared/page-scope.js';
import { preferences } from '../../shared/player-preferences.js';
import { gamePreferences } from './preferences.js';

const $ = id => document.getElementById(id);
const { signal } = createPageScope();
const listener = { signal };
const audio = sixNimmtAudio(() => preferences().sound);
document.addEventListener('pointerdown',()=>audio.unlock(),listener);
document.addEventListener('keydown',()=>audio.unlock(),listener);
const presenter = createPresenter({
  scores:$('lesson-scores'), board:$('lesson-board'), reveal:$('lesson-reveal'),
  layer:document.body, audio, speed:()=>gamePreferences().speed,
});
const players = [{id:'learner',name:'나',level:'human'},{id:'npc',name:'연습 NPC',level:'normal'}];
const opening = [[8],[17],[35],[63]];
const lessons = [
  ['카드 숫자와 벌점','큰 숫자는 배치 순서를 늦춥니다. 아래 황소 숫자는 가져갈 때의 벌점입니다. 아이보리 1점부터 황소남작 55번의 7점까지, 최종 벌점이 낮을수록 유리합니다.'],
  ['카드 선택과 동시 공개','카드 한 장을 골라 보세요. 연습 NPC도 자신의 손패와 테이블을 보고 고릅니다. 둘 다 정하면 카드가 동시에 공개됩니다.'],
  ['오름차순 정렬','낮은 숫자의 카드가 먼저 놓입니다. 이름표가 카드와 함께 움직이고 내 카드의 순서가 표시됩니다.'],
  ['가장 가까운 줄 찾기','47번 카드를 놓을 줄을 고르세요. 47보다 작은 줄 끝 숫자 중 가장 가까운 숫자의 뒤에 놓습니다.'],
  ['여섯 번째 카드','17번 카드가 다섯 장 뒤에 들어가면 기존 카드 다섯 장을 가져갑니다. 17번만 해당 줄에 남습니다.'],
  ['가장 작은 카드','3번 카드는 어느 줄 끝보다 작습니다. 가져갈 줄을 직접 고르세요. 각 줄은 카드의 벌점 합계만큼 비용이 다릅니다.'],
  ['실전 연습','NPC와 두 턴을 플레이합니다. 손패를 누르면 예상 줄을 확인할 수 있습니다. 카드를 확정하고 필요하면 가져갈 줄을 골라 보세요.'],
];
let index = 0;
let stage;
signal.addEventListener('abort', () => { stage?.abort(); audio.dispose(); },{ once:true });
let choice = 26;
let practice;
let pendingRow;

const button = (label,action) => `<button class="button primary" type="button" data-lesson="${action}">${label}</button>`;
const note = text => { $('lesson-feedback').textContent = text; };

function sample(rows, hands) {
  const match = createMatch('tutorial',players,{manual:true});
  match.rows = structuredClone(rows);
  match.initialRows = structuredClone(rows);
  match.deals = [match.initialRows];
  match.hands = hands.map(hand=>hand.slice());
  match.picks = [null,chooseNpcCard({hand:match.hands[1],level:'normal',rows:match.rows,seen:[],opponentCount:1},()=>.5)];
  return match;
}

function view(match) {
  return structuredClone(matchView(match,'learner'));
}

function hand(numbers) {
  $('lesson-hand').innerHTML = numbers.map(number=>`<button class="card" type="button" data-lesson-card="${number}"
    data-own="true" data-penalty="${bull(number)}" aria-label="${number}번 카드, ${bull(number)}벌점" ${accent(0)}>${cardBody(number)}</button>`).join('');
}

function board(state,count,allowTake=false) {
  $('lesson-table').hidden = false;
  presenter.draw(state,count,{allowTake,showState:false});
}

async function renderEvents(match, prior, first, signal) {
  prior = { ...prior, events:match.events };
  board(prior,first);
  for (let cursor=first; cursor<match.events.length && !signal.aborted; cursor++) {
    const event = match.events[cursor];
    await presenter.place(prior,event,cursor,signal);
    prior = {...prior,rows:event.rows,scores:event.scores};
  }
  if (!signal.aborted) board(view(match),match.events.length);
}

async function revealTurn(match, card, showPlacement) {
  const {signal} = stage;
  const prior = view(match);
  const first = match.events.length;
  $('lesson-hand').innerHTML = '';
  $('lesson-act').innerHTML = '';
  note('카드 선택이 끝났습니다. 동시에 공개합니다.');
  submitCard(match,'learner',match.round,card);
  prior.reveal = match.reveal;
  prior.phase = 'placing';
  board(prior,first);
  await presenter.disclose(prior,first,signal);
  if (signal.aborted) return;
  const rank = match.reveal.findIndex(entry=>entry.seat===0)+1;
  note(`내 카드 ${card}번 · ${match.reveal.length}장 중 ${rank}번째`);
  if (!showPlacement) return;
  resolve(match);
  await renderEvents(match,prior,first,signal);
  if (signal.aborted) return;
  if (match.phase === 'take') {
    pendingRow = match;
    board(view(match),match.events.length,true);
    note('어느 줄 끝보다 작습니다. 표에 표시된 벌점을 비교해 가져갈 줄을 고르세요.');
  } else finishTurn(match);
}

function finishTurn(match) {
  if (index === 6) {
    if (match.round === 2) {
      note(`연습 완료 · 내 벌점 ${match.scores[0]}점, NPC ${match.scores[1]}점`);
      $('lesson-act').innerHTML = '<a class="button primary" href="./">실제 게임 시작</a> '+button('튜토리얼 처음부터','restart');
    } else {
      advanceRound(match);
      board(view(match),match.events.length);
      hand(match.hands[0]);
      note('두 번째 턴입니다. 카드를 골라 마무리하세요.');
    }
  } else {
    const sampleEvent = match.events.find(event=>event.seat===0);
    if (sampleEvent) note(`${sampleEvent.card}번 → ${sampleEvent.row+1}번 줄. ${sampleEvent.penalty ? '획득한 벌점 '+sampleEvent.penalty+'점.' : '추가 벌점 없이 배치했습니다.'}`);
  }
}

function show() {
  stage?.abort();
  stage = new AbortController();
  pendingRow = null;
  practice = null;
  const [title,copy] = lessons[index];
  $('lesson-progress').textContent = `${index+1} / ${lessons.length}`;
  $('lesson-title').textContent = title;
  $('lesson-copy').textContent = copy;
  note('');
  $('lesson-hand').innerHTML = '';
  $('lesson-act').innerHTML = '';
  $('lesson-table').hidden = true;
  $('lesson-prev').disabled = index === 0;
  $('lesson-next').disabled = index === lessons.length-1;
  switch(index) {
    case 0:
      $('lesson-hand').innerHTML = [14,25,30,44,55].map(number=>`<div class="card" data-penalty="${bull(number)}">${cardBody(number)}</div>`).join('');
      break;
    case 1:
      board(view(sample(opening,[[14,26,47],[19,39]])),0);
      hand([14,26,47]);
      break;
    case 2:
      $('lesson-act').innerHTML = button('오름차순으로 정렬','reveal');
      break;
    case 3: {
      const quiz = view(sample([[9],[26],[45],[72]],[[47],[80]]));
      quiz.reveal = [{seat:0,card:47}];
      board(quiz,0,true);
      break;
    }
    case 4:
      board(view(sample([[10,11,12,13,15],[39],[70],[88]],[[17],[96]])),0);
      $('lesson-act').innerHTML = button('17번 배치','sixth');
      break;
    case 5:
      board(view(sample([[15],[20,33],[41],[50]],[[3],[96]])),0);
      $('lesson-act').innerHTML = button('3번 제출','forced');
      break;
    case 6:
      practice = sample([[9],[22],[36],[72]],[[7,42],[26,60]]);
      board(view(practice),0);
      hand(practice.hands[0]);
      break;
  }
}

$('lesson-hand').addEventListener('click',event=>{
  const card = Number(event.target.closest('[data-lesson-card]')?.dataset.lessonCard);
  if (!card) return;
  if (index===1) {
    choice = card;
    revealTurn(sample(opening,[[14,26,47],[19,39]]),card,false);
  } else if (index===6 && practice?.phase==='pick') {
    const target = predictPlacement(practice.rows,card);
    note(target.forced ? '현재 보드 기준 · 강제 줄 선택 예상' : `현재 보드 기준 · ${target.row+1}번 줄 예상`);
    for (const button of $('lesson-hand').children) button.classList.toggle('selected',Number(button.dataset.lessonCard)===card);
    $('lesson-act').innerHTML = button('카드 확정','practice');
    $('lesson-act').dataset.card = card;
  }
},listener);

$('lesson-act').addEventListener('click',event=>{
  switch(event.target.closest('[data-lesson]')?.dataset.lesson) {
    case 'reveal': revealTurn(sample(opening,[[choice],[39]]),choice,false); break;
    case 'sixth': revealTurn(sample([[10,11,12,13,15],[39],[70],[88]],[[17],[96]]),17,true); break;
    case 'forced': revealTurn(sample([[15],[20,33],[41],[50]],[[3],[96]]),3,true); break;
    case 'practice': revealTurn(practice,Number($('lesson-act').dataset.card),true); break;
    case 'restart': index=0; show(); break;
  }
},listener);

$('lesson-board').addEventListener('click',async event=>{
  const button = event.target.closest('[data-action="take"]');
  if (!button) return;
  const row = Number(button.dataset.row);
  if (index===3) {
    const rows = [[9],[26],[45],[72]];
    if (row !== targetRow(rows,47)) {
      note(rows[row][0]>47 ? '그 줄 끝은 47보다 큽니다. 3번 줄의 45가 가장 가깝습니다.'
        : '그 줄도 47보다 작지만 3번 줄의 45가 더 가깝습니다.');
      return;
    }
    await revealTurn(sample(rows,[[47],[80]]),47,true);
  } else if (pendingRow) {
    const match = pendingRow;
    pendingRow = null;
    const {signal} = stage;
    const initial = view(match);
    initial.phase = 'placing';
    const first = match.events.length;
    const cost = rowScore(match.rows[row]);
    submitRow(match,'learner',match.round,first,row);
    await renderEvents(match,initial,first,signal);
    if (!signal.aborted) {
      finishTurn(match);
      if (index===5) note(`${row+1}번 줄의 합계는 ${cost}점입니다. 3번 카드만 그 줄에 남았습니다.`);
    }
  }
},listener);

$('lesson-prev').onclick = () => { index--; show(); };
$('lesson-next').onclick = () => { index++; show(); };
$('lesson-repeat').onclick = show;
show();
