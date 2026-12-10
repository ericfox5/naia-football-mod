// Which number sheet a team wears. The research records the outfitter and whether the digits are outlined.
// The sheet is the 14Forever face closest to that team's own description (the photo audit's number_font_real,
// or a research note that names a face). When the description does not name a shape, the original stock
// block is used. An unverified "Nike stock block" is not evidence for the Arkansas State sheet.
import { NUMBER_STYLES } from './src/donors.mjs';

// First match wins. A chest wordmark or a serif only in the team name is not a number face.
const SHAPES = [
  ['serif', /serif-custom|serif roman|serif-footed|slab feet|army-style/],
  ['italic', /italic (digit|number|numeral|figure)s?\b/],
  ['nike-round', /curved 3|rounded modern|rounded sans|nike stock rounded|rounded nike/],
  ['squared', /angular|notched|clipped corner|slanted cut/],
  ['condensed', /condensed (adidas|block|font|catalogue)|adidas-style block|adidas stock condensed|stock condensed/],
  ['block-slab', /slab serif on the 1|slab-serif 1|serif 1\b|flag and base serif|block with serifs|slab-footed/],
  ['wide', /block-wide|wide heavy/],
  ['tall', /tall condensed|open 4/],
  ['soft', /varsity-condensed|soft corner/],
  ['square-tall', /tall squared|square-tall/],
  ['adidas-block', /squared catalogue|squarish digit|small-radius corner|slightly squared|squared with small chamfer|squared block/],
];

/** A 14Forever sheet named by the text, or null when the text does not name a shape. */
export function shapeFromText(text) {
  const t = (text || '').toLowerCase();
  if (!t.trim()) return null;
  // The face was not resolved. "unverified" still counts when the same sentence names a shape.
  if (/too small to name|not sharp enough|not proposed|\[unknown\]|text-only|no photo looked at/.test(t)) return null;
  const ua = /under armour|\bua\b|\[ua-stock\]/.test(t);
  // A squared digit with rounded corners is the rounded-square sheet. Under Armour's catalogue face is that shape.
  if (/squared block with rounded corners|squared with rounded corners|squared rounded|rounded-square/.test(t)) return ua ? 'ua-block' : 'adidas-round';
  if (/slightly rounded corners|rounded-corner|rounded corner/.test(t)) return ua ? 'ua-block' : /adidas/.test(t) ? 'adidas-round' : 'nike-round';
  if (/rounded-square outlined|rounded square outlined|adidas rounded|softened corners/.test(t)) return 'adidas-round';
  if (/armourfuse|ua rounded-square|rounded-square modern/.test(t)) return 'ua-block';
  for (const [style, re] of SHAPES) if (re.test(t)) return style;
  // A classic chamfered block is the full block, not the rounded Under Armour sheet.
  if (/classic chamfered|\bchamfered\b/.test(t)) return 'nike-block';
  // A photo that names the outfitter's own stock block, and is not marked unverified, identified that
  // catalogue face. "Standard collegiate block" and "(unverified)" do not.
  if (!/unverified/.test(t)) {
    if (/nike stock block/.test(t)) return 'nike-block';
    if (/\bua stock block\b|under armour stock block/.test(t)) return 'ua-block';
    if (/adidas stock block|adidas catalogue block/.test(t)) return 'adidas-block';
  }
  return null;
}

/**
 * researchStyle: the research number_style (block or block-outline means an outline, not a face).
 * notes: the audit sentence or a research note. Used only when it names a face.
 * An unnamed face is the original stock block, whichever outfitter made the jersey.
 */
export function chooseNumberStyle({ researchStyle, notes }) {
  const asked = (researchStyle || '').toLowerCase();
  const known = Object.keys(NUMBER_STYLES);
  if (known.includes(asked) && asked !== 'block' && asked !== 'block-outline') return asked;
  const shaped = shapeFromText(notes);
  if (shaped && known.includes(shaped)) return shaped;
  return asked === 'block-outline' ? 'block-outline' : 'block';
}
