import { SIGNALS } from './rules.js';

export const signalIcons = {hold:'◆',use:'↗',help:'?'};

export function remainingSignals(view) {
  if (!view.settings.signaling || view.own<0 || view.result) return 0;
  const used = view.signals.filter(entry => entry.turn===view.turn && entry.seat===view.own).length;
  return Math.max(0,view.settings.signalLimit-used);
}

export function signalDisplay({board,message,describe}) {
  const visible = new Map();
  let observed = new Set(), match, timer, latest;

  function paint() {
    clearTimeout(timer);
    const now = Date.now();
    for (const [key,signal] of visible) if (signal.until<=now) visible.delete(key);
    const entries = [...visible.values()];
    board.showSignals(entries);
    const last = entries.at(-1);
    message.hidden = !last;
    if (last) {
      message.dataset.owner = last.seat;
      message.textContent = describe(last,latest);
      timer = setTimeout(paint,Math.max(1,entries[0].until-now));
    } else message.textContent = '';
  }

  function clear() {
    match = undefined;
    observed.clear();
    visible.clear();
    paint();
  }

  function update(view,restoring = false) {
    const continuing = match===view.id && !restoring;
    if (!continuing || view.result || !view.settings.signaling) clear();
    match = view.id;
    latest = view;
    if (view.result || !view.settings.signaling) return;
    const turns = new Map();
    const keys = new Set();
    for (const entry of view.signals) {
      const index = turns.get(entry.turn) ?? 0;
      turns.set(entry.turn,index+1);
      const key = `${entry.turn}:${index}`;
      keys.add(key);
      if (continuing && !observed.has(key)) visible.set(key,{...entry,until:Date.now()+4600,
        icon:signalIcons[entry.key],name:view.players[entry.seat].name,text:SIGNALS[entry.key]});
    }
    for (const key of visible.keys()) if (!keys.has(key)) visible.delete(key);
    observed = keys;
    paint();
  }
  return {update,clear};
}
