const documentRoot = document.documentElement;

/* `env-stylesheet.js` runs first (a classic script, always) and sets this
   before this module runs (modules are always deferred). Absent -- the demo
   build drops that script entirely -- it defaults to "vanilla", the one build
   a demo ever runs. */
const environment = documentRoot.dataset.env === "build" ? "build" : "vanilla";
const nextEnvironment = environment === "build" ? "vanilla" : "build";

const setTheme = (isDark) => {
  documentRoot.classList.toggle("dark", isDark);
  documentRoot.classList.toggle("theme-light", !isDark);
};

const storedTheme = localStorage.getItem("theme");
let isDarkTheme = storedTheme === "dark" || (!storedTheme && window.matchMedia("(prefers-color-scheme: dark)").matches);

setTheme(isDarkTheme);

/* An aesthetic is a cascading class, so the selector only has to put it on the
   preview root. It stops there rather than going on `<body>` so the playground
   chrome stays neutral: the nav is not part of what is being previewed, and a
   stepped or translucent nav makes it harder to read what changed. */
const AESTHETICS = [
  { label: "Default", value: "" },
  { label: "Neobrutalism", value: "neobrutalism" },
  { label: "Glass", value: "glass" },
  { label: "Liquid glass", value: "glass glass-liquid" },
  { label: "Pixel", value: "pixel" },
  { label: "Chunky tile", value: "chunky-tile" },
  { label: "Cyber", value: "cyber" },
  { label: "Sketch", value: "sketch" },
  { label: "Sketch rounded", value: "sketch sketch-rounded" },
];

const params = new URLSearchParams(window.location.search);
const aestheticParam = params.get("aesthetic");
const storedAesthetic = localStorage.getItem("aesthetic");
const isKnownAesthetic = (value) => AESTHETICS.some((aesthetic) => aesthetic.value === value);
let currentAesthetic = "";

if (aestheticParam !== null && isKnownAesthetic(aestheticParam)) {
  currentAesthetic = aestheticParam;
} else if (storedAesthetic !== null && isKnownAesthetic(storedAesthetic)) {
  currentAesthetic = storedAesthetic;
}

/* Density is a class on the preview root for the same reason: the nav keeps its
   size, so what shrank is the page under review. `.compact` is the one preset the
   package ships ([Theming → Density](../../docs/usage/theming.md#density)). */
const DENSITIES = [
  { label: "Default density", value: "" },
  { label: "Compact", value: "compact" },
];

const densityParam = params.get("density");
const storedDensity = localStorage.getItem("density");
const isKnownDensity = (value) => DENSITIES.some((density) => density.value === value);
let currentDensity = "";

if (densityParam !== null && isKnownDensity(densityParam)) {
  currentDensity = densityParam;
} else if (storedDensity !== null && isKnownDensity(storedDensity)) {
  currentDensity = storedDensity;
}

/* The native page names its root `native-root` because its tests address it by
   that id, so both names are accepted rather than renaming a fixture other specs
   depend on. */
const PREVIEW_ROOT_SELECTOR = '[data-testid="preview-root"], [data-testid="native-root"]';

const applyAesthetic = (value) => {
  const root = document.querySelector(PREVIEW_ROOT_SELECTOR);

  if (!root) {
    return;
  }

  /* A value is a class list, so a modifier such as `.sketch-rounded` is
     previewed with the aesthetic it belongs to. */
  const classesOf = (entry) => entry.split(" ").filter(Boolean);

  root.classList.remove(...AESTHETICS.flatMap((aesthetic) => classesOf(aesthetic.value)));
  root.classList.add(...classesOf(value));

  root.dataset.aesthetic = value || "default";
};

const applyDensity = (value) => {
  const root = document.querySelector(PREVIEW_ROOT_SELECTOR);

  if (!root) {
    return;
  }

  root.classList.remove(...DENSITIES.map((density) => density.value).filter(Boolean));

  if (value) {
    root.classList.add(value);
  }
};

