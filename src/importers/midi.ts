import { Midi } from '@tonejs/midi';
import { finalizeSong, type Note, type Song, type TrackInfo } from '../song';

export function parseMidi(data: ArrayBuffer | Uint8Array, title: string, source: string): Song {
  const midi = new Midi(data);
  const notes: Note[] = [];
  const tracks: TrackInfo[] = [];
  for (const tr of midi.tracks) {
    // Skip drum tracks (channel 10) and empty tracks.
    if (tr.channel === 9 || tr.instrument.percussion || !tr.notes.length) continue;
    const idx = tracks.length;
    const name = tr.name?.trim() || tr.instrument.name || `Track ${idx + 1}`;
    // By default enable piano-ish / melodic tracks; still let the user toggle.
    tracks.push({ name, noteCount: 0, enabled: true });
    for (const n of tr.notes)
      notes.push({ t: n.time, dur: n.duration, midi: n.midi, vel: n.velocity, track: idx });
  }
  // Busy arrangements: keep only the 2 densest tracks enabled at first.
  if (tracks.length > 3) {
    const counts = tracks.map((_, i) => notes.filter((n) => n.track === i).length);
    const top = counts.map((c, i) => [c, i]).sort((a, b) => b[0] - a[0]).slice(0, 2).map((x) => x[1]);
    tracks.forEach((t, i) => (t.enabled = top.includes(i)));
  }
  const bpm = midi.header.tempos[0]?.bpm;
  const beats = midi.header.timeSignatures[0]?.timeSignature[0];
  const grid = bpm ? { origin: 0, bpm, beats: beats && beats > 0 ? beats : 4 } : undefined;
  return finalizeSong({ title: midi.name?.trim() || title, source, notes, tracks, grid });
}
