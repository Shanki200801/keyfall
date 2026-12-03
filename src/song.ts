// One internal song format: every importer produces this.
export interface Note {
  t: number;     // start, seconds
  dur: number;   // seconds
  midi: number;  // MIDI pitch
  vel: number;   // 0..1
  track: number; // index into Song.tracks
  m0?: number;   // pitch as loaded, before transposing
  hand?: 0 | 1;  // 0 left, 1 right (estimated)
}

export interface TrackInfo {
  name: string;
  noteCount: number;
  enabled: boolean;
}

/** Beat grid: beat k is at origin + k * 60/bpm (song seconds); `beats` per bar. */
export interface Grid {
  origin: number;
  bpm: number;
  beats: number;
}

export interface Song {
  title: string;
  artist?: string;
  source: string; // e.g. "Built-in", "BitMidi", "The Session", "File"
  format?: string; // detected input format
  notes: Note[];
  tracks: TrackInfo[];
  duration: number;
  grid?: Grid; // from the file's tempo, or tapped in; default 100 bpm in 4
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
  // The grid is rebased with the notes so clicks stay on the beat.
  const grid = partial.grid && { ...partial.grid, origin: partial.grid.origin - t0 };
  return { ...partial, notes, tracks, duration, grid };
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

export type NameStyle = 'english' | 'german' | 'solfege' | 'sargam';
const STYLES: Record<NameStyle, string[]> = {
  english: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
  german: ['C', 'Cis', 'D', 'Dis', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'B', 'H'],
  solfege: ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'],
  sargam: ['Sa', 're', 'Re', 'ga', 'Ga', 'Ma', 'ma', 'Pa', 'dha', 'Dha', 'ni', 'Ni'], // lowercase = komal/tivra
};
let style: NameStyle = 'english';
export const setNameStyle = (s: NameStyle) => (style = s);
export const noteName = (m: number, octave = true) =>
  STYLES[style][m % 12] + (octave ? Math.floor(m / 12) - 1 : '');
export const isBlack = (m: number) => [1, 3, 6, 8, 10].includes(m % 12);

/** Shift every note by `semis`, folding back into the 88 keys. Always relative to the loaded pitches. */
export function transposeSong(song: Song, semis: number) {
  for (const n of song.notes) {
    n.m0 ??= n.midi;
    let m = n.m0 + semis;
    while (m > 108) m -= 12;
    while (m < 21) m += 12;
    n.midi = m;
  }
}

/** Estimate left/right hand per note: two parts split by pitch, otherwise two drifting hand centres. */
export function assignHands(song: Song) {
  const avg = song.tracks.map((_, i) => {
    const ns = song.notes.filter((n) => n.track === i);
    return ns.length ? ns.reduce((a, n) => a + (n.m0 ?? n.midi), 0) / ns.length : 0;
  });
  if (song.tracks.length === 2 && song.tracks.every((t) => t.noteCount)) {
    const right = avg[0] >= avg[1] ? 0 : 1;
    for (const n of song.notes) n.hand = n.track === right ? 1 : 0;
    return;
  }
  let L = 48, R = 72; // centres follow the music, never closer than an octave
  for (const n of song.notes) {
    const m = n.m0 ?? n.midi;
    n.hand = Math.abs(m - R) < Math.abs(m - L) ? 1 : 0;
    if (n.hand) R += (m - R) * 0.1;
    else L += (m - L) * 0.1;
    if (R - L < 12) n.hand ? (L = R - 12) : (R = L + 12);
  }
}
