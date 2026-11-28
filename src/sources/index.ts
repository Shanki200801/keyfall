import type { Song } from '../song';
import { importText, importUrl } from '../importers/detect';
import { parseAbc, sessionAbc } from '../importers/abc';
import { BUILTIN } from './builtin';

export interface SearchResult {
  id: string;
  title: string;
  subtitle?: string;
  source: SourceId;
  link?: string;
  load: () => Promise<Song>;
}

export type SourceId = 'builtin' | 'bitmidi' | 'thesession' | 'archive';

export const SOURCES: Record<SourceId, { label: string; hint: string }> = {
  builtin: { label: 'Built-in', hint: 'Classics bundled with the app' },
  bitmidi: { label: 'BitMidi', hint: '100k+ MIDI files: pop, games, TV, classical' },
  thesession: { label: 'The Session', hint: 'Folk tunes in ABC notation' },
  archive: { label: 'Internet Archive', hint: 'MIDI uploads on archive.org' },
};

async function json(url: string, signal?: AbortSignal) {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^\w\s]/g, '');

function searchBuiltin(q: string): SearchResult[] {
  const words = norm(q).split(/\s+/).filter(Boolean);
  return BUILTIN.filter((s) => {
    const hay = norm(`${s.title} ${s.artist}`);
    return words.every((w) => hay.includes(w));
  }).map((s) => ({
    id: `builtin:${s.title}`,
    title: s.title,
    subtitle: s.artist,
    source: 'builtin',
    load: async () => {
      const song = importText(s.text, s.title, 'Built-in');
      song.artist = s.artist;
      return song;
    },
  }));
}

async function searchBitmidi(q: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const data = await json(`https://bitmidi.com/api/midi/search?q=${encodeURIComponent(q)}&page=0`, signal);
  return (data.result?.results ?? []).slice(0, 15).map((r: any) => ({
    id: `bitmidi:${r.id}`,
    title: String(r.name).replace(/\.midi?$/i, ''),
    subtitle: `${r.plays ?? 0} plays`,
    source: 'bitmidi',
    link: `https://bitmidi.com${r.url}`,
    load: async () => {
      const song = await importUrl(`https://bitmidi.com${r.downloadUrl}`, 'BitMidi');
      song.title = String(r.name).replace(/\.midi?$/i, '');
      return song;
    },
  }));
}

async function searchSession(q: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const data = await json(`https://thesession.org/tunes/search?q=${encodeURIComponent(q)}&format=json&perpage=10`, signal);
  return (data.tunes ?? []).map((t: any) => ({
    id: `thesession:${t.id}`,
    title: t.name,
    subtitle: t.type,
    source: 'thesession',
    link: t.url,
    load: async () => {
      const tune = await json(`https://thesession.org/tunes/${t.id}?format=json`);
      const setting = tune.settings?.[0];
      if (!setting) throw new Error('Tune has no settings');
      const song = parseAbc(sessionAbc(tune.name, tune.type, setting.key, setting.abc), 'The Session', tune.name);
      song.artist = `${tune.type} · ${setting.key}`;
      song.format = 'ABC';
      return song;
    },
  }));
}

async function searchArchive(q: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const url =
    'https://archive.org/advancedsearch.php?q=' +
    encodeURIComponent(`(${q}) AND format:MIDI`) +
    '&fl[]=identifier&fl[]=title&fl[]=creator&rows=10&output=json';
  const data = await json(url, signal);
  return (data.response?.docs ?? []).map((d: any) => ({
    id: `archive:${d.identifier}`,
    title: d.title,
    subtitle: Array.isArray(d.creator) ? d.creator[0] : d.creator,
    source: 'archive',
    link: `https://archive.org/details/${d.identifier}`,
    load: async () => {
      const meta = await json(`https://archive.org/metadata/${d.identifier}`);
      const file = (meta.files ?? []).find((f: any) => /\.midi?$/i.test(f.name));
      if (!file) throw new Error('No MIDI file in this item');
      const fileUrl = `https://archive.org/cors/${d.identifier}/${encodeURIComponent(file.name)}`;
      const song = await importUrl(fileUrl, 'Internet Archive');
      song.title = d.title;
      return song;
    },
  }));
}

const SEARCHERS: Record<SourceId, (q: string, s?: AbortSignal) => Promise<SearchResult[]> | SearchResult[]> = {
  builtin: searchBuiltin,
  bitmidi: searchBitmidi,
  thesession: searchSession,
  archive: searchArchive,
};

/** Query every enabled source in parallel; report each source as it arrives. */
export function searchAll(
  q: string,
  enabled: SourceId[],
  onResult: (src: SourceId, results: SearchResult[] | Error) => void,
  signal?: AbortSignal,
) {
  return Promise.all(
    enabled.map(async (src) => {
      try {
        onResult(src, await SEARCHERS[src](q, signal));
      } catch (e) {
        if (!signal?.aborted) onResult(src, e as Error);
      }
    }),
  );
}

export const builtinList = () => searchBuiltin('');
