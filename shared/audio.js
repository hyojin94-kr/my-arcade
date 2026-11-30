const notes = {
  boom: [[130,.32],[65,.35]], place: [[420,.08],[180,.09]],
  win: [[523,.12],[659,.12],[784,.25]], reveal: [[660,.09],[880,.12]],
  'item-mind': [[490,.09],[630,.14]], 'item-foresight': [[580,.08],[760,.15]],
  'item-blackout': [[240,.09],[130,.16]], 'item-steal': [[660,.06],[450,.08],[330,.1]],
  'item-shield': [[310,.08],[460,.16]], 'item-change': [[360,.08],[610,.09]],
  'item-swap': [[610,.08],[360,.13]], 'item-trap': [[270,.08],[165,.12]],
  'item-seal': [[410,.08],[220,.13]], 'item-gamble': [[420,.06],[670,.06],[530,.14]],
};

export function gameAudio(enabled) {
  let context;
  return {
    unlock() {
      try {
        context ??= new (window.AudioContext || window.webkitAudioContext)();
        if (context.state === 'suspended') context.resume().catch(() => {});
      } catch { /* Web Audio is optional. */ }
    },
    play(kind) {
      if (!enabled() || context?.state !== 'running') return;
      const start = context.currentTime;
      for (const [index, [frequency, duration]] of notes[kind].entries()) {
        const boom = kind === 'boom';
        const oscillator = context.createOscillator();
        const volume = context.createGain();
        const time = start + (boom ? 0 : index * .075);
        oscillator.type = boom ? 'sawtooth' : 'triangle';
        oscillator.frequency.setValueAtTime(frequency, time);
        oscillator.frequency.exponentialRampToValueAtTime(Math.max(35, frequency * (boom ? .25 : .8)), time + duration);
        volume.gain.setValueAtTime(.0001, time);
        volume.gain.exponentialRampToValueAtTime(boom ? .13 : .09, time + .01);
        volume.gain.exponentialRampToValueAtTime(.0001, time + duration);
        oscillator.connect(volume).connect(context.destination);
        oscillator.start(time);
        oscillator.stop(time + duration);
      }
    },
  };
}
