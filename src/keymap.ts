// Computer-keyboard → piano mapping ("Real" layout: two rows like a piano).
// White keys on the letter row, black keys on the row above.
// Each entry: [event.code, display label, semitone offset from the base C].
const LAYOUT: [string, string, number][] = [
  ['KeyQ', 'q', 0], ['Digit2', '2', 1], ['KeyW', 'w', 2], ['Digit3', '3', 3],
  ['KeyE', 'e', 4], ['KeyR', 'r', 5], ['Digit5', '5', 6], ['KeyT', 't', 7],
  ['Digit6', '6', 8], ['KeyY', 'y', 9], ['Digit7', '7', 10], ['KeyU', 'u', 11],
  ['KeyI', 'i', 12], ['Digit9', '9', 13], ['KeyO', 'o', 14], ['Digit0', '0', 15],
  ['KeyP', 'p', 16], ['KeyZ', 'z', 17], ['KeyS', 's', 18], ['KeyX', 'x', 19],
  ['KeyD', 'd', 20], ['KeyC', 'c', 21], ['KeyF', 'f', 22], ['KeyV', 'v', 23],
  ['KeyB', 'b', 24], ['KeyH', 'h', 25], ['KeyN', 'n', 26], ['KeyJ', 'j', 27],
  ['KeyM', 'm', 28], ['Comma', ',', 29], ['KeyL', 'l', 30], ['Period', '.', 31],
  ['Semicolon', ';', 32], ['Slash', '/', 33], ['Quote', "'", 34],
];

export const KEY_SPAN = 35; // semitones covered by the layout
const byCode = new Map(LAYOUT.map(([code, , off]) => [code, off]));
const byOffset = new Map(LAYOUT.map(([, label, off]) => [off, label]));

export class KeyMap {
  /** MIDI note of the key bound to "q". Default C3, so "i" = middle C. */
  base = 48;

  midiForCode(code: string): number | undefined {
    const off = byCode.get(code);
    return off === undefined ? undefined : this.base + off;
  }
  labelForMidi(midi: number): string | undefined {
    return byOffset.get(midi - this.base);
  }
  inRange(midi: number) {
    return midi >= this.base && midi < this.base + KEY_SPAN;
  }
  /**
   * Best C-aligned base for a set of pitches. If one window of `span` semitones holds them all, pick
   * the one nearest the current base; otherwise the one covering the most notes.
   */
  bestBase(midis: number[], span: number, maxBase = 72) {
    const cover = (b: number) => midis.reduce((n, m) => n + (m >= b && m <= b + span ? 1 : 0), 0);
    let best = this.base, bestScore = cover(best);
    for (let b = 12; b <= maxBase; b += 12) {
      const s = cover(b);
      if (s > bestScore || (s === bestScore && Math.abs(b - this.base) < Math.abs(best - this.base))) {
        best = b;
        bestScore = s;
      }
    }
    return { base: best, covered: bestScore };
  }
  shift(octaves: number, maxBase = 72) {
    // Keep the mapped range within the 88 keys (A0=21 .. C8=108).
    const next = this.base + octaves * 12;
    if (next >= 12 && next <= maxBase) this.base = next;
  }
}
