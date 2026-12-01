export function gameAudio(enabled, notes, level = () => 1) {
  let context;
  let disposed = false;
  return {
    unlock() {
      if (disposed) return;
      try {
        context ??= new (window.AudioContext || window.webkitAudioContext)();
        if (context.state === 'suspended') context.resume().catch(() => {});
      } catch { /* Web Audio is optional. */ }
    },
    play(kind) {
      if (!enabled() || context?.state !== 'running' || !Object.hasOwn(notes,kind)) return;
      const gain = Math.max(0,Math.min(1,level()));
      if (!gain) return;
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
        volume.gain.exponentialRampToValueAtTime(Math.max(.0001,gain*(boom ? .13 : .09)), time + .01);
        volume.gain.exponentialRampToValueAtTime(.0001, time + duration);
        oscillator.connect(volume).connect(context.destination);
        oscillator.start(time);
        oscillator.stop(time + duration);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      context?.close().catch(() => {});
      context = undefined;
    },
  };
}
