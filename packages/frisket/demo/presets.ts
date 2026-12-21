import type { PlaygroundState } from "./trim.ts";

export interface Preset {
  readonly id: string;
  readonly label: string;
  // What to look for in the result, in one sentence; a name in backticks shows as code.
  readonly summary: string;
  readonly state: PlaygroundState;
}

const OPTIONS = { keep: "", dropUnreferenced: true, minify: false } as const;

/* The cases of "What each breaks" and "Edge cases" in docs/comparison.md, with
   the same stylesheets and markup, so the playground shows what that page
   claims. `presets.test.ts` holds each to the result it describes. */
export const PRESETS: readonly Preset[] = [
  {
    id: "escaped",
    label: "Escaped classes",
    summary:
      "Tailwind-style names such as `sm:flex` and `w-1/2` are escaped in the stylesheet, and `md:grid` sits in `@media`; frisket keeps all three and drops only `.gadget`, which nothing uses.",
    state: {
      ...OPTIONS,
      css: `.sm\\:flex {
  display: flex;
}
.w-1\\/2 {
  width: 50%;
}
@media (min-width: 768px) {
  .md\\:grid {
    display: grid;
  }
}
.gadget {
  color: tomato;
}
`,
      files: [{ path: "index.html", text: `<div class="sm:flex w-1/2 md:grid">Hello</div>\n` }],
    },
  },
  {
    id: "nesting",
    label: "Nesting",
    summary:
      "Each nested rule is judged on its own: `&:hover` and `.title` stay because the page uses `card` and `title`, and `.badge` goes because nothing uses it.",
    state: {
      ...OPTIONS,
      css: `.card {
  padding: 1rem;
  &:hover {
    color: red;
  }
  .title {
    font-weight: bold;
  }
  .badge {
    color: blue;
  }
}
`,
      files: [{ path: "index.html", text: `<div class="card">\n  <h2 class="title">Hello</h2>\n</div>\n` }],
    },
  },
  {
    id: "never-matching",
    label: "Never-matching selector",
    summary:
      "The page uses `btn`, but `.btn:not(.btn)` can match no element, so frisket drops it and keeps `.btn`; a trimmer that only looks for the word `btn` keeps both.",
    state: {
      ...OPTIONS,
      css: `.btn {
  padding: 0.5rem 1rem;
}
.btn:not(.btn) {
  color: green;
}
`,
      files: [{ path: "index.html", text: `<button class="btn">Go</button>\n` }],
    },
  },
  {
    id: "vue-transition",
    label: "Vue <Transition>",
    summary:
      'No file writes `fade-enter-active` or `v-leave-to`, but frisket reads `<Transition name="fade">` and keeps the classes Vue adds; only `.unused-panel` and `.slide-enter-active` go.',
    state: {
      ...OPTIONS,
      css: `.toggle {
  padding: 0.5rem 1rem;
}
.menu {
  position: absolute;
  background: white;
}
.hint {
  color: gray;
}
.transition {
  transition-property: opacity, transform;
}
.duration-75 {
  transition-duration: 75ms;
}
.duration-200 {
  transition-duration: 200ms;
}
.ease-in {
  transition-timing-function: cubic-bezier(0.4, 0, 1, 1);
}
.ease-out {
  transition-timing-function: cubic-bezier(0, 0, 0.2, 1);
}
.opacity-0 {
  opacity: 0;
}
.opacity-100 {
  opacity: 1;
}
.scale-95 {
  transform: scale(0.95);
}
.scale-100 {
  transform: scale(1);
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
.list-move {
  transition: transform 0.5s;
}
.list-enter-active,
.list-leave-active {
  transition: all 0.5s ease;
}
.list-enter-from,
.list-leave-to {
  opacity: 0;
  transform: translateX(30px);
}
.v-enter-active,
.v-leave-active {
  transition: opacity 0.2s;
}
.v-enter-from,
.v-leave-to {
  opacity: 0;
}
.unused-panel {
  border: 1px solid;
}
.slide-enter-active {
  transition: transform 0.3s;
}
`,
      files: [
        {
          path: "App.vue",
          // No `import { ref } from "vue"`: the dependency check reads an import
          // in this text as the demo's own and fails for an undeclared `vue`.
          text: `<script setup>
const open = ref(false);
const items = ref([1, 2, 3]);
</script>

<template>
  <button class="toggle" @click="open = !open">Menu</button>
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="opacity-0 scale-95"
    enter-to-class="opacity-100 scale-100"
    leave-active-class="transition duration-75 ease-in"
    leave-from-class="opacity-100 scale-100"
    leave-to-class="opacity-0 scale-95"
  >
    <div v-if="open" class="menu">Settings</div>
  </Transition>
  <Transition name="fade">
    <p v-show="open" class="hint">Pick one</p>
  </Transition>
  <TransitionGroup name="list" tag="ul">
    <li v-for="item in items" :key="item">{{ item }}</li>
  </TransitionGroup>
  <Transition>
    <span v-if="open">Saved</span>
  </Transition>
</template>
`,
        },
      ],
    },
  },
  {
    id: "react-transition-group",
    label: "React <CSSTransition>",
    summary:
      '`classNames="alert"` makes React Transition Group add `alert-enter`, `alert-exit`, and their `-active` classes; frisket keeps them, and drops `.toast-enter` and `.unused-banner`.',
    state: {
      ...OPTIONS,
      css: `.alert {
  padding: 1rem;
  border: 1px solid;
}
.alert-enter {
  opacity: 0;
  transform: scale(0.9);
}
.alert-enter-active {
  opacity: 1;
  transform: translateX(0);
  transition:
    opacity 300ms,
    transform 300ms;
}
.alert-exit {
  opacity: 1;
}
.alert-exit-active {
  opacity: 0;
  transform: scale(0.9);
  transition:
    opacity 300ms,
    transform 300ms;
}
.toast-enter {
  opacity: 0;
}
.unused-banner {
  position: sticky;
}
`,
      files: [
        {
          path: "alert.jsx",
          text: `export function Alert({ show, children }) {
  const ref = useRef(null);

  return (
    <CSSTransition in={show} nodeRef={ref} timeout={300} classNames="alert" unmountOnExit>
      <div ref={ref} className="alert">
        {children}
      </div>
    </CSSTransition>
  );
}
`,
        },
      ],
    },
  },
  {
    id: "table",
    label: "Table without <tbody>",
    summary:
      "The browser wraps rows written straight in a `<table>` in `<tbody>`, and a `<col>` in `<colgroup>`, so frisket keeps the rules that need them; only `tfoot`, `thead`, and `caption` rules go.",
    state: {
      ...OPTIONS,
      css: `table {
  border-collapse: collapse;
}
.data > tbody > tr > td {
  padding: 0.25rem 0.5rem;
}
tbody tr:nth-child(odd) {
  background: #f5f5f5;
}
.data colgroup col:first-child {
  width: 8rem;
}
thead th {
  text-align: left;
}
tfoot td {
  font-weight: 700;
}
caption {
  caption-side: bottom;
}
`,
      files: [
        {
          path: "prices.html",
          text: `<table class="data">
  <col />
  <col />
  <tr>
    <td>Basic</td>
    <td>$9</td>
  </tr>
  <tr>
    <td>Pro</td>
    <td>$29</td>
  </tr>
</table>
`,
        },
      ],
    },
  },
  {
    id: "keep",
    label: "keep",
    summary:
      "Bootstrap's script adds `show` and `modal-backdrop`, which no file names; the `keep` list keeps them, as `.show` and the pattern `/^modal-/`, and `.collapsing`, which neither names, goes. Clear the list to see the others go too.",
    state: {
      ...OPTIONS,
      keep: ".show\n/^modal-/",
      css: `.dropdown-menu {
  display: none;
}
.dropdown-menu.show {
  display: block;
}
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgb(0 0 0 / 0.5);
}
.collapsing {
  height: 0;
  overflow: hidden;
}
`,
      files: [
        {
          path: "index.html",
          text: `<div class="dropdown">
  <button data-bs-toggle="dropdown" aria-expanded="false">Menu</button>
  <ul class="dropdown-menu">
    <li><a href="/settings">Settings</a></li>
  </ul>
</div>
`,
        },
      ],
    },
  },
  {
    id: "unreferenced",
    label: "Unused tokens and keyframes",
    summary:
      "With `dropUnreferenced`, the custom properties and `@keyframes` nothing reads go too: `--brand` stays, and keeps `--blue-600`, because `.btn` reads it; `spin` stays because `.spinner` animates with it. Turn the option off to see the rest come back.",
    state: {
      ...OPTIONS,
      css: `:root {
  --blue-600: #2563eb;
  --brand: var(--blue-600);
  --unused-accent: #db2777;
}
.btn {
  background: var(--brand);
}
.spinner {
  animation: spin 1s linear infinite;
}
.spinner.active {
  border-color: var(--brand);
}
@keyframes spin {
  to {
    transform: rotate(1turn);
  }
}
@keyframes pulse {
  50% {
    opacity: 0.5;
  }
}
`,
      files: [
        { path: "index.html", text: `<button class="btn">Save</button>\n` },
        {
          path: "Spinner.svelte",
          text: `<script>
  export let busy = false;
</script>

<span class="spinner" class:active={busy} aria-hidden="true"></span>
`,
        },
      ],
    },
  },
];
