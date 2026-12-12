import { noteName, toChords, type Chord, type Grid, type Song } from './song';
import type { LabelMode } from './piano';

export type Mode = 'demo' | 'along' | 'practice';

export interface PlayerHost {
  playNote(midi: number, dur: number, vel: number): void;
  label(midi: number): string | undefined; // QWERTY label if reachable
  inRange(midi: number): boolean;
  labelMode(): LabelMode;
  setHints(h: Map<number, number>): void;
  flash(midi: number, on: boolean): void;
  ensureVisible(midis: number[], strict: boolean): void; // strict: this chord must become playable
  fitRange(midis: number[]): void; // scroll the keys to cover the whole song's pitch range
  onState(): void; // play/pause/time changed
  click(accent: boolean): void; // metronome tick
  onGrid(song: Song): void; // beat grid changed by tapping
}

const TRACK_COLORS = ['#2dd4bf', '#f59e0b', '#a78bfa', '#f472b6'];


export class Player {
  song?: Song;
  chords: Chord[] = [];
  mode: Mode = 'along';
  playing = false;
  rate = 1; // tempo multiplier
  backing = true; // play disabled tracks automatically
  pos = 0; // song seconds
  hits = new Set<number>(); // note indices played correctly
  private noteIndex = new Map<object, number>();
  private wait = -1; // practice: index of chord being waited on
  private pending = new Set<number>();
  private lastFrame = 0;
  private nextSched = 0; // index into song.notes for the scheduler
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private flashed = new Map<number, number>(); // midi -> until pos
  pxPerSec = 150;
  leadIn = 2.5; // real seconds of scroll-in before the first note
  metro = false;
  fx: 'off' | 'glow' | 'ripple' | 'burst' = 'off'; // effect where notes land on the playhead
  private fired = new WeakSet<object>();
  private sparks: { x: number; y: number; t0: number; color: string }[] = [];
  handColors = false; // colour by left/right hand instead of by part
  countIn = 0; // bars of clicks before the song (0 = silent lead-in)
  loop?: { a: number; b: number };
  private colors?: { dim: string; accent: string; ok: string };
  private frame = 0;
  private beat = 0; // index of the next metronome click
  private taps: number[] = [];
  private view = { px: 150, headX: 0 }; // lane geometry from the last draw, for pointer input

