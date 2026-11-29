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

const NOTE_RE = /^([A-Ga-g])([#b♯♭]?)(-?\d)(?::(\d*\.?\d+))?$/;          // with an octave: E5, d#4
const BARE_RE = /^([A-G])([#b♯♭]?)(?::(\d*\.?\d+))?$/;                    // without: E, D#
const LOWER_RE = /^([a-g])([#b♯♭]?)(?::(\d*\.?\d+))?$/;                   // e, d#: only when the whole text is notes
const SOLFEGE_RE = /^(do|re|mi|fa|sol|so|la|si|ti)([#b♯♭]?)(\d)?(?::(\d*\.?\d+))?$/i;
const REST_RE = /^(?:R|-|_)(?::(\d*\.?\d+))?$/i;
const STEPS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const SOLFEGE: Record<string, number> = { do: 0, re: 2, mi: 4, fa: 5, sol: 7, so: 7, la: 9, si: 11, ti: 11 };
const CENTER = 65.5; // the first octave-less note lands in octave 4 (C4..B4)
const PULL = 0.3;    // how strongly later notes are drawn back towards CENTER

const accidental = (a: string) => (a === '#' || a === '♯' ? 1 : a === 'b' || a === '♭' ? -1 : 0);
const isNote = (t: string, lower = true) =>
  NOTE_RE.test(t) || BARE_RE.test(t) || SOLFEGE_RE.test(t) || (lower && LOWER_RE.test(t));

/**
 * Note name → MIDI. A note without an octave goes to the octave closest to the previous note, so
 * steps and small leaps keep the melody's shape. A slight pull towards the middle of the keyboard
 * stops repeated rising arpeggios ("A C E A B E G# B") from drifting octaves upwards.
 */
function nameToMidi(tok: string, prev: number, lower: boolean): { midi: number; beats: number } | undefined {
  const m = tok.match(NOTE_RE);
  if (m) return { midi: 12 * (Number(m[3]) + 1) + STEPS[m[1].toLowerCase()] + accidental(m[2]), beats: m[4] ? Number(m[4]) : 1 };
  let pc: number, beats: string | undefined;
  const sol = tok.match(SOLFEGE_RE);
  const bare = tok.match(BARE_RE) ?? (lower ? tok.match(LOWER_RE) : null);
  if (sol) {
    pc = SOLFEGE[sol[1].toLowerCase()] + accidental(sol[2]);
    if (sol[3]) return { midi: 12 * (Number(sol[3]) + 1) + pc, beats: sol[4] ? Number(sol[4]) : 1 };
    beats = sol[4];
  } else if (bare) {
    pc = STEPS[bare[1].toLowerCase()] + accidental(bare[2]);
    beats = bare[3];
  } else return;
  const cost = (m: number) => Math.abs(m - prev) + PULL * Math.abs(m - CENTER);
  let midi = pc + 12 * Math.floor((prev - pc) / 12); // nearest at or below prev
  if (cost(midi + 12) < cost(midi)) midi += 12;
  else if (cost(midi - 12) < cost(midi)) midi -= 12;
  return { midi, beats: beats ? Number(beats) : 1 };
}

/**
 * Turn separators people paste between notes into spaces: commas, bar lines, en/em dashes, arrows
 * and a trailing full stop. Hyphens split glued notes ("E-D#-E"). A plain "-" on its own means a
 * rest, unless it sits between every pair of notes ("E - D - C").
 */
function normalize(text: string) {
  const s = text.replace(/[–—−,;→|]|\.(?=\s|$)/g, ' ');
  let toks = s.split(/\s+/).filter(Boolean);
  toks = toks.flatMap((t) => {
    const parts = t.split('-');
    return parts.length > 1 && !isNote(t) && parts.every((p) => isNote(p)) ? parts : [t];
  });
  if (toks.length >= 3 && toks.every((t, i) => (i % 2 === 1) === (t === '-'))) toks = toks.filter((t) => t !== '-');
  return toks.join(' ');
}

const tokens = (text: string) => normalize(text).replace(/[\[\]]/g, ' ').split(/[\s+]+/).filter(Boolean);

/** Every token is a note or rest, so lowercase "e d# e" can be read as notes too. */
const allNotes = (toks: string[]) => toks.length > 0 && toks.every((t) => isNote(t) || REST_RE.test(t));

/**
 * "C4 D4 E4:2 [C4 E4 G4] R": note names with optional :beats, [] chords, R or - rests.
 * Octaves are optional, solfège (Do Re Mi) works, and words that aren't notes are skipped.
 */
export function parseNoteNames(text: string, title = 'Pasted notes', bpm = 120): Song {
  const lower = allNotes(tokens(text));
  const beat = 60 / bpm;
  const notes: Note[] = [];
  let t = 0;
  let prev = CENTER;
  const re = /\[([^\]]+)\](?::(\d*\.?\d+))?|(\S+)/g;
  for (const m of normalize(text).matchAll(re)) {
    if (m[1]) {
      const parts: { midi: number; beats: number }[] = [];
      for (const tok of m[1].split(/[\s,]+/)) {
        const p = nameToMidi(tok, parts[parts.length - 1]?.midi ?? prev, lower);
        if (p) parts.push(p);
      }
      if (!parts.length) continue;
      prev = parts[0].midi;
      const beats = m[2] ? Number(m[2]) : Math.max(1, ...parts.map((p) => p.beats));
      for (const p of parts) notes.push({ t, dur: beats * beat * 0.95, midi: p.midi, vel: 0.75, track: 0 });
      t += beats * beat;
    } else {
      const tok = m[3];
      const rest = tok.match(REST_RE);
      if (rest) { t += (rest[1] ? Number(rest[1]) : 1) * beat; continue; }
      const chord: { midi: number; beats: number }[] = [];
      for (const part of tok.split('+')) {
        const c = nameToMidi(part, chord[chord.length - 1]?.midi ?? prev, lower);
        if (!c) break;
        chord.push(c);
      }
      if (chord.length !== tok.split('+').length) continue; // a word, not a note
      prev = chord[0].midi;
      const beats = chord[0].beats;
      for (const c of chord) notes.push({ t, dur: beats * beat * 0.95, midi: c.midi, vel: 0.75, track: 0 });
      t += beats * beat;
    }
  }
  return finalizeSong({ title, source: 'Pasted', notes, tracks: [{ name: 'Melody', noteCount: 0, enabled: true }] });
}

/**
 * Note names, possibly mixed with words ("Twinkle: C C G G", "E (half) D"). Single letters and
 * digits that aren't notes ("t", "y", "9") are letter-sheet keys, so those texts go to the letter sheet parser.
 */
export function looksLikeNoteNames(text: string) {
  const toks = tokens(text);
  if (allNotes(toks)) return toks.some((t) => !REST_RE.test(t));
  const sheetKeys = toks.filter((t) => /^[a-z0-9!@$%^*(]$/.test(t) && !isNote(t)).length;
  if (sheetKeys >= 2) return false;
  const notes = toks.filter((t) => isNote(t, false)).length;
  const rests = toks.filter((t) => REST_RE.test(t)).length;
  return notes >= 3 && (notes + rests) / toks.length >= 0.5;
}

/** Most characters are letter-sheet keys; otherwise the text is something we can't read. */
export function looksLikeLetterSheet(text: string) {
  const chars = [...text.replace(/[\s\[\]|\-]/g, '')];
  return chars.length > 0 && chars.filter((c) => SHEET.has(c)).length / chars.length >= 0.9;
}
