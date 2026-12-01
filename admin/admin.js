import { getGame } from '../shared/game-catalog.js';
import { escapeHtml } from '../shared/dom.js';
import { clearAdminSession, getAdminSupabase, rpc } from '../shared/supabase.js';
import { dateRange, formatStamp, average, serverMetrics, clientMetrics, exportReport } from './report.js';
import { changeAdminPassword, PasswordChangeError } from './password.js';

const $ = id => document.getElementById(id);
const filters=$('filters');
const login=$('login-form');
const dialog=$('confirm-dialog');
const passwordDialog=$('password-dialog');
const passwordForm=$('password-form');
const passwordSubmit=passwordForm.querySelector('[type=submit]');
const gameName=id=>getGame(id)?.name ?? id;
const fmt=new Intl.NumberFormat('ko-KR',{maximumFractionDigits:1});
const number=value=>value==null ? '—' : fmt.format(value);
let client;
let report;
let roomOffset=0;
let roomRows=[];
let busy=false;
let confirmation;

function notice(message,alert=false) {
  $('notice').textContent=message;
  $('notice').hidden=!message;
  $('notice').classList.toggle('alert',alert);
}

function session(active) {
  $('sign-in').hidden=active;
  $('dashboard').hidden=!active;
  $('logout').hidden=!active;
  if (!active) {
    $('updated').textContent='';
    for (const id of ['headline','charts','server-totals','client-totals','creation-policy','room-list']) $(id).replaceChildren();
    $('room-list').textContent='게임방 목록은 조회할 때 불러옵니다.';
    $('room-pages').hidden=true;
    $('room-selection').hidden=true;
    roomRows=[];
    report=null;
  }
}

async function run(work) {
  if (busy) return;
  busy=true;
  login.querySelector('button').disabled=true;
  notice('');
  $('dashboard').setAttribute('aria-busy','true');
  try { await work(); }
  catch(error) {
    if (error.code==='42501') {
      await client?.auth.signOut({scope:'local'}).catch(()=>{});
      session(false);
      clearAdminSession();
    }
    notice(error.message || '잠시 후 다시 시도하세요.',true);
  } finally {
    busy=false;
    login.querySelector('button').disabled=false;
    $('dashboard').setAttribute('aria-busy','false');
  }
}

function pickPeriod(days) {
  const range=dateRange(days);
  $('date-from').value=range.from;
  $('date-to').value=range.to;
  for (const button of filters.querySelectorAll('[data-days]')) {
    button.setAttribute('aria-pressed',String(Number(button.dataset.days)===days));
  }
}

