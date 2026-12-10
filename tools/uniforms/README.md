# Uniform generator (d3-uniforms)

Builds a placeholder uniform set for each Division III team from one CSV row: a helmet, a dark home jersey, a white
away jersey, home and away pants, and the team's `<SLOT>_Pack0_MixAndMatch.XML`. Everything is painted onto stock
NCAA Football 14 art. No FCS-mod or CFBR art is used.

The tools only read the game archive. They write to `.build/uniforms` and nowhere else: no game folder, DLC folder,
save or RPCS3 file. Installing the output is a separate step.

## Run

Node 24, no packages. You need an NCAA Football 14 `qkl_fe2ig.ast`. The default path is the D3 copy under
`~/Games/D3 Football`; set another with `--archive` or the `D3_ARCHIVE` environment variable.

```
node extract-stock.mjs [--archive <qkl_fe2ig.ast>] [--also <other copy>,...]   # stock scenes -> .build/uniforms/stock
node build-template.mjs                                                         # masks, shading, numbers, brands -> .build/uniforms/template
node d3-uniforms.mjs [teams.csv] [--only SLOT,SLOT]                             # sets -> .build/uniforms/out
node test.mjs                                                                   # byte-level checks of .build/uniforms/out
```

`find-donors.mjs` lists every uniform bigfile in an archive that is still EA's own packing, extracts it and decodes
it to PNG, with contact sheets in `.build/uniforms/donor-candidates`. That survey is how the donors below were picked.

Output, all in `.build/uniforms/out` (EA-derived art, never commit it):

- `<dlc folder>/<SLOT>_HELMET_2030_xxxx_big.ast`, `_JERSEY_2030_xxxxx` (two), `_PANTSX_2030_xxxxx` (one or two),
  plus `<SLOT>_Pack0_MixAndMatch.XML`.
- `previews/<SLOT>/*.png`, `contact-sheet.png`, and `manifest.json` (sha1 and size per file, parts per team).

## The D3 league run

The steps run in this order:

```
node map-research.mjs        # Rosters/d3-2026 research -> .build/uniforms/d3/d3-uniforms.csv, review.csv, skipped.csv
node d3-uniforms.mjs ../../.build/uniforms/d3/d3-uniforms.csv --out ../../.build/uniforms/d3/out
node test.mjs ../../.build/uniforms/d3/out
node check-names.mjs ../../.build/uniforms/d3/out --archive <a.ast,b.ast> --dlc <DLC dir,DLC dir>
```

`map-research.mjs` reads three research files:

- `research/d3-uniforms.csv`
- `research/d3-logos.csv`
- `control/slots.csv`, which gives each team's CSAT and conference. The conference becomes the folder `D3_DLC_<SHORT>`.

It skips the two finished teams: William Paterson (OLDDOM) and Saint Francis (WMICHI).

**Brand.** `other` and `unknown` paint no mark, and neither does a low-confidence brand. New Balance is `nb`.

**Helmet logo.** The team logo is used unless the research calls the mark a letter mark or wordmark. Those become
`text:` marks in the stock block font, using the quoted or capitalised letters with the colour and outline words of the
description.

**Free text.** Helmet and pants stripes marked "other" are read from the notes. Jersey trim text becomes a sleeve
style, a trim colour and a collar colour.

**Defaults.** Blank or unusable fields fall back to defaults built from the team colours.

**Review.** Every fallback, interpretation and override is a line in `review.csv`, whose `kind` column says which.

Per-team corrections go in `divisions/<key>/data/uniform-overrides.csv` (team, column, value, reason), never in code.
Any builder column can be set there, including the per-jersey and alternate-helmet columns below. A line that starts
with `#` is ignored (use it for a prepared row that is not switched on).

**Options added 2026-12-09** (a plain run maps every team exactly as before; proved on d2x160, naiax138, d3x and d2x):

- `--out <dir>` writes the mapped CSV and review files there instead of the run folder; `--research <csv>` reads that
  uniform research file instead of the roster folder's. Both are for trial runs.