  private host: PlayerHost;
  constructor(canvas: HTMLCanvasElement, host: PlayerHost) {
    this.host = host;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    // Drag across the lane to loop that stretch.
    let from: number | undefined, x0 = 0;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.song) return;
      from = this.timeAtX(e.offsetX);
      x0 = e.offsetX;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (from !== undefined && Math.abs(e.offsetX - x0) > 8) this.setLoop(from, this.timeAtX(e.offsetX));
    });
    const end = () => (from = undefined);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    const loop = (ts: number) => {
      this.tick(ts);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  load(song: Song) {
    this.song = song;
    this.noteIndex = new Map(song.notes.map((n, i) => [n, i]));
    this.refreshChords();
    // Space letters out for dense songs: aim for ~34px between typical neighbouring chords.
    const gaps = this.chords.slice(1).map((c, i) => c.t - this.chords[i].t).filter((g) => g > 0.02).sort((a, b) => a - b);
    const typical = gaps[Math.floor(gaps.length * 0.25)] ?? 0.3;
    this.pxPerSec = Math.max(120, Math.min(420, 34 / typical));
    this.seek(0);
  }

  refreshChords() {
    if (!this.song) return;
    this.chords = toChords(this.song);
    this.fitRange();
    this.seek(this.pos);
  }

  unload() {
    this.pause();
    this.song = undefined;
    this.chords = [];
    this.host.setHints(new Map());
  }

  get duration() {
    return this.song?.duration ?? 0;
  }

  play() {
    if (!this.song) return;
    if (this.pos >= this.duration) this.seek(0);
    this.fitRange();
    this.playing = true;
    this.prime();
    this.lastFrame = 0;
    this.host.onState();
  }
  pause() {
    this.playing = false;
    this.host.onState();
  }
  toggle() {
    this.playing ? this.pause() : this.play();
  }

  /** Before Play Along / Practice: scroll the keys so the song's whole range is playable if it fits. */
  private fitRange() {
    if (!this.song || this.mode === 'demo') return;
    const midis: number[] = [];
    for (const c of this.chords) for (const n of c.notes) midis.push(n.midi);
    if (midis.length) this.host.fitRange(midis);
  }

  setMode(m: Mode) {
    this.mode = m;
    this.fitRange();
    this.seek(this.pos);
  }

  /** Starting from the top: back the playhead up so the first notes scroll in. */
  private prime() {
    if (this.pos > 0.001 || this.hits.size) return;
    if (this.countIn > 0) {
      // Count-in: whole bars of clicks on the grid, ending just before the first beat at or after 0.
      const { origin, beats } = this.grid;
      const k0 = Math.ceil((0 - origin) / this.spb - 1e-6);
      this.pos = origin + (k0 - this.countIn * beats) * this.spb;
    } else this.pos = -this.leadIn * this.rate;
    this.resetBeat();
  }

  seek(t: number) {
    this.jump(t);
    if (this.playing) this.prime();
    this.updateHints();
    this.host.onState();
  }

  /** Move the playhead without the lead-in (used by seek and loop wrap). */
  private jump(t: number) {
    this.pos = Math.max(0, Math.min(t, this.duration));
    this.hits.clear();
    const notes = this.song?.notes ?? [];
    this.nextSched = notes.findIndex((n) => n.t >= this.pos - 1e-6);
    if (this.nextSched < 0) this.nextSched = notes.length;
    this.wait = -1;
    this.pending.clear();
    for (const m of this.flashed.keys()) this.host.flash(m, false);
    this.flashed.clear();
    this.fired = new WeakSet();
    this.resetBeat();
  }

  // ---------- beat grid, metronome, tap tempo ----------
  get grid(): Grid {
    return this.song?.grid ?? { origin: 0, bpm: 100, beats: 4 };
  }
  private get spb() {
    return 60 / this.grid.bpm;
  }
  private resetBeat() {
    this.beat = Math.ceil((this.pos - this.grid.origin) / this.spb - 1e-6);
  }

  refreshHints() {
    this.lastHintKey = '';
    this.updateHints();
  }

  /** Colour slot for a note: right hand teal, left hand amber when colouring by hand. */
  colorIdx(n: { track: number; hand?: number }) {
    return this.handColors ? (n.hand ? 0 : 1) : n.track;
  }

  /** Tap along with the beat while the song plays; sets tempo and where the beats fall. */
  tap() {
    if (!this.song || !this.playing) return;
    const now = performance.now();
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2000) this.taps = [];
    this.taps.push(now);
    this.taps = this.taps.slice(-8);
    if (this.taps.length < 3) return; // two intervals before trusting it
    const realSpb = (this.taps[this.taps.length - 1] - this.taps[0]) / 1000 / (this.taps.length - 1);
    const bpm = Math.max(20, Math.min(300, 60 / (realSpb * this.rate)));
    this.song.grid = { origin: this.pos, bpm, beats: this.grid.beats };
    this.resetBeat();
    this.host.onGrid(this.song);
    this.host.onState();
  }

  // ---------- loop and stepping ----------
  setLoop(a: number, b: number) {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    this.loop = hi - lo >= 0.25 ? { a: Math.max(0, lo), b: Math.min(this.duration, hi) } : undefined;
    this.host.onState();
  }

  /** Loop point nearest to a lane x position, snapped to the beat grid. */
  timeAtX(x: number) {
    const t = this.pos + (x - this.view.headX) / this.view.px;
    const { origin } = this.grid, spb = this.spb;
    return Math.max(0, Math.min(this.duration, origin + Math.round((t - origin) / spb) * spb));
  }

  /** Pause and move to the next (1) or previous (-1) chord, sounding it. */
  step(dir: 1 | -1) {
    if (!this.song) return;
    this.pause();
    const p = Math.max(this.pos, 0);
    const c = dir > 0 ? this.chords.find((c) => c.t > p + 1e-3) : this.chords.findLast((c) => c.t < p - 1e-3);
    if (!c) return;
    this.seek(c.t);
    for (const n of c.notes) this.host.playNote(n.midi, Math.min(n.dur, 1.2), n.vel);
  }

  /** Index of the first chord at or after `t`. */
  private chordAt(t: number) {
    const i = this.chords.findIndex((c) => c.t >= t - 1e-6);
    return i < 0 ? this.chords.length : i;
  }

  /** User pressed a key (keyboard, mouse, touch or MIDI). */
  press(midi: number) {
    if (!this.song) return;
    if (this.mode === 'practice') {
      const i = this.wait >= 0 ? this.wait : this.nextOpen();
      const c = this.chords[i];
      // Accept presses while waiting, or slightly early.
      if (c && (this.wait >= 0 || c.t - this.pos < 0.35)) {
        const n = c.notes.find((n) => n.midi === midi);
        if (n) {
          this.hits.add(this.noteIndex.get(n)!);
          if (this.wait < 0) {
            this.wait = i;
            this.pending = this.unplayed(c);
          }
          this.pending.delete(midi);
          if (!this.pending.size) this.release();
        }
      }
    } else if (this.mode === 'along') {
      // Mark the nearest matching note within a timing window as hit.
      const win = 0.3 * this.rate;
      for (const c of this.chords) {
        if (c.t > this.pos + win) break;
        if (c.t < this.pos - win) continue;
        const n = c.notes.find((n) => n.midi === midi);
        if (n) {
          this.hits.add(this.noteIndex.get(n)!);
          break;
        }
      }
    }
  }

  private release() {
    // Chord complete: move on.
    // If the chord was played early, time keeps flowing smoothly up to it;
    // tick() sees every note as hit and passes straight through.
    this.wait = -1;
    this.pending.clear();
    if (!this.playing) this.play();
    this.updateHints();
  }

  /** MIDI notes of the chords starting in the next `secs` of song time, from the current one. */
  upcomingWithin(secs: number) {
    const end = Math.max(this.pos, 0) + secs;
    const out: number[] = [];
    for (let i = this.chordAt(this.pos - 0.05); i < this.chords.length && this.chords[i].t <= end; i++)
      for (const n of this.chords[i].notes) out.push(n.midi);
    return out;
  }

  /** Practice: first chord at/after the playhead that still has unplayed notes. */
  private nextOpen() {
    let i = this.chordAt(this.pos);
    while (i < this.chords.length && !this.unplayed(this.chords[i]).size) i++;
    return i;
  }
  private unplayed(c: Chord) {
    return new Set(c.notes.filter((n) => !this.hits.has(this.noteIndex.get(n)!)).map((n) => n.midi));
  }

  get score() {
    let hit = 0, total = 0;
    for (const c of this.chords) {
      if (c.t > this.pos + 0.01) break;
      total += c.notes.length;
      for (const n of c.notes) if (this.hits.has(this.noteIndex.get(n)!)) hit++;
    }
    return { hit, total };
  }

  private tick(ts: number) {
    const dt = this.lastFrame ? Math.min((ts - this.lastFrame) / 1000, 0.1) : 0;
    this.lastFrame = ts;
    if (this.song && this.playing) {
      let next = this.pos + dt * this.rate;
      if (this.mode === 'practice') {
        // Stop at the next chord until it's played.
        const i = this.wait >= 0 ? this.wait : this.nextOpen();
        const c = this.chords[i];
        if (c && next >= c.t) {
          next = c.t;
          if (this.wait < 0) {
            this.wait = i;
            this.pending = this.unplayed(c);
            this.host.ensureVisible(c.notes.map((n) => n.midi), true);
          }
        }
      }
      const lp = this.loop;
      if (lp && this.pos < lp.b && next >= lp.b) {
        this.schedule(this.pos, lp.b);
        this.jump(lp.a);
      } else {
        this.schedule(this.pos, next);
        this.pos = next;
      }
      if (this.pos >= this.duration) {
        this.pos = this.duration;
        this.pause();
      }
      this.updateHints();
      this.host.onState();
    }
    this.draw();
  }

  /** Fire notes whose start lies in (from, to]. */
  private schedule(from: number, to: number) {
    const notes = this.song!.notes;
    while (this.nextSched < notes.length && notes[this.nextSched].t <= to + 1e-6) {
      const n = notes[this.nextSched++];
      if (n.t < from - 1e-6) continue;
      const enabled = this.song!.tracks[n.track]?.enabled;
      const auto = this.mode === 'demo' ? enabled : !enabled && this.backing;
      if (auto) {
        this.host.playNote(n.midi, n.dur / this.rate, n.vel);
        if (enabled) {
          this.host.flash(n.midi, true);
          this.flashed.set(n.midi, n.t + Math.max(n.dur * 0.9, 0.08));
        }
      }
    }
    const { origin, beats } = this.grid, spb = this.spb;
    for (; origin + this.beat * spb <= to + 1e-6; this.beat++) {
      const t = origin + this.beat * spb;
      if ((this.metro || (this.countIn > 0 && t < -1e-6)) && t >= from - 1e-6) this.host.click((((this.beat % beats) + beats) % beats) === 0);
    }
    for (const [m, until] of this.flashed)
      if (to >= until) {
        this.host.flash(m, false);
        this.flashed.delete(m);
      }
  }

  private lastHintKey = '';
  private updateHints() {
    const hints = new Map<number, number>();
    if (this.song && this.mode !== 'demo') {
      if (this.mode === 'practice') {
        const c = this.chords[this.wait >= 0 ? this.wait : this.nextOpen()];
        if (c) for (const n of c.notes) if (this.wait >= 0 ? this.pending.has(n.midi) : !this.hits.has(this.noteIndex.get(n)!)) hints.set(n.midi, this.colorIdx(n));
      } else {
        const i = this.chordAt(this.pos - 0.05);
        const c = this.chords[i];
        if (c && c.t - this.pos < 0.6 * this.rate) for (const n of c.notes) hints.set(n.midi, this.colorIdx(n));
      }
    }
    const key = [...hints].join();
    if (key !== this.lastHintKey) {
      this.lastHintKey = key;
      this.host.setHints(hints);
      if (hints.size) this.host.ensureVisible([...hints.keys()], this.mode === 'practice');
    }
  }

  // ---------- lane rendering ----------
  /** Draw a key letter. Punctuation (, . ; ' /) is tiny and sits off-centre in its line box, so it
   *  is enlarged and centred by its real bounds. A thin dark halo keeps it legible over the playhead. */
  private drawKey(g: CanvasRenderingContext2D, txt: string, x: number, y: number, size: number, stacked: boolean) {
    const font = g.font;
    let dy = 0;
    if (/^[^a-z0-9]$/i.test(txt)) {
      g.font = font.replace(/\d+px/, `${Math.round(size * (stacked ? 1.1 : 1.3))}px`).replace(/^\d+/, '800');
      const m = g.measureText(txt);
      dy = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2; // glyph centre to y
    }
    g.save();
    g.lineJoin = 'round';
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(10,13,20,0.9)';
    g.strokeText(txt, x, y + dy);
    g.restore();
    g.fillText(txt, x, y + dy);
    g.font = font;
  }

  /** Short effects where notes land; each lives ~0.5 s and the list is capped. */
  private drawSparks(g: CanvasRenderingContext2D, size: number) {
    const now = performance.now();
    this.sparks = this.sparks.filter((s) => now - s.t0 < 500);
    g.save();
    for (const s of this.sparks) {
      const a = (now - s.t0) / 500; // 0 -> 1
      g.globalAlpha = (1 - a) * 0.8;
      g.fillStyle = g.strokeStyle = s.color;
      if (this.fx === 'glow') {
        g.beginPath();
        g.arc(s.x, s.y, size * (0.6 + a * 1.2), 0, 6.283);
        g.globalAlpha = (1 - a) * 0.3;
        g.fill();
      } else if (this.fx === 'ripple') {
        g.lineWidth = 2;
        g.beginPath();
        g.arc(s.x, s.y, size * (0.4 + a * 1.8), 0, 6.283);
        g.stroke();
      } else {
        g.lineWidth = 2;
        g.beginPath();
        for (let i = 0; i < 8; i++) {
          const ang = i * 0.7854, r0 = size * (0.5 + a), r1 = r0 + size * 0.5 * (1 - a);
          g.moveTo(s.x + Math.cos(ang) * r0, s.y + Math.sin(ang) * r0);
          g.lineTo(s.x + Math.cos(ang) * r1, s.y + Math.sin(ang) * r1);
        }
        g.stroke();
      }
    }
    g.restore();
  }

  private draw() {
    const cv = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const g = this.ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!this.song || h < 20) return; // hidden (focus mode) or no song
    if (!this.colors || this.frame++ % 120 === 0) {
      const css = getComputedStyle(document.documentElement); // cached: this is slow per frame
      this.colors = {
        dim: css.getPropertyValue('--lane-dim').trim() || '#6b7280',
        accent: css.getPropertyValue('--accent').trim() || '#2dd4bf',
        ok: css.getPropertyValue('--ok').trim() || '#4ade80',
      };
    }
    const { dim, accent, ok } = this.colors;
    const mode = this.host.labelMode();
    const px = (this.pxPerSec * (w < 600 ? 0.75 : 1) * (mode === 'both' ? 1.35 : 1)) / Math.max(this.rate, 0.5);
    const headX = Math.round(w * (w < 600 ? 0.18 : 0.25));

    this.view = { px, headX };

    // Loop region
    if (this.loop) {
      const x0 = headX + (this.loop.a - this.pos) * px, x1 = headX + (this.loop.b - this.pos) * px;
      g.fillStyle = accent;
      g.globalAlpha = 0.1;
      g.fillRect(x0, 0, x1 - x0, h);
      g.globalAlpha = 0.5;
      g.fillRect(x0 - 1, 0, 2, h);
      g.fillRect(x1 - 1, 0, 2, h);
      g.globalAlpha = 1;
    }

    // Playhead
    g.fillStyle = accent;
    g.fillRect(headX - 1, 12, 2, h - 24);

    // Lead-in countdown
    if (this.pos < 0 && this.playing) {
      const unit = this.countIn > 0 ? this.spb : this.rate; // beats when counting in, else seconds
      const n = Math.ceil(-this.pos / unit - 1e-6) || 1;
      const frac = (-this.pos / unit) % 1 || 1;
      g.save();
      g.globalAlpha = 0.15 + 0.35 * frac;
      g.fillStyle = accent;
      g.font = `800 ${Math.round(Math.min(h * 0.6, 160))}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(n), w / 2, h / 2);
      g.restore();
    }

    const size = Math.max(14, Math.min(28, h / 7));
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const tMin = this.pos - headX / px, tMax = this.pos + (w - headX) / px;
    for (let ci = 0; ci < this.chords.length; ci++) {
      const c = this.chords[ci];
      if (c.t < tMin - 1) continue;
      if (c.t > tMax) break;
      const x = headX + (c.t - this.pos) * px;
      const sorted = [...c.notes].sort((a, b) => b.midi - a.midi);
      const lineH = size * 1.15;
      const total = sorted.length * lineH;
      const scale = total > h - 20 ? (h - 20) / total : 1;
      let y = h / 2 - ((sorted.length - 1) * lineH * scale) / 2;
      const isWait = ci === this.wait;
      for (const n of sorted) {
        const reach = this.host.inRange(n.midi);
        const key = this.host.label(n.midi);
        const showKey = (mode === 'qwerty' || mode === 'both') && key && reach;
        const txt = showKey ? key! : noteName(n.midi, mode !== 'cde' || !reach);
        const hit = this.hits.has(this.noteIndex.get(n)!);
        const past = c.t < this.pos - 0.05;
        if (this.fx !== 'off' && !this.fired.has(n) && (this.mode === 'demo' ? this.playing && c.t <= this.pos && this.pos - c.t < 0.3 : hit)) {
          this.fired.add(n);
          if (this.sparks.length < 60) this.sparks.push({ x: headX, y, t0: performance.now(), color: hit ? ok : TRACK_COLORS[this.colorIdx(n) % 4] });
        }
        g.font = `${reach ? 700 : 500} ${Math.round(size * scale * (txt.length > 2 ? 0.7 : 1))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        g.fillStyle = hit ? ok : past ? dim : isWait && this.pending.has(n.midi) ? accent : reach ? TRACK_COLORS[this.colorIdx(n) % 4] : dim;
        if (!reach && !past) g.globalAlpha = 0.75;
        if (showKey) this.drawKey(g, txt, x, y, Math.round(size * scale), sorted.length > 1);
        else g.fillText(txt, x, y);
        if (mode === 'both' && showKey) {
          // Small note name tucked to the right of the key letter.
          const fs = Math.round(size * scale * 0.42);
          g.font = `600 ${fs}px system-ui, sans-serif`;
          g.textAlign = 'left';
          g.globalAlpha = 0.65;
          g.fillText(noteName(n.midi), x + size * scale * 0.38, y + size * scale * 0.24);
          g.textAlign = 'center';
        }
        g.globalAlpha = 1;
        y += lineH * scale;
      }
    }
    if (this.sparks.length) this.drawSparks(g, size);
  }
}
