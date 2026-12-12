import './style.css';
import { Audio } from './audio';
import { INSTRUMENTS, instrumentById } from './instruments';
import { KeyMap, KEY_SPAN } from './keymap';
import { Piano, type LabelMode } from './piano';
import { Recorder, audioToWav, songToMidi } from './recorder';
import { Player, type Mode } from './player';
import { assignHands, noteName, setNameStyle, transposeSong, type NameStyle, type Song } from './song';
import { chordName } from './chords';
import { importBytes, importText, importUrl } from './importers/detect';
import { builtinList, searchAll, SOURCES, type SearchResult, type SourceId } from './sources';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = {
  get<T>(k: string, d: T): T {
    try {
      const v = localStorage.getItem(`pp:${k}`);
      return v === null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem(`pp:${k}`, JSON.stringify(v));
    } catch {
      /* storage full or blocked: ignore */
    }
  },
};

const coarse = matchMedia('(pointer: coarse)').matches;
const audio = new Audio();
const keymap = new KeyMap();
const piano = new Piano($('piano'));
let labelMode: LabelMode = store.get<LabelMode>('labels', coarse ? 'cde' : 'both');
const held = new Set<number>();
const recorder = new Recorder();

audio.onStatus = (s) => setStatus(s);
audio.setInstrument(store.get('instrument', 'piano'));
function setStatus(s: string) {
  $('status').textContent = s;
}

// ---------------- piano layout ----------------
// Zoom = key-width multiplier (>1 = bigger keys, fewer of them). Stored per device.
const ZOOM_MIN = 0.35, ZOOM_MAX = 4, ZOOM_STEP = 1.25;
let zoom = store.get('zoom', 1);
const MIN_WHITES = 7, MAX_WHITES = 52;
function layout() {
  const w = $('piano').clientWidth || window.innerWidth;
  const minWhite = (w < 520 ? 30 : coarse ? 34 : 38) * zoom;
  const count = Math.max(MIN_WHITES, Math.min(MAX_WHITES, Math.floor(w / minWhite)));
  piano.setView(count, keymap.base, keymap.base + KEY_SPAN - 1);
  piano.setLabels(labelMode, (m) => keymap.labelForMidi(m));
  for (const m of held) piano.setDown(m, true);
  $('range').textContent = `${noteName(piano.lowMidi)}–${noteName(piano.highMidi)}`;
  $<HTMLButtonElement>('zoom-in').disabled = count <= MIN_WHITES || zoom >= ZOOM_MAX;
  $<HTMLButtonElement>('zoom-out').disabled = count >= MAX_WHITES || zoom <= ZOOM_MIN;
}
new ResizeObserver(layout).observe($('piano'));

function setZoom(dir: 1 | -1) {
  const before = piano.whiteCount;
  // Step until the visible key count actually changes (rounding can swallow a step).
  do {
    zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, dir > 0 ? zoom * ZOOM_STEP : zoom / ZOOM_STEP));
    layout();
  } while (piano.whiteCount === before && zoom > ZOOM_MIN && zoom < ZOOM_MAX);
  store.set('zoom', zoom);
}
$('zoom-in').addEventListener('click', () => setZoom(1));

// Keyboard height: drag the bar above the keys (or focus it and use ↑ ↓). Mouse/trackpad only;
// phones keep the CSS height. Stored per device; double-click or Enter resets.
const KEY_H_MIN = 100, STAGE_MIN = 120, KEY_H_STEP = 20;
const keyResize = $('key-resize');
const wrap = keyResize.parentElement!;
function keyHMax() {
  return Math.max(KEY_H_MIN, wrap.offsetHeight + $('lane').parentElement!.offsetHeight - STAGE_MIN);
}
function setKeyH(h: number | null, save = true) {
  const root = document.documentElement.style;
  if (h === null) root.removeProperty('--key-h');
  else root.setProperty('--key-h', `${Math.round(Math.max(KEY_H_MIN, Math.min(keyHMax(), h)))}px`);
  if (save) store.set('keyH', h === null ? null : wrap.offsetHeight);
  keyResize.setAttribute('aria-valuenow', String(wrap.offsetHeight));
  keyResize.setAttribute('aria-valuemin', String(KEY_H_MIN));
  keyResize.setAttribute('aria-valuemax', String(keyHMax()));
}
if (!coarse) {
  const saved = store.get<number | null>('keyH', null);
  if (saved) setKeyH(saved, false);
  let drag: { y: number; h: number } | undefined;
  keyResize.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    keyResize.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, h: wrap.offsetHeight };
    document.body.classList.add('resizing');
  });
  keyResize.addEventListener('pointermove', (e) => drag && setKeyH(drag.h + drag.y - e.clientY, false));
  const end = () => {
    if (!drag) return;
    drag = undefined;
    document.body.classList.remove('resizing');
    setKeyH(wrap.offsetHeight);
  };
  keyResize.addEventListener('pointerup', end);
  keyResize.addEventListener('pointercancel', end);
  keyResize.addEventListener('dblclick', () => setKeyH(null));
  keyResize.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? KEY_H_STEP * 3 : KEY_H_STEP;
    const h = wrap.offsetHeight;
    const next = { ArrowUp: h + step, ArrowDown: h - step, PageUp: h + step * 3, PageDown: h - step * 3, Home: keyHMax(), End: KEY_H_MIN }[e.key];
    if (next !== undefined) setKeyH(next);
    else if (e.key === 'Enter') setKeyH(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  // Keep a saved height within bounds when the window gets smaller.
  window.addEventListener('resize', () => {
    if (store.get<number | null>('keyH', null)) setKeyH(store.get<number>('keyH', 0), false);
  });
} else keyResize.hidden = true;
$('zoom-out').addEventListener('click', () => setZoom(-1));

