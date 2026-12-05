---
status: IMPLEMENTED
last_updated: 2026-12-05
scope: `@codenhub/styles` styling model, token contracts, and composition rules.
---

# Model

What decides how an element looks.

This document is the source of truth for the token contracts; public documents under `docs/` describe the same model for consumers. It states the rules and the reason for each, because the reason is what settles the next question. Superseded designs are not kept here; git history holds them.

## Parts

- [Axes and presentation](./model-presentation.md): The three axes and what separates an axis from a modifier, then presentation: fill, edge, the plate's ink, derived hover, states, and unsupported values.
- [Elevation, size, and modifiers](./model-elevation-size-modifiers.md): The elevation and size modifiers, and the per-component modifier classes such as `.tight` and `.pill`, as utilities.
- [Shared composition](./model-composition.md): The shared composition every component reads, the bounds it keeps, which files import the theme, one route to each utility, what `tw/` ships, and why Tailwind is not a peer.
- [Intent](./model-intent.md): What intent may produce, what it may not do, and the root floor.
- [Aesthetic](./model-aesthetic.md): The material contract, the material tokens, the rules every aesthetic follows, and two measurements behind the tokens.
- [Precedence, cascade layers, and defaults](./model-cascade.md): Which input wins, the cascade layers and their overrides, and the resting defaults, including components that do not take the whole of `box`.
- [The registry](./model-registry.md): What `registry.json` records, what validation enforces, collision-free names, the composition API, and public component variables.
- [Variant specs](./model-variants.md): The spec of the default look and of each aesthetic: glass and liquid glass, neobrutalism, pixel, chunky tile, cyber, and sketch.
- [Solo classes and adding an aesthetic](./model-adding-an-aesthetic.md): Solo classes, then the tiers of adding an aesthetic, the pseudo-element budget, and a worked example.
- [Increased contrast, print, and direction](./model-contrast-print-direction.md): What changes under `prefers-contrast: more`, in print, and under right-to-left text.

## References

- [Roadmap](./roadmap.md)
- [Tests](./tests.md)
- [Generated palette](./generated-palette.md)
- [Browser support](./browser-support.md)
- [Accessibility](../accessibility.md)