function table(head,rows,caption='') {
  return `<table>${caption ? `<caption>${escapeHtml(caption)}</caption>` : ''}<thead><tr>
    ${head.map(label=>`<th scope="col">${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(values=>`<tr>${values.map(html=>`<td>${html}</td>`).join('')}</tr>`).join('')}
    </tbody></table>`;
}

function chart(title,rows,value) {
  const max=Math.max(1,...rows.map(value).filter(Number.isFinite));
  return `<article class="panel stack"><h3>${title}</h3>${rows.map(row=>{
    const count=value(row);
    return `<div class="chart-row"><span>${escapeHtml(gameName(row.game))}</span>
      <meter min="0" max="${max}" value="${count ?? 0}" aria-label="${escapeHtml(gameName(row.game))} ${title}"></meter>
      <strong>${number(count)}</strong></div>`;
  }).join('')}</article>`;
}

function render(next) {
  const rows=next.usage;
  const headline=[
    ['경기 시작',rows.reduce((sum,row)=>sum+(row.totals.started ?? 0),0)],
    ['경기 완료',rows.reduce((sum,row)=>sum+(row.totals.completed ?? 0),0)],
    ['게임 RPC',rows.reduce((sum,row)=>sum+row.rpc,0)],
    ['현재 미완료',rows.reduce((sum,row)=>sum+row.unfinished,0)],
  ];
  $('headline').innerHTML=headline.map(([label,value])=>`<div class="metric"><span>${label}</span><strong>${number(value)}</strong></div>`).join('');
  $('charts').innerHTML=[
    chart('경기 시작 횟수',rows,row=>row.totals.started ?? 0),
    chart('게임 RPC 총량',rows,row=>row.rpc),
    chart('경기당 RPC',rows,row=>average(row.matchRpc,row.measuredMatches)),
  ].join('');
  for (const [id,metrics,caption] of [
    ['server-totals',serverMetrics,'경기당 RPC는 조회 기간 내 요청이 있었던 경기의 평균입니다. 현재 미완료는 선택한 기간에 시작해 아직 남아 있는 경기입니다.'],
    ['client-totals',clientMetrics,'바이트는 관측한 JSON 본문 기준입니다. 오류 유형별 세부 집계는 최근 30일만 제공됩니다.'],
  ]) {
    $(id).innerHTML=table(['게임',...metrics.map(([label])=>label)],rows.map(row=>[
      escapeHtml(gameName(row.game)),...metrics.map(([,read])=>number(read(row))),
    ]),caption);
  }
  const gameOptions='<option value="">전체 게임</option>'+next.games.map(({id})=>
    `<option value="${escapeHtml(id)}">${escapeHtml(gameName(id))}</option>`).join('');
  for (const id of ['game-filter','room-game']) {
    const chosen=$(id).value;
    $(id).innerHTML=gameOptions;
    $(id).value=chosen;
  }
  $('creation-policy').innerHTML=[{id:'',blocked:next.globalBlocked},...next.games].map(({id,blocked})=>`
    <div class="operation"><div><strong>${escapeHtml(id ? gameName(id) : '온라인 전체')}</strong>
    <p class="muted">${blocked ? '신규 방 차단 중' : id && next.globalBlocked ? '게임 허용 · 전체 차단 적용 중' : '신규 방 허용 중'}</p></div>
    <button type="button" class="button secondary" data-game="${escapeHtml(id)}" data-blocked="${!blocked}">
      ${blocked ? '차단 해제' : '신규 생성 차단'}
    </button></div>`).join('');
  $('updated').textContent=`조회 ${formatStamp(new Date())}`;
}

async function refreshReport() {
  report=await rpc(client,'arcade_admin_report',{
    p_from:$('date-from').value,p_to:$('date-to').value,p_game:$('game-filter').value || null,
  });
  render(report);
  session(true);
}

function selectedRooms() {
  const selected=new Set([...$('room-list').querySelectorAll('[data-room-select]:checked')].map(input=>input.value));
  return roomRows.filter(room=>selected.has(room.id));
}

function updateRoomSelection() {
  const selected=selectedRooms();
  $('room-selected-count').textContent=`${selected.length}개 선택`;
  for (const control of $('room-selection').querySelectorAll('[data-bulk]')) {
    control.disabled=!selected.some(room=>control.dataset.bulk==='close' ? !room.closed : room.expired);
  }
}

async function loadRooms(offset=0) {
  const data=await rpc(client,'arcade_admin_room_page',{
    p_game:$('room-game').value || null,p_offset:offset,p_state:$('room-state-filter').value || null,
  });
  roomOffset=offset;
  roomRows=data.rows;
  const state={waiting:'대기',playing:'경기 중',finished:'종료'};
  $('room-list').innerHTML=roomRows.length ? table(
    ['선택','게임','방 이름','방 코드','참가','상태','생성','마지막 활동','만료','관리'],
    roomRows.map(room=>[
      `<input type="checkbox" data-room-select value="${escapeHtml(room.id)}" aria-label="${escapeHtml(room.code)} 방 선택">`,
      escapeHtml(gameName(room.game_id)),escapeHtml(room.room_name ?? '—'),escapeHtml(room.code),number(room.participants),
      room.closed ? '폐쇄' : state[room.status] ?? '—',formatStamp(room.created_at),formatStamp(room.updated_at),room.expired ? '만료' : '유효',
      room.closed ? '—' : `<button type="button" class="button secondary danger" data-room="${escapeHtml(room.id)}" data-code="${escapeHtml(room.code)}" data-playing="${room.status==='playing'}">폐쇄</button>`,
    ]),
  ) : '<p class="muted">이 조건에 해당하는 게임방이 없습니다.</p>';
  $('room-pages').hidden=!offset && !data.more;
  $('rooms-prev').disabled=!offset;
  $('rooms-next').disabled=!data.more;
  $('room-selection').hidden=!roomRows.length;
  updateRoomSelection();
}

function confirmAction(title,description,value,action) {
  $('confirm-title').textContent=title;
  $('confirm-description').textContent=description;
  $('confirm-label').textContent=`${value} 입력`;
  $('confirmation').value='';
  $('confirmation').setCustomValidity('');
  confirmation={value,action};
  dialog.showModal();
}

filters.addEventListener('click',event=>{
  const preset=event.target.closest('[data-days]');
  if (!preset) return;
  pickPeriod(Number(preset.dataset.days));
  filters.requestSubmit();
});
filters.addEventListener('input',event=>{
  if (event.target.type==='date') {
    filters.querySelectorAll('[data-days]').forEach(button=>button.setAttribute('aria-pressed','false'));
  }
});
filters.addEventListener('submit',event=>{
  event.preventDefault();
  run(refreshReport);
});
$('game-filter').onchange=()=>{
  filters.requestSubmit();
};
$('download').onclick=()=>{
  if (!report) return;
  const url=URL.createObjectURL(new Blob([exportReport(report,gameName)],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=`my-arcade-${report.from}-${report.to}.csv`;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
$('room-refresh').onclick=()=>run(()=>loadRooms());
$('rooms-prev').onclick=()=>run(()=>loadRooms(Math.max(0,roomOffset-50)));
$('rooms-next').onclick=()=>run(()=>loadRooms(roomOffset+50));
$('creation-policy').onclick=event=>{
  const control=event.target.closest('[data-game]');
  if (control) run(async()=>{
    await rpc(client,'arcade_admin_set_creation',{p_game:control.dataset.game || null,p_blocked:control.dataset.blocked==='true'});
    await refreshReport();
    notice('방 생성 설정을 저장했습니다.');
  });
};
$('room-list').onclick=event=>{
  const control=event.target.closest('[data-room]');
  if (control) confirmAction('온라인 방 폐쇄',control.dataset.playing==='true'
    ? '경기 중인 방입니다. 폐쇄하면 지금 진행 중인 경기가 종료됩니다.'
    : '이 방의 참가와 재접속을 막습니다.',control.dataset.code,
    async()=>{
      const closed=await rpc(client,'arcade_admin_close_room',{p_room:control.dataset.room,p_confirmation:control.dataset.code});
      await loadRooms();
      notice(closed ? '게임방을 폐쇄했습니다.' : '이미 제거됐거나 방을 찾을 수 없습니다.');
    });
};
$('room-game').onchange=$('room-state-filter').onchange=()=>run(()=>loadRooms());
$('room-list').onchange=updateRoomSelection;
$('room-selection').onclick=event=>{
  const button=event.target.closest('button');
  if (!button || busy) return;
  const selection=button.dataset.selectRooms;
  if (selection) {
    for (const input of $('room-list').querySelectorAll('[data-room-select]')) {
      const room=roomRows.find(room=>room.id===input.value);
      input.checked=selection==='all' || selection==='expired' && room.expired
        || selection==='waiting' && room.status==='waiting' && !room.expired;
    }
    updateRoomSelection();
    return;
  }
  const action=button.dataset.bulk;
  if (!action) return;
  const selected=selectedRooms().filter(room=>action==='close' ? !room.closed : room.expired);
  if (!selected.length) return;
  const playing=selected.filter(room=>room.status==='playing' && !room.expired).length;
  const value=action==='close' ? 'CLOSE' : 'CLEANUP';
  confirmAction(action==='close' ? '선택 방 폐쇄' : '선택 만료 방 정리',
    `${selected.length}개 방을 처리합니다.${playing ? ' 경기 중인 방 '+playing+'개의 진행이 즉시 종료됩니다.' : ''}`,value,async()=>{
      const result=await rpc(client,'arcade_admin_manage_rooms',{p_action:action,p_selected:selected.map(room=>room.id),p_confirmation:value});
      await loadRooms();
      notice(`성공 ${result.succeeded}개 · 실패 ${result.failed}개`,result.failed>0);
    });
};
$('cleanup').onclick=()=>confirmAction('만료된 방 정리','24시간 동안 활동하지 않은 방과 경기 데이터를 정리합니다. 일별 사용량은 유지됩니다.','CLEANUP',async()=>{
  const count=await rpc(client,'arcade_admin_cleanup',{p_confirmation:'CLEANUP'});
  await loadRooms();
  notice(`만료된 방 ${number(count)}개를 정리했습니다.`);
});
$('cancel-confirm').onclick=()=>dialog.close();
$('confirm-form').onsubmit=event=>{
  event.preventDefault();
  if (!confirmation || $('confirmation').value.trim()!==confirmation.value) {
    $('confirmation').setCustomValidity('표시된 확인 값을 그대로 입력하세요.');
    $('confirmation').reportValidity();
    return;
  }
  dialog.close();
  run(confirmation.action);
};
$('confirmation').oninput=()=>$('confirmation').setCustomValidity('');

$('account-settings').onclick=()=>{
  if (busy || $('dashboard').hidden) return;
  passwordDialog.showModal();
};
$('cancel-password').onclick=()=>passwordDialog.close();
passwordDialog.addEventListener('cancel',event=>{
  if (passwordSubmit.disabled) event.preventDefault();
});
passwordDialog.addEventListener('close',()=>{
  passwordForm.reset();
  $('password-error').textContent='';
  $('password-error').hidden=true;
});
passwordForm.onsubmit=event=>{
  event.preventDefault();
  if (busy || $('dashboard').hidden || !passwordDialog.open) return;
  run(async()=>{
    passwordSubmit.disabled=$('cancel-password').disabled=true;
    $('password-error').hidden=true;
    const {current,newPassword,confirmation}=passwordForm.elements;
    const values={ current:current.value,password:newPassword.value,confirmation:confirmation.value };
    passwordForm.reset();
    try {
      const {revoked}=await changeAdminPassword(client.auth,values);
      passwordDialog.close();
      session(false);
      if (!revoked) clearAdminSession();
      notice(revoked
        ? '비밀번호를 변경했습니다. 새 비밀번호로 다시 로그인해 주세요.'
        : '비밀번호를 변경했습니다. 다른 관리자 기기의 세션 종료를 확인하지 못했습니다. 새 비밀번호로 다시 로그인해 주세요.',
      !revoked);
      login.elements.email.focus();
    } catch(error) {
      if (error instanceof PasswordChangeError && error.code==='42501') {
        passwordDialog.close();
        throw error;
      }
      $('password-error').textContent=error instanceof PasswordChangeError
        ? error.message : '비밀번호를 변경할 수 없습니다. 잠시 후 다시 시도해 주세요.';
      $('password-error').hidden=false;
      current.focus();
    } finally {
      passwordSubmit.disabled=$('cancel-password').disabled=false;
    }
  });
};

login.onsubmit=event=>{
  event.preventDefault();
  run(async()=>{
    const fields=new FormData(login);
    try {
      if (!client) client=await getAdminSupabase();
      const { error }=await client.auth.signInWithPassword({email:String(fields.get('email')).trim(),password:fields.get('password')});
      if (error) throw new Error('로그인할 수 없습니다. 이메일과 비밀번호를 확인하세요.');
      await refreshReport();
    } finally { login.elements.password.value=''; }
  });
};
$('logout').onclick=()=>run(async()=>{
  const {error}=await client.auth.signOut({scope:'local'});
  session(false);
  if (error) throw error;
});

pickPeriod(7);
session(false);
run(async()=>{
  client=await getAdminSupabase();
  const {data,error}=await client.auth.getSession();
  if (error) throw error;
  if (data.session) await refreshReport();
});
