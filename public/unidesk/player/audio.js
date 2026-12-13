// Web Audio chain for boost, equalizer, channels, delay and normalization.
// It is only created when one of these is switched on, and only for files on
// this computer (routing another website's media through it would be silent).

export const EQ_BANDS = [60, 230, 910, 3600, 14000];
export const EQ_PRESETS = { Flat: [0, 0, 0, 0, 0], 'Voice clarity': [-4, -1, 3, 4, 1], 'Bass boost': [6, 4, 0, 0, 0], 'Treble boost': [0, 0, 0, 4, 6] };
export const flatAudio = () => ({ boost: 1, eq: [0, 0, 0, 0, 0], bass: 0, treble: 0, channel: 'stereo', delay: 0, normalize: false });
export const isFlat = a => a.boost === 1 && !a.bass && !a.treble && a.eq.every(v => !v) && a.channel === 'stereo' && !a.delay && !a.normalize;

export function createAudioChain(media) {
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  const source = context.createMediaElementSource(media);
  const band = (type, hz) => { const f = context.createBiquadFilter(); f.type = type; f.frequency.value = hz; return f; };
  const eq = EQ_BANDS.map(hz => band('peaking', hz)), bass = band('lowshelf', 200), treble = band('highshelf', 4000);
  const splitter = context.createChannelSplitter(2), merger = context.createChannelMerger(2), stereo = context.createGain();
  const delay = context.createDelay(5), compressor = context.createDynamicsCompressor(), gain = context.createGain();
  const tone = [...eq, bass, treble];
  tone.reduce((from, to) => (from.connect(to), to), source);

  return {
    context,
    apply(a) {
      eq.forEach((f, i) => (f.gain.value = a.eq[i]));
      bass.gain.value = a.bass; treble.gain.value = a.treble;
      delay.delayTime.value = a.delay; gain.gain.value = a.boost;
      const last = tone[tone.length - 1];
      for (const node of [last, splitter, merger, stereo, delay, compressor]) node.disconnect();
      let out = last;
      if (a.channel !== 'stereo') {
        const side = a.channel === 'right' ? 1 : 0;
        last.connect(splitter); splitter.connect(merger, side, 0); splitter.connect(merger, side, 1);
        out = merger;
      }
      out.connect(delay);
      if (a.normalize) { delay.connect(compressor); compressor.connect(gain); } else delay.connect(gain);
      gain.disconnect(); gain.connect(context.destination);
      void context.resume();
    },
    setDevice: id => context.setSinkId?.(id),
    close() { void context.close(); },
  };
}
