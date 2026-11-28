// Public-domain starter songs, written in the same text formats users can paste
// (ABC, note names, letter sheets), so they double as format examples.
export const BUILTIN: { title: string; artist: string; text: string }[] = [
  {
    title: 'Twinkle Twinkle Little Star',
    artist: 'Traditional',
    text: `C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2
G4 G4 F4 F4 E4 E4 D4:2 G4 G4 F4 F4 E4 E4 D4:2
C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2`,
  },
  {
    title: 'Ode to Joy',
    artist: 'Ludwig van Beethoven',
    text: `X:1
T:Ode to Joy
M:4/4
L:1/4
Q:1/4=110
K:C
E E F G | G F E D | C C D E | E3/2 D/ D2 | E E F G | G F E D | C C D E | D3/2 C/ C2 |
D D E C | D E/F/ E C | D E/F/ E D | C D G,2 | E E F G | G F E D | C C D E | D3/2 C/ C2 |]`,
  },
  {
    title: 'Für Elise (opening)',
    artist: 'Ludwig van Beethoven',
    text: `X:1
T:Für Elise (opening)
M:3/8
L:1/16
Q:3/8=50
K:Am
V:1
e^d | e^d e B =d c | A2 z C E A | B2 z E ^G B | c2 z E e^d | e^d e B =d c | A2 z C E A | B2 z E c B | A4 |]
V:2 clef=bass
z2 | z6 | A,,E,A, z z2 | E,,E,^G, z z2 | A,,E,A, z z2 | z6 | A,,E,A, z z2 | E,,E,^G, z z2 | A,,E,A, z |]`,
  },
  {
    title: 'Greensleeves',
    artist: 'Traditional',
    text: `X:1
T:Greensleeves
M:6/8
L:1/8
Q:3/8=60
K:Am
A | c2 d e>fe | d2 B G>AB | c2 A A>^GA | B2 ^G E2 A | c2 d e>fe | d2 B G>AB | c>BA ^G>^F^G | A3 A2 ||
g3 g>fe | d2 B G>AB | c2 A A>^GA | B2 ^G E3 | g3 g>fe | d2 B G>AB | c>BA ^G>^F^G | A3 A2 |]`,
  },
  {
    title: 'Minuet in G',
    artist: 'Christian Petzold',
    text: `X:1
T:Minuet in G
M:3/4
L:1/8
Q:1/4=120
K:G
d2 G A B c | d2 G2 G2 | e2 c d e f | g2 G2 G2 | c2 d c B A | B2 c B A G | A2 B A G F | G6 |
d2 G A B c | d2 G2 G2 | e2 c d e f | g2 G2 G2 | c2 d c B A | B2 c B A G | A2 B A G A | G6 |]`,
  },
  {
    title: 'Prelude in C (opening)',
    artist: 'J. S. Bach',
    text: `X:1
T:Prelude in C (opening)
M:4/4
L:1/16
Q:1/4=66
K:C
CEGc eGce CEGc eGce | CDAd fAdf CDAd fAdf | B,DGd fGdf B,DGd fGdf | CEGc eGce CEGc eGce |
CEAe aAea CEAe aAea | CD^FA d^FAd CD^FA d^FAd | B,DGd gGdg B,DGd gGdg | B,CEG cEGc B,CEG cEGc |]`,
  },
  {
    title: 'Happy Birthday',
    artist: 'Traditional',
    text: `G4:0.75 G4:0.25 A4 G4 C5 B4:2 G4:0.75 G4:0.25 A4 G4 D5 C5:2
G4:0.75 G4:0.25 G5 E5 C5 B4 A4:2 F5:0.75 F5:0.25 E5 C5 D5 C5:2`,
  },
  {
    title: 'Jingle Bells (letter sheet)',
    artist: 'James Lord Pierpont',
    text: `u u u - u u u - u o t y u - -
i i i i i u u u u y y u y - o -
u u u - u u u - u o t y u - -
i i i i i u u u o o i y t - -`,
  },
];
