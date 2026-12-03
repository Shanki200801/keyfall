import { Midi } from '@tonejs/midi';
import { finalizeSong, type Note, type Song } from './song';

/** Captures the notes the user plays (keyboard, mouse, touch or MIDI) as a Song. */
export class Recorder {
  recording = false;
  private t0 = 0;
  private open = new Map<number, { t: number; vel: number }>();
  private notes: Note[] = [];

  get count() {
    return this.notes.length + this.open.size;
  }
  get elapsed() {
    return this.recording ? (performance.now() - this.t0) / 1000 : 0;
  }

  start() {
    this.recording = true;
    this.t0 = performance.now();
    this.open.clear();
    this.notes = [];
  }

  noteOn(midi: number, vel: number) {
    if (!this.recording || this.open.has(midi)) return;
    this.open.set(midi, { t: this.elapsed, vel });
  }

  noteOff(midi: number) {
    const o = this.open.get(midi);
    if (!this.recording || !o) return;
    this.open.delete(midi);
    this.notes.push({ t: o.t, dur: Math.max(this.elapsed - o.t, 0.05), midi, vel: o.vel, track: 0 });
  }

  /** Finish and return the recording, or undefined if nothing was played. */
  stop(title: string): Song | undefined {
    if (!this.recording) return;
    for (const m of [...this.open.keys()]) this.noteOff(m); // close notes still held
    this.recording = false;
    if (!this.notes.length) return;
    return finalizeSong({
      title,
      source: 'Recording',
      format: 'Recorded',
      notes: this.notes,
      tracks: [{ name: 'You', noteCount: 0, enabled: true }],
    });
  }
}

/** Encode any song as a Standard MIDI File (one track per part). */
export function songToMidi(song: Song): Uint8Array {
  const midi = new Midi();
  midi.name = song.title;
  song.tracks.forEach((tr, i) => {
    const t = midi.addTrack();
    t.name = tr.name;
    for (const n of song.notes)
      if (n.track === i) t.addNote({ midi: n.midi, time: n.t, duration: n.dur, velocity: n.vel });
  });
  return midi.toArray();
}