/** Highest base (the "q" key) allowed: on touch there is no keyboard map, so allow reaching the top octaves. */
const MAX_BASE = coarse ? 96 : 72;
function shiftOctave(d: number) {
  const before = keymap.base;
  keymap.shift(d, MAX_BASE);
  if (keymap.base !== before) layout();
}

/** Is this note playable right now (mapped key on desktop, visible key on touch)? */
const reachable = (m: number) =>
  m >= piano.lowMidi && m <= piano.highMidi && (coarse || keymap.inRange(m));

/**
 * Auto-follow: move the octave so the music ahead is playable.
 *
 * The keyboard map always starts on a C and covers about three octaves, which is often less than
 * the distance between a piece's bass and melody. Following each chord on its own made the map jump
 * back and forth between them several times a second, relabelling every note in the lane. Instead,
 * pick the octave that covers the most notes in the next few seconds, and only move when it's
 * clearly better. Notes left out are drawn dimmed. `strict` (Practice, which waits for every note)
 * puts the current chord first and uses the lookahead to break ties.
 */
const LOOKAHEAD = 4;     // seconds of song considered when choosing the octave
const STICKINESS = 1.25; // Play Along moves only if the new octave covers this much more of the lookahead
function ensureVisible(midis: number[], strict = false) {
  if (midis.every(reachable)) return;
  // Semitones playable from a C: the smaller of the visible keys and the keyboard map.
  const viewSpan = piano.highMidi - piano.lowMidi;
  const span = Math.min(viewSpan, coarse ? viewSpan : KEY_SPAN - 1);
  const ahead = [...midis, ...player.upcomingWithin(LOOKAHEAD)];
  const count = (base: number, ms: number[]) => ms.filter((m) => m >= base && m <= base + span).length;
  const score = (base: number) => (strict ? count(base, midis) * 10000 : 0) + count(base, ahead);
  const here = score(keymap.base);
  let best = keymap.base, bestScore = here;
  for (let base = 12; base <= MAX_BASE; base += 12) {
    const s = score(base);
    if (s > bestScore || (s === bestScore && Math.abs(base - keymap.base) < Math.abs(best - keymap.base))) {
      best = base;
      bestScore = s;
    }
  }
  if (best === keymap.base || (!strict && bestScore < here * STICKINESS + 1)) return;
  keymap.base = best;
  layout();
}

/**
 * Before a song starts: scroll the keys so the song's whole pitch range sits on the mapped keys.
 * If it can't fit (too wide, or not aligned to a C), pick the octave covering the most notes and
 * say what transposition would make it fit. ensureVisible still follows the music in that case.
 */
function fitRange(midis: number[]) {
  const viewSpan = piano.highMidi - piano.lowMidi;
  const span = Math.min(viewSpan, coarse ? viewSpan : KEY_SPAN - 1);
  let lo = 127, hi = 0;
  for (const m of midis) { if (m < lo) lo = m; if (m > hi) hi = m; }
  const { base, covered } = keymap.bestBase(midis, span, MAX_BASE);
  if (base !== keymap.base) {
    keymap.base = base;
    layout();
  }
  if (covered === midis.length) return;
  const note = (msg: string) => {
    setStatus(msg);
    setTimeout(() => setStatus(''), 6000);
  };
  if (hi - lo <= span) {
    for (let d = 1; d <= 11; d++)
      for (const t of [-d, d]) {
        if (keymap.bestBase(midis.map((m) => m + t), span, MAX_BASE).covered === midis.length)
          return note(`Song doesn't fit from a C. Transpose ${t > 0 ? '+' : ''}${t} to fit it all on the keys.`);
      }
  }
  note(`Song spans ${noteName(lo)}–${noteName(hi)}, wider than the keys. Keys will follow the music.`);
}

// ---------------- chord name ----------------
let hintChord = '';
function showChord() {
  const el = $('chord');
  const live = chordName([...held]);
  const text = live || (held.size ? '' : hintChord);
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('dim', !live);
}

// ---------------- playing notes ----------------
function press(midi: number, vel = 0.8) {
  if (midi < 21 || midi > 108 || audio.rendering) return;
  held.add(midi);
  audio.noteOn(midi, vel);
  recorder.noteOn(midi, vel);
  piano.setDown(midi, true);
  player.press(midi);
  showChord();
}
function release(midi: number) {
  held.delete(midi);
  audio.noteOff(midi);
  recorder.noteOff(midi);
  piano.setDown(midi, false);
  showChord();
}
piano.onPress = (m) => press(m);
piano.onRelease = release;

const player = new Player($<HTMLCanvasElement>('lane'), {
  playNote: (m, d, v) => audio.play(m, d, v),
  label: (m) => keymap.labelForMidi(m),
  inRange: reachable,
  labelMode: () => labelMode,
  setHints: (h) => {
    piano.setHints(h);
    hintChord = chordName([...h.keys()]);
    showChord();
  },
  flash: (m, on) => piano.setDown(m, on || held.has(m)),
  ensureVisible,
  fitRange,
  onState: updateBar,
  click: (a) => audio.click(a),
  onGrid: (s) => store.set(gridKey(s), s.grid),
});

