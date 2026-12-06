/**
 * The Tailwind utilities the generator writes for a project that does not run
 * Tailwind: a closed list, with Tailwind's names, chosen as
 * `docs/internal/generator.md` records ("The list, and how it is checked").
 * Tailwind 4 accepts any spacing number, so `mt-13` compiles there; here a
 * class is written only when it is named below.
 *
 * `scripts/build-utilities.mjs` compiles every name with Tailwind and fails on
 * one Tailwind does not compile, so a typo here cannot ship.
 */

/* The spacing steps, as Tailwind writes them, with the halves 0.5 to 3.5
   (generator.md, "Decimals and fractions"). */
const STEPS = [
  "0",
  "0.5",
  "1",
  "1.5",
  "2",
  "2.5",
  "3",
  "3.5",
  ...Array.from({ length: 9 }, (_, index) => String(index + 4)),
  "14",
  "16",
  "20",
  "24",
  "28",
  "32",
  "36",
  "40",
  "44",
  "48",
  "52",
  "56",
  "60",
  "64",
  "72",
  "80",
  "96",
  "px",
];

// Halves, thirds, and quarters (generator.md, "Decimals and fractions").
const FRACTIONS = ["1/2", "1/3", "2/3", "1/4", "3/4"];

const range = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_, index) => `${prefix}${from + index}`);
const each = (prefixes, values) => prefixes.flatMap((prefix) => values.map((value) => `${prefix}-${value}`));

const PADDING = ["p", "px", "py", "pt", "pr", "pb", "pl", "ps", "pe"];
const MARGIN = ["m", "mx", "my", "mt", "mr", "mb", "ml", "ms", "me"];
const GAP = ["gap", "gap-x", "gap-y"];
const OFFSETS = ["inset", "inset-x", "inset-y", "top", "right", "bottom", "left"];
const SIZES = ["w", "h", "min-w", "min-h", "max-w", "max-h"];

const ALIGN = ["start", "end", "center", "stretch", "baseline"];
const SAFE = ["center-safe", "end-safe"];
const DISTRIBUTE = ["between", "around", "evenly"];
const OVERFLOW = ["auto", "hidden", "clip", "visible", "scroll"];