- Explicit builder values in the research: `builder_<column>=<value>` in `notes` or `jersey_trim`
  (`builder_sleeve_stripe=shoulder`, `builder_home_sleeve_stripe=none`, `builder_away_sleeve_stripe=shoulder`,
  `builder_alt_sleeve_stripe=...`, `builder_home_light=yes`, `builder_facemask=#0A3255`), or the research columns
  `sleeve_stripe`, `home_light`, `facemask_hex`. They win over the free-text reading.
- Light home jersey: kept as home (instead of being swapped for a dark team colour) when the research says
  `home_light` / `builder_home_light=yes`, or an override row sets `home_jersey_light` = yes. The mapped row then
  carries `home_jersey_light = yes` for the builder. Caution: when the research home colour is light, the switch
  makes the mapper keep it, so the colours derived from the home jersey (away numbers, collars) are worked out again;
  pin the ones that must stay with override rows (Division II Minnesota State, 2026-12-09: away numbers and collar).
- `--text-fixes` (off by default): also reads "shoulder stripes over the shoulder pad / front to back / Lehigh /
  Charlotte / UConn" wording as the `shoulder` style and "<colour> facemask" in the helmet description. Off by default
  so that existing runs do not change.

The generator draws a contrasting outline round a helmet logo when 30% or more of its ink is near the shell colour. It
writes `contact-<folder>.png` per conference folder.

### Gloves

Every set defines its own glove parts. They are the stock Air Force 2013 pair from `qkl_misc.ast`
(`AIRFOR_GLOVES_2013_BLUE`), recoloured with its swoosh replaced by the team's brand mark:

- **Home** (and any alternate official): gloves in the home jersey colour.
- **Away:** white gloves.

The reason: with no glove parts in our XML, the game used the glove parts of the FCS mod's archive XML for the slot.
On 2026-11-30 Wisconsin-Eau Claire (COLORA) crashed on `SACSTX_GLOVES_HORNET_*`, which that XML names but which no
longer exist.

The glove donor's provenance is weaker than the others:

- It has 4-byte TOC fields, as 119 of the 127 stock gloves in `qkl_misc` do.
- Its evidence is that it is byte-identical in all four archive copies and every entry is named for its scene.

### Conference patches