// Unlock audio on the first gesture (required by iOS/Chrome autoplay rules).
const unlock = () => audio.unlock();
window.addEventListener('pointerdown', unlock, { capture: true });
window.addEventListener('keydown', unlock, { capture: true });

// ---------------- computer keyboard ----------------
const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !(t as HTMLInputElement).type?.match(/range|checkbox|button/));
const codeHeld = new Map<string, number>();

window.addEventListener('keydown', (e) => {
  if ($<HTMLDialogElement>('library').open || picker.open || settings.open || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.shiftKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
    e.preventDefault();
    player.step(e.code === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.code === 'Backslash' || (e.code === 'Enter' && e.target === document.body)) {
    e.preventDefault();
    if (e.repeat || !player.song) return;
    const lp = player.loop, p = Math.max(0, player.pos);
    if (e.code === 'BracketLeft') player.setLoop(p, lp && lp.b > p ? lp.b : player.duration);
    else if (e.code === 'BracketRight') player.setLoop(lp && lp.a < p ? lp.a : 0, p);
    else if (e.code === 'Backslash') player.setLoop(0, 0);
    else player.tap();
    return;
  }
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
    e.preventDefault();
    if (!e.repeat) shiftOctave(e.code === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat && player.song) player.toggle();
    return;
  }
  if (e.code === 'Backspace' && player.song) {
    e.preventDefault();
    player.seek(0);
    return;
  }
  const midi = keymap.midiForCode(e.code);
  if (midi === undefined) return;
  e.preventDefault(); // stops Firefox quick-find on / and '
  if (e.repeat || codeHeld.has(e.code)) return;
  codeHeld.set(e.code, midi);
  press(midi);
});
window.addEventListener('keyup', (e) => {
  const midi = codeHeld.get(e.code);
  if (midi === undefined) return;
  codeHeld.delete(e.code);
  release(midi);
});
window.addEventListener('blur', () => {
  for (const [, m] of codeHeld) release(m);
  codeHeld.clear();
});

// ---------------- MIDI keyboards ----------------
navigator.requestMIDIAccess?.().then(
  (access) => {
    const bind = () =>
      access.inputs.forEach((input) => {
        input.onmidimessage = (msg) => {
          const [st, note, vel] = msg.data ?? [];
          const cmd = st & 0xf0;
          if (cmd === 0x90 && vel > 0) press(note, vel / 127);
          else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) release(note);
        };
      });
    bind();
    access.onstatechange = bind;
  },
  () => {},
);

// ---------------- toolbar ----------------
$('oct-down').addEventListener('click', () => shiftOctave(-1));
$('oct-up').addEventListener('click', () => shiftOctave(1));
$('btn-sustain').addEventListener('click', () => {
  audio.setSustain(!audio.sustain);
  $('btn-sustain').classList.toggle('on', audio.sustain);
  store.set('sustain', audio.sustain);
});
audio.setSustain(store.get('sustain', true));
$('btn-sustain').classList.toggle('on', audio.sustain);

const LABEL_ORDER: LabelMode[] = ['both', 'qwerty', 'cde', 'none'];
function applyLabels() {
  $('labels-ic').textContent = { both: 'Q+C', qwerty: 'QW', cde: 'CDE', none: '—' }[labelMode];
  piano.setLabels(labelMode, (m) => keymap.labelForMidi(m));
  store.set('labels', labelMode);
}
$('btn-labels').addEventListener('click', () => {
  labelMode = LABEL_ORDER[(LABEL_ORDER.indexOf(labelMode) + 1) % LABEL_ORDER.length];
  applyLabels();
});
// Fullscreen (browsers that support it; an installed app is already full screen).
const standalone = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
const fsBtn = $('btn-fs');
fsBtn.hidden = standalone || !document.fullscreenEnabled;
fsBtn.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    /* denied or unsupported */
  }
});
document.addEventListener('fullscreenchange', () => fsBtn.classList.toggle('on', !!document.fullscreenElement));

if ('serviceWorker' in navigator && import.meta.env.PROD)
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});

// ---------------- instrument picker ----------------
const picker = $<HTMLDialogElement>('inst-picker');
const instQ = $<HTMLInputElement>('inst-q');
function showInstrument() {
  const name = instrumentById(audio.instrument).name;
  $('inst-name').textContent = audio.loading ? `Loading ${name}…` : name;
  $('btn-inst').classList.toggle('loading', audio.loading);
  $('btn-inst').title = audio.loading ? `Loading ${name}…` : 'Instrument';
}
function pickInstrument(id: string) {
  audio.setInstrument(id);
  store.set('instrument', id);
  picker.close();
}
function renderInstruments() {
  const words = instQ.value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = INSTRUMENTS.filter((i) => !audio.unavailable.has(i.id) && words.every((w) => `${i.name} ${i.group}`.toLowerCase().includes(w)));
  const list = $('inst-list');
  list.replaceChildren();
  if (!matches.length) {
    list.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'No instruments match.' }));
    return;
  }
  let group = '', grid: HTMLElement | undefined;
  for (const i of matches) {
    if (i.group !== group) {
      group = i.group;
      grid = Object.assign(document.createElement('div'), { className: 'inst-grid' });
      list.append(Object.assign(document.createElement('h3'), { textContent: group }), grid);
    }
    const b = Object.assign(document.createElement('button'), { textContent: i.name, className: 'inst-opt' });
    b.classList.toggle('on', i.id === audio.instrument);
    b.classList.toggle('loading', i.id === audio.instrument && audio.loading);
    b.addEventListener('click', () => pickInstrument(i.id));
    grid!.append(b);
  }
}
$('btn-inst').addEventListener('click', () => {
  instQ.value = '';
  renderInstruments();
  picker.showModal();
  if (!coarse) instQ.focus();
  picker.querySelector<HTMLElement>('.inst-opt.on')?.scrollIntoView({ block: 'center' });
});
instQ.addEventListener('input', renderInstruments);
instQ.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const first = picker.querySelector<HTMLButtonElement>('.inst-opt');
  if (first) first.click();
});
audio.onChange = () => {
  showInstrument();
  store.set('instrument', audio.instrument); // after a failed load this is the previous one again
  if (picker.open) renderInstruments();
};
$('inst-close').addEventListener('click', () => picker.close());
picker.addEventListener('click', (e) => e.target === picker && picker.close());
showInstrument();

