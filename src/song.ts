// One internal song format: every importer produces this.
export interface Note {
  t: number;     // start, seconds
  dur: number;   // seconds
  midi: number;  // MIDI pitch
  vel: number;   // 0..1
  track: number; // index into Song.tracks
}

export interface TrackInfo {
  name: string;
  noteCount: number;
  enabled: boolean;
}

export interface Song {
  title: string;
  artist?: string;
  source: string; // e.g. "Built-in", "BitMidi", "The Session", "File"
  format?: string; // detected input format
  notes: Note[];
  tracks: TrackInfo[];
  duration: number;
}

export interface Chord {
  t: number;
  notes: Note[];
}

export function finalizeSong(
  partial: Omit<Song, 'duration' | 'tracks'> & { tracks?: TrackInfo[] },
): Song {
  const notes = partial.notes
    .filter((n) => n.midi >= 21 && n.midi <= 108 && n.dur > 0)
    .sort((a, b) => a.t - b.t || a.midi - b.midi);
  if (!notes.length) throw new Error('No playable notes found');
  // Shift so the song starts right away.
  const t0 = notes[0].t;
  for (const n of notes) n.t -= t0;
  const maxTrack = Math.max(...notes.map((n) => n.track));
  const tracks: TrackInfo[] =
    partial.tracks ??
    Array.from({ length: maxTrack + 1 }, (_, i) => ({
      name: `Part ${i + 1}`,
      noteCount: 0,
      enabled: true,
    }));
  for (const tr of tracks) tr.noteCount = 0;
  for (const n of notes) if (tracks[n.track]) tracks[n.track].noteCount++;
  const duration = Math.max(...notes.map((n) => n.t + n.dur));
  return { ...partial, notes, tracks, duration };
}

/** Group notes of enabled tracks into chords (onsets within `eps` seconds). */
export function toChords(song: Song, eps = 0.04): Chord[] {
  const chords: Chord[] = [];
  for (const n of song.notes) {
    if (!song.tracks[n.track]?.enabled) continue;
    const last = chords[chords.length - 1];
    if (last && n.t - last.t <= eps) {
      if (!last.notes.some((m) => m.midi === n.midi)) last.notes.push(n);
    } else chords.push({ t: n.t, notes: [n] });
  }
  return chords;
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (m: number, octave = true) =>
  NAMES[m % 12] + (octave ? Math.floor(m / 12) - 1 : '');
export const isBlack = (m: number) => [1, 3, 6, 8, 10].includes(m % 12);
