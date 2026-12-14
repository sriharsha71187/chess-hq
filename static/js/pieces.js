// The chess pieces, drawn as SVG in the same hand as Pip: a solid body, a
// chunky ink outline and a small shine. Font glyphs (♔♚) look different on
// every device and the white ones are only hollow outlines; these do not.
// Colours come from CSS (.pc.w / .pc.b and friends), so one drawing serves
// both sides. viewBox is 100×100; every piece stands on the same base.

const BASE = `<rect class="f" x="19" y="80" width="62" height="12" rx="6"/>`;

const SHAPES = {
  p: `<path class="f" d="M39,55 Q42,69 30,81 L70,81 Q58,69 61,55 Z"/>
      <rect class="f" x="34" y="48" width="32" height="9" rx="4.5"/>
      <circle class="f" cx="50" cy="35" r="13.5"/>
      <ellipse class="s" cx="44.5" cy="30" rx="4.5" ry="3"/>`,

  r: `<path class="f" d="M32,46 L68,46 L72,81 L28,81 Z"/>
      <rect class="f" x="27" y="40" width="46" height="9" rx="4"/>
      <path class="f" d="M25,17 h13 v8 h5.5 v-8 h13 v8 h5.5 v-8 h13 v24 h-50 Z"/>
      <path class="d" d="M35,60 H65"/>
      <rect class="s" x="29" y="20" width="6" height="3.5" rx="1.75"/>`,

  n: `<path class="f" d="M72,81 C76,62 76,40 64,26 L63,12 L54,21 C44,19 34,24 28,34
        L19,47 C16,52 18,58 24,59 L33,58 C38,57 42,55 46,51
        C46,60 36,68 31,81 Z"/>
      <path class="d" d="M64,30 C70,42 71,58 67,74"/>
      <circle class="e" cx="43" cy="34" r="3.6"/>
      <circle class="e" cx="25" cy="51.5" r="1.8"/>
      <ellipse class="s" cx="37" cy="27" rx="4.5" ry="2.6" transform="rotate(-35 37 27)"/>`,

  b: `<path class="f" d="M40,53 L60,53 Q70,66 67,81 L33,81 Q30,66 40,53 Z"/>
      <rect class="f" x="32" y="47" width="36" height="9" rx="4.5"/>
      <path class="f" d="M50,15 C63,24 68,34 64,42 Q59,49 50,49 Q41,49 36,42 C32,34 37,24 50,15 Z"/>
      <circle class="f" cx="50" cy="11" r="5"/>
      <path class="d" d="M57,26 L47,37"/>
      <ellipse class="s" cx="43" cy="31" rx="2.6" ry="4.5" transform="rotate(25 43 31)"/>`,

  q: `<path class="f" d="M37,54 L63,54 Q67,68 71,81 L29,81 Q33,68 37,54 Z"/>
      <rect class="f" x="31" y="47" width="38" height="9" rx="4.5"/>
      <path class="f" d="M30,50 L23,27 Q33,40 36,20 Q44,38 50,15 Q56,38 64,20 Q67,40 77,27 L70,50 Z"/>
      <circle class="f" cx="23" cy="25" r="5"/><circle class="f" cx="36" cy="18" r="5"/>
      <circle class="f" cx="50" cy="12" r="5"/><circle class="f" cx="64" cy="18" r="5"/>
      <circle class="f" cx="77" cy="25" r="5"/>
      <rect class="s" x="35" y="62" width="4" height="10" rx="2"/>`,

  k: `<path class="f" d="M37,55 L63,55 Q67,68 71,81 L29,81 Q33,68 37,55 Z"/>
      <rect class="f" x="31" y="48" width="38" height="9" rx="4.5"/>
      <path class="f" d="M32,50 C22,38 28,25 40,27 Q46,28 50,35 Q54,28 60,27 C72,25 78,38 68,50 Z"/>
      <path class="f" d="M45.5,8 h9 v6 h6 v8 h-6 v12 h-9 v-12 h-6 v-8 h6 Z"/>
      <ellipse class="s" cx="35" cy="34" rx="2.8" ry="4.2" transform="rotate(-30 35 34)"/>`,
};

// The SVG for a FEN letter: uppercase is White, lowercase Black.
// Callers set the colour with the w / b class on the element that holds it.
export function pieceSvg(piece) {
  const shape = SHAPES[piece.toLowerCase()];
  if (!shape) return "";
  return `<svg class="piece-art" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${BASE}${shape}</svg>`;
}

// The same drawing as an SVG node, for el(...) children off the board.
// Put it in an element with class w (or b) to colour it.
export function pieceNode(piece) {
  const t = document.createElement("template");
  t.innerHTML = pieceSvg(piece);
  return t.content.firstElementChild;
}