export const UTILITIES = [
  // Display.
  "block",
  "inline-block",
  "inline",
  "flex",
  "inline-flex",
  "grid",
  "inline-grid",
  "contents",
  "flow-root",
  "table",
  "hidden",
  "visible",
  "invisible",

  // Flex and grid layout.
  "flex-row",
  "flex-row-reverse",
  "flex-col",
  "flex-col-reverse",
  "flex-wrap",
  "flex-wrap-reverse",
  "flex-nowrap",
  "flex-1",
  "flex-auto",
  "flex-initial",
  "flex-none",
  "grow",
  "grow-0",
  "shrink",
  "shrink-0",
  ...each(["basis"], [...STEPS, ...FRACTIONS, "auto", "full"]),
  ...range("order-", 1, 12),
  "order-first",
  "order-last",
  "order-none",
  ...range("grid-cols-", 1, 12),
  "grid-cols-none",
  ...range("grid-rows-", 1, 12),
  "grid-rows-none",
  ...range("col-span-", 1, 12),
  "col-span-full",
  ...range("row-span-", 1, 12),
  "row-span-full",
  ...each(["col-start", "col-end", "row-start", "row-end"], [...range("", 1, 13), "auto"]),
  ...each(["grid-flow"], ["row", "col", "dense", "row-dense", "col-dense"]),

  // Alignment, with every keyword Tailwind gives each family.
  ...each(["items"], [...ALIGN, "baseline-last", ...SAFE]),
  ...each(["justify"], ["start", "end", "center", "stretch", "baseline", "normal", ...DISTRIBUTE, ...SAFE]),
  ...each(["justify-items"], ["start", "end", "center", "stretch", "normal", ...SAFE]),
  ...each(["justify-self"], ["auto", "start", "end", "center", "stretch", ...SAFE]),
  ...each(["self"], ["auto", ...ALIGN, "baseline-last", ...SAFE]),
  ...each(["place-content"], [...ALIGN, ...DISTRIBUTE, ...SAFE]),
  ...each(["place-items"], [...ALIGN, ...SAFE]),
  ...each(["place-self"], ["auto", "start", "end", "center", "stretch", ...SAFE]),
  ...each(["content"], [...ALIGN, "normal", ...DISTRIBUTE, ...SAFE]),

  // Sizing keywords.
  "w-full",
  "w-auto",
  "w-screen",
  "h-full",
  "h-auto",
  "h-screen",
  ...each(["w", "h", "size"], ["fit", "min", "max"]),
  "size-full",
  "size-auto",
  "h-dvh",
  // min-w-0 is a spacing step below.
  "min-w-full",
  "min-h-full",
  "min-h-screen",
  "min-h-dvh",
  "max-w-full",
  "max-w-none",
  "max-w-prose",
  "max-h-full",
  "max-h-screen",

  // Position, stacking, and overflow.
  "static",
  "relative",
  "absolute",
  "fixed",
  "sticky",
  ...each(OFFSETS, ["auto"]),
  ...each(["z"], ["0", "10", "20", "30", "40", "50", "auto"]),
  ...each(["overflow", "overflow-x", "overflow-y"], OVERFLOW),

  // Spacing, and the sizing utilities that take a spacing value.
  ...each([...PADDING, ...MARGIN, ...GAP, ...OFFSETS, ...SIZES, "size"], STEPS),
  ...each(MARGIN, ["auto"]),
  // The fractions, on the utilities Tailwind takes one on: sizes and offsets, not spacing.
  ...each([...OFFSETS, ...SIZES, "size"], FRACTIONS),

  // Type and width, by Tailwind's theme keys.
  "text-left",
  "text-center",
  "text-right",
  "text-justify",
  "text-start",
  "text-end",
  ...each(["text"], ["xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl", "8xl", "9xl"]),
  ...each(["font"], ["sans", "serif", "mono"]),
  ...each(["font"], ["thin", "extralight", "light", "normal", "medium", "semibold", "bold", "extrabold", "black"]),
  ...each(["leading"], ["none", "tight", "snug", "normal", "relaxed", "loose"]),
  ...each(["tracking"], ["tighter", "tight", "normal", "wide", "wider", "widest"]),
  ...each(["max-w"], ["3xs", "2xs", "xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl"]),
  "underline",
  "no-underline",

  // Negative margins and offsets: every step but 0, and the offsets' fractions.
  ...each(
    [...MARGIN, ...OFFSETS].map((prefix) => `-${prefix}`),
    STEPS.filter((step) => step !== "0"),
  ),
  ...each(
    OFFSETS.map((prefix) => `-${prefix}`),
    FRACTIONS,
  ),

  // Type and interaction, completing the list (roadmap.md, "The canonical route without Tailwind").
  "truncate",
  ...each(["whitespace"], ["normal", "nowrap", "pre", "pre-line", "pre-wrap", "break-spaces"]),
  "italic",
  "not-italic",
  "uppercase",
  "lowercase",
  "capitalize",
  "normal-case",
  ...each(["aspect"], ["auto", "square", "video"]),
  ...each(
    ["cursor"],
    [
      "auto",
      "default",
      "pointer",
      "wait",
      "text",
      "move",
      "help",
      "not-allowed",
      "none",
      "context-menu",
      "progress",
      "cell",
      "crosshair",
      "vertical-text",
      "alias",
      "copy",
      "no-drop",
      "grab",
      "grabbing",
      "all-scroll",
      "col-resize",
      "row-resize",
      "n-resize",
      "e-resize",
      "s-resize",
      "w-resize",
      "ne-resize",
      "nw-resize",
      "se-resize",
      "sw-resize",
      "ew-resize",
      "ns-resize",
      "nesw-resize",
      "nwse-resize",
      "zoom-in",
      "zoom-out",
    ],
  ),
];