const vol = $<HTMLInputElement>('volume');
vol.value = String(store.get('volume', 0.8));
audio.setVolume(Number(vol.value));
vol.addEventListener('input', () => {
  audio.setVolume(Number(vol.value));
  store.set('volume', Number(vol.value));
});

// ---------------- song bar ----------------
const fmt = (t: number) => {
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};
let lastBar = '';
function updateBar() {
  const s = player.song;
  const key = `${s?.title}|${player.playing}|${player.mode}|${Math.floor(player.pos * 4)}|${player.hits.size}|${player.loop?.a}|${player.loop?.b}|${Math.round(player.grid.bpm)}|${player.metro}`;
  if (key === lastBar) return;
  lastBar = key;
  $('bar').hidden = !s;
  $('empty').hidden = !!s;
  if (!s) return;
  $('btn-play').textContent = player.playing ? '❚❚' : '▶';
  $('btn-play').setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
  $('t-cur').textContent = fmt(player.pos);
  $('t-dur').textContent = fmt(player.duration);
  const seek = $<HTMLInputElement>('seek');
  seek.max = String(player.duration);
  if (document.activeElement !== seek) seek.value = String(player.pos);
  document.querySelectorAll<HTMLElement>('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === player.mode));
  $('btn-loop').textContent = player.loop ? 'Loop ✕' : 'Loop';
  $('btn-loop').classList.toggle('on', !!player.loop);
  $("btn-metro").classList.toggle('on', player.metro);
  $('btn-tap').textContent = `Tap ♩${Math.round(player.grid.bpm)}`;
  const sc = player.score;
  $('score').textContent = player.mode === 'demo' || !sc.total ? '' : `${sc.hit}/${sc.total}`;
}

$('btn-play').addEventListener('click', () => player.toggle());
$('btn-restart').addEventListener('click', () => player.seek(0));
$('btn-close').addEventListener('click', () => {
  player.unload();
  audio.stopAll();
  updateBar();
});
$('modes').addEventListener('click', (e) => {
  const m = (e.target as HTMLElement).dataset.mode as Mode | undefined;
  if (!m) return;
  player.setMode(m);
  store.set('mode', m);
  updateBar();
});
player.mode = store.get<Mode>('mode', 'along');
const seek = $<HTMLInputElement>('seek');
seek.addEventListener('input', () => player.seek(Number(seek.value)));
const tempo = $<HTMLInputElement>('tempo');
tempo.addEventListener('input', () => {
  player.rate = Number(tempo.value);
  $('tempo-val').textContent = `${Math.round(player.rate * 100)}%`;
});
$('btn-parts').addEventListener('click', () => ($('parts').hidden = !$('parts').hidden));

function renderParts() {
  const s = player.song!;
  const box = $('parts');
  box.replaceChildren();
  s.tracks.forEach((t, i) => {
    const l = document.createElement('label');
    l.className = `part t${i % 4}`;
    l.innerHTML = `<input type="checkbox"${t.enabled ? ' checked' : ''}> <span class="sw"></span> <span></span> <small>${t.noteCount} notes</small>`;
    l.querySelectorAll('span')[1].textContent = t.name;
    l.querySelector('input')!.addEventListener('change', (e) => {
      t.enabled = (e.target as HTMLInputElement).checked;
      player.refreshChords();
    });
    box.append(l);
  });
  const b = document.createElement('label');
  b.className = 'part backing';
  b.innerHTML = `<input type="checkbox"${player.backing ? ' checked' : ''}> Play unchecked parts as backing`;
  b.querySelector('input')!.addEventListener('change', (e) => (player.backing = (e.target as HTMLInputElement).checked));
  box.append(b);
  $('btn-parts').hidden = s.tracks.length < 2;
}

/** On narrow screens, if both hands can't fit on the visible keys, start with just the melody. */
function fitPartsToScreen(song: Song) {
  const span = Math.min(piano.highMidi - piano.lowMidi, coarse ? 99 : KEY_SPAN - 1);
  const on = song.notes.filter((n) => song.tracks[n.track]?.enabled);
  if (song.tracks.filter((t) => t.enabled).length < 2 || !on.length) return;
  const lo = Math.min(...on.map((n) => n.midi)), hi = Math.max(...on.map((n) => n.midi));
  if (hi - 12 * Math.floor(lo / 12) <= span) return;
  const avg = song.tracks.map((_, i) => {
    const ns = song.notes.filter((n) => n.track === i);
    return ns.length ? ns.reduce((a, n) => a + n.midi, 0) / ns.length : -1;
  });
  const top = avg.indexOf(Math.max(...avg));
  song.tracks.forEach((t, i) => (t.enabled = i === top));
  setStatus('Small screen: playing the melody only. Turn other parts on under Parts.');
  setTimeout(() => setStatus(''), 5000);
}

function loadSong(song: Song) {
  if (recorder.recording) toggleRecord(false);
  audio.stopAll();
  fitPartsToScreen(song);
  assignHands(song);
  setTranspose(0, song);
  song.grid = store.get<Song['grid'] | null>(gridKey(song), null) ?? song.grid; // tapped tempo wins
  player.load(song);
  $('song-title').textContent = song.title;
  $('song-sub').textContent = [song.artist, song.source, song.format].filter(Boolean).join(' · ');
  renderParts();
  $('parts').hidden = true;
  lastBar = '';
  updateBar();
  addHistory(song);
  const first = player.chords[0];
  if (first) ensureVisible(first.notes.map((n) => n.midi));
  closeLibrary();
}

const gridKey = (s: Song) => `grid:${s.title}|${s.source}`;

// ---------------- history ----------------
type Packed = { title: string; artist?: string; source: string; format?: string; tracks: Song['tracks']; n: number[][]; d: number; g?: Song['grid'] };
const pack = (s: Song): Packed => ({
  title: s.title, artist: s.artist, source: s.source, format: s.format, tracks: s.tracks, d: s.duration, g: s.grid,
  n: s.notes.map((n) => [+n.t.toFixed(3), +n.dur.toFixed(3), n.m0 ?? n.midi, +n.vel.toFixed(2), n.track]),
});
const unpack = (p: Packed): Song => ({
  title: p.title, artist: p.artist, source: p.source, format: p.format, tracks: p.tracks, duration: p.d, grid: p.g,
  notes: p.n.map(([t, dur, midi, vel, track]) => ({ t, dur, midi, vel, track })),
});
function addHistory(song: Song) {
  const list = store.get<Packed[]>('history', []).filter((p) => !(p.title === song.title && p.source === song.source));
  list.unshift(pack(song));
  // Drop old entries until it fits in storage.
  for (let n = Math.min(list.length, 20); n > 0; n--) {
    try {
      localStorage.setItem('pp:history', JSON.stringify(list.slice(0, n)));
      break;
    } catch {
      /* too big: try fewer */
    }
  }
}

// ---------------- library dialog ----------------
const lib = $<HTMLDialogElement>('library');
const q = $<HTMLInputElement>('q');
function openLibrary(tab = 'search') {
  showTab(tab);
  if (!lib.open) lib.showModal();
  if (tab === 'search' && !coarse) q.focus();
  if (!q.value) renderDefaultResults();
}
function closeLibrary() {
  if (lib.open) lib.close();
  libMsg('');
}
$('btn-songs').addEventListener('click', () => openLibrary());
$('lib-close').addEventListener('click', closeLibrary);
lib.addEventListener('click', (e) => e.target === lib && closeLibrary());

function showTab(tab: string) {
  document.querySelectorAll<HTMLElement>('.lib-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== tab));
  if (tab === 'history') renderHistory();
  if (tab === 'mine') renderMySongs();
  libMsg('');
}
document.querySelector('.lib-tabs')!.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).dataset.tab;
  if (t) showTab(t);
});
function libMsg(s: string, err = false) {
  const el = $('lib-msg');
  el.textContent = s;
  el.classList.toggle('err', err);
}

