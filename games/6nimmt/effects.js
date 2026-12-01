import { removeAfter } from '../../shared/page-scope.js';

const palettes = {
  none:['#dfb578'], light:['#e3b986'], medium:['#d99d62','#ffdd9b'],
  heavy:['#f9c687','#c77756'], extreme:['#f2ce76','#e9905d','#fff0c7'],
};
const counts = {low:0,high:1,ultra:2};

export function effect(row, { penalty }, landing, { layer = document.body, signal, quality = 'high', intensity = 'none', target } = {}) {
  if (signal?.aborted || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const anchor = target ?? (landing ? row.querySelector('.fresh') : row);
  if (!anchor) return;
  const rect = anchor.getBoundingClientRect();
  const left = `${rect.left+rect.width/2}px`;
  const top = `${rect.top+rect.height/2}px`;
  const detail = counts[quality] ?? 1;
  const palette = palettes[intensity];
  function add(tag,kind,ms) {
    const node = document.createElement(tag);
    node.className = 'fx '+kind;
    node.setAttribute('aria-hidden','true');
    Object.assign(node.style,{left,top});
    layer.append(node);
    removeAfter(node,ms,signal);
    return node;
  }
  if (!landing && penalty>0 && intensity!=='light') {
    const ripple=add('i','impact-wave',450);
    ripple.style.setProperty('--impact',palette[0]);
  }
  const num = detail*(target ? 8 : landing ? 3 : intensity==='extreme' ? 8 : intensity==='heavy' ? 5 : 2);
  for (let index=0;index<num;index++) {
    const particle=add('i','spark',550);
    const angle=2*Math.PI*index/num+.14*(index%3);
    const distance=(landing?20:56)+5*(index%4);
    particle.style.setProperty('--x',Math.cos(angle)*distance+'px');
    particle.style.setProperty('--y',Math.sin(angle)*distance+'px');
    particle.style.setProperty('--particle',palette[index%palette.length]);
  }
}
