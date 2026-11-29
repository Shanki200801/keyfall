import { finalizeSong, type Note, type Song } from '../song';

/**
 * virtualpiano.net-style letter sheets. 61 keys C2..C7:
 * white keys = 1234567890qwertyuiopasdfghjklzxcvbnm, sharps = Shift of the key below.
 * "t" is middle C.
 */
const WHITES = '1234567890qwertyuiopasdfghjklzxcvbnm';
const SHIFTED: Record<string, string> = { '1': '!', '2': '@', '4': '$', '5': '%', '6': '^', '8': '*', '9': '(' };
const SHEET = new Map<string, number>();
{
  const steps = [0, 2, 4, 5, 7, 9, 11];
  [...WHITES].forEach((ch, i) => {
    const midi = 36 + 12 * Math.floor(i / 7) + steps[i % 7];
    SHEET.set(ch, midi);
    const hasSharp = [0, 2, 5, 7, 9].includes(midi % 12);
    if (hasSharp && midi < 96) {
      const up = /[a-z]/.test(ch) ? ch.toUpperCase() : SHIFTED[ch];
      if (up) SHEET.set(up, midi + 1);
    }
  });
}

/** Letter sheet → notes. Words without spaces play quickly, spaces/"|"/newlines add pauses. */
export function parseLetterSheet(text: string, title = 'Pasted sheet'): Song {
  const STEP = 0.4; // seconds; tempo slider rescales playback anyway
  const notes: Note[] = [];
  let t = 0;
  // Tokenise into: chord "[...]", single key, space, pause.
  const re = /\[([^\]]*)\]|([^\s|\-\[\]])|(\n)|([|\-])|( +)/g;
  type Tok = { kind: 'el'; midis: number[]; arp: boolean } | { kind: 'gap' } | { kind: 'pause' };
  const toks: Tok[] = [];
  for (const m of text.matchAll(re)) {
    if (m[1] !== undefined) {
      const arp = /\s/.test(m[1].trim());
      const midis = [...m[1].replace(/\s/g, '')].map((c) => SHEET.get(c)).filter((x): x is number => x !== undefined);
      if (midis.length) toks.push({ kind: 'el', midis, arp });
    } else if (m[2] !== undefined) {
      const midi = SHEET.get(m[2]);
      if (midi !== undefined) toks.push({ kind: 'el', midis: [midi], arp: false });
    } else if (m[3] || m[4]) toks.push({ kind: 'pause' });
    else toks.push({ kind: 'gap' });
  }
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];
    if (tok.kind === 'pause') t += STEP;
    else if (tok.kind === 'gap') continue;
    else {
      tok.midis.forEach((midi, j) =>
        notes.push({ t: t + (tok.arp ? j * 0.06 : 0), dur: STEP * 0.9, midi, vel: 0.75, track: 0 }),
      );
      // Next element glued to this one (no space) → quick; otherwise a full step.
      t += toks[i + 1]?.kind === 'el' ? STEP / 2 : STEP;
    }
  }
  return finalizeSong({ title, source: 'Pasted', notes, tracks: [{ name: 'Melody', noteCount: 0, enabled: true }] });
}

