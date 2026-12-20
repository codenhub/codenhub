# Email And Print

The other references assume a current browser. These media render less, and their limits override the browser guidance.

## HTML Email

Many mail clients drop web fonts, modern color functions, flexbox, grid, and most CSS outside inline styles. Lay out with tables, inline the styles, use hex colors and a system font stack, and keep the width near 600px. The message must still read with images blocked and in the client's dark mode. Test in the clients the audience uses.

## Print

Work in physical units, add bleed, commonly 3mm, to anything printed to the edge, and keep images near 300 pixels per inch at their printed size. The CMYK gamut is smaller than a screen's: saturated RGB blues, greens, and oranges print dull, so convert and proof color before committing to them.
