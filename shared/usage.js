const encoder = new TextEncoder();

export function jsonBytes(value) {
  try { return encoder.encode(JSON.stringify(value)).length; }
  catch { return 0; }
}

export function usageError(error) {
  if (error?.code === '42501' || [401,403].includes(error?.status)) return 'errorDenied';
  if (error?.code === 'P0001' || error?.code?.startsWith('22')) return 'errorValidation';
  if (!error?.code || error.code === 'FETCH_ERROR') return 'errorNetwork';
  return 'errorServer';
}

// Online only; attach a small, retryable batch to an existing successful game command.
export function createUsageMeter(now = Date.now, newId = () => crypto.randomUUID()) {
  const meters = new Map();
  function meter(scope) {
    if (!meters.has(scope)) meters.set(scope,{ counts:{}, events:0, since:now(), batch:null });
    return meters.get(scope);
  }
  function add(scope,deltas) {
    if (!scope) return;
    const current = meter(scope);
    current.events++;
    for (const [name,amount] of Object.entries(deltas)) {
      const max = name.startsWith('bytes') ? 99999999 : 99999;
      current.counts[name] = Math.min(max,(current.counts[name] ?? 0)+amount);
    }
  }
  return {
    record(scope,direction,payload,{ realtime=false, emoji=false }={}) {
      const suffix = direction === 'send' ? 'Sent' : 'Received';
      const deltas = { ['bytes'+suffix]:jsonBytes(payload) };
      if (realtime) deltas['realtime'+suffix]=1;
      if (emoji) deltas['emoji'+suffix]=1;
      add(scope,deltas);
    },
    error(scope,error) { add(scope,{ [usageError(error)]:1 }); },
    batch(scope,force=false) {
      if (!scope) return null;
      const current = meter(scope);
      if (current.batch && now()-current.batch.created > 120000000) current.batch = null;
      if (!current.batch && current.events && (force || current.events>=8 || now()-current.since>=25000)) {
        current.batch = { id:newId(), created:now(), counts:current.counts };
        current.counts={};
        current.events=0;
        current.since=now();
      }
      return current.batch;
    },
    ack(scope,batch) {
      if (batch && meter(scope).batch?.id===batch.id) meter(scope).batch=null;
    },
  };
}
