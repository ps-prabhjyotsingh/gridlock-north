import { gusPalette as c } from '../theme/gus-palette';

// Gus the goose, drawn from the design's vector art
// (docs/design/handoff/reference/gus.js): three poses, as a whole bird or
// cropped to his head for his button. A drawing in code, not a picture file:
// it is sharp at every size and costs a couple of kilobytes, loaded with his
// button on his first appearance.

export type GusPose = 'calm' | 'alarmed' | 'smug';

const legs = `
  <ellipse cx="116" cy="229" rx="64" ry="7" fill="${c.ink}" opacity=".16" stroke="none"/>
  <path d="M98 194V220M126 196V222" stroke-width="7" stroke-linecap="round" fill="none"/>
  <path d="M82 224L98 215L114 224Q98 230 82 224Z" fill="${c.feather}"/>
  <path d="M110 226L126 217L142 226Q126 232 110 226Z" fill="${c.feather}"/>`;
const tail = `<path d="M166 146L200 130L194 166Z" fill="${c.feather}"/><path d="M158 168L192 162L176 186Z" fill="${c.white}"/>`;
const body = `<path d="M62 150C60 116 98 104 136 112C172 120 194 146 184 172C174 198 124 210 88 199C68 192 63 172 62 150Z" fill="${c.body}"/>`;
const wingDown = `<path d="M114 126C142 114 176 128 182 152C174 170 142 172 122 162C110 154 108 138 114 126Z" fill="${c.wing}"/>
  <path d="M132 150C146 157 160 157 172 152M128 140C142 146 156 146 168 142" fill="none" stroke-width="2.2"/>`;
const breast = (puff: number) =>
  `<path d="M${62 - puff} 150C${60 - puff} 126 74 ${114 - puff} 94 116C86 140 88 174 102 203C80 201 ${64 - puff} 186 ${62 - puff} 150Z" fill="${c.breast}"/>`;
const vest = (puff: number) =>
  `<path d="M${66 - puff} 132C80 ${120 - puff} 102 118 118 122L128 194C108 205 84 202 70 188C${62 - puff} 170 ${61 - puff} 148 ${66 - puff} 132Z" fill="${c.vest}"/>
  <path d="M${64 - puff} 150C82 145 104 145 122 149L123.5 159C104 155 82 155 ${64 - puff} 160Z" fill="${c.strip}" stroke-width="2"/>
  <path d="M${67 - puff} 174C84 170 106 170 125 173L126.5 183C106 180 86 180 70 185Z" fill="${c.strip}" stroke-width="2"/>
  <path d="M100 124L104 198" fill="none" stroke-width="2" stroke-dasharray="3 4"/>`;
const neck = (top: number) =>
  `<path d="M80 128C74 106 72 ${top + 24} 80 ${top}L100 ${top}C96 ${top + 24} 98 106 102 126Z" fill="${c.feather}"/>`;
const head = `<path d="M62 54C62 36 86 28 101 37C110 43 110 60 100 66C88 73 68 70 62 54Z" fill="${c.feather}"/>
  <path d="M83 60C82 50 92 45 101 50C104 58 98 67 89 67C85 66 83 63 83 60Z" fill="${c.white}" stroke-width="2.2"/>`;

const POSES: Record<GusPose, string> = {
  calm: `${legs}${tail}${body}${wingDown}${neck(62)}${breast(0)}${vest(0)}
    <g>${head}
      <path d="M65 45L40 51L65 58Z" fill="${c.feather}"/>
      <circle cx="77" cy="45" r="3.6" fill="${c.white}" stroke-width="1.5"/><circle cx="76" cy="45.8" r="1.8" fill="${c.ink}" stroke="none"/>
      <path d="M72.5 43H81.5" stroke-width="2.6" fill="none"/>
    </g>`,
  alarmed: `${legs}${tail}${body}
    <path d="M116 126C112 96 140 66 182 62C178 82 172 92 184 96C170 104 160 112 168 120C150 130 132 134 116 126Z" fill="${c.wing}"/>
    <path d="M130 116C146 104 162 92 176 82M128 104C142 92 154 82 166 76" fill="none" stroke-width="2.2"/>
    ${neck(44)}${breast(0)}${vest(0)}
    <g transform="translate(2 -18)">${head}
      <path d="M65 43L36 34L66 51Z" fill="${c.feather}"/><path d="M65 53L40 62L66 58Z" fill="${c.feather}"/>
      <path d="M44 50L58 52" stroke="${c.mouth}" stroke-width="3" fill="none"/>
      <circle cx="78" cy="44" r="5.4" fill="${c.white}" stroke-width="1.8"/><circle cx="78.5" cy="44" r="1.7" fill="${c.ink}" stroke="none"/>
      <path d="M71 35L84 37" stroke-width="2.6" fill="none"/>
    </g>
    <path d="M30 6L36 18M48 0L50 12M16 20L28 26" stroke-width="3" stroke-linecap="round" fill="none"/>`,
  smug: `${legs}${tail}${body}
    <path d="M116 128C138 122 156 138 152 160C146 176 126 178 110 168C104 156 106 138 116 128Z" fill="${c.wing}"/>
    <g transform="rotate(-14 150 150)"><rect x="140" y="134" width="30" height="38" rx="3" fill="${c.white}"/><rect x="148" y="130" width="14" height="7" rx="2" fill="${c.body}"/>
    <path d="M146 148H164M146 156H164M146 164H158" stroke-width="2" fill="none"/></g>
    ${neck(60)}${breast(8)}${vest(8)}
    <g transform="rotate(-12 92 64)">${head}
      <path d="M65 44L40 46L65 57Z" fill="${c.feather}"/>
      <path d="M60 55Q64 58 69 56" stroke-width="2" fill="none"/>
      <path d="M72 46Q77 41 82 46" stroke-width="2.8" fill="none" stroke-linecap="round"/>
    </g>`,
};

/** The part of the drawing on show: his head (higher when his neck is up in alarm), or all of him. */
export function gusViewBox(pose: GusPose, crop: 'head' | 'full'): string {
  if (crop === 'full') return '0 -6 220 246';
  return pose === 'alarmed' ? '22 6 100 100' : '26 20 96 96';
}

/**
 * Gus, as a picture. He is decoration beside words that say the same, so he
 * is hidden from screen readers; what he stands for is on the button or the
 * card he sits in.
 */
export function Gus({
  pose = 'calm',
  crop = 'head',
  size,
}: {
  pose?: GusPose;
  crop?: 'head' | 'full';
  /** The width, in points; his head is square, and all of him is a little taller than wide. */
  size: number;
}) {
  return (
    <svg
      className="gus"
      data-pose={pose}
      viewBox={gusViewBox(pose, crop)}
      width={size}
      height={crop === 'head' ? size : Math.round((size * 246) / 220)}
      aria-hidden="true"
      focusable="false"
    >
      <g
        stroke={c.ink}
        strokeWidth={3}
        strokeLinejoin="round"
        // The drawing is fixed text from this file: nothing a player or a map can put here.
        dangerouslySetInnerHTML={{ __html: POSES[pose] }}
      />
    </svg>
  );
}
