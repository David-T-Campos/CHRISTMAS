// Independent, manual-only theater cue player. Web Audio gains work on iPad
// as well as desktop browsers (where media-element volume is not always writable).
const seconds = 2;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const finite = n => Number.isFinite(n) && n >= 0;

export class TheaterPlayer {
  constructor(tracks, {createAudio = () => new Audio(), createContext = () => {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) throw new Error('Web Audio is unavailable');
    return new Context();
  }} = {}) {
    this.tracks = tracks;
    this.createAudio = createAudio;
    this.createContext = createContext;
    this.index = 0;
    this.revision = 0;
    this.active = null;
    this.pending = null;
    this.outgoing = null;
    this.ctx = null;
    this.error = false;
    this.status = 'ready';
    this.disposed = false;
    this.urls = new Map();
    this.preloader = null;
    this.preparationFailed = false;
    this.outputId = 'default';
    this.routedDevice = 'default';
    this.outputError = false;
  }
  async prepare() {
    if (this.preloader || this.disposed || typeof fetch !== 'function') return;
    const controller = new AbortController();
    this.preloader = controller;
    try {
      for (let i=0; i<this.tracks.length; i++) {
        const response = await fetch(this.tracks[i].src, {signal:controller.signal});
        if (!response.ok) throw new Error('Audio download failed');
        const bytes = await response.arrayBuffer();
        if (this.disposed || controller.signal.aborted) return;
        this.urls.set(i, URL.createObjectURL(new Blob([bytes], {type:'audio/mp4'})));
      }
    } catch {
      // Direct streaming still works if browser preloading fails.
      if (!controller.signal.aborted) this.preparationFailed = true;
    }
  }
  async ensureOutput() {
    if(this.outputId===this.routedDevice)return;
    if(!this.ctx||typeof this.ctx.setSinkId!=='function')throw new Error('speaker');
    const id=this.outputId;
    try{await this.ctx.setSinkId(id==='default'?'':id);this.routedDevice=id;}
    catch{throw new Error('speaker');}
  }
  async configureOutput(id) {
    if(this.disposed)throw new Error('speaker');
    const previous=this.outputId;
    try {
      if(!this.ctx)this.ctx=this.createContext();
      const unlocked=this.ctx.state!=='running'?this.ctx.resume():Promise.resolve();unlocked.catch(()=>{});
      this.outputId=id||'default';await Promise.all([unlocked,this.ensureOutput()]);this.outputError=false;
    } catch(e) {this.outputId=previous;this.outputError=true;throw e;}
  }
  now() { return this.ctx?.currentTime ?? 0; }
  isPlaying(entry) { return !!entry && !entry.audio.paused && !entry.audio.ended && !entry.released; }
  gainAt(entry, t = this.now()) {
    const {from, to, start, end} = entry.ramp;
    return end <= start ? to : from + (to - from) * clamp((t - start) / (end - start), 0, 1);
  }
  ramp(entry, to, duration = 0) {
    const t = this.now(), from = this.gainAt(entry, t);
    const p = entry.gain.gain;
    p.cancelScheduledValues(t);
    if (duration) { p.setValueAtTime(from, t); p.linearRampToValueAtTime(to, t + duration); }
    else p.setValueAtTime(to, t);
    entry.ramp = {from: duration ? from : to, to, start:t, end:t+duration};
  }
  make(index, initial) {
    const audio = this.createAudio();
    audio.preload = 'auto';
    audio.loop = false;
    audio.src = this.urls.get(index) || this.tracks[index].src;
    const source = this.ctx.createMediaElementSource(audio);
    const gain = this.ctx.createGain();
    source.connect(gain); gain.connect(this.ctx.destination);
    gain.gain.setValueAtTime(initial, this.now());
    return {index, audio, source, gain, ramp:{from:initial,to:initial,start:this.now(),end:this.now()}, released:false};
  }
  release(entry) {
    if (!entry) return;
    // Pause even after an earlier release: a delayed play() may have resolved meanwhile.
    try {entry.audio.pause();} catch {}
    if (entry.released) return;
    entry.released = true;
    try {entry.source.disconnect(); entry.gain.disconnect();} catch {}
    try {entry.audio.removeAttribute('src'); entry.audio.load();} catch {}
  }
  clearPending() {
    if (this.pending) {const entry = this.pending; this.pending = null; this.release(entry);}
  }
  clearOutgoing() {
    if (this.outgoing) {this.release(this.outgoing.entry);this.outgoing = null;}
  }
  async start(index, transition = false) {
    if (this.disposed || index < 0 || index >= this.tracks.length) return false;
    this.tick();
    this.revision++;
    this.clearPending();
    this.clearOutgoing();
    this.error = false;this.outputError=false;
    const prior = this.active;
    const previousIndex = prior?.index ?? this.index;
    this.index = index;
    this.status = 'loading';
    let entry = null;
    try {
      if (!this.ctx) this.ctx = this.createContext();
      // Both calls must originate in the click, not after a network await.
      const unlocked = this.ctx.state !== 'running' ? this.ctx.resume() : Promise.resolve();
      // Observe a rejected resume even if constructing the media source throws.
      unlocked.catch(()=>{});
      const needsRoute=this.outputId!==this.routedDevice;
      const routed=this.ensureOutput();routed.catch(()=>{});
      entry = this.make(index, transition || needsRoute ? 0 : 1);
      this.pending = entry;
      const started = entry.audio.play();
      await Promise.all([unlocked, started, routed]);
      if (this.disposed || this.pending !== entry) {this.release(entry);return false;}
      this.pending = null;
      this.active = entry;
      this.status = 'playing';
      if (transition) {
        // If the previous song finished during buffering, there is nothing to fade out.
        this.ramp(entry, 1, seconds);
        if (this.isPlaying(prior)) {
          this.ramp(prior, 0, seconds);
          this.outgoing = {entry:prior, until:this.now()+seconds};
        } else this.release(prior);
      } else {
        this.release(prior);
        if(needsRoute){try{entry.audio.currentTime=0;}catch{}this.ramp(entry,1);}
      }
      return true;
    } catch (e) {
      if (this.disposed || (entry && this.pending !== entry)) {this.release(entry);return false;}
      this.clearPending();
      if (entry) this.release(entry);
      this.error = true;this.outputError=e?.message==='speaker';
      if (this.isPlaying(prior)) {this.active = prior; this.index = prior.index;this.status = 'playing';}
      else {this.release(prior);this.active = null;this.index = previousIndex;this.status = 'ready';}
      return false;
    }
  }
  play() {
    if (this.status === 'loading' || this.isPlaying(this.active)) return Promise.resolve(false);
    return this.start(this.index, false);
  }
  restart() {
    // An explicit restart never adds a new fade.
    if (!this.pending && this.isPlaying(this.active) && this.active.index === this.index) {
      this.revision++;
      this.clearOutgoing();
      this.ramp(this.active, 1);
      try {this.active.audio.currentTime = 0; this.error = false;return Promise.resolve(true);} catch {}
    }
    this.stop();
    return this.start(this.index, false);
  }
  next() { return this.start(this.index+1, true); }
  previous() { return this.start(this.index-1, true); }
  stop() {
    this.revision++;
    this.clearPending(); this.clearOutgoing(); this.release(this.active); this.active = null;
    this.status = 'stopped';this.error = false;
  }
  tick() {
    if (this.outgoing && (this.now() >= this.outgoing.until || this.outgoing.entry.audio.ended)) this.clearOutgoing();
    if (this.pending) return;
    if (this.active?.audio.ended) {
      // Do not schedule anything here. Natural endings are always silent/manual.
      this.status = 'finished'; this.clearOutgoing();
    } else if (this.active?.audio.error) {
      this.error = true;this.release(this.active);this.active = null;this.status = 'ready';
      this.clearOutgoing();
    }
  }
  snapshot() {
    this.tick();
    const track = this.tracks[this.index];
    const current = this.active?.index === this.index ? this.active : null;
    const duration = current && finite(current.audio.duration) && current.audio.duration > 0 ? current.audio.duration : track.duration;
    const elapsed = this.status === 'finished' ? duration : current && finite(current.audio.currentTime) ? Math.min(duration,current.audio.currentTime) : 0;
    const transitionMs=this.status==='playing'?Math.max(0,((this.outgoing?.until??current?.ramp.end??this.now())-this.now())*1000):0;
    const advancing=this.status==='playing'&&this.isPlaying(current)&&this.ctx?.state==='running'&&(typeof current.audio.readyState!=='number'||current.audio.readyState>=2);
    return {index:this.index, revision:this.revision, status:this.status, elapsed, duration, error:this.error, outputError:this.outputError, prepared:this.urls.size, preparing:!!this.preloader && !this.preparationFailed && this.urls.size<this.tracks.length, transitioning:transitionMs>0,transitionMs,fromIndex:this.outgoing?.entry.index??-1,advancing,armed:this.ctx?.state==='running'};
  }
  dispose() {
    this.stop();this.disposed = true;
    this.preloader?.abort();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    try {this.ctx?.close()?.catch(()=>{});} catch {}
  }
}
