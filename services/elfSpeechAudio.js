// Receiver-side listening controls for an already active, consented camera feed.
// No recording, microphone changes, server processing, or cloud audio.
export const NORMAL_BOOST_MAX = 8;
export const CLARITY_BOOST = 10;
export const clampBoost = value => Number.isFinite(value) ? Math.min(NORMAL_BOOST_MAX, Math.max(0, value)) : 1;
export const effectiveBoost = (volume, clarity) => clarity ? CLARITY_BOOST : clampBoost(volume);

// Smoothly reduce peaks while leaving ordinary levels linear. This caps digital
// samples, not acoustic SPL; device/headphone volume remains the user's control.
export function peakCurve(size = 4097) {
  const values = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const x = 2 * i / (size - 1) - 1, a = Math.abs(x);
    values[i] = Math.sign(x) * (a <= .65 ? a : .65 + .25 * (1 - Math.exp(-(a - .65) / .16)));
  }
  return values;
}
function applyParam(param, value, time, smooth) {
  if (smooth) {
    param.cancelScheduledValues(time);
    param.setTargetAtTime(value, time, .045);
  } else param.value = value;
}

export function createElfSpeechAudio(ctx, source) {
  const normal = ctx.createGain();
  const trim = ctx.createBiquadFilter(); trim.type = 'highpass'; trim.frequency.value = 100; trim.Q.value = .707;
  const presence = ctx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 2300; presence.Q.value = .8; presence.gain.value = 3;
  const boosted = ctx.createGain();
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -24;
  compressor.knee.value = 18;
  compressor.ratio.value = 5;
  compressor.attack.value = .006;
  compressor.release.value = .28;
  const limiter = ctx.createWaveShaper(); limiter.curve = peakCurve();
  normal.gain.value = 0; boosted.gain.value = 0;
  source.connect(normal); normal.connect(limiter);
  source.connect(trim); trim.connect(presence); presence.connect(boosted); boosted.connect(compressor); compressor.connect(limiter);
  limiter.connect(ctx.destination);
  return {
    setMode(volume, clarity, smooth = true) {
      const now = ctx.currentTime;
      applyParam(normal.gain, clarity ? 0 : clampBoost(volume), now, smooth);
      applyParam(boosted.gain, clarity ? CLARITY_BOOST : 0, now, smooth);
    },
    disconnect() { [source, normal, trim, presence, boosted, compressor, limiter].forEach(node => { try { node.disconnect(); } catch {} }); }
  };
}
