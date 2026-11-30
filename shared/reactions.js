export const emojis = {
  laugh:['🤣','폭소'], anger:['😡','화내기'], fear:['😰','떨기'],
  neutral:['😐','무표정'], cool:['😎','멋짐'], smile:['😊','미소'],
};
export const reactionCooldown = 3000;

export function reactionTopic(room,match,author) {
  return `arcade-reaction:${room}:${match}:${author}`;
}

export function gateReactions(members,receive,now=()=>performance.now()) {
  const eligible = new Set(members);
  const previous = new Map();
  return (author,key) => {
    if (!eligible.has(author) || !Object.hasOwn(emojis,key)) return false;
    const time = now();
    if (time - (previous.get(author) ?? -Infinity) < reactionCooldown) return false;
    previous.set(author,time);
    receive(author,key);
    return true;
  };
}

export function watchSupabaseReactions(client,{id,matchId,viewer},members,receive,status,observe=()=>{}) {
  const accept = gateReactions(members,receive);
  let active = true;
  let sender;
  let ready = false;
  let sentAt = -Infinity;
  const channels = members.map(author=>{
    const channel = client.channel(reactionTopic(id,matchId,author),{config:{private:true,broadcast:{ack:true}}})
      .on('broadcast',{event:'emoji'},message=>{ if (active) { observe('receive',message.payload); accept(author,message.payload?.key); } })
      .subscribe(state=>{
        if (!active || author!==viewer) return;
        ready = state==='SUBSCRIBED';
        status(ready);
      });
    if (author===viewer) sender=channel;
    return channel;
  });
  return {
    async send(key) {
      const now = performance.now();
      if (!active || !ready || !sender || !Object.hasOwn(emojis,key) || now-sentAt < reactionCooldown) return false;
      sentAt = now;
      const message = {type:'broadcast',event:'emoji',payload:{key}};
      observe('send',message.payload);
      const sent = await sender.send(message);
      if (active && sent==='ok') accept(viewer,key);
      return sent==='ok';
    },
    close() {
      active=false;
      channels.forEach(channel=>client.removeChannel(channel));
    },
  };
}

export function watchMockReactions({id,matchId,viewer},members,receive,status) {
  const accept = gateReactions(members,receive);
  const channel = new BroadcastChannel(`arcade-mock-reaction:${id}:${matchId}`);
  channel.onmessage = ({data}) => accept(data?.author,data?.key);
  status(true);
  return {
    async send(key) {
      if (!accept(viewer,key)) return false;
      channel.postMessage({author:viewer,key});
      return true;
    },
    close() { channel.close(); },
  };
}