// Source filters
let enabled = new Set<SourceId>(store.get<SourceId[]>('sources', Object.keys(SOURCES) as SourceId[]));
function renderFilters() {
  const box = $('src-filters');
  box.replaceChildren();
  for (const [id, s] of Object.entries(SOURCES) as [SourceId, (typeof SOURCES)[SourceId]][]) {
    const b = document.createElement('button');
    b.className = `chip src-${id}${enabled.has(id) ? ' on' : ''}`;
    b.textContent = s.label;
    b.title = s.hint;
    b.addEventListener('click', () => {
      enabled.has(id) ? enabled.delete(id) : enabled.add(id);
      if (!enabled.size) enabled.add(id);
      store.set('sources', [...enabled]);
      renderFilters();
      runSearch();
    });
    box.append(b);
  }
}
renderFilters();

function resultRow(r: SearchResult) {
  const row = document.createElement('div');
  row.className = 'result';
  const btn = document.createElement('button');
  btn.className = 'result-main';
  btn.innerHTML = `<span class="badge src-${r.source}"></span><span class="rt"><b></b><small></small></span>`;
  btn.querySelector('.badge')!.textContent = SOURCES[r.source].label;
  btn.querySelector('b')!.textContent = r.title;
  btn.querySelector('small')!.textContent = r.subtitle ?? '';
  btn.addEventListener('click', async () => {
    row.classList.add('loading');
    libMsg(`Loading “${r.title}”…`);
    try {
      loadSong(await r.load());
    } catch (e) {
      libMsg(`Couldn't load: ${(e as Error).message}`, true);
    } finally {
      row.classList.remove('loading');
    }
  });
  row.append(btn);
  if (r.link) {
    const a = document.createElement('a');
    a.href = r.link;
    a.target = '_blank';
    a.rel = 'noopener';
    a.className = 'ext';
    a.title = 'Open source page';
    a.textContent = '↗';
    row.append(a);
  }
  return row;
}

