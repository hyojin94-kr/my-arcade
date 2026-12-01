// A static game owns one document. A page restored from the back/forward cache
// keeps the same scope; online entry points refresh on pageshow.
export function createPageScope(target = window) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const dispose = () => lifetime.abort();
  target.addEventListener('pagehide', event => {
    if (!event.persisted) dispose();
  },{ signal });
  return { signal, dispose };
}

export function removeAfter(node, ms, signal) {
  const remove = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort',remove);
    node.remove();
  };
  const timer = setTimeout(remove,ms);
  if (signal?.aborted) remove();
  else signal?.addEventListener('abort',remove,{once:true});
  return remove;
}
