const dwell = 160;
const previewTime = 1600;
const onlineInterval = 1025;

function pileIntent(room,getView,show,transport,versioned = false) {
  const {matchId} = room;
  const members = new Set(room.members.map(member => member.id));
  let pending, expires, sent, wanted = null, lastCandidate = -Infinity;

  const clearVisible = () => { clearTimeout(expires); show(null); };
  function send(lane,turn,version) {
    const payload = {roomId:room.id,matchId,playerId:room.viewer,turn,lane};
    if (versioned) payload.version = version;
    if (lane!==null) lastCandidate = performance.now();
    sent = lane===null ? undefined : {lane,turn,version};
    transport.send(payload);
  }
  function cancel() {
    clearTimeout(pending);
    wanted = null;
    if (sent) send(null,sent.turn,sent.version);
  }
  function candidate(lane) {
    if (lane===wanted) return;
    clearTimeout(pending);
    wanted = lane;
    const {id,turn,seat,players,result,version} = getView();
    if (result || id!==matchId || players[seat].id!==room.viewer) return;
    const delay = versioned && lane!==null ? Math.max(dwell,onlineInterval-(performance.now()-lastCandidate)) : dwell;
    pending = setTimeout(() => {
      const view = getView();
      if (view.id!==matchId || view.turn!==turn || view.result || versioned && view.version!==version ||
          sent?.lane===lane || lane===null && !sent) return;
      send(lane,turn,version);
    },delay);
  }
  transport.listen(data => {
    const view = getView();
    if (!data || typeof data!=='object' || Object.keys(data).length!==(versioned ? 6 : 5) || !view || view.result || view.id!==matchId
        || data.roomId!==room.id || data.matchId!==matchId || data.turn!==view.turn || data.playerId===room.viewer
        || versioned && data.version!==view.version || !members.has(data.playerId) || data.playerId!==view.players[view.seat]?.id
        || data.lane!==null && (!Number.isInteger(data.lane) || data.lane<0 || data.lane>=view.settings.lines)) return;
    clearVisible();
    if (data.lane===null) return;
    show(data.lane,view.seat);
    expires = setTimeout(clearVisible,previewTime);
  });
  const clear = () => { cancel(); clearVisible(); };
  return {candidate,cancel,clear,close() { clear(); transport.close(); }};
}

export function mockPileIntent(room,getView,show) {
  if (!globalThis.BroadcastChannel || !room.members.some(member => member.id===room.viewer)) return null;
  const channel = new BroadcastChannel(`arcade-lifeline-intent:${room.id}:${room.matchId}`);
  return pileIntent(room,getView,show,{
    listen(receive) { channel.onmessage = ({data}) => receive(data); },
    send:data => channel.postMessage(data),
    close:() => channel.close(),
  });
}

export function onlinePileIntent(client,room,getView,show,observe = () => {}) {
  if (!room.members.some(member => member.id===room.viewer)) return null;
  let active = true, ready = false, receive, inFlight = Promise.resolve();
  const channel = client.channel(`arcade-lifeline-intent:${room.id}:${room.matchId}`,{config:{private:true}})
    .on('broadcast',{event:'candidate'},({payload}) => {
      if (!ready || !active) return;
      observe('receive',payload,true);
      receive(payload);
    });
  const intent = pileIntent(room,getView,show,{
    listen(listener) { receive = listener; },
    send({roomId,matchId,turn,version,lane}) {
      if (!ready || !active) return;
      const body = {roomId,matchId,turn,version,lane};
      inFlight = inFlight.then(async () => {
        const view = getView();
        if (!active || !ready || view?.id!==matchId || view.version!==version) return;
        observe('send',body,false);
        await client.functions.invoke('lifeline-intent',{body});
      }).catch(() => {});
    },
    close() { active = ready = false; client.removeChannel(channel); },
  },true);
  channel.subscribe(state => {
    if (!active) return;
    ready = state==='SUBSCRIBED';
    if (!ready) intent.clear();
  });
  return intent;
}