document.addEventListener("DOMContentLoaded", () => {
  const getRouteHref = (pathname) => (environment === "build" ? `${pathname}?env=build` : pathname);

  const routes = [
    { text: "Home", path: "/" },
    { text: "Buttons", path: "/buttons/" },
    { text: "Forms", path: "/forms/" },
    { text: "Feedback", path: "/feedback/" },
    { text: "Surfaces", path: "/surfaces/" },
    { text: "Typography", path: "/typography/" },
    { text: "Layout", path: "/layout/" },
    { text: "Native", path: "/native/" },
    { text: "App shell", path: "/app-shell/" },
    { text: "Form", path: "/form/" },
    { text: "Settings", path: "/settings/" },
  ];

  const currentPath = window.location.pathname;
  const isCurrent = (path) => {
    if (path === "/") {
      return currentPath === "/" || currentPath === "/index.html";
    }
    return currentPath === path || currentPath === path + "index.html" || currentPath.startsWith(path);
  };

  let nav = document.querySelector(".playground-nav");

  if (!nav) {
    const linksHtml = routes
      .map(
        (route) =>
          `<a href="${getRouteHref(route.path)}"${isCurrent(route.path) ? ' class="active"' : ""}>${route.text}</a>`,
      )
      .join("\n          ");

    document.body.insertAdjacentHTML(
      "afterbegin",
      `<nav class="playground-nav" aria-label="Playground routes">
        <div class="playground-nav-content">
          <div class="playground-nav-links">
            ${linksHtml}
          </div>
          <div class="playground-controls">
            <select id="aesthetic-select" class="select playground-aesthetic" data-testid="aesthetic-select" aria-label="Aesthetic">
              ${AESTHETICS.map(
                (aesthetic) =>
                  `<option value="${aesthetic.value}"${aesthetic.value === currentAesthetic ? " selected" : ""}>${aesthetic.label}</option>`,
              ).join("")}
            </select>
            <select id="density-select" class="select playground-aesthetic" data-testid="density-select" aria-label="Density">
              ${DENSITIES.map(
                (density) =>
                  `<option value="${density.value}"${density.value === currentDensity ? " selected" : ""}>${density.label}</option>`,
              ).join("")}
            </select>
            <button id="environment-toggle" class="tooltip playground-control" data-testid="environment-toggle" data-tooltip-position="bottom">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M22 7.7c0-.6-.4-1.2-.8-1.5l-6.3-3.9a1.72 1.72 0 0 0-1.7 0l-10.3 6c-.5.2-.9.8-.9 1.4v6.6c0 .5.4 1.2.8 1.5l6.3 3.9a1.72 1.72 0 0 0 1.7 0l10.3-6c.5-.3.9-1 .9-1.5Z" />
                <path d="M10 21.9V14L2.1 9.1" />
                <path d="m10 14 11.9-6.9" />
                <path d="M14 19.8v-8.1" />
                <path d="M18 17.5V9.4" />
              </svg>
              <span class="tooltip-bubble" role="tooltip" data-testid="environment-toggle-tooltip"></span>
            </button>
            <button id="theme-toggle" class="tooltip playground-control" data-testid="theme-toggle" data-tooltip-position="bottom" aria-label="Toggle theme">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path fill="currentColor" d="M12 18a6 6 0 0 0 0-12v12z" />
              </svg>
              <span class="tooltip-bubble" role="tooltip">Toggle theme</span>
            </button>
          </div>
        </div>
      </nav>`,
    );
    nav = document.querySelector(".playground-nav");
  }

  const environmentToggle = document.getElementById("environment-toggle");
  const themeToggle = document.getElementById("theme-toggle");

  const environmentLabel = `See ${nextEnvironment}`;
  environmentToggle.querySelector(".tooltip-bubble").textContent = environmentLabel;
  environmentToggle.setAttribute("aria-label", environmentLabel);
  environmentToggle.addEventListener("click", () => {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("env", nextEnvironment);
    window.location.assign(nextUrl.toString());
  });

  const aestheticSelect = document.getElementById("aesthetic-select");
  const densitySelect = document.getElementById("density-select");

  /* The class lands after the first paint, so every component would animate from
     the default material to the aesthetic's on load. Suppressing transitions for
     two frames makes the first render the settled one. Switching later still
     animates, which is the part worth seeing. */
  documentRoot.dataset.booting = "true";
  applyAesthetic(currentAesthetic);
  applyDensity(currentDensity);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      delete documentRoot.dataset.booting;
    });
  });

  aestheticSelect.addEventListener("change", () => {
    currentAesthetic = aestheticSelect.value;
    localStorage.setItem("aesthetic", currentAesthetic);
    applyAesthetic(currentAesthetic);
  });

  densitySelect.addEventListener("change", () => {
    currentDensity = densitySelect.value;
    localStorage.setItem("density", currentDensity);
    applyDensity(currentDensity);
  });

  themeToggle.setAttribute("aria-label", "Toggle theme");
  themeToggle.addEventListener("click", () => {
    isDarkTheme = !isDarkTheme;
    setTheme(isDarkTheme);
    localStorage.setItem("theme", isDarkTheme ? "dark" : "light");
  });

  /* The explicit hand-off a chrome layer (e.g. `demo/chrome.ts`) waits on to
     swap this bare nav for branded chrome. Firing an event with the elements
     already attached means a consumer needs neither `.playground-nav`'s class
     name nor a DOMContentLoaded-registration-order coincidence to find them --
     both would otherwise be implicit and break silently if either drifted. */
  document.dispatchEvent(
    new CustomEvent("playground:nav-ready", {
      detail: {
        aestheticSelect,
        densitySelect,
        environmentToggle,
        nav,
        routeLinks: [...nav.querySelectorAll(".playground-nav-links a")],
        themeToggle,
      },
    }),
  );
});

/* Opens the dialog a `data-show-dialog` button names. A listener rather than an
   `onclick` attribute, which the demo site's content security policy blocks. */
document.addEventListener("click", (event) => {
  const trigger = event.target instanceof Element ? event.target.closest("[data-show-dialog]") : null;
  const dialog = trigger ? document.getElementById(trigger.getAttribute("data-show-dialog") ?? "") : null;
  if (dialog instanceof HTMLDialogElement) {
    dialog.showModal();
  }
});
