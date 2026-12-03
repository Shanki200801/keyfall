# Keyfall

**Live:** https://shanki200801.github.io/keyfall/

A browser piano you play with your computer keyboard, mouse, touch or a MIDI keyboard, with a song player that can find songs in several places.

```sh
npm install
npm run dev      # http://localhost:5173, also on your LAN for phones
npm run build    # static site in dist/ (base path /keyfall/)
```

## Playing

| Keys | Action |
|---|---|
| `q w e r t y u i o p z x c v b n m , . /` | White keys (`i` = middle C at the default octave) |
| `2 3 5 6 7 9 0 s d f h j l ; '` | Black keys |
| `←` `→` or the ◀ ▶ buttons | Move one octave down or up |
| `Space` | Play or pause the song |
| `Backspace` | Restart the song |

- **Labels** cycles through four modes: key + note, keys only, note names only, or none.
- **Instrument** opens a searchable picker of about 120 sounds, grouped by family: pianos, bells and mallets, organs, guitars (including ukulele), bass, strings, brass, reeds, flutes, synths, world instruments and percussion. Search by name or family, e.g. `sax` or `synth pad`. Samples load the first time you pick an instrument, and your choice is remembered.
- **Keyboard height** (desktop): drag the red line above the keys to make the keyboard taller or shorter. You can also click the line and use `↑` `↓` (`Shift` for bigger steps), or `Home`/`End` for the largest and smallest sizes. Double-click or press `Enter` to reset. The − / + buttons change how many keys fit across.
- **Sustain** lets notes ring after you release the key.
- **Record** captures what you play (keys, mouse, touch or MIDI). Stop to replay it in Demo mode; it is kept in Songs > History. **⬇ .mid** exports the loaded song as a MIDI file.
- **Loop**: drag across the lane (snaps to the beat), or press `[` and `]` at the playhead; `\` clears.
- **« »** or `Shift`+`←` `→` step one chord at a time and sound it.
- **Metronome**, optional **count-in** (Settings, 1/2/4 bars) and **Tap** (tap along or press `Enter`, saved per song). Tempo comes from the MIDI file when it has one, otherwise 100 bpm until you tap.
- **Settings** holds the rest: transpose, note names (English, German, Solfège, Sargam), colour by hand, note hit effect, count-in, **Focus** (keyboard only, `F8`) and **Presentation** (hide controls, `F9`, `Esc` to leave). The chord you hold is named above the keys.
- **Export audio (.wav)** in Settings renders the loaded song offline with the current instrument, tempo and transpose (your parts plus backing), plus a 2 s tail. Up to 8 minutes.
- Connected MIDI keyboards work automatically (Web MIDI: Chrome and Edge).

## Songs

**Search** queries all sources in parallel and tags each result with where it came from:

| Source | What it has | How it loads |
|---|---|---|
| Built-in | 8 public-domain pieces | Bundled with the app |
| BitMidi | 100k+ MIDI files (pop, games, TV, classical) | Public API |
| The Session | Folk tunes in ABC notation | Public API, ABC header built from the tune metadata |
| Internet Archive | MIDI uploads | Search API, files through archive.org's `/cors/` endpoint |

**Auto-detection.** Whatever you drop, upload, paste or link is identified by its content, not its file extension:

- MIDI (`MThd`)
- MusicXML (`<score-partwise>`)
- Compressed MusicXML `.mxl` (a zip; `META-INF/container.xml` points to the score)
- ABC (`X:` / `K:` headers)
- Note names, e.g. `C4 E4 G4:2 [C4 E4 G4] R`. Also accepted:
  - no octaves: `E D# E B D C A` (each note goes to the octave closest to the one before it)
  - lowercase, when the whole text is notes: `e d# e b`
  - solfège: `Do Re Mi Fa Sol La Si`
  - separators between notes: spaces, commas, bar lines, dashes, arrows, `E-D#-E`
  - words mixed in, which are skipped: `Twinkle: C C G G A A G`
- virtualpiano-style letter sheets, e.g. `t t o o p p o [tu]`

Text that doesn't look like any of these shows an error instead of playing random notes.

You can also paste song text or a link straight into the search box, or anywhere on the page.

**Modes**:

- **Demo** plays the song for you.
- **Play Along** scrolls at tempo and scores the notes you hit on time.
- **Practice** waits until you play each note or chord.

**Parts** chooses which tracks or hands you play. The unchecked parts can play along as backing.

**My songs.** Type a name in Import before loading a file, link or pasted notes, and the song is saved under that name. My songs lists them, with rename and delete, and they also show up in search. Names must be unique; case and extra spaces are ignored, so `Für Elise` and `für  elise` count as the same name. Imports without a name just play and aren't saved.

My songs and recently opened songs are kept in `localStorage`, so they stay in that browser on that device. If storage fills up, the oldest Recent entries are dropped to make room. My songs are never dropped automatically.

## Limitations

- MusicXML repeats are not expanded. Grace notes are skipped.
- Multi-instrument MIDI arrangements enable only the two busiest tracks at first. Use **Parts** to change this.
- Sources that block cross-origin requests (MuseScore, most MIDI sites) can't be loaded directly. Download the file and drop it in instead.
- Piano samples: Salamander Grand (CC-BY), loaded from tonejs.github.io. Other instruments: FluidR3 GM soundfont (MIT), loaded from gleitz.github.io/midi-js-soundfonts. If an instrument's samples can't load after one retry, it's hidden from the picker and the previous instrument stays on. A synth is used only if no instrument has loaded yet.
- There are no free ukulele samples, so Ukulele is the nylon guitar with the low body resonance filtered out and a shorter release.
