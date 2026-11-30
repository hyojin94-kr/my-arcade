const korea = new Intl.DateTimeFormat('en-CA',{ timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit' });
const stamp = new Intl.DateTimeFormat('ko-KR',{ timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short' });
export const formatStamp = value => value ? stamp.format(new Date(value)) : '—';

export function dateRange(days,now=new Date()) {
  const parts=Object.fromEntries(korea.formatToParts(now).map(({type,value})=>[type,value]));
  const to=`${parts.year}-${parts.month}-${parts.day}`;
  const from=new Date(Date.parse(to)-(days-1)*86400000).toISOString().slice(0,10);
  return {from,to};
}

const total = name => row => row.totals[name] ?? 0;
export const average = (value,n) => n ? Math.round(value/n*10)/10 : null;
export const serverMetrics = [
  ['생성 방',total('rooms')],['경기 시작',total('started')],['경기 완료',total('completed')],
  ['현재 미완료',row=>row.unfinished],['중도 종료',total('endedEarly')],['실제 참가 좌석',total('participants')],
  ['평균 완료 시간(초)',row=>average(total('seconds')(row),total('completed')(row))],
  ['완료 라운드',total('rounds')],['완료 턴',total('turns')],['게임 RPC',row=>row.rpc],
  ['스냅샷',row=>row.snapshots],['경기당 RPC',row=>average(row.matchRpc,row.measuredMatches)],
  ['서버 기록 거부',row=>row.rejected],['확인된 중도 이탈',total('departures')],['NPC 대체',total('replacements')],
];
export const clientMetrics = [
  ['Realtime 송신',total('realtimeSent')],['Realtime 수신',total('realtimeReceived')],
  ['이모지 송신',total('emojiSent')],['이모지 수신',total('emojiReceived')],
  ['송신 추정(바이트)',total('bytesSent')],['수신 추정(바이트)',total('bytesReceived')],
  ['보고된 오류',total('clientErrors')],['네트워크·30일',row=>row.errors.errorNetwork ?? 0],
  ['권한·30일',row=>row.errors.errorDenied ?? 0],['검증·30일',row=>row.errors.errorValidation ?? 0],
  ['서버·30일',row=>row.errors.errorServer ?? 0],
];

const cell = value => {
  const raw=String(value ?? '');
  // Spreadsheet software can interpret a text field as a formula even in quotes.
  const literal=typeof value==='string' && /^[\t\r\n ]*[=+\-@]/.test(raw) ? "'"+raw : raw;
  return '"'+literal.replaceAll('"','""')+'"';
};
export function exportReport(report,gameName) {
  const title=['기간 시작(KST)','기간 종료(KST)','게임 ID','게임',...serverMetrics.map(([name])=>'서버 '+name),
    ...clientMetrics.map(([name])=>'표본 '+name)];
  const rows=report.usage.map(row=>[report.from,report.to,row.game,gameName(row.game),
    ...[...serverMetrics,...clientMetrics].map(([,read])=>read(row))]);
  return '\ufeff'+[title,...rows].map(row=>row.map(cell).join(',')).join('\r\n');
}
