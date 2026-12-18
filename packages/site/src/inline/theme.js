// Sets `data-theme` before the first paint, from the saved choice or the
// system's. Inlined by `../layouts/base-layout.astro` and allowed by its hash,
// so it reads the storage key from its own tag rather than importing it, and it
// mirrors `resolveInitialTheme` in `../theme.ts`, whose tests keep this honest.
(() => {
  const storageKey = document.currentScript?.dataset.storageKey ?? "";
  const systemTheme = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

  try {
    const stored = localStorage.getItem(storageKey);
    document.documentElement.dataset.theme = stored === "light" || stored === "dark" ? stored : systemTheme();
  } catch {
    document.documentElement.dataset.theme = systemTheme();
  }
})();
