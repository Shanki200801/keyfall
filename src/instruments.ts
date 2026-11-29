import * as Tone from 'tone';

export type Instrument = {
  id: string;
  name: string;
  group: string;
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

// The 120 melodic GM programs in order, 8 per family (the sound-effects family is left out).
// Program 0 (acoustic grand) is covered by Salamander, so it's skipped.
const GM_FAMILIES: [group: string, release: number, programs: string[]][] = [
  ['Piano', 1, ['', 'Bright piano', 'Electric grand', 'Honky-tonk piano', 'Electric piano', 'Electric piano 2', 'Harpsichord', 'Clavinet']],
  ['Bells & mallets', 1.2, ['Celesta', 'Glockenspiel', 'Music box', 'Vibraphone', 'Marimba', 'Xylophone', 'Tubular bells', 'Dulcimer']],
  ['Organ', 0.3, ['Drawbar organ', 'Percussive organ', 'Rock organ', 'Church organ', 'Reed organ', 'Accordion', 'Harmonica', 'Tango accordion']],
  ['Guitar', 0.8, ['Nylon guitar', 'Acoustic guitar', 'Jazz guitar', 'Clean electric guitar', 'Muted guitar', 'Overdriven guitar', 'Distortion guitar', 'Guitar harmonics']],
  ['Bass', 0.6, ['Acoustic bass', 'Finger bass', 'Pick bass', 'Fretless bass', 'Slap bass', 'Slap bass 2', 'Synth bass', 'Synth bass 2']],
  ['Strings', 0.6, ['Violin', 'Viola', 'Cello', 'Contrabass', 'Tremolo strings', 'Pizzicato strings', 'Harp', 'Timpani']],
  ['Ensemble & choir', 0.8, ['Strings', 'Slow strings', 'Synth strings', 'Synth strings 2', 'Choir', 'Voice oohs', 'Synth choir', 'Orchestra hit']],
  ['Brass', 0.4, ['Trumpet', 'Trombone', 'Tuba', 'Muted trumpet', 'French horn', 'Brass section', 'Synth brass', 'Synth brass 2']],
  ['Reed', 0.4, ['Soprano sax', 'Alto sax', 'Tenor sax', 'Baritone sax', 'Oboe', 'English horn', 'Bassoon', 'Clarinet']],
  ['Flute & pipe', 0.3, ['Piccolo', 'Flute', 'Recorder', 'Pan flute', 'Blown bottle', 'Shakuhachi', 'Whistle', 'Ocarina']],
  ['Synth lead', 0.3, ['Square lead', 'Sawtooth lead', 'Calliope lead', 'Chiff lead', 'Charang lead', 'Voice lead', 'Fifths lead', 'Bass + lead']],
  ['Synth pad', 1.5, ['New age pad', 'Warm pad', 'Polysynth pad', 'Choir pad', 'Bowed pad', 'Metallic pad', 'Halo pad', 'Sweep pad']],
  ['Synth effects', 1.5, ['Rain', 'Soundtrack', 'Crystal', 'Atmosphere', 'Brightness', 'Goblins', 'Echoes', 'Sci-fi']],
  ['World', 0.8, ['Sitar', 'Banjo', 'Shamisen', 'Koto', 'Kalimba', 'Bagpipe', 'Fiddle', 'Shehnai']],
  ['Percussion', 0.8, ['Tinkle bell', 'Agogo', 'Steel drums', 'Woodblock', 'Taiko drum', 'Melodic tom', 'Synth drum', 'Reverse cymbal']],
];
// Folder names on the soundfont host, same order as above.
const GM_FOLDERS = `acoustic_grand_piano bright_acoustic_piano electric_grand_piano honkytonk_piano electric_piano_1 electric_piano_2 harpsichord clavinet
celesta glockenspiel music_box vibraphone marimba xylophone tubular_bells dulcimer
drawbar_organ percussive_organ rock_organ church_organ reed_organ accordion harmonica tango_accordion
acoustic_guitar_nylon acoustic_guitar_steel electric_guitar_jazz electric_guitar_clean electric_guitar_muted overdriven_guitar distortion_guitar guitar_harmonics
acoustic_bass electric_bass_finger electric_bass_pick fretless_bass slap_bass_1 slap_bass_2 synth_bass_1 synth_bass_2
violin viola cello contrabass tremolo_strings pizzicato_strings orchestral_harp timpani
string_ensemble_1 string_ensemble_2 synth_strings_1 synth_strings_2 choir_aahs voice_oohs synth_choir orchestra_hit
trumpet trombone tuba muted_trumpet french_horn brass_section synth_brass_1 synth_brass_2
soprano_sax alto_sax tenor_sax baritone_sax oboe english_horn bassoon clarinet
piccolo flute recorder pan_flute blown_bottle shakuhachi whistle ocarina
lead_1_square lead_2_sawtooth lead_3_calliope lead_4_chiff lead_5_charang lead_6_voice lead_7_fifths lead_8_bass__lead
pad_1_new_age pad_2_warm pad_3_polysynth pad_4_choir pad_5_bowed pad_6_metallic pad_7_halo pad_8_sweep
fx_1_rain fx_2_soundtrack fx_3_crystal fx_4_atmosphere fx_5_brightness fx_6_goblins fx_7_echoes fx_8_scifi
sitar banjo shamisen koto kalimba bagpipe fiddle shanai
tinkle_bell agogo steel_drums woodblock taiko_drum melodic_tom synth_drum reverse_cymbal`.split(/\s+/);

// Per-instrument tweaks on top of the family defaults.
const TWEAKS: Record<string, Partial<Instrument>> = {
  harpsichord: { release: 0.6 },
  drawbar_organ: { volume: -4 },
  rock_organ: { volume: -4 },
  lead_1_square: { volume: -8 },
  lead_2_sawtooth: { volume: -8 },
  music_box: { release: 1.5 },
};

const gm: Instrument[] = [];
GM_FAMILIES.forEach(([group, release, names], f) =>
  names.forEach((name, i) => {
    const folder = GM_FOLDERS[f * 8 + i];
    if (!name) return;
    gm.push({ id: folder, name, group, baseUrl: `${GM_BASE}${folder}-mp3/`, urls: gmUrls, release, ...TWEAKS[folder] });
  }),
);

const GUITAR_AT = gm.findIndex((i) => i.id === 'acoustic_guitar_steel') + 1;
export const INSTRUMENTS: Instrument[] = [
  { id: 'piano', name: 'Grand piano', group: 'Piano', baseUrl: 'https://tonejs.github.io/audio/salamander/', urls: salamanderUrls, release: 1.2 },
  ...gm.slice(0, GUITAR_AT),
  // No free ukulele samples exist, so this is the nylon guitar with the body
  // resonance cut and a quicker release: bright, light and short like a uke.
  {
    id: 'ukulele', name: 'Ukulele', group: 'Guitar', baseUrl: `${GM_BASE}acoustic_guitar_nylon-mp3/`, urls: gmUrls, release: 0.35,
    volume: 2, filter: () => new Tone.Filter({ type: 'highpass', frequency: 350, Q: 0.5 }),
  },
  ...gm.slice(GUITAR_AT),
];

export const instrumentById = (id: string) => INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0];
