const api = Deno.env.get('SUPABASE_URL')!;
const publicKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const senderKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const site = Deno.env.get('LIFELINE_ORIGIN') ?? 'https://hyojin94-kr.github.io';
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const windowMs = 1000;
const targets = new Map<string,{at:number;last:string;cleared:boolean}>();

async function readRequest(request:Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  while (true) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.length;
    if (size>400) { await reader.cancel(); return null; }
    raw += decoder.decode(value,{stream:true});
  }
  try { return JSON.parse(raw+decoder.decode()); } catch { return null; }
}

const int = (value:unknown,low:number,high:number) => typeof value==='number' && Number.isInteger(value) && value>=low && value<=high;

Deno.serve({port:Number(Deno.env.get('LIFELINE_PORT') ?? 8000)},async request => {
  const origin = request.headers.get('origin');
  if (origin && origin!==site) return new Response(null,{status:403});
  const headers = {'access-control-allow-origin':site,'vary':'Origin',
    'access-control-allow-headers':'authorization, apikey, content-type, x-client-info',
    'access-control-allow-methods':'POST, OPTIONS'};
  const respond = (status:number) => new Response(null,{status,headers});
  if (request.method==='OPTIONS') return respond(204);
  if (request.method!=='POST') return respond(405);
  const auth = request.headers.get('authorization');
  if (!auth || auth.length>4096 || !auth.startsWith('Bearer ')) return respond(401);
  const input = await readRequest(request);
  if (!input || typeof input!=='object' || Object.keys(input).length!==5 ||
      typeof input.roomId!=='string' || typeof input.matchId!=='string' || !uuid.test(input.roomId) || !uuid.test(input.matchId) ||
      !int(input.turn,1,2147483647) || !int(input.version,0,2147483647) ||
      input.lane!==null && !int(input.lane,0,8)) return respond(400);

  // A process-local guard complements the browser debounce. It requires no shared writes.
  const now = Date.now();
  for (const [key,entry] of targets) if (now-entry.at>60_000) targets.delete(key);
  const previous = targets.get(auth);
  const context = `${input.roomId}:${input.matchId}:${input.turn}:${input.version}`;
  const key = `${context}:${input.lane}`;
  if (previous?.last===key && !previous.cleared && input.lane!==null) return respond(204);
  if (input.lane===null) {
    if (!previous || previous.cleared || !previous.last.startsWith(context+':')) return respond(204);
    previous.cleared = true;
  } else {
    if (previous && now-previous.at<windowMs || !previous && targets.size>=1024) return respond(429);
    targets.set(auth,{at:now,last:key,cleared:false});
  }

  try {
    const gate = await fetch(`${api}/rest/v1/rpc/arcade_lifeline_intent`,{
      method:'POST',headers:{apikey:publicKey,authorization:auth,'content-type':'application/json'},
      body:JSON.stringify({p_room:input.roomId,p_match:input.matchId,p_turn:input.turn,p_version:input.version,p_lane:input.lane}),
      signal:AbortSignal.timeout(3000),
    });
    if (!gate.ok) return respond(gate.status===401 ? 401 : 403);
    const payload = await gate.json();
    if (!payload) return respond(403);
    const sent = await fetch(`${api}/realtime/v1/api/broadcast`,{
      method:'POST',headers:{apikey:senderKey,authorization:`Bearer ${senderKey}`,'content-type':'application/json'},
      body:JSON.stringify({messages:[{topic:`arcade-lifeline-intent:${payload.roomId}:${payload.matchId}`,
        event:'candidate',payload,private:true}]}),signal:AbortSignal.timeout(3000),
    });
    return respond(sent.ok ? 204 : 502);
  } catch { return respond(503); }
});
