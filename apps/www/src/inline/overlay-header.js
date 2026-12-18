// Makes the header see-through at the top of the page; see `overlayHeader` in
// `../layouts/base-layout.astro`, which inlines it and allows it by its hash.
(() => {
  const header = document.querySelector(".shell-header");
  if (header === null) {
    return;
  }

  header.setAttribute("data-overlay", "");
  const syncTop = () => header.toggleAttribute("data-at-top", scrollY <= 8);
  syncTop();
  addEventListener("scroll", syncTop, { passive: true });

  const syncHeight = () =>
    document.documentElement.style.setProperty("--www-header-height", `${header.offsetHeight}px`);
  syncHeight();
  new ResizeObserver(syncHeight).observe(header);
})();
