const key = 'my-arcade-player-preferences';
export const layouts = { auto:'자동 감지', desktop:'PC 레이아웃', portrait:'모바일 세로모드', landscape:'모바일 가로모드' };
export const defaults = { layout:'auto', sound:true, speed:1500, prediction:true, reactions:true };

export function preferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(key)) ?? {};
    return {
      layout: Object.hasOwn(layouts,saved.layout) ? saved.layout : defaults.layout,
      speed: [650,1500,2400].includes(saved.speed) ? saved.speed : defaults.speed,
      sound: typeof saved.sound === 'boolean' ? saved.sound : defaults.sound,
      prediction: typeof saved.prediction === 'boolean' ? saved.prediction : defaults.prediction,
      reactions: typeof saved.reactions === 'boolean' ? saved.reactions : defaults.reactions,
    };
  } catch { return { ...defaults }; }
}

export function setPreference(name,value) {
  try { localStorage.setItem(key,JSON.stringify({ ...preferences(), [name]:value })); }
  catch { /* The current page can still use the selection. */ }
}

export function layoutFor(choice,{width,height,touch}) {
  if (choice !== 'auto' && Object.hasOwn(layouts,choice)) return choice;
  if (width >= 560 && width > height && (height <= 500 || touch && width <= 1100)) return 'landscape';
  return width < 760 || touch && width < 960 ? 'portrait' : 'desktop';
}

export function bindLayout(select, onChange = () => {}) {
  if (!select) return;
  let choice = preferences().layout;
  let previousWidth;
  let previousHeight;
  let previous;
  const fullscreen = document.getElementById('enter-fullscreen');
  const hint = document.getElementById('landscape-hint');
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
  });
  addEventListener('resize',apply);
  document.addEventListener('fullscreenchange',apply);
  window.visualViewport?.addEventListener('resize',apply);
  touch.addEventListener?.('change',apply);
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
  });
  apply();
}

export function bindPreference(id,name,onChange = () => {}) {
  const field = document.getElementById(id);
  if (!field) return;
  const value = preferences()[name];
  if (field.type === 'checkbox') field.checked = value;
  else field.value = value;
  field.addEventListener('change',() => {
    const next = field.type === 'checkbox' ? field.checked : Number(field.value);
    setPreference(name,next);
    onChange(next);
  });
}
