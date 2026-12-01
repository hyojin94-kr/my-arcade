const dwell = 160;
const previewTime = 1600;

export function mockPileIntent(room, getView, show) {
  if (!globalThis.BroadcastChannel || !room.members.some(member => member.id===room.viewer)) return null;
  const matchId = room.matchId;
  const channel = new BroadcastChannel(`arcade-lifeline-intent:${room.id}:${matchId}`);
  const members = new Set(room.members.map(member => member.id));
  let pending, expires, sent, wanted = null;

  const clearVisible = () => { clearTimeout(expires); show(null); };
  function send(lane,turn) {
    channel.postMessage({roomId:room.id,matchId,playerId:room.viewer,turn,lane});
    sent = lane===null ? undefined : {lane,turn};
  }
  function cancel() {
    clearTimeout(pending);
    wanted = null;
    if (sent) send(null,sent.turn);
  }
  function candidate(lane) {
    if (lane===wanted) return;
    clearTimeout(pending);
    wanted = lane;
    const {id,turn,seat,players,result} = getView();
    if (result || id!==matchId || players[seat].id!==room.viewer) return;
    pending = setTimeout(() => {
      const view = getView();
      if (view.id!==matchId || view.turn!==turn || view.result || sent?.lane===lane || lane===null && !sent) return;
      send(lane,turn);
    },dwell);
  }
  channel.onmessage = ({data}) => {
    const view = getView();
    if (!data || typeof data!=='object' || Object.keys(data).length!==5 || !view || view.result || view.id!==matchId
        || data.roomId!==room.id || data.matchId!==matchId || data.turn!==view.turn || data.playerId===room.viewer
        || !members.has(data.playerId) || data.playerId!==view.players[view.seat]?.id
        || data.lane!==null && (!Number.isInteger(data.lane) || data.lane<0 || data.lane>=view.settings.lines)) return;
    clearVisible();
    if (data.lane===null) return;
    show(data.lane,view.seat);
    expires = setTimeout(clearVisible,previewTime);
  };
  const clear = () => { cancel(); clearVisible(); };
  return {candidate,cancel,clear,close() { clear(); channel.close(); }};
}
