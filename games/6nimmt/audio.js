const cues = {
  select:['ui',.19,[710,.055]], submit:['card',.17,[220,.08]], place:['card',.06,[178,.115],[430,.04]],
  reveal:['card',.13,[520,.05],[760,.11]], deal:['card',.19,[290,.075],[440,.06]],
  'penalty-light':['card',.04,[145,.13]], 'penalty-medium':['card',.07,[117,.18],[260,.08]],
  'penalty-heavy':['card',.12,[83,.26],[162,.14]], 'penalty-extreme':['card',.19,[55,.34],[108,.19],[180,.1]],
  clock:['ui',0,[880,.087]], grant:['fx',0,[493,.10],[740,.16]],
  round:['fx',0,[392,.12],[493,.12],[587,.23]], win:['fx',0,[392,.13],[493,.13],[587,.17],[784,.29]],
  'item-mind':['fx',0,[490,.09],[630,.14]], 'item-foresight':['fx',0,[580,.08],[760,.15],[940,.13]],
  'item-blackout':['fx',.06,[240,.09],[130,.22]], 'item-steal':['fx',.03,[660,.06],[450,.08],[330,.1]],
  'item-shield':['fx',0,[310,.08],[460,.16]], 'item-change':['fx',.09,[360,.08],[610,.09]],
  'item-swap':['fx',.12,[610,.08],[360,.13]], 'item-trap':['fx',.12,[230,.08],[135,.14]],
  'item-seal':['fx',0,[410,.08],[220,.17]], 'item-gamble':['fx',0,[420,.06],[670,.06],[530,.14]],
  'item-shield-hit':['fx',.08,[310,.16],[217,.11]], 'item-trap-hit':['fx',.14,[158,.10],[91,.14]],
  'item-gamble-win':['fx',0,[587,.09],[784,.15]], 'item-gamble-loss':['fx',0,[523,.08],[392,.15]],
  // Retain the original sound name used by the tutorial.
  boom:['card',.12,[95,.24],[160,.15]],
};

export function sixNimmtAudio(enabled, volumes = () => ({})) {
  let context, master, paper, disposed = false;
  const voices = new Set();
  const played = new Map();
  let seed = Date.now()>>>0;
  const random = () => (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296;

  function silence() {
    for (const voice of voices) {
      try { voice.stop(); } catch { /* The oscillator has already finished. */ }
    }
    voices.clear();
  }

  function schedule(source, filter, start, length, level) {
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.0001,start);
    envelope.gain.exponentialRampToValueAtTime(level,start+.009);
    envelope.gain.exponentialRampToValueAtTime(.0001,start+length);
    if (filter) source.connect(filter).connect(envelope);
    else source.connect(envelope);
    envelope.connect(master);
    voices.add(source);
    source.onended = () => {
      voices.delete(source);
      source.disconnect();
      filter?.disconnect();
      envelope.disconnect();
    };
    source.start(start);
    source.stop(start+length+.005);
  }

  return {
    unlock() {
      if (disposed || !enabled()) return;
      try {
        if (!context) {
          context = new (window.AudioContext || window.webkitAudioContext)();
          const compressor = context.createDynamicsCompressor();
          master = context.createGain();
          master.gain.value = .54;
          master.connect(compressor).connect(context.destination);
          paper = context.createBuffer(1,Math.ceil(context.sampleRate*.085),context.sampleRate);
          let rolling = 0;
          const wave = paper.getChannelData(0);
          for (let index=0;index<wave.length;index++) {
            rolling = rolling*.72+(random()*2-1)*.28;
            wave[index] = rolling*(1-index/wave.length);
          }
        }
        if (context.state === 'suspended') context.resume().catch(()=>{});
      } catch { /* Web Audio is optional. */ }
    },
    play(kind) {
      if (!enabled() || context?.state!=='running' || document.hidden || !Object.hasOwn(cues,kind) || voices.size>=12) return;
      const [channel,noise,...notes] = cues[kind];
      const volume = (volumes()[channel] ?? 85)/100;
      const start = context.currentTime;
      if (!volume || start-(played.get(kind) ?? -1)<.075) return;
      played.set(kind,start);
      const variation = .97+random()*.06;
      if (noise) {
        const source = context.createBufferSource();
        source.buffer=paper;
        const filter=context.createBiquadFilter();
        filter.type='bandpass';
        filter.frequency.value=(kind==='select'?1550:kind.startsWith('penalty')?280:670)*variation;
        filter.Q.value=.65;
        schedule(source,filter,start,.080,noise*volume);
      }
      for (const [index,[frequency,length]] of notes.entries()) {
        const note = context.createOscillator();
        const at = start+index*.067;
        note.type=kind.startsWith('penalty')?'sine':'triangle';
        note.frequency.setValueAtTime(frequency*variation,at);
        note.frequency.exponentialRampToValueAtTime(Math.max(36,frequency*variation*(channel==='fx'?.97:.71)),at+length);
        schedule(note,null,at,length,.09*volume*variation);
      }
    },
    silence,
    dispose() {
      if (disposed) return;
      disposed=true;
      silence();
      context?.close().catch(()=>{});
      context=undefined;
    },
  };
}
