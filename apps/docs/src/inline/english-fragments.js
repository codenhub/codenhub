// An English section link, such as one the locale redirect kept, moves to the
// translated section (`../lib/translated-fragments.ts`). Inlined right after the
// body by `../layouts/docs-layout.astro`, so it runs before the page settles, and
// allowed by its hash; it reads the page's sections from its own tag, so its
// text is the same on every page.
(() => {
  const englishFragments = JSON.parse(document.currentScript?.dataset.fragments ?? "{}");
  const englishId = (() => {
    try {
      return decodeURIComponent(location.hash.slice(1));
    } catch {
      return "";
    }
  })();
  if (Object.hasOwn(englishFragments, englishId) && document.getElementById(englishId) === null) {
    location.replace("#" + encodeURIComponent(englishFragments[englishId]));
  }
})();
