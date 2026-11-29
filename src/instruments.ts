import * as Tone from 'tone';

export type Instrument = {
  id: string;
  name: string;
  baseUrl: string;
  urls: Record<string | number, string>;
  release: number;
  volume?: number; // dB offset so instruments sit at a similar loudness
  filter?: () => Tone.ToneAudioNode;
};

// Sampled grand piano (Salamander, CC-BY).
const SALAMANDER_NOTES = ['A0', 'C1', 'D#1', 'F#1', 'A1', 'C2', 'D#2', 'F#2', 'A2', 'C3', 'D#3', 'F#3',
  'A3', 'C4', 'D#4', 'F#4', 'A4', 'C5', 'D#5', 'F#5', 'A5', 'C6', 'D#6', 'F#6', 'A6', 'C7',
  'D#7', 'F#7', 'A7', 'C8'];
const salamanderUrls: Record<string, string> = {};
for (const n of SALAMANDER_NOTES) salamanderUrls[n] = n.replace('#', 's') + '.mp3';

// General MIDI instruments from the FluidR3 soundfont (MIT), one mp3 per note.
const GM_BASE = 'https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/';
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
// Every third semitone from A0 to C8; the sampler repitches the notes in between.
const gmUrls: Record<number, string> = {};
for (let m = 21; m <= 108; m += 3) gmUrls[m] = `${FLAT_NAMES[m % 12]}${Math.floor(m / 12) - 1}.mp3`;
const gm = (id: string, name: string, program: string, release: number, extra: Partial<Instrument> = {}): Instrument =>
  ({ id, name, baseUrl: `${GM_BASE}${program}-mp3/`, urls: gmUrls, release, ...extra });

export const INSTRUMENTS: Instrument[] = [
  { id: 'piano', name: 'Grand piano', baseUrl: 'https://tonejs.github.io/audio/salamander/', urls: salamanderUrls, release: 1.2 },
  gm('epiano', 'Electric piano', 'electric_piano_1', 1),
  gm('harpsichord', 'Harpsichord', 'harpsichord', 0.6),
  gm('organ', 'Organ', 'drawbar_organ', 0.3, { volume: -4 }),
  gm('guitar', 'Acoustic guitar', 'acoustic_guitar_steel', 0.8),
  // No free ukulele samples exist, so this is a nylon guitar with the body
  // resonance cut and a quicker release: bright, light and short like a uke.
  gm('ukulele', 'Ukulele', 'acoustic_guitar_nylon', 0.35, {
    volume: 2,
    filter: () => new Tone.Filter({ type: 'highpass', frequency: 350, Q: 0.5 }),
  }),
  gm('violin', 'Violin', 'violin', 0.4),
  gm('strings', 'Strings', 'string_ensemble_1', 0.8),
  gm('flute', 'Flute', 'flute', 0.3),
  gm('marimba', 'Marimba', 'marimba', 0.8),
  gm('musicbox', 'Music box', 'music_box', 1.5),
  gm('synth', 'Synth lead', 'lead_2_sawtooth', 0.3, { volume: -8 }),
];

export const instrumentById = (id: string) => INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0];