Research columns used when present (Division II has them): `helmet_mark_file` (the helmet mark itself, a file in the
roster folder; blank = no decal) replaces the description-based logo choice, and `helmet_finish` sets the finish
(`data/helmet-finish.csv` still overrides it). A chest text written for both jerseys ("CHARGERS (home); HILLSDALE
(away)") uses the home text. Part names carry `identity.uniformYear` (D3 2030, D2 2031). Before a division's game copy
exists, stock art and checks read the base game's archive (`paths.baseGame`).

Patch modes: `ink` (default), `silhouette`, and `light` (the light parts are the patch: badge marks with bright letters
on a dark disc, e.g. Gulf South). One-line wordmarks (wider than 2.5:1) may use 30% more width.

Each team wears its real conference's logo (`control/slots.csv`, through the conference list of `divisions/<key>/division.json`) on the left chest. At-large
teams have none.

- **Placement:** the patch mirrors the brand mark across the front's centre line, as in the FCS generator. It fits
  50 x 38 px, with its bottom no lower than y 1601, which keeps it clear of the raised chest wordmark.
- **Colour:** one colour, the same one the brand mark uses. That is the FCS rule for one-colour patches (they took the
  UA logo's colour).
- **Ink mode:** the logo's dark or saturated parts become the patch and white parts are knocked out, so badge marks
  keep their letters.

`add-patch.mjs` does the same for finished jerseys this generator did not make (the WPU port). It writes patched copies.

### Other tools

- **`audit-slots.mjs`** decodes the archive's own `<SLOT>_MIXANDMATCH` for every slot we dress and lists each part with
  where it resolves. It fails if any official we declare leaves a part type open, because that type would fall through
  to the archive's parts. Output: `audit-slots.csv`.
- **`add-gloves.mjs`** adds glove parts to a set this generator did not make. It writes the glove bigfiles and a
  patched XML copy and leaves the original set untouched.
- **`divisions/<key>/data/uniform-custom-sets.csv`** holds hand-designed rows that replace the research mapping. Saint Francis's set is one:
  - a side decal (`helmet_decal`);
  - an alternate helmet and jersey worn as `Alt #1`;
  - chest bands;
  - a spare pants colour on no official row (`extra_pants`).

`check-names.mjs` fails on any bigfile or entry name that already exists in an archive, in a bigfile inside one, or in a
DLC folder. It only reports XML names that also exist elsewhere: an XML's name is fixed by its slot, so the rule there is
that `FCS_DLC_*` folders must not be installed beside the D3 set.

## Donors and why they are stock

| Part | Stock entry | What is removed |
| --- | --- | --- |
| Helmet | `NOTDAM_HELMET_2013_GOLD` (#1740) | Two rear leprechaun stickers, IRISH on both bumper textures. The metallic-gold shell materials are set to the gloss values that Georgia 2007 and Ohio State 2011 share. |
| Jersey (dark and white) | `D1AANW_JERSEY_2007_GREEN` (#1094), the 2007 generic "FCS Northwest" | Nothing: plain body, no marks. The white jersey is the same template repainted. |
| Pants | `D1AAWX_PANTSX_2007_WHITE` (#2010), the 2007 generic "FCS West" | Two purple side pinstripes, the black hem flare and the purple belt. |

Evidence, written to `.build/uniforms/stock/provenance.json`:

1. **EA packing.** EA's packer writes the narrowest TOC fields that fit (3-byte or 2-byte offsets and sizes, header
   words such as `0x03080100/0x303`). Every community tool, including `codec.cjs`, writes 4-byte fields
   (`0x04080100/0x404`). Of 1,456 uniform bigfiles in the D3 copy's archive, 225 still have narrow fields. All donors
   and geometry sources come from those 225.
2. **Names match.** Every entry inside the donor is named for the donor's scene. The one exception is ND's shared
   `NOTDAM_METALLICPATTERN_NORM` sparkle map. The archive resolves `<SCENE>_BIG` to that exact entry.
3. **Same bytes in every copy.** Each extracted bigfile is byte-identical (sha1) in four archive copies on this PC:
   the D3 copy, `E:\fcs`, the RPCS3 0.0.32 disc copy and `Desktop\FCS\FCS`. Each of those carries different mod work,
   so these entries were never touched.

The FCS notes found some generic-slot names in the modded archive pointing at other teams' art. The donors here were
checked by decoding them (`template/review-donors.png`). Their content matches their names.

The vanilla `D1AANW_MIXANDMATCH` XML has been overwritten in every copy found. Its `uvSet`/`decalUV` therefore come
from the sibling 2007 generic `D1AAWX` XML (same template): `uvSet 2`, `decalUV -0.096,0.281,0.07,0.035`, set in
`src/donors.mjs`. **This needs an in-game check** of where names and numbers land.

## Region masks (template)

`build-template.mjs` derives these from the art by thresholding, flood fill, morphology and distance transforms. It
writes PNGs plus `template.json` (boxes, key colours, sources) and review sheets `review-masks.png`,
`review-numbers.png` and `review-donors.png`.

**Helmet** (1024x512):

- Shell: a flood fill over painted, shell-coloured pixels.
- Bumper: the large alpha-0 sticker at the bottom middle.
- Erased stickers.
- Shading map.
- Centre stripe path: the skeleton of Georgia 2007's white stripe. Each pixel stores its distance from the stripe's
  centreline, legs cut flat at their feet. Stripes of any pattern are painted symmetrically about it, up to 63 px
  from the centre.
- Outlined centre stripes (`outlined`, `wide`): the texture holds the two half shells side by side, and the outer edge of each arch is the seam on top of the helmet (stock Ohio State 2007 paints its red centre band there). Colour 1 runs from the seam to the shell-side edge of the stock stripe (`HELMET_STRIPE_EDGED` inset), colour 2 is drawn on that edge only. `single`, `double` and `triple` are still painted about the centreline of each half arch.
- Side logo boxes: Georgia's two G ovals.
- High-resolution bumper (`HELMETRIDDELLBAKED_COL`, 512x512): a shell-colour strip, then front and back lettering
  areas. Their boxes come from Georgia's GEORGIA / DAWGS.
- The facemask is a material, not a texture: `facemask_mat baseColor`, which ND 2013's scene has and the 2007
  helmets do not.

**Jersey** (1024x2048):

- Holes, shading, the sleeve block and stripe zone, and the body.
- Collar ring: Utah 2007's red collar.
- Three sleeve stripe styles, each split into two colour layers:
  - `ohio`: Ohio State 2007's three stripes.
  - `single`: D1AASE 2007's tapered stripe.
  - `outlined`: D1AAWX 2007's wide stripe with pinline.
- Boxes measured on stock jerseys of this template:
  - Chest wordmark: centre (511,1633), from Minnesota 2008, Utah 2007 and Ole Miss 2013.
  - Brand mark: centre (604,1582), from Nike on Ohio State 2007 and UA on Utah 2007.
  - Conference patch: the brand box mirrored.
- Numbers and names are decals with no region in the colour texture.

**Pants** (2048x1024):

- The pinstripe lines, and the band between them row by row (carried up to the waistband).
- A centre line, the belt, and the black hem flare (its shading is inpainted from the surrounding fabric).
- Brand box: centre (745,186), from Nike on Arkansas 2008, UA on Utah 2007 and adidas on FAU 2010.
- Hip logo box: centre (1305,186). The brand mark uses this box when `pants_brand_side` is `right` (the player's right hip). The default stays the left hip.
- `rear-outlined` paints the gap in stripe 1 and only the outer (rear) pair of `pants-lines.png` in stripe 2. `outlined` still paints both edges.

`jersey-sleeve-collar.png` is a ring around each sleeve hole, the same thickness as the neck collar. It is painted only when `home_sleeve_collar`, `away_sleeve_collar`, or `alt_sleeve_collar` is set. Shoulder stripes stay the `shoulder` sleeve style.

## Number styles

Each style is a stock `_NUMS_DECAL` sheet (256x4096 DXT5), split into coverage and outline share so any fill and
outline colours can be applied. Each comes with the matching `_NAME_DECAL` name font and its `_NAME` kerning table.

| Style | Source | Notes |
| --- | --- | --- |
| `block` | `D1AANW_JERSEY_2007_GREEN` | Original stock block. One colour. A 6 px outline is grown when an outline colour is given. Used when the research does not name a digit shape. |
| `block-outline` | `FAUXXX_JERSEY_2010_BLUE` | Original stock block, thin outline. Research asked for an outline and did not name a digit shape. |
| `varsity` | `UTAHXX_JERSEY_2007_BLACK` | Stock rounded varsity block, outlined. |
| `modern` | `COLOST_JERSEY_2013_WHITE` | Stock angular, outlined. |
| `nike-block` | 14Forever `ARKSTX_JERSEY_2008_RED` | Classic full block. A confirmed Nike stock block, or a chamfered block. |
| `ua-block` | 14Forever `OLDDOM_JERSEY_2013_BLUE` | Rounded block. A confirmed UA stock block, or a UA rounded square. |
| `adidas-block` | 14Forever `ILLINO_JERSEY_2007_ORANGE` | Squared catalogue block. A confirmed adidas stock block, or a squared block. |
| `adidas-round` | 14Forever `FAUXXX_JERSEY_2010_WHITE` | Rounded-square digits with a thin outline. |
| `nike-round` | 14Forever `MIAMFL_JERSEY_2007_WHITE` | Bold rounded sans (curved 3, 8, 0). |
| `condensed` | 14Forever `BAYLOR_JERSEY_2009_GREEN` | Narrow block. |
| `wide` | 14Forever `MISSST_JERSEY_2009_WHITE` | Wide heavy block. |
| `squared` | 14Forever `OKLAST_JERSEY_2012_WHITE` | Angular squared block. |
| `serif` | 14Forever `SANDST_JERSEY_2013_WHITE` | Serif roman. |
| `italic` | 14Forever `NEWMEX_JERSEY_2009_WHITE` | Italic block. |
| `soft` | 14Forever `AKRONX_JERSEY_2010_BLUE` | Condensed rounded block. |
| `tall` | 14Forever `BOISES_JERSEY_2011_BLUE` | Tall condensed, open 4. |
| `square-tall` | 14Forever `ARKANS_JERSEY_2008_RED` | Tall squared condensed block. |
| `block-slab` | 14Forever `OHIOXX_JERSEY_2007_GREEN` | Tall block with a slab-footed 1. |

`map-research.mjs` picks the closest 14Forever sheet to that team's photo-audit sentence (`number_font_real` in `research/expansion-138/accuracy-audit.csv`; the D3 audit is the d3-2026 copy) or a research note that names a face. When that sentence does not name a shape, including "Nike stock block (unverified)", the original `block` or `block-outline` is used. `block` and `block-outline` in the research only decide the outline colours. The 14Forever bigfiles are `REF14F_<scene>_big.ast` in the stock folder, copied by `extract-ref-numbers.mjs` from the engine archive. They are not pulled by `extract-stock.mjs`.

Chest wordmarks, helmet lettermarks (`helmet_logo` = `text:ABC`) and bumper lettering use the style's name font.

## Brand marks

| Brand | Art | Placement |
| --- | --- | --- |
| `nike` | `football-sim-project/archive/logos/brands/nike.png` (Wikimedia, see its SOURCES.txt) | Jersey right chest and left hip, in one colour picked to contrast. |
| `adidas` | same folder, the three bars only | Same placement. |
| `ua` | Cut as a coverage mask from the stock `UTAHXX_PANTSX_2007_RED` | Same placement. No UA file exists in `archive/logos/brands`. |
| `nb` | `football-sim-project/archive/logos/brands/nb.png` (drawn NB monogram, see its SOURCES.txt) | Same placement. `pants_brand_side` `right` puts it on the right hip instead of the left. |
| `other` | none | No mark. |

If a mark's file is missing, the generator draws a neutral placeholder shape and prints FLAG.

## CSV columns

Required: `slot` (TEAM.CSAT, 6 characters) and `primary`. Everything else is optional. Colours are `#RRGGBB`.

| Group | Columns |
| --- | --- |
| Team | `team`, `dlc_folder`, `secondary`, `third` |
| Helmet | `helmet` (shell colour), `helmet_logo` (PNG path relative to the CSV, or `text:XYZ`), `helmet_logo_facing` (none, left, right: the art's direction; the other side is mirrored), `helmet_logo_scale`, `helmet_logo_outline`, `helmet_stripe` (none, single, double, triple, outlined, wide, wings, horns, horns-notched: the horn with a notched outer edge, mask from `make-horns-notched-mask.py`), `helmet_stripe_1`, `helmet_stripe_2`, `helmet_stripe_outline` (outline width in px of an outlined / wide stripe; default 5 / 4), `facemask`, `chinstrap` (tint of `chinStraps_mat` and `chinGuard_mat`), `bumper`, `bumper_text_color`, `bumper_front`, `bumper_back`, `helmet_logo_side` (both = default; left / right = the mark on that side of the player only, the other side bare) |
| Jerseys | `home_jersey` (must be dark unless `home_jersey_light` = yes), `away_jersey` (default white), `home_num_fill`, `home_num_outline`, `away_num_fill`, `away_num_outline`, `home_sleeve_1`, `home_sleeve_2`, `away_sleeve_1`, `away_sleeve_2`, `home_collar`, `away_collar`, `home_sleeve_collar`, `away_sleeve_collar`, `alt_sleeve_collar`, `chest` (text or `logo:path`), `sleeve_stripe` (none, ohio, single, outlined, triple, shoulder), `shoulder_numbers` (yes / top = TV numbers on the top of the shoulder pads, sleeve = on the sleeve caps; blank = none), `chest_numbers_y` (height of the front numbers, default -0.03, negative = lower) |
| Pants | `pants_home`, `pants_away`, `pants_stripe` (none, double, single, outlined, triple, rear-outlined), `pants_home_stripe_1`, `pants_home_stripe_2`, `pants_away_stripe_1`, `pants_away_stripe_2`, `belt`, `pants_logo` (`helmet` or a PNG), `pants_brand_side` (left, right) |
| Style | `brand` (nike, ua, adidas, nb, other), `number_style` (see the number-sheet table) |
| Per jersey (2026-12-09) | `home_jersey_light` (yes = the real home jersey is a light school colour such as gold or Columbia blue; it is built in the Home slot as it is and its XML part keeps shade="dark"), `home_sleeve_stripe`, `away_sleeve_stripe`, `alt_sleeve_stripe` (that jersey's own sleeve style, same values as `sleeve_stripe`; `none` hides the stripes on that jersey only; blank = `sleeve_stripe`), `home_chest`, `away_chest`, `alt_chest` (that jersey's own chest text or `logo:path`; `none` = no text; blank = `chest`) |
| Alternate (Alt #1) | `alt_jersey`, `alt_num_fill`, `alt_num_outline`, `alt_sleeve_1`, `alt_sleeve_2`, `alt_collar`, `alt_shade`, `alt_chest_color`; alternate helmet: `alt_helmet_logo` (`none` = bare shell) or `alt_helmet_decal` give it its own mark; 2026-12-09: `alt_helmet` (its own shell colour; with no alt logo/decal it keeps the main helmet's mark), `alt_helmet_stripe`, `alt_helmet_stripe_1`, `alt_helmet_stripe_2`, `alt_facemask`, `alt_helmet_logo_side`; blank = the main helmet's |
| Second alternate (Alt #2, 2026-12-09 follow-up) | `alt2_jersey` (needs `alt_jersey`), `alt2_num_fill`, `alt2_num_outline`, `alt2_sleeve_1`, `alt2_sleeve_2`, `alt2_collar`, `alt2_shade`, `alt2_chest`, `alt2_chest_color`, `alt2_sleeve_stripe`, `alt2_sleeve_collar`, `alt2_jersey_name`, ... (every `alt_` jersey column with `alt2_`); `alt2_helmet_from` (main = default, the main helmet; alt = the alternate helmet, which Alt #1 wears). Any `alt2_` value without `alt2_jersey` stops the build |
| Alternate pants (2026-12-09 follow-up) | `alt_pants` / `alt2_pants`: which pants that alternate wears: `home` (default, as before), `away`, `extra` (the `extra_pants` pair, which then is worn by that official instead of nobody) or `own` (a new pair for that alternate only: `alt_pants_color` required, `alt_pants_stripe_1`, `alt_pants_stripe_2`, `alt_pants_name`; the same with `alt2_`; stripe style and belt as the other pants) |
| Throwback home jersey (2026-12-09, update 2) | `throwback_home_jersey`: the jersey the throwback "<era> Home" officials wear: `home` (default, as before), `alt` (the Alt #1 jersey) or `alt2` (the Alt #2 jersey; the named jersey must exist, else the build stops). Pants and gloves stay the Home official's; "<era> Away" always wears the Away set. For a team whose home is black by the owner's rule, so its throwback home is the school colour |

**One-side marks and helmet numbers.** `helmet_logo_side` left / right leaves the other side of the shell bare. The
helmet texture is one per team, so a player's own number cannot be painted on the bare side; nothing is painted there.
Which texture box is the player's right side (`TPL.helmet.logos[0]` is taken as the right) has not been checked in game.

**Proof of the 2026-12-09 columns.** A spec that does not use them builds byte for byte as before: the builder before
and after the change gave identical files (SHA-1 of every file, manifest without its timestamp) on the full Division
II 160 spec (3,358 files, throwbacks included), the full NAIA spec (1,877 files), 14 Division III (d3x) teams
including the two with an old-style alternate helmet (272 files) and the full D3 Football 192 spec (d3x192, 191 teams,
3,547 files). One thing kept as it was for that reason: an
alternate helmet given by `alt_helmet_logo` / `alt_helmet_decal` alone copies the main helmet before the main stripe's
second colour is filled in (a new-style one, `alt_helmet`, gets it).

**Alt #2 and alternate pants (2026-12-09 follow-up).** What they add, only for a team that uses them:
- XML: `<officialType name="Alt #2"/>` after Alt #1 (the extra officials are listed Alt #1, Alt #2, ..., then the
  throwback eras in their own order); a jersey part `<SLOT>_JERSEY_<year>_<colour>` worn by Alt #2; gloves, socks,
  shoes and the accessory rows list Alt #2 as they list Alt #1. The alternate helmet stays Alt #1's (and Alt #2's with
  `alt2_helmet_from` = alt); Home and Away always wear the main helmet.
- Pants: `away` / `extra` add the official to that part; `own` adds a pants part worn by that official only.
- `manifest.json`: `altPants` (official -> home / away / extra / own) and `alt2Helmet` appear in a team's entry only
  when used.
- Previews `jersey-alt2.png`, `numbers-alt2.png`, `pants-alt.png` / `pants-alt2.png` (own pairs); the contact sheet
  gets a second row of cells for such a team only.
- `test.mjs` checks: no official wears two parts of one type; Alt #N numbered 1, 2, ... with no gap and listed right
  after Home and Away; each alternate's pants match `altPants`; Alt #2's helmet matches `alt2Helmet`.
- No cap was found on the number of officials: `officialType` names are free strings, the stock and FCS-mod lists use
  "Alt #1" and "Alt #2" (ARKANS, PURDUE, STANFO, SCAROL among others) and the largest archive list seen has 28 official
  types (D1AAMW). The practical limits are the qkl_fe2ig 4 GiB room for appended lists (a list is a few KB) and the
  in-game picker, which has not been checked with a generated Alt #2 yet.
- Proof: a spec that uses neither builds byte for byte as before: old builder (`d3-uniforms.mjs.before-alt2`) and new
  builder on the full D2 160 candidate spec (160 teams, 3,378 files), the full NAIA candidate (103 teams, 1,888 files)
  and the full D3 192 candidate (191 teams, 3,563 files): 0 different, 0 only-old, 0 only-new (SHA-1 of every file,
  manifest without its timestamp); build logs identical apart from timings. Record:
  `${SCRATCH}\uniform-fixes\_proof\PROOF.txt`.

**Throwback home jersey (2026-12-09, update 2).** `throwback_home_jersey` = alt / alt2 moves the throwback "<era> Home"
officials from the Home jersey part to that alternate's jersey part.
- Nothing else changes: helmets, textures, pants and gloves are as before. The black-home teams keep black gloves, as
  the owner's default.
- `manifest.json` gets `throwbackHomeJersey` in a team's entry only where the column takes effect, i.e. the team has
  throwback eras.
- `test.mjs` checks every era official: "<era> Home" wears the Home jersey, or the one named by
  `throwbackHomeJersey`, with the Home pants and gloves; "<era> Away" wears the Away jersey, pants and gloves.
- Used by the D2 160 black-home teams (Black Hills State, Central Washington, Indianapolis, Winston-Salem State,
  Truman; Franklin Pierce has no era yet) and set on the seven D3 192 black-home teams, which have no throwback table
  yet.
- Proof: old builder (`d3-uniforms.mjs.before-ss`) and new builder on the final update-2 candidate specs.
  * NAIA full: 1,897 / 1,897 files identical.
  * D3 192 full: 3,570 / 3,570 files identical.
  * D2 160 full: 3,390 of 3,396 files identical. The other 6 are the uniform lists of the five teams above, where only
    the era Home officials move from the Home jersey part to the Alt #1 jersey part, and `manifest.json` (the same
    move plus `throwbackHomeJersey`).
  * Every texture is identical. Build logs are identical apart from timings.
  * New `test.mjs` on the full new outputs: D2 66,073 / D3 64,382 / NAIA 34,180 checks, 0 failures.
  * Record: `${SCRATCH}\uniform-fixes\_proof\PROOF.txt`.

Defaults pick the first team colour that contrasts with the ground, else white or black. `samples/d3-uniforms-sample.csv`
holds six made-up sets that cover every brand and number style.

## Naming and XML

Part names keep the donor's length because scenes embed texture paths: `<SLOT>_HELMET_2030_` + 4 characters,
`<SLOT>_JERSEY_2030_` / `<SLOT>_PANTSX_2030_` + 5. The year is 2030 because no stock part uses it (stock is 1930-2013)
and the FCS project's generator already uses 2026 in the FCS mod's DLC folders; `check-names.mjs` verifies no clash. The XML follows the FCS generator's `xml()`: Home and Away
officials, the dark jersey Home and the white one Away, and generic socks and shoes from the archive. Identical home
and away pants become one part.

## Needs an in-game check

- Jersey `uvSet`/`decalUV`: where the number and name decals land.
- The gloss values on ND's 2013 shell: ND's own sparkle map is kept, at Georgia's low strength.
- Whether `D3_DLC_*` folders are scanned. Only `FCS_DLC_*` is proven; this is Phase 0 item 4.
- How the helmet stripe reads where the two halves meet at the front, and how big the side logos are (1.45x
  Georgia's ovals).
- Brand mark size on the jersey (about 46x28 px on a 1024x2048 texture, Nike-sized).
