---
status: IMPLEMENTED
last_updated: 2026-11-25
scope: `@codenhub/styles` styling model: shared composition.
---

# Shared composition

Twenty-one components paint a box the same way, so the five expressions that mix intent x presentation x aesthetic live in exactly one place: `@utility box`. Components that share more share more: the six text controls share `@utility text-control`, and the four containers -- card, panel, alert, and the tooltip's bubble -- share `@utility surface`. Those are shared code, named for what they are. Nothing else needs a name: a key cap, a code chip and a table take `box` and say the rest themselves.

In `src/` a utility is a rule directly in `@layer utilities` whose selector is one class, and a rule takes the body of one with `@compose box;`, which the build copies in at that point, in the order written. `tw/` writes each utility as `@utility box` with the copied body, which is how a consumer's Tailwind sees it and how the examples in this document write it, and a consumer takes the same body with `@apply box`.

There is no taxonomy of roles above them. A role would have to be complete -- every component needs one, membership needs generating, and an aesthetic would reach components through roles instead of through tokens -- and blanket membership paints components that are not boxes: `.tooltip` is a positioning wrapper whose bubble is a pseudo-element, and `.quote` is a left bar. Per-component differences are stated by the component, as [bounds](#the-bounds-that-survive-and-the-test-for-keeping-one) or as registry entries.

## The bounds that survive, and the test for keeping one

`.badge.edged` under `.neobrutalism` draws the aesthetic's 2px edge. It looks worse than a capped 1px edge would. It is also two documented features combined exactly as documented, and the package does not degrade its own code to save a consumer from a combination they chose. Document it; do not clamp it.

`text-control` caps its fill, because that is a different situation:

```html
<div class="solid"><input class="ipt" /></div>
```

Nobody combined anything here. Presentation cascades **by design** -- that is how a container sets the look of a subtree -- so `.solid` reaches the input, and an input filled 100% with the text color has text the same color as its background. Our own cascade produced it, so our own `min()` answers it.

That is the test. **A bound is justified when our own composition produces the broken result, and unjustified when a consumer's own combination does.** The first is a bug we shipped; the second is a decision they made.

Seven bounds pass it, and they are the same argument in different materials. Every one is recorded in `registry.json` under the component's `bounds`, with the composition of ours that earns it and what lifts it:

| Component            | Bound                                      | What our own composition does to it                                                                                                                                                                                                                                               |
| -------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text-control`       | Cascaded fill capped at 6%                 | A container's `.solid` cascades onto a field nobody classed and fills it with its own text color. The element's own fill class names its own cap through `--_own-fill`: `.soft` 12%, `.solid` 20%.                                                                                |
| Toggles              | Resting fill capped at 40%                 | The 6% cap keeps _typed text_ legible and a toggle has none; 40% is where `.ghost`/`.soft`/`.solid` separate as three plates, measured. Escaped by the default and the element's own `.soft` (both `12%`); lifted whole by `:checked`, the state that declares the checked plate. |
| Text controls        | Edge floored at 100%                       | A container's `.edgeless` leaves a field with no mark of where typing goes. Lifted by the element's own `.edgeless`, through `--_own-edge`.                                                                                                                                       |
| `.checkbox` `.radio` | Edge floored at 100%, absolutely           | The same, with nothing left when the line goes. Lifted by nothing.                                                                                                                                                                                                                |
| `.tooltip`           | Edge floored at 100%                       | A container's `.solid` or `.edgeless` takes the boundary off a bubble nobody classed. In light its plate is near-white, so the line is the only thing separating the message from what is behind it. Lifted by the element's own `.edgeless`, through `--_own-edge`.              |
| Toggles              | Inset ring spread capped at the line width | Under `.pixel` the aesthetic's four-pixel ring on a sixteen-pixel box leaves an eight-pixel hole, so an unchecked toggle reads as a checked one. Capped at `--ui-border-width`.                                                                                                   |
| `.radio`             | Checked line width capped at 3px           | A checked radio doubles its line, and a thick aesthetic doubled closes the circle over its own dot; 3px leaves 10px of interior for an 8px mark.                                                                                                                                  |

The number is expected to move. This is a test, not a quota: a bound that passes it is published, and a bound that stops passing it is deleted. The tooltip bubble is the worked example of a bound that had to be narrowed. Pinning its fill at solid failed the test, because it took an axis away from a consumer. What it carries instead is an edge floor with the escape `text-control` uses, and an opaque ground: the bubble rests filled, so an intent still floods it, but `--intent-subtle` is underneath, and an opaque ground keeps a bubble opaque at every fill rather than at the one fill it was allowed. Under `.glass` the pane replaces that ground, so a `.soft` or `.ghost` bubble there is translucent, as the aesthetic means it to be; see [Tooltips](../usage/tooltips.md#how-the-bubble-looks). The label follows the fill like any other label. A bound is a confession that composition failed somewhere, and this one turned out to be a component resting on nothing.

## Which files import the theme

An entry imports `theme.css` first, and an entry is the only file that does: `box.css`, `surface.css`, and every `*.rules.css` file import no theme ([One route to each utility](#one-route-to-each-utility)). `theme.css` imports Tailwind's theme values from `base/theme.css`, then the package's tokens and class families.

The rule is the one `/tw` needs. In `tw/`, `scripts/build-tw.mjs` points `base/` back at `tailwindcss`, and a focused export references the files that define the utilities it composes, such as `../box.css`. Tailwind marks every `@theme` value a referenced file reaches as reference-only and leaves it out of the output, and a later write of the same value replaces an earlier one, flag included. So a shared file that imports the theme silently strips the tokens from every export that references it.

The compiled build has no such failure: it inlines each file once, fails on a second import of it, and keeps Tailwind's theme values where the output reads them. Those values, `base/theme.css`, are the one file it allows twice, since `index.css` reaches them both through `base/index.css` and through `theme.css`.

- `index.css` imports `base/index.css`, Tailwind's theme, Preflight, and the place its utilities go, then the theme. `components/index.css` and `native.css` import the theme first, then `base/utilities.css` into `layer(utilities)`, as `tailwindcss/index.css` does it. Without the layer Tailwind's CLI emitted the components unlayered on those two entries, where they beat every consumer rule.
- `theme.compiled.css`, which `dist/theme.css` is built from, imports the theme and then `base/utilities.css`: the class families are utilities, written where that file is imported, and `theme.css` cannot carry it, since every entry imports it first.

`exports.test.ts` holds it: every compiled entry, and every `/tw` entry that carries the theme must declare every `--color-*` they read.

## One route to each utility

Tailwind registers a `@utility` once for every route by which the file defining it reaches a build, imported or referenced, and each registration appends its body: where Tailwind compiles `dist/`, `@apply box` expands to as many copies as there are files that `@reference` `box.css`, and with nine such files 63% of the declarations in `dist/index.css` repeat one already in the same rule. A repeat changes nothing a browser computes, so nothing else fails. The compiled build fails on a second route instead, but a `/tw` consumer's Tailwind still stacks one.

So a stylesheet that defines rules is split in two. `X.rules.css` holds the rules and brings nothing they need. `X.css` is the focused entry, the one a granular `/*/tw` export names: it brings the theme, then imports its rules file. Its `tw/` copy also references the files that define the utilities it composes, `box.css` or `surface.rules.css`, which `scripts/build-tw.mjs` works out from the `@compose` lines its imports reach, so a consumer of that export alone can name `box` or `@apply` it. An aggregate imports the rules files and brings what they need once. `components/rules.css` imports `box.css` and `surface.rules.css` once each and then every component's rules, and `components/index.css`, `index.css`, and `native.css` import it; `utilities/rules.css` does the same for the layout and content utilities. Typography, the reset, and `surface` follow the same split. `index.css` and `native.css` do not import `typography.css`, because `components/rules.css` brings its rules and a second route stacks them.

`exports.test.ts` ("aggregate exports state each declaration once") holds every aggregate export and `dist/native.css` to it. One repeat is recorded there rather than removed: Preflight's link rule comes out of Tailwind's minifier with a prefixed declaration twice, which `base/preflight.css` keeps so the two paths match.

The route an aggregate used before, importing the focused entries, is what this replaced: each brought its own reference to `box.css`, and importing five stacked five copies.

A consumer who imports two focused exports builds that route again, since each references what it composes so it works alone, and nothing in `tw/` can tell that another one was imported. So the cost is documented rather than removed: `docs/integrating/tailwind.md` and the entrypoint table in `docs/setup.md` send two families or more to `/components/tw`. Measured with Tailwind 4.3.2 on 2026-11-21, a small page compiled through `/button/tw`, `/form/tw`, `/surface/tw`, and `/feedback/tw` came to 85,192 bytes minified, and through `/components/tw` to 82,915.

## What `tw/` ships

`tw/` is `src/` written in Tailwind's terms by `scripts/build-tw.mjs`: each utility becomes `@utility name`, with the body the compiled build writes, `@compose` already copied in; `base/` points back at `tailwindcss`; `tokens.css` becomes `@theme static`; and `tw/theme.css` adds the nine `--tw-*` registrations a body sets by hand, which Tailwind registers only for its own utilities, and `adapter.css`, the breakpoint and the `dark` variant. Left out is what only the compiled build reads: `palette.css`, which reaches consumers as `dist/palette.css`, and `theme.compiled.css`. `tests/integration/adapter.test.ts` compiles each compiled entry again from its `/tw` counterpart, naming every utility it ships, and holds the two to the same rules in the same order. `files` publishes the whole directory, so a stylesheet no `/tw` export reaches would ship as bytes nobody can load; `exports.test.ts` checks that every stylesheet under `tw/` is reachable from a `/tw` export.

The export that names a file in `tw/` is the compiled path with `/tw` added: `./tw` for the complete stylesheet, `./native/tw` for `./native`, `./aesthetics/glass/tw` for `./aesthetics/glass`. A consumer who moves to Tailwind adds `/tw` to the import they have, and needs no table to find the path. The entries with no compiled counterpart follow the same shape, as `./button/tw`, so there is one rule; `./palette` has no `/tw`, since it holds generated values with nothing for Tailwind to compile. `exports.test.ts` holds both halves: every compiled export but `./palette` has its `/tw`, and only a `/tw` export resolves into `tw/`.

Rejected: the prefix first, `./tw/native`, which needs the reader to know where in the path the prefix goes. Rejected too: an alias for the prefixed paths, which have no consumer outside this workspace to keep working, so an alias would be a second set of names to document and remove. Cost accepted: `./button/tw` reads as the source of a `./button` that does not exist, and `tw` cannot name an aesthetic, since `./aesthetics/tw` is the source of all of them; `chs build` leaves that path out of the names `--aesthetic` takes.

## No Tailwind peer

The package declares no `tailwindcss` peer; the supported range, `>=4.3.2 <5`, is stated in `docs/integrating/tailwind.md`, where `.github/workflows/tailwind.yml` reads the floor it tests. Until 0.11.0 the range was an optional peer, and npm still resolves an optional peer that is installed: a project on Tailwind 3, or on 4.x below 4.3.2, failed `npm install` with `ERESOLVE` on `peerOptional tailwindcss@">=4.3.2 <5"`, even when it only linked the compiled CSS, which needs no Tailwind at all. pnpm only warned. `tests/integration/exports.test.ts` ("declares no peer but an optional Vite") holds it. The Vite plugin's optional `vite` peer pays the same cost for a project on Vite 4, for the reasons [Vite plugin](./vite.md#one-entry-one-option) records. The cost is that nothing checks the version of a `/tw` consumer's Tailwind, so one below the floor compiles without a word. Rejected: keeping the peer for the check it gives `/tw` consumers, which is paid for by every consumer of the compiled CSS on another Tailwind, the larger group.

The floor itself was set in 0.6.0 for `@source not` and `@source inline()`, which arrived in Tailwind 4.1, and because 4.3.2 was the version tested; `tw/` uses neither any more. Compiled on 2026-11-21 with every class in `dist/purge/classes.json`, minified, every `/tw` export came out byte for byte the same under Tailwind 4.2.4, 4.3.1, and 4.3.2; under 4.1.18 the only difference was a `-webkit-print-color-adjust` prefix that Tailwind's own optimizer adds in 4.2.4 and does not in 4.1.18, which no supported browser needs; under 4.0.17 the output differed throughout, from the layers the package's rules land in to Tailwind utilities no page named. The documented floor stays 4.3.2 because that is the version CI tests; lowering it is a decision for the next change that moves the Tailwind workflow's floor job with it.

The theme builds its tokens from Tailwind's palette, so a `/tw` consumer keeps the ramps it reads: `neutral`, `emerald`, `amber`, `rose`, `indigo`, and `white`. Clearing one of those leaves its intent with no colour and no error; clearing the rest of the palette is supported, and `tests/browser/tw-consumer.spec.ts` builds a consumer that does. `docs/usage/theming.md` lists the ramps to keep.
