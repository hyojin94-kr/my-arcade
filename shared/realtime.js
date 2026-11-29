export function watchSupabaseRoom(client, code, roomID, viewer, update, status) {
  let active = true;
  let connection = false;
  const channel = client.channel(`arcade:${roomID}`, { config: { private: true, presence: { key: viewer } } });
  const publishStatus = () => status(connection, Object.keys(channel.presenceState()));

  channel
    .on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'arcade_rooms', filter: `code=eq.${code}`,
    }, update)
    .on('presence', { event: 'sync' }, () => { if (active) publishStatus(); })
    .subscribe(async state => {
      if (!active) return;
      connection = state === 'SUBSCRIBED';
      publishStatus();
      if (connection) {
        await channel.track({ online: true }).catch(() => {});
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
