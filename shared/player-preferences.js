const key = 'my-arcade-player-preferences';
export const layouts = { auto:'자동 감지', desktop:'PC 레이아웃', portrait:'모바일 세로모드', landscape:'모바일 가로모드' };
const defaults = { layout:'auto', sound:true, reactions:true };

export function readStorage(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}

export function writeStorage(key, value) {
  try { localStorage.setItem(key,JSON.stringify(value)); }
  catch { /* The current page can still use the selection. */ }
}

export function preferences() {
  const saved = readStorage(key);
  return {
    layout: Object.hasOwn(layouts,saved.layout) ? saved.layout : defaults.layout,
    sound: typeof saved.sound === 'boolean' ? saved.sound : defaults.sound,
    reactions: typeof saved.reactions === 'boolean' ? saved.reactions : defaults.reactions,
  };
}

export function setPreference(name,value) {
  if (Object.hasOwn(defaults,name)) writeStorage(key,{ ...readStorage(key), [name]:value });
}

export function gamePreferenceKey(id) {
  return `my-arcade:${id}:preferences:v1`;
}

export function layoutFor(choice,{width,height,touch}) {
  if (choice !== 'auto' && Object.hasOwn(layouts,choice)) return choice;
  if (width >= 560 && width > height && (height <= 500 || touch && width <= 1100)) return 'landscape';
  return width < 760 || touch && width < 960 ? 'portrait' : 'desktop';
}

export function bindLayout(select, onChange = () => {}, signal) {
  if (!select) return;
  let choice = preferences().layout;
  let previousWidth;
  let previousHeight;
  let previous;
  const fullscreen = document.getElementById('enter-fullscreen');
  const hint = document.getElementById('landscape-hint');
  const listener = { signal };
  const touch = matchMedia('(pointer: coarse), (any-pointer: coarse)');
  select.innerHTML = Object.entries(layouts).map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
  select.value = choice;
  const apply = () => {
    const width = window.innerWidth;
    const viewport = window.visualViewport;
    const height = Math.round(viewport?.scale === 1 ? viewport.height : window.innerHeight);
    const mode = layoutFor(choice,{width,height,touch:touch.matches || navigator.maxTouchPoints > 0});
    document.documentElement.dataset.layout = mode;
    if (mode === 'landscape' && (mode !== previous || height !== previousHeight)) {
      document.documentElement.style.setProperty('--game-viewport-height',`${height}px`);
    }
    if (fullscreen) fullscreen.hidden = mode !== 'landscape' || !document.documentElement.requestFullscreen;
    if (hint) hint.hidden = mode !== 'landscape' || width > height && Boolean(document.documentElement.requestFullscreen);
    if (previous && (mode !== previous || width !== previousWidth || mode === 'landscape' && height !== previousHeight)) onChange();
    previous = mode;
    previousWidth = width;
    previousHeight = height;
  };
  select.addEventListener('change',() => {
    choice = select.value;
    setPreference('layout',choice);
    apply();
  },listener);
  addEventListener('resize',apply,listener);
  document.addEventListener('fullscreenchange',apply,listener);
  window.visualViewport?.addEventListener('resize',apply,listener);
  touch.addEventListener?.('change',apply,listener);
  if (fullscreen) fullscreen.addEventListener('click',async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      await document.documentElement.requestFullscreen();
      await screen.orientation?.lock?.('landscape');
    } catch {
      if (hint) hint.hidden = false;
    }
  },listener);
  apply();
}

export function bindPreference(id,name,onChange = () => {}, options = {}) {
  const { read = preferences, write = setPreference, signal } = options;
  const field = document.getElementById(id);
  if (!field) return;
  const value = read()[name];
  if (field.type === 'checkbox') field.checked = value;
  else field.value = value;
  field.addEventListener('change',() => {
    const next = field.type === 'checkbox' ? field.checked : Number(field.value);
    write(name,next);
    onChange(next);
  },{ signal });
}
