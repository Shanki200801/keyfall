// Names a set of MIDI notes: "C", "Am7", "C/E". Western chord symbols only.
const PC = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SHAPES: Record<string, string> = {
  '0,4,7': '', '0,3,7': 'm', '0,3,6': 'dim', '0,4,8': 'aug', '0,2,7': 'sus2', '0,5,7': 'sus4',
  '0,4,7,10': '7', '0,4,7,11': 'maj7', '0,3,7,10': 'm7', '0,3,6,10': 'm7b5', '0,3,6,9': 'dim7',
  '0,3,7,11': 'mMaj7', '0,4,7,9': '6', '0,3,7,9': 'm6', '0,2,4,7': 'add9', '0,7': '5',
  '0,2,4,7,10': '9', '0,2,4,7,11': 'maj9', '0,2,3,7,10': 'm9',
};

export function chordName(midis: number[]): string {
  if (midis.length < 2) return '';
  const bass = Math.min(...midis) % 12;
  const pcs = [...new Set(midis.map((m) => m % 12))];
  if (pcs.length < 2) return '';
  // Prefer the lowest note as the root, then the others.
  for (const root of [bass, ...pcs.filter((p) => p !== bass)]) {
    const key = [...new Set(pcs.map((p) => (p - root + 12) % 12))].sort((a, b) => a - b).join(',');
    const suffix = SHAPES[key];
    if (suffix !== undefined) return PC[root] + suffix + (root === bass ? '' : '/' + PC[bass]);
  }
  return '';
}
