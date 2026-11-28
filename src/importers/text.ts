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
const STEPS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

function nameToMidi(tok: string): { midi: number; beats: number } | undefined {
  const m = tok.match(NOTE_RE);
  if (!m) return;
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  return { midi: 12 * (Number(m[3]) + 1) + STEPS[m[1].toLowerCase()] + acc, beats: m[4] ? Number(m[4]) : 1 };
}

/** "C4 D4 E4:2 [C4 E4 G4] R" — note names with optional :beats, [] chords, R or - rests. */
export function parseNoteNames(text: string, title = 'Pasted notes', bpm = 120): Song {
  const beat = 60 / bpm;
  const notes: Note[] = [];
  let t = 0;
  const re = /\[([^\]]+)\](?::(\d*\.?\d+))?|(\S+)/g;
  for (const m of text.matchAll(re)) {
    if (m[1]) {
      const parts = m[1].split(/[\s,]+/).map(nameToMidi).filter(Boolean) as { midi: number; beats: number }[];
      const beats = m[2] ? Number(m[2]) : Math.max(1, ...parts.map((p) => p.beats));
      for (const p of parts) notes.push({ t, dur: beats * beat * 0.95, midi: p.midi, vel: 0.75, track: 0 });
      t += beats * beat;
    } else {
      const tok = m[3];
      const rest = tok.match(/^(?:R|-|_)(?::(\d*\.?\d+))?$/i);
      if (rest) { t += (rest[1] ? Number(rest[1]) : 1) * beat; continue; }
      const chord = tok.split('+').map(nameToMidi);
      if (chord.some((c) => !c)) continue;
      const beats = chord[0]!.beats;
      for (const c of chord) notes.push({ t, dur: beats * beat * 0.95, midi: c!.midi, vel: 0.75, track: 0 });
      t += beats * beat;
    }
  }
  return finalizeSong({ title, source: 'Pasted', notes, tracks: [{ name: 'Melody', noteCount: 0, enabled: true }] });
}

export function looksLikeNoteNames(text: string) {
  const toks = text.replace(/[\[\]]/g, ' ').split(/[\s+]+/).filter(Boolean);
  if (!toks.length) return false;
  const ok = toks.filter((t) => NOTE_RE.test(t) || /^(R|-|_)(:\d*\.?\d+)?$/i.test(t)).length;
  return ok / toks.length > 0.8;
}