function renderDefaultResults() {
  const box = $('results');
  box.replaceChildren();
  const mine = mySongs().slice(0, 4);
  if (mine.length) {
    box.append(heading('My songs'));
    for (const p of mine) box.append(mySongRow(p));
  }
  const recent = store.get<Packed[]>('history', []).slice(0, 4);
  if (recent.length) {
    box.append(heading('Recent'));
    for (const p of recent) box.append(historyRow(p));
  }
  box.append(heading('Built-in'));
  for (const r of builtinList()) box.append(resultRow(r));
}
const heading = (t: string) => Object.assign(document.createElement('h3'), { textContent: t });

let searchCtl: AbortController | undefined;
let searchTimer = 0;
q.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(runSearch, 350);
});
q.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    clearTimeout(searchTimer);
    runSearch();
  }
});

/** "Auto find": a pasted link or song text in the search box imports directly. */
async function runSearch() {
  const text = q.value.trim();
  searchCtl?.abort();
  if (!text) return renderDefaultResults();
  showTab('search');
  if (/^https?:\/\/\S+$/.test(text)) {
    libMsg('Loading link…');
    try {
      return loadSong(await importUrl(text));
    } catch (e) {
      return libMsg((e as Error).message, true);
    }
  }
  if (text.includes('\n') || /^X:|<score-partwise/.test(text)) {
    try {
      return loadSong(importText(text));
    } catch {
      /* not song text: fall through to search */
    }
  }
  const ctl = (searchCtl = new AbortController());
  const box = $('results');
  box.replaceChildren();
  const words = nameKey(text).split(' ');
  const mine = mySongs().filter((p) => words.every((w) => nameKey(p.title).includes(w)));
  if (mine.length) {
    const g = document.createElement('section');
    g.className = 'group';
    g.append(heading('My songs'), ...mine.map(mySongRow));
    box.append(g);
  }
  const groups = new Map<SourceId, HTMLElement>();
  for (const id of Object.keys(SOURCES) as SourceId[]) {
    if (!enabled.has(id)) continue;
    const g = document.createElement('section');
    g.className = 'group';
    g.append(heading(SOURCES[id].label), Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Searching…' }));
    groups.set(id, g);
    box.append(g);
  }
  await searchAll(text, [...enabled], (src, res) => {
    if (ctl.signal.aborted) return;
    const g = groups.get(src)!;
    g.querySelector('p')?.remove();
    if (res instanceof Error) {
      g.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: `Unavailable right now (${res.message})` }));
    } else if (!res.length) {
      g.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'No matches' }));
    } else for (const r of res) g.append(resultRow(r));
  }, ctl.signal);
}

function historyRow(p: Packed) {
  const row = resultRow({
    id: `h:${p.title}`,
    title: p.title,
    subtitle: [p.artist, p.source, p.format].filter(Boolean).join(' · '),
    source: 'builtin',
    load: async () => unpack(p),
  });
  const badge = row.querySelector('.badge')!;
  badge.textContent = 'Recent';
  badge.className = 'badge';
  return row;
}
function renderHistory() {
  const box = $('history');
  box.replaceChildren();
  const list = store.get<Packed[]>('history', []);
  if (!list.length) box.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Songs you open appear here.' }));
  for (const p of list) {
    box.append(historyRow(p));
  }
}

// ---------------- my songs ----------------
// Imports the user gave a name. Kept in this browser only. Names are unique, ignoring case and spacing.
type Saved = Packed & { added: number };
const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const mySongs = () => store.get<Saved[]>('mysongs', []);
const nameTaken = (name: string, except?: string) =>
  mySongs().some((p) => nameKey(p.title) === nameKey(name) && p.title !== except);
const takenMsg = (name: string) => `“${name.trim().replace(/\s+/g, ' ')}” is already in My songs. Pick another name.`;

function writeMySongs(list: Saved[]) {
  const json = JSON.stringify(list);
  // Recent is only a convenience, so shorten it to make room before giving up.
  const history = store.get<Packed[]>('history', []);
  for (let n = history.length; n >= 0; n--) {
    try {
      if (n < history.length) localStorage.setItem('pp:history', JSON.stringify(history.slice(0, n)));
      localStorage.setItem('pp:mysongs', json);
      return;
    } catch {
      /* still too big: drop another Recent entry */
    }
  }
  throw new Error('Not enough browser storage left. Delete some songs in My songs and try again.');
}

/** Load an import, saving it to My songs first when a name was given. */
function finishImport(song: Song) {
  const input = $<HTMLInputElement>('import-name');
  const name = input.value.trim().replace(/\s+/g, ' ');
  if (name) {
    if (nameTaken(name)) throw new Error(takenMsg(name));
    song.title = name;
    writeMySongs([{ ...pack(song), added: Date.now() }, ...mySongs()]);
    input.value = '';
    checkName();
  }
  loadSong(song);
  if (name) setStatus(`Saved “${name}” to My songs`);
}

function checkName() {
  const input = $<HTMLInputElement>('import-name');
  const taken = !!input.value.trim() && nameTaken(input.value);
  input.classList.toggle('bad', taken);
  $('name-hint').textContent = taken ? takenMsg(input.value) : '';
  $('name-hint').classList.toggle('err', taken);
}
$('import-name').addEventListener('input', checkName);

function mySongRow(p: Saved) {
  const row = resultRow({
    id: `m:${p.title}`,
    title: p.title,
    subtitle: [p.format, `added ${new Date(p.added).toLocaleDateString()}`].filter(Boolean).join(' · '),
    source: 'builtin',
    load: async () => unpack(p),
  });
  const badge = row.querySelector('.badge')!;
  badge.textContent = 'Mine';
  badge.className = 'badge mine';
  return row;
}

