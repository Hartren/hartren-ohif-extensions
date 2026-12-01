# PDF fonts

`notoSans.ts` holds Noto Sans Regular and Bold (v2.015, The Noto Project Authors) as base64, for PDF
export of text the standard PDF fonts cannot show (Cyrillic, Greek, extended Latin). See
`../pdfUnicodeFont.ts` and `../exportPdf.ts`. Each PDF embeds only the glyphs it uses.

License: SIL Open Font License 1.1, in `OFL-NotoSans.txt` (no Reserved Font Name). The font is a
subset of the original; the copyright and license notices are kept in its `name` table. The license
file ships in the published package (`files` in package.json), since the bundle includes the font.

Coverage: `UNICODE_FONT_RANGES` in `../exportPdf.ts` lists the code points the subset has glyphs
for (the tests check it against both fonts). Text whose only non-WinAnsi characters fall outside it
(CJK, Arabic, Hebrew) does not embed the font: it would print '?' either way.

Source: https://github.com/google/fonts/tree/2984c575fdce412ee02b2baaba67672b9a9434d8/ofl/notosans
(`NotoSans[wdth,wght].ttf`, v2.015, SHA-256 `bfb7bb691513f12e734dc346c03a03f784912432d7e3fa8e56efcf906fe86b3d`).

Regenerate (Python, fontTools 4.x):

```python
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset
import base64

unicodes = (list(range(0x20, 0x7F)) + list(range(0xA0, 0x180)) + list(range(0x370, 0x400))
            + list(range(0x400, 0x500)) + list(range(0x2010, 0x2040))
            + [0x20AC, 0x2122, 0x2116, 0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2264, 0x2265,
               0x2260, 0x2248, 0x221E, 0x2206, 0x2126, 0x2103, 0x2022])
for weight, name in [(400, "Regular"), (700, "Bold")]:
    font = instancer.instantiateVariableFont(TTFont("NotoSans[wdth,wght].ttf"), {"wght": weight, "wdth": 100})
    if name == "Bold":
        # The instancer keeps the default (Regular) names: name the Bold instance Bold.
        for name_id, value in [(2, "Bold"), (3, "2.015;GOOG;NotoSans-Bold"), (4, "Noto Sans Bold"), (6, "NotoSans-Bold")]:
            font["name"].setName(value, name_id, 3, 1, 0x409)
        font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~0x40) | 0x20  # BOLD, not REGULAR
        font["head"].macStyle |= 0x01
    options = subset.Options()
    options.hinting = False
    options.layout_features = []
    options.drop_tables += ["GSUB", "GPOS", "GDEF", "STAT", "DSIG", "HVAR", "MVAR", "gasp", "kern"]
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    options.notdef_outline = True
    options.glyph_names = False
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)
    font.save(f"NotoSans-{name}-subset.ttf")
    print(name, base64.b64encode(open(f"NotoSans-{name}-subset.ttf", "rb").read()).decode()[:20], "...")
```
