import * as Tone from 'tone';

// Sampled grand piano (Salamander, CC-BY) with a synth fallback.
const SAMPLE_BASE = 'https://tonejs.github.io/audio/salamander/';
const SAMPLE_NOTES = ['A0', 'C1', 'D#1', 'F#1', 'A1', 'C2', 'D#2', 'F#2', 'A2', 'C3', 'D#3', 'F#3',
  'A3', 'C4', 'D#4', 'F#4', 'A4', 'C5', 'D#5', 'F#5', 'A5', 'C6', 'D#6', 'F#6', 'A6', 'C7',
  'D#7', 'F#7', 'A7', 'C8'];

type Voice = { triggerAttack: Function; triggerRelease: Function; releaseAll: Function };

export class Audio {
  private sampler?: Tone.Sampler;
  private synth?: Tone.PolySynth;
  private vol = new Tone.Volume(-6).toDestination();
  private held = new Set<number>();      // physically held
  private sounding = new Set<number>();  // held or sustained
  sustain = true;
  ready = false;
  onStatus: (s: string) => void = () => {};

  constructor() {
    const urls: Record<string, string> = {};
    for (const n of SAMPLE_NOTES) urls[n] = n.replace('#', 's') + '.mp3';
    this.onStatus('Loading piano…');
    this.sampler = new Tone.Sampler({
      urls,
      baseUrl: SAMPLE_BASE,
      release: 1.2,
      onload: () => {
        this.ready = true;
        this.onStatus('');
      },
      onerror: () => this.useSynth(),
    }).connect(this.vol);
    // If samples never arrive, fall back after 15s.
    setTimeout(() => !this.ready && this.useSynth(), 15000);
  }

  private useSynth() {
    if (this.ready) return;
    this.synth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.005, decay: 0.3, sustain: 0.3, release: 1 },
    }).connect(this.vol);
    this.ready = true;
    this.onStatus('Using synth (samples unavailable)');
  }

  private get voice(): Voice | undefined {
    return this.synth ?? (this.sampler?.loaded ? this.sampler : undefined);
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
    this.voice?.releaseAll();
    this.sounding.clear();
  }

  now() {
    return Tone.now();
  }
}
