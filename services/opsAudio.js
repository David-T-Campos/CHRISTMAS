// Pure helpers shared by the dance deck and microphone calibration.
export const clamp = (n,lo,hi) => Math.min(hi,Math.max(lo,n));
export const seekPosition = (current, delta, duration) => clamp((Number.isFinite(current)?current:0)+delta,0,Number.isFinite(duration)&&duration>=0?duration:0);
export function backAction(previousPress, now, interval=350) {
  return previousPress!=null && now-previousPress>=0 && now-previousPress<=interval ? {restart:true,stamp:null} : {restart:false,stamp:now};
}
export function waveform(channels, count=96) {
  const length=channels[0]?.length||0;
  if (!length) return Array(count).fill(0);
  const values=[];
  for(let bin=0;bin<count;bin++) {
    const begin=Math.floor(bin*length/count), end=Math.max(begin+1,Math.floor((bin+1)*length/count));
    const stride=Math.max(1,Math.floor((end-begin)/1800));
    let peak=0;
    for(const samples of channels)for(let i=begin;i<Math.min(end,samples.length);i+=stride)peak=Math.max(peak,Math.abs(samples[i]));
    values.push(peak);
  }
  const max=Math.max(...values,0.001);
  return values.map(v=>Math.round(clamp(v/max,0,1)*1000)/1000);
}
export function measure(samples) {
  let sum=0,peak=0;
  for(const sample of samples){sum+=sample*sample;peak=Math.max(peak,Math.abs(sample));}
  return {rms:Math.sqrt(sum/Math.max(1,samples.length)),peak};
}
export function calibratedGain(frames) {
  // Use real voiced windows, rather than silence between words. Keep ample
  // peak headroom and cap amplification; a compressor also guards live output.
  const voiced=frames.filter(f=>Number.isFinite(f.rms)&&f.rms>=0.006);
  if(voiced.length<5)return null;
  const sorted=voiced.map(f=>f.rms).sort((a,b)=>a-b);
  const representative=sorted[Math.floor((sorted.length-1)*0.7)];
  const peak=Math.max(...voiced.map(f=>f.peak),0.01);
  return Math.round(clamp(Math.min(0.115/representative,0.72/peak),0.2,4)*100)/100;
}
