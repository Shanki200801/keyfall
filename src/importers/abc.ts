import abcjs from 'abcjs';
import type { Song } from '../song';
import { parseMidi } from './midi';

/** ABC → binary MIDI (via abcjs, handles repeats/endings/triplets) → Song. */
export function parseAbc(abc: string, source: string, fallbackTitle = 'ABC tune'): Song {
  const title = abc.match(/^T:\s*(.+)$/m)?.[1].trim() || fallbackTitle;
  const out = abcjs.synth.getMidiFile(abc, { midiOutputType: 'binary', chordsOff: true });
  const bin: Uint8Array | undefined = Array.isArray(out) ? out[0] : out;
  if (!bin || !(bin instanceof Uint8Array)) throw new Error('Could not convert ABC');
  const song = parseMidi(bin, title, source);
  song.title = title;
  song.tracks.forEach((t, i) => (t.name = i === 0 ? 'Melody' : `Voice ${i + 1}`));
  return song;
}

const TYPE_METER: Record<string, string> = {
  jig: '6/8', reel: '4/4', 'slip jig': '9/8', hornpipe: '4/4', polka: '2/4',
  slide: '12/8', waltz: '3/4', barndance: '4/4', strathspey: '4/4',
  'three-two': '3/2', mazurka: '3/4', march: '4/4',
};

/** thesession.org returns only the ABC body, so build the header. */
export function sessionAbc(name: string, type: string, key: string, body: string) {
  const k = key
    .replace(/major$/i, '')
    .replace(/minor$/i, 'm')
    .replace(/dorian$/i, 'dor')
    .replace(/mixolydian$/i, 'mix')
    .replace(/lydian$/i, 'lyd')
    .replace(/phrygian$/i, 'phr')
    .replace(/locrian$/i, 'loc');
  const meter = TYPE_METER[type.toLowerCase()] ?? '4/4';
  return `X:1\nT:${name}\nR:${type}\nM:${meter}\nL:1/8\nQ:1/4=110\nK:${k}\n${body.replace(/!/g, '\n')}`;
}
