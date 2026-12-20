---
status: APPROVED
last_updated: 2026-12-20
scope: "The markup shape a non-Astro host must replicate to consume @codenhub/style-system/site.css and its exported behavior directly."
---

# Vanilla host markup

The package demos are not Astro apps, so they cannot render `site-header.astro`, `site-footer.astro`, or `theme-toggle.astro`. They produce markup with the same `shell-*` classes those components render, and wire behavior with `@codenhub/site/nav`, `@codenhub/site/theme`, and `@codenhub/site/package-links` (`docs/internal/architecture.md`):

- `packages/icons/demo` writes the header and footer in `index.html` and fills the nav from `main.ts`.
- `packages/styles/demo`, `packages/theme/demo`, and `packages/toaster/demo` build them in `chrome.ts`, around the playground page they reuse, and move the playground's own controls, such as its theme button, into the header instead of reimplementing them.

This doc is what those hosts, and any future non-Astro host, are checked against. A host with no special need matches it. A host with a genuine one, such as `packages/styles/demo`'s `.demo-routes` row under the header or its aesthetic and density selects in `.shell-actions`, may deviate, with the reason in a comment in that host's code. No automated check enforces this; code review does.

## Header

```html
<header class="shell-header">
  <div class="shell-header-content">
    <a class="shell-brand" href="https://codenhub.dev/packages/" aria-label="@codenhub/{name} home">
      <img class="shell-brand-logo shell-brand-logo-on-light" src="/assets/logo/logo-dark.svg" alt="" aria-hidden="true" width="984" height="255" />
      <img class="shell-brand-logo shell-brand-logo-on-dark" src="/assets/logo/logo-light.svg" alt="" aria-hidden="true" width="984" height="255" />
    </a>

    <nav class="shell-nav" aria-label="Sites">
      <!-- One per link from `resolveNavLinks()`; omit the whole <nav> if it resolves to none. -->
      <a class="shell-nav-link" href="{link.href}" target="_blank" rel="noopener noreferrer">
        {link.label}
        <i aria-hidden="true" class="ic-lucide-arrow-up-right shell-nav-link-arrow"></i>
      </a>
    </nav>

    <div class="shell-actions">
      <!-- A host's own controls, if any, before the standard marks. -->
      <a class="shell-action" href="https://github.com/codenhub/codenhub/tree/main/packages/{name}" target="_blank" rel="noopener noreferrer" aria-label="@codenhub/{name} on GitHub">
        <svg aria-hidden="true" class="shell-action-brand" viewBox="0 0 16 16"><!-- GitHub mark path --></svg>
      </a>
      <a class="shell-action" href="{packageNpmUrl('@codenhub/{name}')}" target="_blank" rel="noopener noreferrer" aria-label="@codenhub/{name} on npm">
        <svg aria-hidden="true" class="shell-action-brand" viewBox="0 0 24 24"><!-- npm mark path --></svg>
      </a>

      <button type="button" role="switch" aria-checked="false" aria-label="Switch theme" class="shell-theme-switch" data-theme-toggle>
        <span class="shell-theme-switch-track">
          <span class="shell-theme-switch-knob">
            <i aria-hidden="true" class="ic-lucide-moon shell-theme-icon shell-theme-icon-moon"></i>
            <i aria-hidden="true" class="ic-lucide-sun shell-theme-icon shell-theme-icon-sun"></i>
          </span>
        </span>
      </button>
    </div>
  </div>
</header>
```

Every vanilla host draws the marks as inline `<svg>` with `shell-action-brand`, copied from an existing host; `site-header.astro` uses `ic-simple-icons-*` icon classes instead. A host may find its theme switch by `id` instead of `data-theme-toggle`; the theme functions take the element they are given.

## Footer

```html
<footer class="shell-footer">
  <div class="shell-footer-content">
    <p>&copy; <span data-footer-year>{currentYear}</span> Coden</p>
    <p>Built by <a href="https://coden.agency/" target="_blank" rel="noopener noreferrer">coden</a>.</p>
  </div>
</footer>
```

A host's footer-year glue targets `data-footer-year`, not an `id`.

## Behavior

`@codenhub/site/theme` (`resolveInitialTheme`, `nextTheme`, `themeToggleAria`, `THEME_STORAGE_KEY`) and `@codenhub/site/nav` (`resolveNavLinks`) are pure functions: no DOM or storage access, no required element shape. A host writes its own few lines of glue: read `localStorage`, call the function, apply the result to its own elements. `base-layout.astro`'s `<script>` is the canonical shape; every host, Astro included, writes the same kind of glue rather than calling a shared version.

## Package-demo links

A package demo passes `resolveNavLinks()` only `wwwUrl` (`https://codenhub.dev`) and `docsUrl` (`packageDocsUrl("https://docs.codenhub.dev", "{name}")`, the package's own docs). Leaving `demoUrl` out drops the self-referential "Demo" link, since a package demo is already inside the demo surface. The brand links to `https://codenhub.dev/packages/` rather than `/`, which would reload the same package page, and the GitHub and npm marks point at the package, not at the monorepo root and the npm organization a top-level surface uses.