function renderMySongs() {
  const box = $('mine');
  box.replaceChildren();
  const list = mySongs();
  if (!list.length) {
    box.append(Object.assign(document.createElement('p'), {
      className: 'muted',
      textContent: 'Nothing saved yet. In Import, type a name before loading a file, link or pasted notes to keep it here.',
    }));
    return;
  }
  for (const p of list) {
    const row = mySongRow(p);
    const act = (label: string, title: string, fn: () => void) => {
      const b = Object.assign(document.createElement('button'), { className: 'ext', textContent: label, title });
      b.setAttribute('aria-label', `${title} “${p.title}”`);
      b.addEventListener('click', fn);
      return b;
    };
    row.append(
      act('✎', 'Rename', () => renameRow(row, p)),
      act('🗑', 'Delete', () => {
        if (!confirm(`Delete “${p.title}” from My songs?`)) return;
        writeMySongs(mySongs().filter((s) => s.title !== p.title));
        renderMySongs();
      }),
    );
    box.append(row);
  }
}

function renameRow(row: HTMLElement, p: Saved) {
  const input = Object.assign(document.createElement('input'), { value: p.title, maxLength: 80, className: 'rename' });
  input.setAttribute('aria-label', 'New name');
  const save = () => {
    const name = input.value.trim().replace(/\s+/g, ' ');
    if (!name || name === p.title) return renderMySongs();
    if (nameTaken(name, p.title)) return libMsg(takenMsg(name), true);
    try {
      writeMySongs(mySongs().map((s) => (s.title === p.title ? { ...s, title: name } : s)));
    } catch (e) {
      return libMsg((e as Error).message, true);
    }
    libMsg('');
    renderMySongs();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save();
    if (e.key === 'Escape') {
      e.preventDefault(); // keep the dialog open
      libMsg('');
      renderMySongs();
    }
  });
  const ok = Object.assign(document.createElement('button'), { className: 'chip primary', textContent: 'Save' });
  ok.addEventListener('click', save);
  row.replaceChildren(input, ok);
  input.focus();
  input.select();
}

// Import pane
async function loadFile(f: File) {
  libMsg(`Reading ${f.name}…`);
  try {
    finishImport(importBytes(await f.arrayBuffer(), f.name, 'File'));
  } catch (e) {
    if (!lib.open) openLibrary('import');
    libMsg(`Couldn't read ${f.name}: ${(e as Error).message}`, true);
  }
}
$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) loadFile(f);
  (e.target as HTMLInputElement).value = '';
});
$('url-go').addEventListener('click', async () => {
  const u = $<HTMLInputElement>('url').value.trim();
  if (!u) return;
  libMsg('Downloading…');
  try {
    finishImport(await importUrl(u));
  } catch (e) {
    libMsg((e as Error).message, true);
  }
});
const paste = $<HTMLTextAreaElement>('paste');
paste.addEventListener('input', () => {
  try {
    const s = importText(paste.value);
    $('detected').textContent = `Detected: ${s.format} · ${s.notes.length} notes`;
  } catch {
    $('detected').textContent = paste.value.trim() ? 'Not recognised yet' : '';
  }
});
$('paste-go').addEventListener('click', () => {
  try {
    finishImport(importText(paste.value));
  } catch (e) {
    libMsg((e as Error).message, true);
  }
});

// Drag & drop anywhere, and paste anywhere (outside inputs).
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  $('dropzone').hidden = false;
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    $('dropzone').hidden = true;
  }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropzone').hidden = true;
  const f = e.dataTransfer?.files?.[0];
  if (f) loadFile(f);
});
window.addEventListener('paste', (e) => {
  if (typing(e.target) || lib.open) return;
  const text = e.clipboardData?.getData('text') ?? '';
  if (!text.trim()) return;
  e.preventDefault();
  if (/^https?:\/\/\S+$/.test(text.trim())) {
    importUrl(text.trim()).then(loadSong, (err) => setStatus(err.message));
    return;
  }
  try {
    loadSong(importText(text));
  } catch (err) {
    setStatus(`Paste: ${(err as Error).message}`);
  }
});

// ---------------- boot ----------------
applyLabels();
layout();
updateBar();

