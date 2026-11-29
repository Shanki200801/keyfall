import * as Tone from 'tone';
import { instrumentById } from './instruments';

type Voice = { triggerAttack: Function; triggerRelease: Function; releaseAll: Function };

export class Audio {
  private samplers = new Map<string, Tone.Sampler>(); // loaded or loading, kept so switching back is instant
  private active?: Tone.Sampler;
  private synth?: Tone.PolySynth;
  private vol = new Tone.Volume(-6).toDestination();
  private held = new Set<number>();      // physically held
  private sounding = new Set<number>();  // held or sustained
  sustain = true;
  instrument = '';
  onStatus: (s: string) => void = () => {};

  /** Switch instrument. The previous one keeps playing until the new samples arrive. */
  setInstrument(id: string) {
    const inst = instrumentById(id);
    this.instrument = inst.id;
    const cached = this.samplers.get(inst.id);
    if (cached) {
      if (cached.loaded) this.activate(cached);
      return;
    }
    this.onStatus(`Loading ${inst.name.toLowerCase()}…`);
    const sampler = new Tone.Sampler({
      urls: inst.urls,
      baseUrl: inst.baseUrl,
      release: inst.release,
      volume: inst.volume ?? 0,
      onload: () => {
        if (this.instrument !== inst.id) return;
        this.activate(sampler);
        this.onStatus('');
      },
      onerror: () => {
        this.samplers.delete(inst.id);
        if (this.instrument === inst.id) this.useSynth(inst.name);
      },
    });
    if (inst.filter) sampler.chain(inst.filter(), this.vol);
    else sampler.connect(this.vol);
    this.samplers.set(inst.id, sampler);
    // If samples never arrive, fall back after 15s.
    setTimeout(() => !sampler.loaded && this.instrument === inst.id && this.useSynth(inst.name), 15000);
  }

  private activate(sampler: Tone.Sampler) {
    if (this.active === sampler) return;
    this.stopAll();
    this.active = sampler;
  }

  private useSynth(name: string) {
    this.stopAll();
    this.active = undefined;
    this.synth ??= new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.005, decay: 0.3, sustain: 0.3, release: 1 },
    }).connect(this.vol);
    this.onStatus(`Using synth (${name.toLowerCase()} samples unavailable)`);
  }

  private get voice(): Voice | undefined {
    return this.active ?? this.synth;
  }

  async unlock() {
    if (Tone.getContext().state !== 'running') await Tone.start();
  }

  setVolume(v: number) {
    this.vol.volume.value = v <= 0 ? -Infinity : Tone.gainToDb(v);
  }

  noteOn(midi: number, vel = 0.8) {
    const v = this.voice;
    if (!v) return;
    const f = Tone.Frequency(midi, 'midi').toFrequency();
    if (this.sounding.has(midi)) v.triggerRelease(f);
    v.triggerAttack(f, Tone.now(), vel);
    this.held.add(midi);
    this.sounding.add(midi);
  }

  noteOff(midi: number) {
    this.held.delete(midi);
    if (this.sustain) return;
    this.release(midi);
  }

  private release(midi: number) {
    if (!this.sounding.has(midi)) return;
    this.sounding.delete(midi);
    this.voice?.triggerRelease(Tone.Frequency(midi, 'midi').toFrequency());
  }

  /** Play a note for a fixed duration (used by Demo mode). */
  play(midi: number, dur: number, vel = 0.7) {
    const v = this.voice;
    if (!v) return;
    const f = Tone.Frequency(midi, 'midi').toFrequency();
    if ('triggerAttackRelease' in v) (v as any).triggerAttackRelease(f, Math.max(dur, 0.08), Tone.now(), vel);
  }

  setSustain(on: boolean) {
    this.sustain = on;
    if (!on) for (const m of [...this.sounding]) if (!this.held.has(m)) this.release(m);
  }

  stopAll() {
    this.active?.releaseAll();
    this.synth?.releaseAll();
    this.sounding.clear();
  }

  now() {
    return Tone.now();
  }
}
