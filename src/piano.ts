import { isBlack, noteName } from './song';

export type LabelMode = 'both' | 'qwerty' | 'cde' | 'none';

const MIN_MIDI = 21; // A0
const MAX_MIDI = 108; // C8
const WHITE_MIDIS: number[] = [];
for (let m = MIN_MIDI; m <= MAX_MIDI; m++) if (!isBlack(m)) WHITE_MIDIS.push(m);

/** Renders a window of the 88-key piano and turns pointer input into note on/off. */
export class Piano {
  el: HTMLElement;
  private keys = new Map<number, HTMLElement>();
  private pointers = new Map<number, number>(); // pointerId -> midi
  private hints = new Map<number, number>();
  private downs = new Set<number>();
  firstWhite = 0; // index into WHITE_MIDIS
  whiteCount = 21;
  onPress: (midi: number) => void = () => {};
  onRelease: (midi: number) => void = () => {};

  constructor(el: HTMLElement) {
    this.el = el;
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      el.addEventListener(t, (e) => this.up(e as PointerEvent));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get lowMidi() {
    return WHITE_MIDIS[this.firstWhite];
  }
  get highMidi() {
    const top = WHITE_MIDIS[Math.min(this.firstWhite + this.whiteCount - 1, WHITE_MIDIS.length - 1)];
    return top + (isBlack(top + 1) && top + 1 <= MAX_MIDI ? 1 : 0);
  }

  /** Show `count` white keys, trying to centre the range [lo, hi]. */
  setView(count: number, lo: number, hi: number) {
    this.whiteCount = Math.min(count, WHITE_MIDIS.length);
    const loIdx = WHITE_MIDIS.findIndex((m) => m >= lo);
    const hiIdx = WHITE_MIDIS.findIndex((m) => m >= hi);
    const span = (hiIdx < 0 ? WHITE_MIDIS.length : hiIdx) - loIdx + 1;
    let first = span <= this.whiteCount ? loIdx - Math.floor((this.whiteCount - span) / 2) : loIdx;
    this.firstWhite = Math.max(0, Math.min(first, WHITE_MIDIS.length - this.whiteCount));
    this.render();
  }

  render() {
    this.el.replaceChildren();
    this.keys.clear();
    const w = 100 / this.whiteCount;
    const whites = WHITE_MIDIS.slice(this.firstWhite, this.firstWhite + this.whiteCount);
    whites.forEach((m, i) => {
      this.addKey(m, 'white', i * w, w);
      const b = m + 1;
      if (isBlack(b) && b <= MAX_MIDI && i < whites.length - 1) this.addKey(b, 'black', (i + 1) * w - w * 0.3, w * 0.6);
    });
    // Leading black key (e.g. view starts on D → show C#).
    const a = whites[0] - 1;
    if (isBlack(a) && a >= MIN_MIDI) this.addKey(a, 'black', -w * 0.3, w * 0.6);
    // Re-apply state lost by rebuilding.
    this.setHints(this.hints);
    for (const m of this.downs) this.keys.get(m)?.classList.add('down');
  }

  private addKey(midi: number, kind: 'white' | 'black', left: number, width: number) {
    const k = document.createElement('div');
    k.className = `key ${kind}`;
    k.dataset.midi = String(midi);
    k.style.left = `${left}%`;
    k.style.width = `${width}%`;
    if (midi === 60) k.classList.add('middle-c');
    const label = document.createElement('span');
    label.className = 'label';
    label.innerHTML = '<span class="kb"></span><span class="nn"></span>';
    k.append(label);
    this.el.append(k);
    this.keys.set(midi, k);
  }

  setLabels(mode: LabelMode, qwerty: (m: number) => string | undefined) {
    for (const [m, k] of this.keys) {
      const label = k.firstElementChild as HTMLElement;
      const [kb, nn] = label.children as unknown as [HTMLElement, HTMLElement];
      const key = qwerty(m) ?? '';
      const name = m % 12 === 0 ? noteName(m) : noteName(m, false);
      kb.textContent = mode === 'both' || mode === 'qwerty' ? key : '';
      nn.textContent = mode === 'both' || mode === 'cde' ? name : '';
      kb.hidden = !kb.textContent;
      nn.hidden = !nn.textContent;
      label.hidden = kb.hidden && nn.hidden;
      k.classList.toggle('mapped', !!key);
    }
  }

  setDown(midi: number, down: boolean) {
    down ? this.downs.add(midi) : this.downs.delete(midi);
    this.keys.get(midi)?.classList.toggle('down', down);
  }

  /** Highlight keys the player should press next (hint) and their track colour. */
  setHints(hints: Map<number, number>) {
    this.hints = hints;
    for (const [m, k] of this.keys) {
      const tr = hints.get(m);
      k.classList.toggle('hint', tr !== undefined);
      if (tr !== undefined) k.dataset.track = String(tr % 4);
    }
  }

  private midiAt(x: number, y: number) {
    const el = document.elementFromPoint(x, y)?.closest('.key') as HTMLElement | null;
    return el && this.el.contains(el) ? Number(el.dataset.midi) : undefined;
  }

  private down(e: PointerEvent) {
    e.preventDefault();
    const m = this.midiAt(e.clientX, e.clientY);
    if (m === undefined) return;
    this.el.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, m);
    this.onPress(m);
  }
  private move(e: PointerEvent) {
    const cur = this.pointers.get(e.pointerId);
    if (cur === undefined) return;
    const m = this.midiAt(e.clientX, e.clientY);
    if (m === undefined || m === cur) return; // glissando: slide across keys
    this.onRelease(cur);
    this.pointers.set(e.pointerId, m);
    this.onPress(m);
  }
  private up(e: PointerEvent) {
    const cur = this.pointers.get(e.pointerId);
    if (cur === undefined) return;
    this.pointers.delete(e.pointerId);
    this.onRelease(cur);
  }
}
