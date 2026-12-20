# Designing A New Logo

Treat the logo as its own design task, derived from the strategy and the competitor map.

## Concepts

For a new mark, write at least twenty concepts in words before drawing. Swap each competitor's name into each concept to identify shared category claims, and record the specific construction that could distinguish the mark. Shared benefits do not require an exclusive concept: discard a concept when neither its idea nor its proposed execution offers a meaningful distinction.

## Routes

Develop three routes from the surviving concepts that differ in idea, built from precise geometry rather than freehand drawing, in black first, and compare their rendered silhouettes, lettering, and negative space with competitors. When fewer than three survive the checks, present those and say why. Check each at 16 and 32px, in one color, and reversed, and draw a simplified small version when details merge or vanish. At most one route may be built on the name's initial letter, and it must change the letter to carry an idea; an initial alone teaches nothing about a new name, and a rounded corner, a cut terminal, or a changed weight does not change it enough. When the mark is a lettermark or monogram, every route uses the letters, so each must change them to carry a different idea. A literal category image, such as a coffee bean for a roaster or a wheat stalk for a bakery, needs a distinctive construction; reject a generic picture that any competitor could use unchanged.

## Lettering

When a route includes lettering, review every letter pair at the intended sizes and record each pair's adjustment, including zero, the overall tracking, the sizes reviewed, and why unchanged spacing was kept.

## Outlining Lettering

The outline-wordmark script sets a wordmark in a font file and writes it as outlined paths, with no `<text>`:

```sh
node scripts/outline-wordmark.mjs Font.ttf "AVIVA" --out wordmark.svg --tracking=-10 --pair AV=-20
```

- Give the font file and `--out` as paths in the working project; relative paths resolve from the directory the command runs in.
- It applies the font's kerning, the tracking, and each pair adjustment in thousandths of an em, writes the outlined paths with a `viewBox` fitted to the letters, and prints each pair's kerning and adjustment for the spacing record.
- Use a positive `--size`.
- Write negative spacing values with an equals sign, as in `--tracking=-10`.
- Add `--variation wght=600` only for a variable font with a `wght` axis.
- Pair adjustments apply to every matching pair of shaped clusters.
- Default ligatures stay joined; use `--features=-liga` when separate letters and their pair adjustments are needed.