// ---------------- record + export ----------------
let recTimer = 0;
function toggleRecord(on = !recorder.recording) {
  if (on === recorder.recording) return;
  const btn = $('btn-rec'), label = $('rec-label');
  if (on) {
    player.pause();
    recorder.start();
    btn.classList.add('rec');
    recTimer = window.setInterval(() => {
      label.textContent = `Stop ${fmt(recorder.elapsed)}`;
    }, 250);
    label.textContent = 'Stop 0:00';
    setStatus('Recording: play something. Click Stop to finish.');
    return;
  }
  clearInterval(recTimer);
  btn.classList.remove('rec');
  label.textContent = 'Record';
  const d = new Date();
  const song = recorder.stop(`Recording ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  if (!song) return setStatus('Nothing recorded.');
  loadSong(song);
  player.setMode('demo');
  store.set('mode', 'demo');
  setStatus('Recording saved. Press play, or ⬇ to export.');
  setTimeout(() => setStatus(''), 6000);
}
$('btn-rec').addEventListener('click', () => toggleRecord());

$('btn-export').addEventListener('click', () => {
  const s = player.song;
  if (!s) return;
  const url = URL.createObjectURL(new Blob([new Uint8Array(songToMidi(s))], { type: 'audio/midi' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${s.title.replace(/[^\w\- ]+/g, '').trim() || 'song'}.mid`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ---------------- practice timing ----------------
$('btn-prev').addEventListener('click', () => player.step(-1));
$('btn-next').addEventListener('click', () => player.step(1));
$('btn-loop').addEventListener('click', () => {
  if (player.loop) player.setLoop(0, 0);
  else setStatus('Drag across the lane to loop that stretch. [ and ] set the ends at the playhead.');
});
$('btn-tap').addEventListener('click', () => {
  if (!player.playing) setStatus('Play the song, then tap along with the beat.');
  else player.tap();
});
player.metro = store.get('metro', false);
$('btn-metro').addEventListener('click', () => {
  player.metro = !player.metro;
  store.set('metro', player.metro);
  lastBar = '';
  updateBar();
});

// ---------------- settings ----------------
const settings = $<HTMLDialogElement>('settings');
$('btn-settings').addEventListener('click', () => settings.showModal());
$('settings-close').addEventListener('click', () => settings.close());
settings.addEventListener('click', (e) => e.target === settings && settings.close());
const countIn = $<HTMLSelectElement>('set-countin');
player.countIn = store.get('countin', 0);
countIn.value = String(player.countIn);
countIn.addEventListener('change', () => {
  player.countIn = Number(countIn.value);
  store.set('countin', player.countIn);
});

// Test hook for browser checks. Stripped from production builds.
if (import.meta.env.DEV) (window as any).__kf = { player, audio, keymap };

// ---------------- notation settings ----------------
const names = $<HTMLSelectElement>('set-names');
function applyNames(v: NameStyle) {
  setNameStyle(v);
  store.set('names', v);
  layout();
  player.refreshHints();
}
names.value = store.get<NameStyle>('names', 'english');
setNameStyle(names.value as NameStyle);
names.addEventListener('change', () => applyNames(names.value as NameStyle));

const hands = $<HTMLInputElement>('set-hands');
hands.checked = player.handColors = store.get('hands', false);
hands.addEventListener('change', () => {
  player.handColors = hands.checked;
  store.set('hands', hands.checked);
  player.refreshHints();
});

let semis = 0;
function setTranspose(n: number, song = player.song) {
  semis = Math.max(-24, Math.min(24, n));
  $('tr-val').textContent = semis > 0 ? `+${semis}` : String(semis);
  if (!song) return;
  transposeSong(song, semis);
  if (song === player.song) {
    player.refreshChords();
    const first = player.chords[player.chords.findIndex((c) => c.t >= player.pos - 1e-6)];
    if (first) ensureVisible(first.notes.map((n) => n.midi));
  }
}
$('tr-down').addEventListener('click', () => setTranspose(semis - 1));
$('tr-up').addEventListener('click', () => setTranspose(semis + 1));

// ---------------- view: effects, focus, presentation ----------------
const fx = $<HTMLSelectElement>('set-fx');
fx.value = player.fx = store.get<Player['fx']>('fx', 'off');
fx.addEventListener('change', () => {
  player.fx = fx.value as Player['fx'];
  store.set('fx', player.fx);
});
const focusBox = $<HTMLInputElement>('set-focus');
function setFocus(on: boolean) {
  document.body.classList.toggle('focus', on);
  focusBox.checked = on;
  store.set('focus', on);
}
focusBox.addEventListener('change', () => setFocus(focusBox.checked));
setFocus(store.get('focus', false));
function setPresent(on: boolean) {
  document.body.classList.toggle('present', on);
  $('present-exit').hidden = !on;
  if (on) settings.close();
}
$('set-present').addEventListener('click', () => setPresent(true));
$('present-exit').addEventListener('click', () => setPresent(false));
window.addEventListener('keydown', (e) => {
  if (typing(e.target)) return;
  if (e.code === 'F8') setFocus(!document.body.classList.contains('focus'));
  else if (e.code === 'F9') setPresent(!document.body.classList.contains('present'));
  else if (e.code === 'Escape' && document.body.classList.contains('present')) setPresent(false);
  else return;
  e.preventDefault();
});

// ---------------- export audio (.wav) ----------------
const TAIL = 2, MAX_SECONDS = 480;
$('set-wav').addEventListener('click', async () => {
  const s = player.song, btn = $<HTMLButtonElement>('set-wav');
  if (!s) return setStatus('Load or record a song first.'), settings.close();
  const rate = player.rate;
  // As heard: your parts plus the backing, at the current tempo and transpose.
  const notes = s.notes
    .filter((n) => s.tracks[n.track]?.enabled || player.backing)
    .map((n) => ({ t: n.t / rate, dur: n.dur / rate, midi: n.midi, vel: n.vel }));
  const seconds = Math.max(...notes.map((n) => n.t + n.dur)) + TAIL;
  if (!notes.length || seconds > MAX_SECONDS) {
    setStatus(notes.length ? 'Too long to render in the browser (limit 8 minutes).' : 'No parts are enabled.');
    return;
  }
  player.pause();
  btn.disabled = true;
  btn.textContent = 'Rendering…';
  try {
    const buf = await audio.render(notes, seconds);
    const url = URL.createObjectURL(new Blob([new Uint8Array(audioToWav(buf))], { type: 'audio/wav' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${s.title.replace(/[^\w\- ]+/g, '').trim() || 'song'}.wav` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('');
  } catch {
    setStatus("Couldn't render the audio.");
  } finally {
    btn.disabled = false;
    btn.textContent = 'Export';
  }
});
