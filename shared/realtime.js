export function watchSupabaseRoom(client, code, roomID, viewer, update, status, observe = () => {}, closed = update) {
  let active = true;
  let connection = false;
  const channel = client.channel(`arcade:${roomID}`, { config: { private: true, presence: { key: viewer } } });
  const publishStatus = () => status(connection, Object.keys(channel.presenceState()));

  channel
    .on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'arcade_rooms', filter: `code=eq.${code}`,
    }, payload => { if (active) { observe('receive',payload); if (payload.new?.closed_at) closed(); else update(payload.new?.revision); } })
    .on('presence', { event: 'sync' }, () => { if (active) { observe('receive',channel.presenceState()); publishStatus(); } })
    .subscribe(async state => {
      if (!active) return;
      connection = state === 'SUBSCRIBED';
      publishStatus();
      if (connection) {
        const presence = { online:true };
        observe('send',presence);
        await channel.track(presence).catch(() => {});
        if (active) update();
      }
    });

  const refresh = () => { if (active && !document.hidden) update(); };
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('online', refresh);
  return () => {
    active = false;
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('online', refresh);
    client.removeChannel(channel);
  };
}

// Keep only one snapshot request in flight, including when several realtime events arrive together.
export function reconcile(load, apply, fail, current = () => true) {
  let loading = false;
  let queued = false;
  return async function refresh() {
    queued = true;
    if (loading) return;
    loading = true;
    try {
      while (queued && current()) {
        queued = false;
        try {
          const snapshot = await load();
          if (current()) apply(snapshot);
        } catch (error) {
          if (current()) fail(error);
        }
      }
    } finally {
      loading = false;
    }
  };
}
