import type { Song } from '../song';
import { parseAbc } from './abc';
import { parseMidi } from './midi';
import { parseMusicXml, unzipMxl } from './musicxml';
import { looksLikeLetterSheet, looksLikeNoteNames, parseLetterSheet, parseNoteNames } from './text';

const stripExt = (n: string) => n.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
const tag = (s: Song, format: string) => ((s.format = format), s);

/** Auto-detect format from content (not just the extension) and import. */
export function importBytes(buf: ArrayBuffer, name: string, source: string): Song {
  const b = new Uint8Array(buf);
  const magic = String.fromCharCode(...b.slice(0, 4));
  if (magic === 'MThd') return tag(parseMidi(b, stripExt(name), source), 'MIDI');
  if (magic.startsWith('PK')) return tag(parseMusicXml(unzipMxl(b), source, stripExt(name)), 'MusicXML (.mxl)');
  return importText(new TextDecoder().decode(b), stripExt(name), source);
}

export function importText(text: string, title = 'Pasted', source = 'Pasted'): Song {
  const s = text.trim();
  if (!s) throw new Error('Nothing to import');
  if (/<score-partwise|<score-timewise/.test(s)) return tag(parseMusicXml(s, source, title), 'MusicXML');
  if (/^\s*<\?xml|^\s*<!DOCTYPE|^\s*<html/i.test(s)) throw new Error('This file is not MusicXML');
  if (/^K:/m.test(s) && (/^X:/m.test(s) || /^[TML]:/m.test(s))) {
    const abc = /^X:/m.test(s) ? s : `X:1\n${s}`;
    return tag(parseAbc(abc, source, title), 'ABC');
  }
  if (looksLikeNoteNames(s)) return tag(Object.assign(parseNoteNames(s, title), { source }), 'Note names');
  if (!looksLikeLetterSheet(s))
    throw new Error("Couldn't recognise these notes. Try note names (C D E, E5 D#5, Do Re Mi), a letter sheet (t y u [tu]), ABC or MusicXML.");
  return tag(Object.assign(parseLetterSheet(s, title), { source }), 'Letter sheet');
}

export async function importUrl(url: string, source = 'URL'): Promise<Song> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error('That site blocks loading from other pages. Download the file and drop it here instead.');
  }
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const name = decodeURIComponent(new URL(res.url || url).pathname.split('/').pop() || 'Song');
  return importBytes(await res.arrayBuffer(), name, source);
}
