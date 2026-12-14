# Optimizer

## Traps

- **Blocking every Playwright request also blocks local module imports on WebKit.** With Playwright 1.63.0 and WebKit 26.6 on Windows, `page.route("**/*", route => route.abort())` made `import(blobUrl)` fail with `TypeError: Importing a module script failed`. An offline context failed too. Chromium and Firefox loaded the same modules. Allowing the `blob:` requests through in `src/browser.ts` let all four workloads in `pnpm hub optimize validation --browser` run on all three engines on 2026-12-14.
- **Firefox can reject `page.close()` after a finished observation.** With Playwright 1.63.0 on Windows, Firefox threw `Protocol error (Browser.removeBrowserContext): can't access property "_maybeDontRestoreTabs"` partway through `pnpm hub optimize error --browser` on 2026-12-14. The rejection aborted the whole run, and the command reported only its generic failure. `src/browser.ts` ignores the failed close, and `src/browser.test.ts` covers it.
