import { unzipSync, strFromU8 } from 'fflate';
import { finalizeSong, type Note, type Song, type TrackInfo } from '../song';

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** .mxl is a zip; container.xml points at the real score file. */
export function unzipMxl(buf: Uint8Array): string {
  const files = unzipSync(buf);
  const container = files['META-INF/container.xml'];
  let path: string | undefined;
  if (container) {
    const doc = new DOMParser().parseFromString(strFromU8(container), 'application/xml');
    path = doc.querySelector('rootfile')?.getAttribute('full-path') ?? undefined;
  }
  path ??= Object.keys(files).find((f) => /\.(musicxml|xml)$/i.test(f) && !f.startsWith('META-INF'));
  if (!path || !files[path]) throw new Error('No score inside .mxl');
  return strFromU8(files[path]);
}

export function parseMusicXml(xml: string, source: string, fallbackTitle = 'Score'): Song {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Invalid MusicXML');
  if (doc.querySelector('score-timewise')) throw new Error('Timewise MusicXML is not supported');
  const title =
    doc.querySelector('work > work-title')?.textContent?.trim() ||
    doc.querySelector('movement-title')?.textContent?.trim() ||
    fallbackTitle;
  const artist = doc.querySelector('identification > creator[type="composer"]')?.textContent?.trim();

  const partNames = new Map<string, string>();
  doc.querySelectorAll('part-list > score-part').forEach((p) =>
    partNames.set(p.getAttribute('id') ?? '', p.querySelector('part-name')?.textContent?.trim() || ''),
  );

  // Tempo map in quarter-note beats → seconds. Collected from the first part's <sound tempo>.
  const tempoEvents: { beat: number; bpm: number }[] = [];
  const notes: { beat: number; beats: number; midi: number; track: number }[] = [];
  const tracks: TrackInfo[] = [];

  doc.querySelectorAll('part').forEach((part, pIdx) => {
    let divisions = 1;
    let pos = 0; // in divisions
    let measureStartBeat = 0;
    let lastStart = 0;
    let transpose = 0;
    // Each staff becomes its own track (piano: right hand / left hand).
    const staffTrack = new Map<string, number>();
    const trackFor = (staff: string) => {
      if (!staffTrack.has(staff)) {
        staffTrack.set(staff, tracks.length);
        const base = partNames.get(part.getAttribute('id') ?? '') || `Part ${pIdx + 1}`;
        tracks.push({ name: staff === '1' ? base : `${base} (staff ${staff})`, noteCount: 0, enabled: true });
      }
      return staffTrack.get(staff)!;
    };
    // Open ties per pitch, so tied notes merge.
    const ties = new Map<number, (typeof notes)[number]>();

    for (const measure of Array.from(part.querySelectorAll(':scope > measure'))) {
      pos = 0;
      let measureLen = 0;
      for (const el of Array.from(measure.children)) {
        const beatsOf = (d: number) => d / divisions;
        switch (el.tagName) {
          case 'attributes': {
            const d = el.querySelector('divisions')?.textContent;
            if (d) divisions = Number(d) || 1;
            const ch = el.querySelector('transpose > chromatic')?.textContent;
            if (ch) transpose = Number(ch) || 0;
            break;
          }
          case 'backup':
            pos -= Number(el.querySelector('duration')?.textContent ?? 0);
            break;
          case 'forward':
            pos += Number(el.querySelector('duration')?.textContent ?? 0);
            break;
          case 'direction':
          case 'sound': {
            const s = el.tagName === 'sound' ? el : el.querySelector('sound');
            const t = s?.getAttribute('tempo');
            if (t && pIdx === 0) tempoEvents.push({ beat: measureStartBeat + beatsOf(pos), bpm: Number(t) });
            break;
          }
          case 'note': {
            if (el.querySelector('grace')) break; // ignore grace notes (no duration)
            const dur = Number(el.querySelector(':scope > duration')?.textContent ?? 0);
            const isChord = !!el.querySelector(':scope > chord');
            const start = isChord ? lastStart : pos;
            if (!isChord) {
              lastStart = pos;
              pos += dur;
            }
            measureLen = Math.max(measureLen, pos);
            const pitch = el.querySelector(':scope > pitch');
            if (!pitch || el.querySelector(':scope > rest')) break;
            const step = pitch.querySelector('step')?.textContent ?? 'C';
            const alter = Number(pitch.querySelector('alter')?.textContent ?? 0);
            const octave = Number(pitch.querySelector('octave')?.textContent ?? 4);
            const midi = 12 * (octave + 1) + STEP[step] + Math.round(alter) + transpose;
            const beat = measureStartBeat + beatsOf(start);
            const beats = beatsOf(dur);
            const tieTypes = Array.from(el.querySelectorAll(':scope > tie')).map((t) => t.getAttribute('type'));
            const open = ties.get(midi);
            if (open && tieTypes.includes('stop')) {
              open.beats = beat + beats - open.beat;
              if (!tieTypes.includes('start')) ties.delete(midi);
              break;
            }
            const staff = el.querySelector(':scope > staff')?.textContent ?? '1';
            const n = { beat, beats, midi, track: trackFor(staff) };
            notes.push(n);
            if (tieTypes.includes('start')) ties.set(midi, n);
            break;
          }
        }
      }
      measureStartBeat += Math.max(measureLen, pos) / divisions;
    }
  });

  // Beats → seconds using the tempo map (default 100 bpm).
  tempoEvents.sort((a, b) => a.beat - b.beat);
  if (!tempoEvents.length || tempoEvents[0].beat > 0) tempoEvents.unshift({ beat: 0, bpm: tempoEvents[0]?.bpm ?? 100 });
  const toSec = (beat: number) => {
    let sec = 0;
    for (let i = 0; i < tempoEvents.length; i++) {
      const e = tempoEvents[i];
      const end = Math.min(beat, tempoEvents[i + 1]?.beat ?? Infinity);
      if (end <= e.beat) break;
      sec += ((end - e.beat) * 60) / e.bpm;
    }
    return sec;
  };

  const out: Note[] = notes.map((n) => ({
    t: toSec(n.beat),
    dur: toSec(n.beat + n.beats) - toSec(n.beat),
    midi: n.midi,
    vel: 0.7,
    track: n.track,
  }));
  return finalizeSong({ title, artist, source, notes: out, tracks });
}