const NOTE_RE = /^([A-Ga-g])([#b♯♭]?)(-?\d)(?::(\d*\.?\d+))?$/;
// Without an octave ("E D# E B"): capitals only, so letter sheets like "t e a" aren't mistaken for notes.
const BARE_RE = /^([A-G])([#b♯♭]?)(?::(\d*\.?\d+))?$/;
const REST_RE = /^(?:R|-|_)(?::(\d*\.?\d+))?$/i;
const STEPS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const CENTER = 65.5; // the first octave-less note lands in octave 4 (C4..B4)
const PULL = 0.3;    // how strongly later notes are drawn back towards CENTER

/**
 * Note name → MIDI. A note without an octave goes to the octave closest to the previous note, so
 * steps and small leaps keep the melody's shape. A slight pull towards the middle of the keyboard
 * stops repeated rising arpeggios ("A C E A B E G# B") from drifting octaves upwards.
 */
function nameToMidi(tok: string, prev: number): { midi: number; beats: number } | undefined {
  const accidental = (a: string) => (a === '#' || a === '♯' ? 1 : a === 'b' || a === '♭' ? -1 : 0);
  const m = tok.match(NOTE_RE);
  if (m) return { midi: 12 * (Number(m[3]) + 1) + STEPS[m[1].toLowerCase()] + accidental(m[2]), beats: m[4] ? Number(m[4]) : 1 };
  const b = tok.match(BARE_RE);
  if (!b) return;
  const pc = STEPS[b[1].toLowerCase()] + accidental(b[2]);
  const cost = (m: number) => Math.abs(m - prev) + PULL * Math.abs(m - CENTER);
  let midi = pc + 12 * Math.floor((prev - pc) / 12); // nearest at or below prev
  if (cost(midi + 12) < cost(midi)) midi += 12;
  else if (cost(midi - 12) < cost(midi)) midi -= 12;
  return { midi, beats: b[3] ? Number(b[3]) : 1 };
}

/**
 * Turn separators people paste between notes into spaces: commas, en/em dashes, arrows and a
 * trailing full stop. A plain "-" means a rest, unless it sits between every pair of notes ("E - D - C").
 */
function normalize(text: string) {
  const s = text.replace(/[–—−,;→]|\.(?=\s|$)/g, ' ');
  const toks = s.split(/\s+/).filter(Boolean);
  const dashSeparated = toks.length >= 3 && toks.every((t, i) => (i % 2 === 1) === (t === '-'));
  return dashSeparated ? toks.filter((t) => t !== '-').join(' ') : s;
}

/** "C4 D4 E4:2 [C4 E4 G4] R" — note names with optional :beats, [] chords, R or - rests. Octaves are optional. */
export function parseNoteNames(text: string, title = 'Pasted notes', bpm = 120): Song {
  const beat = 60 / bpm;
  const notes: Note[] = [];
  let t = 0;
  let prev = CENTER;
  const re = /\[([^\]]+)\](?::(\d*\.?\d+))?|(\S+)/g;
  for (const m of normalize(text).matchAll(re)) {
    if (m[1]) {
      const parts: { midi: number; beats: number }[] = [];
      for (const tok of m[1].split(/[\s,]+/)) {
        const p = nameToMidi(tok, parts[parts.length - 1]?.midi ?? prev);
        if (p) parts.push(p);
      }
      if (parts.length) prev = parts[0].midi;
      const beats = m[2] ? Number(m[2]) : Math.max(1, ...parts.map((p) => p.beats));
      for (const p of parts) notes.push({ t, dur: beats * beat * 0.95, midi: p.midi, vel: 0.75, track: 0 });
      t += beats * beat;
    } else {
      const tok = m[3];
      const rest = tok.match(REST_RE);
      if (rest) { t += (rest[1] ? Number(rest[1]) : 1) * beat; continue; }
      const chord: { midi: number; beats: number }[] = [];
      for (const part of tok.split('+')) {
        const c = nameToMidi(part, chord[chord.length - 1]?.midi ?? prev);
        if (!c) break;
        chord.push(c);
      }
      if (chord.length !== tok.split('+').length) continue;
      prev = chord[0].midi;
      const beats = chord[0].beats;
      for (const c of chord) notes.push({ t, dur: beats * beat * 0.95, midi: c.midi, vel: 0.75, track: 0 });
      t += beats * beat;
    }
  }
  return finalizeSong({ title, source: 'Pasted', notes, tracks: [{ name: 'Melody', noteCount: 0, enabled: true }] });
}

export function looksLikeNoteNames(text: string) {
  const toks = normalize(text).replace(/[\[\]]/g, ' ').split(/[\s+]+/).filter(Boolean);
  if (!toks.length) return false;
  const ok = toks.filter((t) => NOTE_RE.test(t) || BARE_RE.test(t) || REST_RE.test(t)).length;
  return ok / toks.length > 0.8;
}
