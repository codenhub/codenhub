# Outlining A Wordmark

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
