// Sends a visitor arriving at an English page to their language; see
// `../components/locale-redirect.astro`, which inlines it and allows it by its
// hash. It reads the page's targets from its own tag, so its text, and so its
// hash, is the same on every page, and it mirrors `pickArrivalLocale` in
// `../locales.ts`.
(() => {
  const { cookieName, domain, locales, targets } = JSON.parse(document.currentScript?.dataset.config ?? "{}");

  try {
    if (document.referrer !== "") {
      const from = new URL(document.referrer).hostname;
      if (from === location.hostname || from === domain || from.endsWith("." + domain)) {
        return;
      }
    }
  } catch {
    // An unreadable referrer counts as arriving from elsewhere.
  }

  let chosen = null;
  for (const part of document.cookie.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === cookieName) {
      try {
        chosen = decodeURIComponent(value.join("="));
      } catch {
        // A malformed value counts as no choice.
      }
    }
  }

  let target = locales.includes(chosen) ? chosen : undefined;
  if (target === undefined && navigator.cookieEnabled) {
    const preferences = navigator.languages.length > 0 ? navigator.languages : [navigator.language];
    for (const preference of preferences) {
      const language = (preference ?? "").split("-")[0].toLowerCase();
      target = locales.find((locale) => locale.split("-")[0].toLowerCase() === language);
      if (target !== undefined) {
        break;
      }
    }
  }

  if (target !== undefined && Object.hasOwn(targets, target)) {
    location.replace(targets[target] + location.search + location.hash);
  }
})();
