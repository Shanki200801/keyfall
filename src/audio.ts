import * as Tone from 'tone';
import { instrumentById, type Instrument } from './instruments';

type Voice = { triggerAttack: Function; triggerRelease: Function; releaseAll: Function };

export class Audio {
  private samplers = new Map<string, Tone.Sampler>(); // loaded or loading, kept so switching back is instant
  private active?: Tone.Sampler;
  private activeId = '';
  private synth?: Tone.PolySynth;
  private vol = new Tone.Volume(-6).toDestination();
  private held = new Set<number>();      // physically held
  private sounding = new Set<number>();  // held or sustained
  sustain = true;
  instrument = '';
  unavailable = new Set<string>(); // failed to load this session; hidden from the picker
  onStatus: (s: string) => void = () => {};
  onChange: () => void = () => {}; // instrument, loading or availability changed

  /** The chosen instrument is still downloading (the previous one plays meanwhile). */
  get loading() {
    return this.instrument !== this.activeId && !this.unavailable.has(this.instrument);
  }

  /** Switch instrument. The previous one keeps playing until the new samples arrive. */
  setInstrument(id: string, retry = true) {
    const inst = instrumentById(id);
    this.instrument = inst.id;
    const cached = this.samplers.get(inst.id);
    if (cached) {
      if (cached.loaded) this.activate(inst.id, cached);
      this.onChange();
      return;
    }
    let failed = false;
    const sampler = new Tone.Sampler({
      urls: inst.urls,
      baseUrl: inst.baseUrl,
      release: inst.release,
      volume: inst.volume ?? 0,
      onload: () => {
        if (this.instrument !== inst.id) return;
        this.activate(inst.id, sampler);
        this.onStatus(''); // clear an earlier "couldn't load" note
      },
      // Called once per missing file; one bad file sinks the whole instrument.
      onerror: () => {
        if (failed) return;
        failed = true;
        this.samplers.delete(inst.id);
        sampler.dispose();
        if (this.instrument !== inst.id) return;
        if (retry) this.setInstrument(inst.id, false); // a single flaky request shouldn't hide it
        else this.fail(inst);
      },
    });
    if (inst.filter) sampler.chain(inst.filter(), this.vol);
    else sampler.connect(this.vol);
    this.samplers.set(inst.id, sampler);
    this.onChange();
    // Until the first instrument arrives, a synth keeps the keys playable.
    setTimeout(() => !sampler.loaded && !this.active && this.instrument === inst.id && this.useSynth(), 15000);
  }

  private activate(id: string, sampler: Tone.Sampler) {
    if (this.active === sampler) return;
    this.stopAll();
    this.active = sampler;
    this.activeId = id;
    this.onChange();
  }

  private fail(inst: Instrument) {
    this.unavailable.add(inst.id);
    if (this.active) {
      this.instrument = this.activeId;
      this.onStatus(`${inst.name} couldn't load, so it was removed from the list`);
    } else {
      this.useSynth();
      this.onStatus(`Using synth (${inst.name.toLowerCase()} samples unavailable)`);
    }
    this.onChange();
  }

  private useSynth() {
    this.synth ??= new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.005, decay: 0.3, sustain: 0.3, release: 1 },
    }).connect(this.vol);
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

  private ticker?: Tone.Synth;
  /** Metronome tick: a short beep, higher on the first beat of the bar. */
  click(accent: boolean) {
    this.ticker ??= new Tone.Synth({
      oscillator: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.02 },
      volume: -8,
    }).connect(this.vol);
    this.ticker.triggerAttackRelease(accent ? 1568 : 1046, 0.03, Tone.now());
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

  /** True while an offline render swaps Tone's global context: live notes must wait. */
  rendering = false;

  /**
   * Render notes to audio in an offline context, with the loaded instrument (or the synth
   * fallback), the volume setting and the instrument's filter. Times are in seconds.
   */
  async render(notes: { t: number; dur: number; midi: number; vel: number }[], seconds: number): Promise<AudioBuffer> {
    this.stopAll();
    this.rendering = true;
    try {
      const inst = instrumentById(this.activeId || this.instrument);
      const live = this.active;
      const level = this.vol.volume.value;
      // Reuse the samples already decoded for live playing instead of fetching them again.
      const decoded: Record<string, AudioBuffer> = {};
      for (const [k, b] of (live as any)?._buffers?._buffers ?? []) if (b.loaded) decoded[k] = b.get();
      const reuse = !!live && Object.keys(decoded).length > 0;
      const buf = await Tone.Offline(async () => {
        const out = new Tone.Volume(level).toDestination();
        let voice: { triggerAttackRelease: Function };
        if (live) {
          const s = new Tone.Sampler({
            urls: reuse ? decoded : inst.urls,
            baseUrl: reuse ? undefined : inst.baseUrl,
            release: inst.release,
            volume: inst.volume ?? 0,
          });
          if (inst.filter) s.chain(inst.filter(), out);
          else s.connect(out);
          await Tone.loaded();
          voice = s;
        } else {
          voice = new Tone.PolySynth(Tone.Synth, {
            oscillator: { type: 'triangle' },
            envelope: { attack: 0.005, decay: 0.3, sustain: 0.3, release: 1 },
          }).connect(out);
        }
        for (const n of notes)
          voice.triggerAttackRelease(Tone.Frequency(n.midi, 'midi').toFrequency(), Math.max(n.dur, 0.08), n.t, n.vel);
      }, seconds, 2, 44100);
      return buf.get()!;
    } finally {
      this.rendering = false;
    }
  }

  now() {
    return Tone.now();
  }
}
