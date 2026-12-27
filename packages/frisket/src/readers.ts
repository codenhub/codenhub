/* Each file read by its language, so a word counts only in the role it plays:
   a tag name is an element, a `class` value holds classes, and prose, comments,
   and identifiers show nothing. Each reader is a tolerant tokenizer, not a
   parser: it never fails, and template syntax it does not know reads as words,
   in every role. [Design](../docs/internal/design.md#reading-files)
   settles what each reads. */

import { findWords, madeElements, reflectedAttribute } from "./classes.ts";

/** What a file shows: the text holding its class-role words, and the elements (in lowercase), ids, and attributes it names. */
export interface Reading {
  readonly classText: string[];
  readonly elements: Set<string>;
  readonly ids: Set<string>;
  readonly attributes: Set<string>;
  /**
   * The start of each class name the file builds at runtime, as `size-` in `` `size-${size}` ``,
   * which no file writes whole.
   */
  readonly prefixes: Set<string>;
  /**
   * What the file renders whose elements and attributes no file of the project may show: each
   * component, as `Link` in `<Link href="/">` or `router-link`, since its markup is a package's or
   * another file's, each kind of template code that prints markup, as `{{ }}`, and what sets HTML
   * from a string, as `v-html`. A built-in that renders nothing of its own, as `<Fragment>`, is none.
   */
  readonly components: Set<string>;
}

/* The start of a class name text ends with, where code adds the rest: a
   name's characters touching the code and ending in `-`, `_`, or `:`, as
   `size-` in `size-${size}`, `md:` in `md:${layout}`, or `2xl:` in
   `2xl:${layout}`. Read back from the end in one pass, since text can be a
   long string literal; a leading `.`, `/`, or `:` is a selector's or path's,
   not the name's, and a start with no letter is not a name. */
const NAME_CHAR = /[\w:./-]/;

function notePrefix(before: string, reading: Reading): void {
  if (!/[-_:]$/.test(before)) {
    return;
  }

  let start = before.length;

  while (start > 0 && NAME_CHAR.test(before[start - 1]!)) {
    start--;
  }

  const prefix = before.slice(start).replace(/^[./:]+/, "");

  if (/[A-Za-z]/.test(prefix)) {
    reading.prefixes.add(prefix);
  }
}

// Every element CommonMark and GitHub's tables, task lists, and strikethrough can render.
const MARKDOWN_ELEMENTS =
  "h1 h2 h3 h4 h5 h6 p ul ol li table thead tbody tr th td pre code blockquote hr img a em strong del input br".split(
    " ",
  );

/* The elements the browser's HTML parser adds around a table's cell, row, or
   column when the markup leaves them out, as `<tbody>` in `<table><tr>`. */
const IMPLIED_BY = new Map([
  ["tr", ["tbody"]],
  ["td", ["tr", "tbody"]],
  ["th", ["tr", "tbody"]],
  ["col", ["colgroup"]],
]);

// Adds the element `name`, in lowercase, and those the browser adds around it.
function addElement(name: string, reading: Reading): void {
  reading.elements.add(name);
  for (const each of IMPLIED_BY.get(name) ?? []) {
    reading.elements.add(each);
  }
}

/* The components React, Vue, Angular, Svelte, and Astro give that render no
   element or attribute of their own, only their children. Any other capitalised
   tag counts as a component, `<Transition>` too, which Headless UI renders as a
   `<div>`, and names a project may give its own components, as `<Show>`. */
const RENDERS_NOTHING = new Set(
  (
    "Fragment React.Fragment StrictMode React.StrictMode Suspense React.Suspense Profiler React.Profiler " +
    "KeepAlive Teleport keep-alive ng-container ng-template ng-content svelte:head svelte:window svelte:body " +
    "svelte:document svelte:options svelte:fragment svelte:boundary"
  ).split(" "),
);
/* A tag HTML does not define, whose name holds a `-` or a `:`, as
   `<router-link>`, `<mat-form-field>`, `<x-input>`, and `<livewire:list>`, or
   is Vue's `<component :is>`. The browser keeps some of them on the page, so
   unlike `<Link>`, each counts as an element too. */
const LOWERCASE_COMPONENT = /[-:]|^component$/;
/** The attributes that set an element's HTML from a string, whose markup no file shows, as each framework writes them. */
export const HTML_ATTRIBUTES: ReadonlySet<string> = new Set(
  "v-html x-html set:html dangerouslySetInnerHTML innerHTML :innerHTML [innerHTML] [innerHtml] [outerHTML]".split(" "),
);

// Attributes whose value holds classes, and of those, the ones whose value is an expression.
const CLASS_ATTRIBUTE = /^(?:class|className|class:list|(?:[:@\w-]*:)?class|\[ngClass\]|\[className\])$/i;
const CLASS_EXPRESSION = /^(?:class:list|[:@\w-]*:class|\[ngClass\]|\[className\])$/;
/* Components that add classes built from a prop, with the prop, the name used
   when it is left out, and the ends: Vue's `<Transition name="fade">` adds
   `fade-enter-active` and the like, `v-enter-active` with no name, and React
   Transition Group's `<CSSTransition classNames="fade">` adds `fade-enter` and
   the like. Vue 2's `-enter` and `-leave` are among Vue's ends. */
const VUE_ENDS = ["enter-from", "enter-active", "enter-to", "leave-from", "leave-active", "leave-to", "enter", "leave"];
const VUE_TRANSITION = { prop: "name", fallback: "v", ends: VUE_ENDS };
const VUE_TRANSITION_GROUP = { prop: "name", fallback: "v", ends: [...VUE_ENDS, "move"] };
// Nuxt's `<NuxtPage :transition="{ name: 'page' }">`, whose object may leave the name out.
const NUXT_PAGE = { prop: "transition", fallback: "v", isObject: true, ends: VUE_ENDS };
const DERIVED_CLASSES = new Map<
  string,
  { prop: string; fallback?: string; isObject?: boolean; ends: readonly string[] }
>([
  ["NuxtPage", NUXT_PAGE],
  ["nuxt-page", NUXT_PAGE],
  ["Transition", VUE_TRANSITION],
  ["transition", VUE_TRANSITION],
  ["TransitionGroup", VUE_TRANSITION_GROUP],
  ["transition-group", VUE_TRANSITION_GROUP],
  [
    "CSSTransition",
    {
      prop: "classNames",
      ends: [
        "appear",
        "appear-active",
        "appear-done",
        "enter",
        "enter-active",
        "enter-done",
        "exit",
        "exit-active",
        "exit-done",
      ],
    },
  ],
]);
/* The classes a framework's own code adds, which no file of the project writes,
   by a name that shows the project uses it: a component, a module's path as
   `findWords` gives it, an Angular directive, a Rails helper, or `django`,
   which every project's `manage.py` imports. Taken from the
   published code of vue-router 5.7, nuxt 4.7, react-router 8.5, TanStack's
   routers 1.171, @solidjs/router 0.16 (2.0 adds none), and @angular/forms 22,
   and from the main branches of Django and Rails, in December 2026. */
const VUE_LINK = "router-link-active router-link-exact-active";
const NG_STATES = "ng-valid ng-invalid ng-pending ng-pristine ng-dirty ng-touched ng-untouched ng-submitted";
const ADDED_CLASSES: ReadonlyMap<string, string> = new Map([
  ...["RouterLink", "router-link", "NuxtLink", "nuxt-link"].map((name) => [name, VUE_LINK] as const),
  ["NavLink", "active pending transitioning"],
  ...["react", "solid", "vue"].map((library) => [`tanstack/${library}-router`, "active"] as const),
  ["solidjs/router", "active inactive"],
  ..."ngModel ngModelGroup ngForm formControl formControlName formGroup formGroupName formArray formArrayName"
    .split(" ")
    .map((directive) => [directive, NG_STATES] as const),
  ...["form_with", "form_for"].map((helper) => [helper, "field_with_errors"] as const),
  ["django", "errorlist nonfield nonform helptext"],
]);
// The same by how an attribute starts: htmx 2.0's, and Phoenix LiveView 1.2's.
const HTMX = "htmx-request htmx-swapping htmx-settling htmx-added";
const ADDED_BY_PREFIX = [
  ["hx-", HTMX],
  ["data-hx-", HTMX],
  [
    "phx-",
    "phx-click-loading phx-change-loading phx-submit-loading phx-keydown-loading phx-keyup-loading " +
      "phx-blur-loading phx-focus-loading phx-hook-loading phx-connected phx-loading phx-error phx-client-error " +
      "phx-server-error",
  ],
] as const;
// A name code writes as text, as `fade` in `on ? "fade" : none`.
const QUOTED_NAME = /(["'`])([^\s"'`{}]+)\1/g;
const TRANSITION_NAME = /^[^\s"'`{}]+$/;
/* Where script sets a transition: Nuxt's `pageTransition: { name: "page" }` and
   `route.meta.pageTransition.name = "page"`, and the component that a call takes
   first, as Vue's `h(Transition, { name: "fade" })`, `_Transition` when compiled. */
const TRANSITION_SETTING = /^(?:page|layout)Transition$/;
const SETS_TRANSITION = /^(?:\s*(?:[?!]?\.\s*name|\[\s*(["'`])name\1\s*\]))?\s*(?::|=(?!=))/;
const TRANSITION_COMPONENT = /^_?Transition(Group)?$/;
// Alpine's `x-transition:enter` and the like, whose value is a list of classes, not code.
const ALPINE_TRANSITION = /^x-transition:/i;
/* Attributes whose value HTML, SVG, or JSX defines as something other than
   classes: a URL, text for people, a type, a number, CSS, or a path. Every other
   attribute's value is read as classes, since a component's prop, as Vue's
   `enter-active-class` or Headless UI's `enterFrom`, may hold them. */
const NO_CLASSES = new Set(
  (
    "accept action allow alt autocomplete charset cite colspan content coords crossorigin cx cy d datetime decoding " +
    "dir download enctype fill for height href hreflang htmlfor http-equiv inputmode integrity key label lang list " +
    "loading max maxlength media method min minlength name pattern placeholder points poster preload r ref " +
    "referrerpolicy rel role rows rowspan rx ry sandbox scope shape sizes span src srcset step stroke stroke-width " +
    "style tabindex target title transform type usemap value viewbox width x x1 x2 xmlns y y1 y2"
  ).split(" "),
);
const NO_CLASSES_PREFIX = /^(?:aria-|xmlns:|xlink:|asp-)/i;
// Attributes whose value is code: event handlers, and Vue's, Alpine's, and Angular's bindings and directives.
const CODE_ATTRIBUTE = /^(?:on\w|[:@[(*#]|v-|x-|bind-)/;
// A `<script>` type that holds JavaScript.
const JS_TYPE = /^(?:module|(?:text|application)\/(?:java|ecma)script|text\/(?:babel|typescript)|)$/i;
// Where JSX may start a tag: after these, `<` cannot be a comparison.
const JSX_BEFORE = new Set([
  "",
  "(",
  "=",
  ",",
  "?",
  ":",
  "&",
  "|",
  "{",
  "[",
  ";",
  ">",
  "!",
  "return",
  "yield",
  "default",
]);
// The statements whose parentheses a statement follows, and what `previous` is after their `)`.
const HEADED = new Set(["if", "while", "for", "with"]);
const HEAD_END = "if()";
// Where a `/` starts a regular expression: after these, it cannot divide.
const REGEX_BEFORE = new Set([
  ...JSX_BEFORE,
  HEAD_END,
  ..."+-*/%^~<",
  ..."await case delete do else in instanceof throw typeof void".split(" "),
]);

/**
 * What reading a file learns once and reuses for every piece of it, by index in the file. A reader
 * reads pieces of the file, each a slice of it, as the code in a `{…}` or a `<script>`'s content;
 * told by index in the file, what reading one piece learned holds for each piece inside it, so
 * code nested deep is read once at each level, not again for each level around it.
 */
export interface FileMemo {
  readonly text: string;
  /**
   * For each `{` read as code, the index past the `}` that closes it, or, written `~bound`, that
   * none closes it before `bound`.
   */
  readonly braceEnds: Map<number, number>;
  /** For each element whose content reads to its closing tag, as `script`, where each `</script` stands, in order. */
  readonly closings: Map<string, readonly number[]>;
}

/** A piece of a file: the file's memo, and the index in the file where the piece starts. */
export interface Piece {
  readonly file: FileMemo;
  readonly at: number;
}

// The piece of `piece` that starts `offset` into it.
function within(piece: Piece, offset: number): Piece {
  return offset === 0 ? piece : { file: piece.file, at: piece.at + offset };
}

/**
 * Template code: a span a template engine runs, which may print anything, so its
 * words count in every role wherever it stands: between tags, inside a tag, and
 * inside an attribute's value.
 */
export interface TemplateCode {
  /** The character every match starts with, which lets a reader skip the rest of the text quickly. */
  readonly first: string;
  /**
   * Where the code that starts at `at` holds its text, and the index past it, or `undefined` when
   * none starts there. `text` is a piece of a file, as `piece` places it.
   */
  match(
    text: string,
    at: number,
    piece: Piece,
  ): { readonly from: number; readonly to: number; readonly end: number } | undefined;
  /** The code holding `inner`, as a project writes it, for tests. */
  example(inner: string): string;
  /** Which of its code prints markup between tags; none when it only runs, or prints text it escapes. */
  readonly prints?: Printing;
}

/** Template code that may print markup no file shows, as Django's `{{ form.as_p }}`. */
interface Printing {
  /** How a message names it, as `{{ }}`. */
  readonly as: string;
  /** Matches the code, its delimiters included, unless it is sure to print no markup of its own. */
  readonly when: RegExp;
}

/* What each engine's code prints. Whether a value holds markup is known only
   when it runs, so all code that can print it counts, apart from comments,
   control flow, and what prints a file of the project, as an include. */
const anyWord = (words: string): string => `(?:${words.replaceAll(" ", "|")})`;
// Django's, Jinja's, Go's, Handlebars's, Liquid's, Twig's, and Blade's, which escape some values and not others.
const BRACE_STATEMENTS = anyWord("if else end range with define template block partial break continue");
const DOUBLE_BRACES: Printing = {
  as: "{{ }}",
  // Neither Blade's `{{--`, nor a block, a partial, or a comment, nor Go's `$name :=`.
  when: new RegExp(String.raw`^\{\{(?!--|[~\s-]*(?:[#/>!^*]|${BRACE_STATEMENTS}(?:[~\s-]|\}\})|\$\w+\s*:?=[^=]|\}\}))`),
};
const TAG_STATEMENTS = anyWord(
  "if elif elseif elsif else unless case when for empty block extends include with load set assign capture macro " +
    "import from call filter autoescape verbatim raw comment cycle ifchanged increment decrement url static " +
    "csrf_token trans translate blocktrans blocktranslate language spaceless now use embed apply do cache layout " +
    "render section schema break continue end\\w*",
);
const STATEMENT_TAGS: Printing = {
  as: "{% %}",
  when: new RegExp(String.raw`^\{%(?![-+~\s]*(?:${TAG_STATEMENTS}\b|%\}))`),
};
const PERCENT_EQUALS: Printing = { as: "<%= %>", when: /^<%=/ };
const PHP_STATEMENTS = anyWord(
  "if elseif else foreach for while switch case default break continue end\\w+ use namespace declare abstract final " +
    "class interface trait enum function require include require_once include_once return exit",
);
const PHP: Printing = {
  as: "<?php ?>",
  // `<?=`, an `echo` anywhere, or a call that starts the code, as WordPress's `the_content()`.
  when: new RegExp(
    String.raw`^<\?(?:=|php\b(?:[^]*\b(?:echo|print|printf)\b|\s+(?!${PHP_STATEMENTS}\b|\$\w+\s*=|/[/*]|[#}]|\?>)\S))`,
    "i",
  ),
};
const BLADE_STATEMENTS = anyWord(
  "if elseif unless isset empty auth guest env production hasSection sectionMissing hasStack switch case foreach " +
    "forelse for while break continue class style checked selected disabled readonly required include\\w* each once " +
    "push\\w* prepend\\w* stack section yield extends parent php use json js vite can cannot canany elsecan\\w* " +
    "error session context props aware fragment lang choice method inject dd dump component slot",
);
const BLADE_DIRECTIVE: Printing = { as: "@", when: new RegExp(String.raw`^@(?!${BLADE_STATEMENTS}\b)`, "i") };
const RAZOR_STATEMENTS = anyWord(
  "if for foreach while switch using do try lock model page inject section layout inherits implements namespace " +
    "functions code attribute rendermode typeparam addTagHelper removeTagHelper tagHelperPrefix RenderBody RenderSection",
);
const RAZOR: Printing = { as: "@", when: new RegExp(String.raw`^@(?!${RAZOR_STATEMENTS}\b)`) };

// Code between `open` and `close`, without markers touching the delimiters, as the dashes in EJS's `<%-badge-%>`.
function delimited(
  open: string,
  close: string,
  { markers = "", prints }: { markers?: string; prints?: Printing } = {},
): TemplateCode {
  return {
    first: open[0]!,
    ...(prints && { prints }),
    match(text, at) {
      if (!text.startsWith(open, at)) {
        return undefined;
      }

      const start = at + open.length;
      const from = markers.includes(text[start]!) ? start + 1 : start;
      const to = text.indexOf(close, from);

      return to === -1
        ? { from, to: text.length, end: text.length }
        : { from, to: markers.includes(text[to - 1]!) ? to - 1 : to, end: to + close.length };
    },
    example: (inner) => `${open} ${inner} ${close}`,
  };
}

// Blade's directives with arguments, as `@class([...])` and `@include('x', [...])`, to the parenthesis that closes them.
const directive: TemplateCode = {
  first: "@",
  prints: BLADE_DIRECTIVE,
  match(text, at) {
    if (text[at] !== "@" || /[\w@.-]/.test(text[at - 1] ?? "")) {
      return undefined;
    }

    const head = /^@[A-Za-z]\w*\s*\(/.exec(text.slice(at, at + 64));

    if (head === null) {
      return undefined;
    }

    const open = at + head[0].length - 1;
    const end = endOfParens(text, open);

    return { from: open + 1, to: end === text.length && text[end - 1] !== ")" ? end : end - 1, end };
  },
  example: (inner) => `@class([${inner}])`,
};

/* Blade's `@php … @endphp`. An inline `@php(…)` is the directive's to read, told
   by the next one opening before any `@endphp`, or by none coming. */
const phpBlock: TemplateCode = {
  first: "@",
  prints: { as: "@php", when: /\b(?:echo|print|printf)\b/ },
  match(text, at) {
    if (!/^@php\b/.test(text.slice(at, at + 5)) || /[\w@.-]/.test(text[at - 1] ?? "")) {
      return undefined;
    }

    const from = at + "@php".length;
    const isInline = /^\s*\(/.test(text.slice(from, from + 64));
    const next = isInline ? /@(?:end)?php\b/g : /@endphp\b/g;

    next.lastIndex = from;

    const close = next.exec(text);

    if (isInline && close?.[0] !== "@endphp") {
      return undefined;
    }

    return close === null
      ? { from, to: text.length, end: text.length }
      : { from, to: close.index, end: close.index + close[0].length };
  },
  example: (inner) => `@php ${inner} @endphp`,
};

// Angular's `@let name = expression;`, to the `;` outside its strings.
const angularLet: TemplateCode = {
  first: "@",
  match(text, at) {
    if (!text.startsWith("@let", at)) {
      return undefined;
    }

    const head = /^@let\s+[\w$]+\s*=/.exec(text.slice(at));

    if (head === null) {
      return undefined;
    }

    const from = at + head[0].length;
    let i = from;

    while (i < text.length && text[i] !== ";") {
      const char = text[i]!;

      if (char === "`") {
        i = endOf(text, char, i + 1);
      } else {
        i = char === '"' || char === "'" ? endOfString(text, i) : i + 1;
      }
    }

    return { from, to: i, end: Math.min(i + 1, text.length) };
  },
  example: (inner) => `@let x = ${inner};`,
};

// Braces can nest in a Razor block, a JSP expression, or a HEEx attribute.
function braced(open: string, prints?: Printing): TemplateCode {
  return {
    first: open[0]!,
    ...(prints && { prints }),
    match(text, at, piece) {
      if (!text.startsWith(open, at)) {
        return undefined;
      }

      const from = at + open.length;
      const end = skipBraces(text, from - 1, piece);

      return { from, to: text[end - 1] === "}" ? end - 1 : end, end };
    },
    example: (inner) => `${open}${inner}}`,
  };
}

// Razor's @(expression), @Model.Property, @Html.Raw(…), @if (…) { … }, @code { … }, and @functions { … }.
const razorExpression: TemplateCode = {
  first: "@",
  prints: RAZOR,
  match(text, at, piece) {
    if (text[at] !== "@" || (text[at + 1] !== "(" && /[\w@]/.test(text[at - 1] ?? ""))) {
      return undefined;
    }

    const from = at + 1;
    const name = /^[A-Za-z_]\w*(?:\.\w+)*/.exec(text.slice(from))?.[0];
    let end = from + (name?.length ?? 0);

    if (name === "if") {
      end += /^\s*/.exec(text.slice(end))![0].length;
    }

    const hasParens = text[end] === "(";

    if (hasParens) {
      end = endOfParens(text, end);
    }
    if (name === "if" ? hasParens : name === "code" || name === "functions") {
      const block = /^\s*\{/.exec(text.slice(end));

      if (block !== null) {
        end = skipBraces(text, end + block[0].length - 1, piece);
      }
    }

    return end === from ? undefined : { from, to: end, end };
  },
  example: (inner) => `@(${inner})`,
};

/* The template code a component file writes, where `{#if}` opens a Svelte block
   and `{…}` is code the script reader reads. It prints text the framework escapes. */
const COMPONENT_CODE: readonly TemplateCode[] = [
  delimited("<%", "%>"),
  delimited("<?", "?>"),
  delimited("{{", "}}"),
  delimited("{%", "%}"),
];
/* An `.html` file is a Django, Jinja, Angular, or Hugo template as often
   as plain HTML, and code read where there is none only keeps more. */
const TEMPLATE_CODE: readonly TemplateCode[] = [
  delimited("<%", "%>", { prints: PERCENT_EQUALS }),
  delimited("<?", "?>", { prints: PHP }),
  delimited("{{", "}}", { prints: DOUBLE_BRACES }),
  delimited("{%", "%}", { prints: STATEMENT_TAGS }),
  delimited("{#", "#}"),
];
// Code that prints markup whatever it holds, named as `as`.
const always = (as: string): Printing => ({ as, when: /^/ });

/** How a markup reader reads a language's tags. */
export interface MarkupSyntax {
  /** The template code the language writes. */
  readonly code: readonly TemplateCode[];
  /** Whether a `{…}` attribute expression holds script. */
  readonly scriptBraces: boolean;
  /** The first character of a component tag, whose attributes count but whose name is no element. */
  readonly componentStart: RegExp | undefined;
  /**
   * For each ASCII code unit, {@link STOP} when a tag, a comment, code, or a script expression
   * starts with it, so a reader skips the text between, and {@link CODE} when code does.
   */
  readonly units: Uint8Array;
  /** Each character its code starts with, or nothing when it writes none. */
  readonly codeStarts: RegExp | undefined;
  /** Whether `lang` on a `<template>` names the language its content is written in, as Pug, and not one people speak. */
  readonly templateLang?: boolean;
}

const STOP = 1;
const CODE = 2;

/* Whether the code unit at `at` in `text` is one `units` marks with `flag`:
   never past the end, where `charCodeAt` gives `NaN`, or past ASCII. Asked of
   each character between tags, where a search by a regular expression made an
   array for each of the many short runs of text a page holds. */
function isMarked(units: Uint8Array, text: string, at: number, flag: number): boolean {
  const unit = text.charCodeAt(at);

  return unit < 128 && (units[unit]! & flag) !== 0;
}

function syntax(
  code: readonly TemplateCode[],
  scriptBraces: boolean,
  componentStart = scriptBraces ? /^[A-Z]/ : undefined,
): MarkupSyntax {
  const firsts = new Set(code.map((each) => each.first));
  const units = new Uint8Array(128);
  const mark = (character: string, flag: number) => {
    const unit = character.charCodeAt(0);

    if (character.length !== 1 || unit >= 128) {
      throw new Error(`a syntax's code starts with "${character}", which is no ASCII character.`);
    }
    units[unit]! |= flag;
  };

  for (const stop of ["<", ...(scriptBraces ? ["{"] : []), ...firsts]) {
    mark(stop, STOP);
  }
  for (const first of firsts) {
    mark(first, CODE);
  }

  return { code, scriptBraces, componentStart, units, codeStarts: firsts.size === 0 ? undefined : anyOf([...firsts]) };
}

// A search for any of `characters`, each one code unit, as a reader compares `text[i]`.
function anyOf(characters: readonly string[]): RegExp {
  const units = characters.map((character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);

  return new RegExp(`[${units.join("")}]`, "g");
}

const TEMPLATE = syntax(TEMPLATE_CODE, false);
const COMPONENTS = syntax(COMPONENT_CODE, true);
const SINGLE_FILE = { ...COMPONENTS, templateLang: true };
const SVELTE = { ...SINGLE_FILE };
const ASTRO = { ...COMPONENTS };
// A JSX tag inside a script, where `{{` is an object inside an expression, not template code.
const JSX = syntax([], true);

/**
 * A language `frisket` reads by its roles: the file name endings written in it,
 * the reader for it, and how its markup writes template code. A file whose name
 * no language claims is read as words. Adding a language is one entry here and
 * one page in `readers.test.ts`, whose tests run every entry.
 */
/** The name of a language `frisket` reads, as the `languages` option takes it, as `"HTML"` or `"Vue"`. */
export type LanguageName =
  | "HTML"
  | "PHP"
  | "Blade"
  | "ERB"
  | "EJS"
  | "Jinja"
  | "Razor"
  | "Mustache"
  | "JSP"
  | "Go"
  | "EEx"
  | "HEEx"
  | "Nunjucks"
  | "Twig"
  | "Liquid"
  | "Handlebars"
  | "Vue"
  | "Svelte"
  | "Astro"
  | "JavaScript"
  | "TypeScript"
  | "Markdown"
  | "MDX";

export type Language = {
  /** Named in tests, documentation, and the `languages` option. */
  readonly name: LanguageName;
  /** The file name endings it claims, in lowercase. The longest that matches wins, so `.blade.php` is Blade, not PHP. */
  readonly extensions: readonly string[];
} & (
  | { readonly reader: "script" }
  | {
      readonly reader: "markup" | "markdown";
      /** How its markup writes tags and template code. */
      readonly syntax: MarkupSyntax;
      /** Whether a `---` block at the top holds script, as Astro's front matter does. */
      readonly scriptFrontMatter?: boolean;
    }
);

export const LANGUAGES: readonly Language[] = [
  {
    name: "HTML",
    extensions: [".html", ".htm"],
    reader: "markup",
    syntax: syntax([...TEMPLATE_CODE, angularLet], false),
  },
  { name: "PHP", extensions: [".php"], reader: "markup", syntax: TEMPLATE },
  {
    name: "Blade",
    extensions: [".blade.php"],
    reader: "markup",
    syntax: syntax(
      [...TEMPLATE_CODE, delimited("{!!", "!!}", { prints: always("{!! !!}") }), phpBlock, directive],
      false,
    ),
  },
  { name: "ERB", extensions: [".erb"], reader: "markup", syntax: TEMPLATE },
  {
    name: "EJS",
    extensions: [".ejs"],
    reader: "markup",
    // `<%=` escapes what it prints.
    syntax: syntax(
      [delimited("<%", "%>", { markers: "-_", prints: { as: "<%- %>", when: /^<%-(?!\s*include\b)/ } })],
      false,
    ),
  },
  { name: "Jinja", extensions: [".jinja", ".jinja2", ".j2"], reader: "markup", syntax: TEMPLATE },
  {
    name: "Razor",
    extensions: [".cshtml", ".razor"],
    reader: "markup",
    syntax: syntax([delimited("@*", "*@"), braced("@{"), razorExpression], false, /^[A-Z]/),
  },
  {
    name: "Mustache",
    extensions: [".mustache"],
    reader: "markup",
    // `{{ }}` escapes what it prints, and `{{& }}` does not.
    syntax: syntax(
      [
        delimited("{{{", "}}}", { prints: always("{{{ }}}") }),
        delimited("{{", "}}", { prints: { as: "{{& }}", when: /^\{\{\s*&/ } }),
      ],
      false,
    ),
  },
  {
    name: "JSP",
    extensions: [".jsp"],
    reader: "markup",
    syntax: syntax(
      [delimited("<%--", "--%>"), delimited("<%", "%>", { prints: PERCENT_EQUALS }), braced("${", always("${ }"))],
      false,
    ),
  },
  {
    name: "Go",
    extensions: [".gohtml", ".tmpl"],
    reader: "markup",
    syntax: syntax([delimited("{{", "}}", { prints: DOUBLE_BRACES })], false),
  },
  {
    name: "EEx",
    extensions: [".eex", ".leex"],
    reader: "markup",
    syntax: syntax([delimited("<%", "%>", { prints: PERCENT_EQUALS })], false),
  },
  {
    name: "HEEx",
    extensions: [".heex"],
    reader: "markup",
    syntax: syntax([delimited("<%", "%>", { prints: PERCENT_EQUALS }), braced("{", always("{ }"))], false, /^[A-Z.]/),
  },
  { name: "Nunjucks", extensions: [".njk"], reader: "markup", syntax: TEMPLATE },
  { name: "Twig", extensions: [".twig"], reader: "markup", syntax: TEMPLATE },
  { name: "Liquid", extensions: [".liquid"], reader: "markup", syntax: TEMPLATE },
  { name: "Handlebars", extensions: [".hbs"], reader: "markup", syntax: TEMPLATE },
  { name: "Vue", extensions: [".vue"], reader: "markup", syntax: SINGLE_FILE },
  { name: "Svelte", extensions: [".svelte"], reader: "markup", syntax: SVELTE },
  { name: "Astro", extensions: [".astro"], reader: "markup", syntax: ASTRO, scriptFrontMatter: true },
  { name: "JavaScript", extensions: [".js", ".mjs", ".cjs", ".jsx"], reader: "script" },
  { name: "TypeScript", extensions: [".ts", ".mts", ".cts", ".tsx"], reader: "script" },
  { name: "Markdown", extensions: [".md", ".markdown"], reader: "markdown", syntax: TEMPLATE },
  { name: "MDX", extensions: [".mdx"], reader: "markdown", syntax: COMPONENTS },
];

// Each file name ending, longest first, with its language.
const BY_EXTENSION = LANGUAGES.flatMap((language) =>
  language.extensions.map((extension) => [extension, language] as const),
).toSorted(([a], [b]) => b.length - a.length);

/** The language of the file `file`, by the longest file name ending a language claims, or `undefined` for words. */
export function languageOf(file: string): Language | undefined {
  const name = file.toLowerCase();

  return BY_EXTENSION.find(([extension]) => name.endsWith(extension))?.[1];
}

/** Reads `text`, the file `file`'s, by its language. */
export function readByLanguage(file: string, text: string): Reading {
  return readAs(languageOf(file), text);
}

/**
 * What a reader of the `languages` option returns: the words a file shows in each role. `classes`
 * holds text in the class role, as a `class` attribute's value, whose every word a source claims is
 * kept; `elements` holds tag names, `ids` ids, and `attributes` attribute names, as `data-state`.
 */
export interface ReaderResult {
  readonly classes: readonly string[];
  readonly elements: readonly string[];
  readonly ids: readonly string[];
  readonly attributes: readonly string[];
}

/**
 * A reader of the `languages` option: given a file's text and its name, what it shows. It may
 * return a promise. A failure, or a result of another shape, fails the build, naming the file.
 */
export type Reader = (text: string, file: string) => ReaderResult | Promise<ReaderResult>;

/** The `languages` option, checked: each file name ending, longest first, with how a file with it is read. */
export type LanguageTable = readonly (readonly [ending: string, reader: Language | "words" | Reader])[];

const BUILT_IN: LanguageTable = BY_EXTENSION;
const ENDING = /^\.[^\s/\\]+$/;
const ROLES = ["classes", "elements", "ids", "attributes"] as const;

/**
 * The `languages` option, checked, merged with the built-in languages, or an error naming the first
 * entry that is not a file name ending, in lowercase with its dot, mapped to a language's name,
 * `"words"`, or a function. `label` names the configuration.
 */
export function languagesOf(languages: unknown, label: string): LanguageTable {
  if (typeof languages !== "object" || languages === null || Array.isArray(languages)) {
    throw new Error(
      `${label}: languages is not an object of file name endings; write it as languages: { ".tpl": "HTML" }.`,
    );
  }

  const configured = Object.entries(languages).map(([ending, value]: [string, unknown]) => {
    if (!ENDING.test(ending) || ending !== ending.toLowerCase()) {
      throw new Error(
        `${label}: languages names ${JSON.stringify(ending)}, which is not a file name ending; write one in lowercase with its dot, as ".tpl".`,
      );
    }
    if (typeof value === "function") {
      return [ending, value as Reader] as const;
    }

    const language = value === "words" ? "words" : LANGUAGES.find(({ name }) => name === value);

    if (language === undefined) {
      throw new Error(
        `${label}: languages maps ${JSON.stringify(ending)} to ${typeof value === "string" ? JSON.stringify(value) : String(value)}, which is no language; name one of ${LANGUAGES.map(({ name }) => name).join(", ")}, or "words", or give a function that reads the file.`,
      );
    }

    return [ending, language] as const;
  });

  // A stable sort, so a configured ending goes before the built-in one it equals.
  return [...configured, ...BUILT_IN].toSorted(([a], [b]) => b.length - a.length);
}

/** Whether `languages` reads the file `file` as markup, as a page or a template is read. */
export function isMarkup(languages: LanguageTable, file: string): boolean {
  const name = file.toLowerCase();
  const reader = languages.find(([ending]) => name.endsWith(ending))?.[1];

  return typeof reader === "object" && reader.reader === "markup";
}

/**
 * Reads `text`, the file `file`'s, as {@link readWith} does, or gives `undefined` when a reader of
 * the project's reads that file.
 */
export function readBuiltIn(languages: LanguageTable, file: string, text: string): Reading | undefined {
  const name = file.toLowerCase();
  const reader = languages.find(([ending]) => name.endsWith(ending))?.[1];

  return typeof reader === "function" ? undefined : readAs(reader === "words" ? undefined : reader, text);
}

/** Reads `text`, the file `file`'s, by the language `languages` gives its name's longest ending. */
export async function readWith(languages: LanguageTable, file: string, text: string): Promise<Reading> {
  const name = file.toLowerCase();
  const match = languages.find(([ending]) => name.endsWith(ending));
  const reader = match?.[1];

  if (typeof reader !== "function") {
    return readAs(reader === "words" ? undefined : reader, text);
  }

  const ending = match![0];
  const failure = (message: string, cause?: unknown) =>
    new Error(`cannot read "${file}" with the reader for "${ending}": ${message}`, {
      cause,
    });
  let result: unknown;

  try {
    result = await reader(text, file);
  } catch (error) {
    throw failure(error instanceof Error ? error.message : String(error), error);
  }

  const shape = "return { classes, elements, ids, attributes }, each a list of strings.";

  if (typeof result !== "object" || result === null || Array.isArray(result)) {
    throw failure(`it returned ${describe(result)}; ${shape}`);
  }
  for (const role of ROLES) {
    const names = (result as Record<string, unknown>)[role];

    if (!Array.isArray(names) || !names.every((each) => typeof each === "string")) {
      throw failure(`its ${role} is not a list of strings; ${shape}`);
    }
  }

  const { classes, elements, ids, attributes } = result as ReaderResult;

  return withAdded({
    classText: [...classes],
    elements: new Set(elements.map((element) => element.toLowerCase())),
    ids: new Set(ids),
    attributes: new Set(attributes),
    prefixes: new Set(),
    components: new Set(),
  });
}

function describe(value: unknown): string {
  if (value === null || value === undefined) {
    return String(value);
  }

  return Array.isArray(value) ? "a list" : `a ${typeof value}`;
}

// Reads `text` by `language`, or as words without one.
function readAs(language: Language | undefined, text: string): Reading {
  const reading = emptyReading();
  const piece: Piece = { file: { text, braceEnds: new Map(), closings: new Map() }, at: 0 };

  if (language === undefined) {
    readWords(text, reading);
  } else if (language.reader === "script") {
    runReads(readScript(text, piece, reading));
  } else if (language.reader === "markdown") {
    readMarkdown(text, piece, reading, language.syntax);
  } else {
    readMarkup(text, piece, reading, language.syntax, language.scriptFrontMatter === true);
  }

  return withAdded(reading);
}

/* `reading` with the classes a framework adds for what it shows: once a file is
   read, so each way of writing a component or an attribute counts, as a word
   in template code or a string too. A name in script counts where it is read. */
function withAdded(reading: Reading): Reading {
  const added = new Set<string | undefined>();

  for (const component of reading.components) {
    added.add(ADDED_CLASSES.get(component));
  }
  for (const attribute of reading.attributes) {
    // Angular binds a directive as `[formControl]` and `[(ngModel)]`.
    added.add(ADDED_CLASSES.get(attribute.startsWith("[") ? attribute.replaceAll(/[[\]()]/g, "") : attribute));
    added.add(ADDED_BY_PREFIX.find(([prefix]) => attribute.startsWith(prefix))?.[1]);
  }
  for (const classes of added) {
    if (classes !== undefined) {
      reading.classText.push(classes);
    }
  }

  return reading;
}

// A reading of nothing yet, noting prefixes in `prefixes`.
function emptyReading(prefixes = new Set<string>(), components = new Set<string>()): Reading {
  return { classText: [], elements: new Set(), ids: new Set(), attributes: new Set(), prefixes, components };
}

// A script a reader asks to have read into `reading` before it goes on.
interface ScriptRead {
  readonly text: string;
  readonly piece: Piece;
  readonly reading: Reading;
}

// A reader that asks for each script it holds to be read, and returns `T`.
type Reads<T = void> = Generator<ScriptRead, T, undefined>;

/* Runs `reads` to its end, reading each script it asks for, and each one those
   ask for, in the order calls would, on a stack of its own, so code nested deep
   reads without deepening the call stack. */
function runReads<T>(reads: Reads<T>): T {
  let step: IteratorResult<ScriptRead, unknown> = reads.next();

  // Most tags hold no script, so their read ends at once, with no stack made.
  if (step.done === true) {
    return step.value as T;
  }

  const stack: Reads<unknown>[] = [reads];

  for (;;) {
    if (!step.done) {
      stack.push(readScript(step.value.text, step.value.piece, step.value.reading));
    } else if (stack.length === 1) {
      return step.value as T;
    } else {
      stack.pop();
    }
    step = stack.at(-1)!.next();
  }
}

// Text whose words count in every role, as a string or template code.
function readWords(text: string, reading: Reading): void {
  if (text.trim() === "") {
    return;
  }
  reading.classText.push(text);
  for (const word of findWords(text)) {
    addElement(word.toLowerCase(), reading);
    reading.ids.add(word);
    reading.attributes.add(word);
  }
}

/* What a Markdown processor writes classes in: a list in braces, as `{.lead #intro}` or Kramdown's
   `{: .lead}`, told from other braces by a `.name`, a `#name`, or a `name=`, and the name that opens
   a container, as in `::: warning`. */
const ATTRIBUTE_LIST = /\{:?([^{}\n]*)\}/g;
const LISTED = /(?:^|\s)[.#][\w-]|[\w-]=/;
const LIST_MARK = /(^|\s)[.#](?=\S)/g;
const CONTAINER = /^[ \t>]*:{3,}[ \t]*\{?\.?([\w-]+)/gm;
// The classes VitePress gives every container, a `<div>` or, for `::: details`, a `<details>`, and its title.
const CONTAINER_CLASSES = "custom-block custom-block-title";

/* What a Markdown renderer adds for syntax a file writes, each found by a
   search for the syntax alone, since each renderer names its own classes and
   the file never says which one reads it: a fenced block's language, GitHub's
   `> [!NOTE]`, and `[^1]`. */
const FENCE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?:`{3,}|~{3,})[ \t]*([^\s`~{:,]+)/gm;
const ALERT = /^[ \t]*>[ \t>]*\[!(\w+)\]/gm;
const FOOTNOTE = /\[\^[^\]\s]/;
// GitHub's, and remark's and markdown-it's plugins'. VitePress makes a container of an alert.
const alertClasses = (type: string): string =>
  `markdown-alert markdown-alert-title octicon markdown-alert-${type} ${type} ${CONTAINER_CLASSES} github-alert`;
const ALERT_ELEMENTS = ["div", "svg", "path"];
// Those of remark and GitHub, markdown-it, goldmark, kramdown, and Python-Markdown.
const FOOTNOTE_CLASSES =
  "footnotes footnote-ref footnote-backref data-footnote-backref sr-only " +
  "footnotes-sep footnotes-list footnote-item footnote reversefootnote";
const FOOTNOTE_ELEMENTS = ["sup", "section", "div"];
const FOOTNOTE_ATTRIBUTES = [
  "data-footnotes",
  "data-footnote-ref",
  "data-footnote-backref",
  "aria-describedby",
  "role",
];

function readMarkdownExtensions(text: string, reading: Reading): void {
  for (const [, language] of text.matchAll(FENCE)) {
    reading.classText.push(`language-${language}`);
  }
  for (const [, type] of text.matchAll(ALERT)) {
    reading.classText.push(alertClasses(type!.toLowerCase()));
    for (const element of ALERT_ELEMENTS) {
      reading.elements.add(element);
    }
  }
  if (FOOTNOTE.test(text)) {
    reading.classText.push(FOOTNOTE_CLASSES);
    reading.ids.add("footnote-label");
    for (const element of FOOTNOTE_ELEMENTS) {
      reading.elements.add(element);
    }
    for (const attribute of FOOTNOTE_ATTRIBUTES) {
      reading.attributes.add(attribute);
    }
  }
}

function readMarkdownClasses(text: string, reading: Reading): void {
  for (const [, list] of text.matchAll(ATTRIBUTE_LIST)) {
    if (LISTED.test(list!)) {
      readWords(list!.replace(LIST_MARK, "$1"), reading);
    }
  }
  for (const [, name] of text.matchAll(CONTAINER)) {
    reading.classText.push(`${name} ${CONTAINER_CLASSES}`);
    for (const element of name === "details" ? ["details", "summary"] : ["div"]) {
      reading.elements.add(element);
    }
  }
}

function readMarkdown(text: string, piece: Piece, reading: Reading, syntax: MarkupSyntax): void {
  let body = text;
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);

  if (front !== null) {
    readWords(front[1]!, reading);
    body = text.slice(front[0].length);
  }
  for (const element of MARKDOWN_ELEMENTS) {
    reading.elements.add(element);
  }
  readMarkdownClasses(body, reading);
  readMarkdownExtensions(body, reading);
  readMarkup(body, within(piece, text.length - body.length), reading, syntax, false);
}

// The template code of `syntax` that starts at `at`, if any.
function codeAt(text: string, at: number, syntax: MarkupSyntax, piece: Piece) {
  if (!isMarked(syntax.units, text, at, CODE)) {
    return undefined;
  }
  for (const code of syntax.code) {
    const match = code.match(text, at, piece);

    if (match !== undefined) {
      return { ...match, prints: code.prints };
    }
  }

  return undefined;
}

// Match only whole, ordinary tags. A binding, entity, or template expression
// in a class value needs the full attribute reader.
const PLAIN_TAG = /<\/?([a-z][a-z0-9]*)(?:\s+class=(["'])([\w .:/-]*)\2)?\s*\/?>/y;

// Skip the script generator and template search for a tag with at most a literal class.
function readPlainTag(text: string, start: number, reading: Reading): number | undefined {
  PLAIN_TAG.lastIndex = start;
  const tag = PLAIN_TAG.exec(text);

  if (tag === null) {
    return undefined;
  }
  const name = tag[1]!;

  if (name === "script" || name === "style" || name === "component" || DERIVED_CLASSES.has(name)) {
    return undefined;
  }
  addElement(name, reading);
  if (tag[3] !== undefined) {
    reading.attributes.add("class");
    reading.classText.push(tag[3]);
  }

  return PLAIN_TAG.lastIndex;
}

function readMarkup(
  text: string,
  piece: Piece,
  reading: Reading,
  syntax: MarkupSyntax,
  scriptFrontMatter: boolean,
): void {
  let i = 0;

  if (scriptFrontMatter) {
    const front = /^\s*---\r?\n([\s\S]*?)\r?\n---/d.exec(text);

    if (front !== null) {
      runReads(readScript(front[1]!, within(piece, front.indices![1]![0]), reading));
      i = front[0].length;
    }
  }

  while (i < text.length) {
    // Each branch reads from a stop, so the text up to the next is skipped at once.
    while (i < text.length && !isMarked(syntax.units, text, i, STOP)) {
      i++;
    }
    if (i === text.length) {
      return;
    }
    if (text.startsWith("<!--", i)) {
      const end = endOf(text, "-->", i + 4);

      readBlockSettings(text.slice(i, end), within(piece, i), reading, syntax);
      i = end;
      continue;
    }
    if (text[i] === "<") {
      const end = readPlainTag(text, i, reading);

      if (end !== undefined) {
        i = end;
        continue;
      }
    }

    const code = codeAt(text, i, syntax, piece);

    if (code !== undefined) {
      if (code.prints?.when.test(text.slice(i, code.end)) === true) {
        reading.components.add(code.prints.as);
      }
      readWords(text.slice(code.from, code.to), reading);
      i = code.end;
    } else if (syntax.scriptBraces && text[i] === "{") {
      const end = skipBraces(text, i, piece);

      // Svelte's `{@html}`, the one tag of its own that prints markup.
      if (text.startsWith("{@html", i)) {
        reading.components.add("{@html}");
      }
      readWords(text.slice(i + 1, end - 1), reading);
      i = end;
    } else if (text[i] === "<" && /[A-Za-z/.]/.test(text[i + 1] ?? "")) {
      i = runReads(readTag(text, i, { reading, syntax, piece }));
    } else {
      i++;
    }
  }
}

// A WordPress block, whose settings are JSON in a comment, as `<!-- wp:post-title {"className":"big-title"} /-->`.
const BLOCK = /^<!--\s+wp:[^]*-->$/;
const BLOCK_CLASS = /"className"\s*:\s*(?=")/g;
// What JSON writes with a backslash that a class name may need: WordPress writes `&`, `<`, `>`, `"`, and `--` by number.
const JSON_ESCAPE = /\\(?:u([\da-f]{4})|(["\\/]))/gi;

/* Reads the classes in a WordPress block's settings, which WordPress writes on
   the element it renders. Any other comment shows nothing. The settings are
   searched rather than parsed, since a theme's PHP may write part of them. */
function readBlockSettings(comment: string, piece: Piece, reading: Reading, syntax: MarkupSyntax): void {
  if (!BLOCK.test(comment)) {
    return;
  }
  BLOCK_CLASS.lastIndex = 0;
  while (BLOCK_CLASS.test(comment)) {
    const start = BLOCK_CLASS.lastIndex;
    let end = endOfQuoted(comment, start, syntax, piece);

    while (comment[end - 2] === "\\" && end < comment.length) {
      end = endOfQuoted(comment, end - 1, syntax, piece);
    }

    const value = comment.slice(start + 1, end - 1);

    readCodeIn(value, syntax, { reading, piece: within(piece, start + 1) });
    reading.attributes.add("class");
    reading.classText.push(
      value.replace(
        JSON_ESCAPE,
        (_, hex?: string, char?: string) => char ?? String.fromCharCode(Number.parseInt(hex!, 16)),
      ),
    );
    // Past the value, so settings PHP never closes are not read again from each key.
    BLOCK_CLASS.lastIndex = end;
  }
}

// An attribute name as some syntax writes it: HTML's, and Vue's, Svelte's, Alpine's, Astro's, and Angular's bindings and directives.
const ATTRIBUTE_NAME = /^[\w@:.#*|[\]()-]+$/;

/* The index past the name of the tag at `start`, or `start` when none starts
   there: a letter and then `\w`, `:`, `.`, or `-`, or for a component, any of
   them first. Told code unit by code unit, once for each tag. */
function endOfTagName(text: string, start: number, isComponent: boolean): number {
  let i = start;

  for (; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    const isLetter = (unit >= 97 && unit <= 122) || (unit >= 65 && unit <= 90);

    // `0` to `9`, and `:` after them, `_`, `.`, and `-`.
    if (
      !isLetter &&
      !((i > start || isComponent) && ((unit >= 48 && unit <= 58) || unit === 95 || unit === 46 || unit === 45))
    ) {
      break;
    }
  }

  return i;
}

// Whether `char`, one code unit, is what `\s` matches, told at once for the printable ASCII most text holds.
function isSpace(char: string): boolean {
  return char === " " || ((char < "!" || char > "~") && char !== "" && /\s/.test(char));
}

// The index of the first character from `start` that is no space, or `end`, or the end of the text.
function afterSpaces(text: string, start: number, end: number): number {
  const last = Math.min(end, text.length);
  let i = start;

  while (i < last && isSpace(text[i]!)) {
    i++;
  }

  return i;
}

// How a tag is read: into what, by which syntax, and where its text stands in its file.
interface TagRead {
  readonly reading: Reading;
  readonly syntax: MarkupSyntax;
  readonly piece: Piece;
}

/* The index in `text` of the first `</element`, in any case, from `from`, or
   -1 when the text holds none: found among the places in the whole file, listed
   the first time an element asks, so a file of `<script>`s nested in one
   another's code is searched once, not once for each. */
function closingAfter(element: string, text: string, from: number, piece: Piece): number {
  const { closings } = piece.file;
  let places = closings.get(element);

  if (places === undefined) {
    places = [...piece.file.text.matchAll(new RegExp(`</${element}`, "gi"))].map((match) => match.index);
    closings.set(element, places);
  }

  const start = piece.at + from;
  let low = 0;
  let high = places.length;

  while (low < high) {
    const middle = (low + high) >>> 1;

    if (places[middle]! < start) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  const place = places[low];

  return place !== undefined && place + element.length + 2 <= piece.at + text.length ? place - piece.at : -1;
}

// Adds the classes a component builds from `base`, as `fade-enter-active` from `fade`.
function addDerived(base: string, ends: readonly string[], reading: Reading): void {
  reading.classText.push(ends.map((end) => `${base}-${end}`).join(" "));
}

/* Reads the tag at `start`, and after it the content of a `<script>`, a
   `<style>`, or a `<template>` in another language, whose words count. Returns
   the index past what it read. Template code stands anywhere in a tag and in
   its values, and is read as words. A name no attribute syntax
   explains, as `@class(['p-4', 'bold' => $on])`, is read as words too, never
   skipped, and the tag goes on after it. `piece` places the text in its file. */
function* readTag(text: string, start: number, how: TagRead): Reads<number> {
  const { reading, syntax, piece } = how;
  const isClosing = text[start + 1] === "/";
  const nameStart = start + (isClosing ? 2 : 1);
  const component = syntax.componentStart?.test(text[nameStart] ?? "") === true;
  const nameEnd = endOfTagName(text, nameStart, component);

  if (nameEnd === nameStart) {
    return start + 1;
  }

  const name = text.slice(nameStart, nameEnd);
  const element = name.toLowerCase();

  if (!component) {
    addElement(element, reading);
  }
  if (!isClosing && (component || LOWERCASE_COMPONENT.test(name)) && !RENDERS_NOTHING.has(name)) {
    reading.components.add(name);
  }

  let i = nameStart + name.length;
  let type = "";
  let lang = "";
  const derived = isClosing ? undefined : DERIVED_CLASSES.get(name);
  // The names the prop holds: its value, or when code sets it, each one the code writes as text.
  let bases = derived?.fallback === undefined ? [] : [derived.fallback];

  while (i < text.length && text[i] !== ">") {
    if (text[i] === "/" || isSpace(text[i]!)) {
      i++;
      continue;
    }

    const code = codeAt(text, i, syntax, piece);

    if (code !== undefined) {
      readWords(text.slice(code.from, code.to), reading);
      i = code.end;
      continue;
    }
    if (text[i] === "{") {
      // A spread or a shorthand, as `{...props}` or Svelte's `{value}`.
      const end = skipBraces(text, i, piece);

      if (syntax.scriptBraces) {
        const expression = text.slice(i + 1, end - 1);

        if (
          (syntax === SVELTE || syntax === ASTRO) &&
          /^\s*[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*\s*$/u.test(expression)
        ) {
          readAttribute(expression.trim(), undefined, false, reading, syntax);
        } else {
          yield { text: expression, piece: within(piece, i + 1), reading };
        }
      } else {
        readWords(text.slice(i + 1, end - 1), reading);
      }
      i = end;
      continue;
    }

    const nameEnd = endOfAttributeName(text, i, syntax, piece);
    const attribute = text.slice(i, nameEnd);
    let value: string | undefined;
    // Where the value starts in the text.
    let valueAt = 0;
    let isCode = false;

    i = nameEnd;

    // An `=` after up to 63 spaces, as a value's.
    const equals = afterSpaces(text, i, i + 64);

    if (equals < i + 64 && text[equals] === "=") {
      i = equals + 1;
      while (isSpace(text[i] ?? "")) {
        i++;
      }

      const quote = text[i];

      if (quote === "{" && syntax.scriptBraces) {
        const end = skipBraces(text, i, piece);

        valueAt = i + 1;
        value = text.slice(valueAt, end - 1);
        isCode = true;
        i = end;
      } else {
        const end = endOfValue(text, i, syntax, piece);
        const isQuoted = quote === '"' || quote === "'";

        valueAt = isQuoted ? i + 1 : i;
        value = text.slice(valueAt, isQuoted && text[end - 1] === quote ? end - 1 : end);
        readCodeIn(value, syntax, { reading, piece: within(piece, valueAt) });
        i = end;
      }
    }

    if (ATTRIBUTE_NAME.test(attribute)) {
      const script = readAttribute(attribute, value, isCode, reading, syntax);

      // A script's or a stylesheet's text is no markup, as the JSON-LD a page writes.
      if (value !== undefined && HTML_ATTRIBUTES.has(attribute) && element !== "script" && element !== "style") {
        reading.components.add(attribute);
      }

      if (script !== undefined) {
        yield { text: script, piece: within(piece, valueAt), reading };
      }
    } else {
      readWords(attribute, reading);
      if (value !== undefined) {
        readWords(value, reading);
      }
    }
    if (value !== undefined && attribute.length === 4 && attribute.toLowerCase() === "type") {
      type = value.trim();
    } else if (value !== undefined && attribute === "lang") {
      lang = value.trim();
    }
    if (derived !== undefined && attribute.replace(/^(?::|v-bind:)/, "") === derived.prop) {
      const isText = !isCode && attribute === derived.prop && TRANSITION_NAME.test(value?.trim() ?? "");

      bases = isText ? [value!.trim()] : Array.from((value ?? "").matchAll(QUOTED_NAME), (match) => match[2]!);
      if (derived.isObject === true) {
        bases.push(derived.fallback!);
      }
    }
  }
  i++;
  if (derived !== undefined) {
    for (const base of bases) {
      addDerived(base, derived.ends, reading);
    }
  }
  if (
    syntax.templateLang === true &&
    !isClosing &&
    element === "template" &&
    !/^(?:html)?$/i.test(lang) &&
    text[i - 2] !== "/"
  ) {
    const close = closingAfter(element, text, i, piece);
    const end = close === -1 ? text.length : close;

    // Its words tell no component from an element, so it may render any.
    reading.components.add(`<template lang="${lang}">`);
    readWords(text.slice(i, end), reading);

    return end;
  }
  if (!isClosing && (element === "script" || element === "style") && text[i - 2] !== "/") {
    const close = closingAfter(element, text, i, piece);
    const end = close === -1 ? text.length : close;

    if (element === "script") {
      if (JS_TYPE.test(type)) {
        yield { text: text.slice(i, end), piece: within(piece, i), reading };
      } else {
        readWords(text.slice(i, end), reading);
      }
    }

    return end;
  }

  return i;
}

/* The index past the attribute name at `start`: to a space, `=`, `>`, or `/`,
   or template code, and past each parenthesis to the one that closes it, with
   the strings inside, so `@if($a > 1)` is one name. */
function endOfAttributeName(text: string, start: number, syntax: MarkupSyntax, piece: Piece): number {
  let i = start;

  while (i < text.length) {
    const char = text[i]!;

    if (char === "=" || char === ">" || char === "/" || isSpace(char)) {
      break;
    }
    if (i > start && codeAt(text, i, syntax, piece) !== undefined) {
      break;
    }
    // Template directives can contain comparisons such as @if($a > 1).
    // JSX expressions have braces. Looking for a closing parenthesis in a
    // malformed JSX attribute scans the rest of the file for each tag (#1109).
    if (char === "(" && syntax !== JSX) {
      i = endOfParens(text, i);
    } else if (char === '"' || char === "'") {
      i = endOfQuoted(text, i, syntax, piece);
    } else {
      i++;
    }
  }

  return i === start ? start + 1 : i;
}

/* The index past the attribute value at `start`, quoted or not, stepping over
   template code inside it, so `class="<?php echo "a"; ?> b"` ends at its last quote. */
function endOfValue(text: string, start: number, syntax: MarkupSyntax, piece: Piece): number {
  if (text[start] === '"' || text[start] === "'") {
    return endOfQuoted(text, start, syntax, piece);
  }

  let i = start;

  while (i < text.length && text[i] !== ">" && !isSpace(text[i]!)) {
    i = codeAt(text, i, syntax, piece)?.end ?? i + 1;
  }

  return i;
}

// The index past the quoted text at `start`, stepping over template code inside it.
function endOfQuoted(text: string, start: number, syntax: MarkupSyntax, piece: Piece): number {
  const quote = text[start]!;
  const { codeStarts } = syntax;
  let i = start + 1;

  for (;;) {
    const close = text.indexOf(quote, i);

    if (close === -1) {
      return text.length;
    }

    /* Searched in the quoted text alone, so a file of many values is not
       searched to its end for each, and by a regular expression, which
       passes a long class value faster than a test of each character. */
    const inside = text.slice(i, close);
    let code;

    for (let at = 0; codeStarts !== undefined && code === undefined; at += 1) {
      codeStarts.lastIndex = at;

      const start = codeStarts.exec(inside);

      if (start === null) {
        break;
      }
      at = start.index;
      code = codeAt(text, i + at, syntax, piece);
    }
    if (code === undefined) {
      return close + 1;
    }
    i = code.end;
  }
}

// Reads the template code inside an attribute's value as words, as `href="<?= url('x') ?>"`.
function readCodeIn(value: string, syntax: MarkupSyntax, into: { reading: Reading; piece: Piece }): void {
  const { reading, piece } = into;
  const isBraced = syntax.scriptBraces && value.includes("{");

  if (!isBraced && (syntax.codeStarts === undefined || value.search(syntax.codeStarts) === -1)) {
    return;
  }

  let from = 0;

  for (let i = 0; i < value.length; i++) {
    const code = codeAt(value, i, syntax, piece);

    if (code !== undefined) {
      notePrefix(value.slice(from, i), reading);
      readWords(value.slice(code.from, code.to), reading);
      i = code.end - 1;
      from = code.end;
    } else if (isBraced && value[i] === "{") {
      // An expression inside a quoted value, as Svelte's `class="tone-{tone}"`.
      notePrefix(value.slice(from, i), reading);
      from = i + 1;
    }
  }
}

// The index past the `)` that closes the `(` at `start`, past the strings inside, or the end of the text.
function endOfParens(text: string, start: number): number {
  let depth = 0;

  for (let i = start; i < text.length; i++) {
    const char = text[i];

    if (char === '"' || char === "'") {
      const close = text.indexOf(char, i + 1);

      i = close === -1 ? text.length : close;
    } else if (char === "(") {
      depth++;
    } else if (char === ")" && --depth === 0) {
      return i + 1;
    }
  }

  return text.length;
}

// The character references a class name may need in HTML, by number, or by the names of the characters HTML reserves.
const REFERENCE = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos));/gi;
const RESERVED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/* `value` as the browser reads it, with the `&` of `class="[&amp;_p]:mt-0"`. A
   number no character has stays as written, since a reader never fails. */
function decoded(value: string): string {
  if (!value.includes("&")) {
    return value;
  }

  return value.replace(REFERENCE, (written, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) {
      return RESERVED[name.toLowerCase()]!;
    }

    const code = decimal === undefined ? Number.parseInt(hex!, 16) : Number(decimal);

    return code <= 0x10_ff_ff ? String.fromCodePoint(code) : written;
  });
}

/* Reads an attribute, and returns its value when it holds script, for the tag
   to ask for it to be read: a function rather than a reader, since a tag of
   many attributes made one of each. */
function readAttribute(
  attribute: string,
  value: string | undefined,
  isCode: boolean,
  reading: Reading,
  syntax: MarkupSyntax,
): string | undefined {
  reading.attributes.add(attribute);
  reading.attributes.add(boundAttribute(attribute));

  // Svelte's `class:name` and Angular's `[class.name]` name a class themselves; most attributes start otherwise.
  const named =
    (attribute.startsWith("class:") && (attribute !== "class:list" || syntax === SVELTE)) ||
    attribute.startsWith("[class.") ||
    attribute.startsWith("bind-class.")
      ? /^(?:class:|(?:\[|bind-)class\.)([^\]]+)\]?$/.exec(attribute)?.[1]
      : undefined;

  if (named !== undefined) {
    reading.classText.push(named);
  }
  if (value === undefined) {
    return undefined;
  }

  const isClass = named === undefined && CLASS_ATTRIBUTE.test(attribute);
  const isScript =
    isCode ||
    (isClass
      ? CLASS_EXPRESSION.test(attribute)
      : named !== undefined || (CODE_ATTRIBUTE.test(attribute) && !ALPINE_TRANSITION.test(attribute)));

  if (isScript) {
    // A value in braces writes no character reference.
    const text = isCode ? value : decoded(value);

    // The script is read as the file places it, so each string it writes encoded counts as classes on its own.
    if (text !== value) {
      reading.classText.push(text.replaceAll(/["'`]/g, " "));
    }

    return value;
  }
  if (isClass || ALPINE_TRANSITION.test(attribute)) {
    reading.classText.push(decoded(value));
  } else if (attribute.toLowerCase() === "id") {
    readId(decoded(value), reading);
  } else if (!NO_CLASSES.has(attribute.toLowerCase()) && !NO_CLASSES_PREFIX.test(attribute)) {
    reading.classText.push(decoded(value));
  }

  return undefined;
}

// A binding may set an attribute directly, a DOM property, or just one class or style.
function boundAttribute(attribute: string): string {
  if (attribute.startsWith(":") || attribute.startsWith("v-bind:") || attribute.startsWith("x-bind:")) {
    const name = attribute.slice(attribute.indexOf(":") + 1);

    return reflectedAttribute(name.split(".", 1)[0]!);
  }
  const name =
    attribute.startsWith("[") && attribute.endsWith("]")
      ? attribute.slice(1, -1)
      : attribute.startsWith("bind-")
        ? attribute.slice(5)
        : attribute;

  if (name !== attribute && name.startsWith("attr.")) {
    return name.slice(5).toLowerCase();
  }
  if (name === "ngClass" || name.startsWith("class:") || (name !== attribute && name.startsWith("class."))) {
    return "class";
  }
  if (name === "ngStyle" || name.startsWith("style:") || (name !== attribute && name.startsWith("style."))) {
    return "style";
  }

  return reflectedAttribute(name);
}

function readId(value: string, reading: Reading): void {
  if (/[{<]/.test(value)) {
    // An id printed by template code, as `{{ id }}`: its words may be anything.
    readWords(value, reading);
  } else if (value.trim() !== "") {
    reading.ids.add(value.trim());
  }
}

// An identifier, or a keyword, matched where it starts.
const SCRIPT_WORD = /[\p{ID_Continue}$\u200c\u200d]+/uy;
const SCRIPT_START = /[\p{ID_Start}$_]/uy;

function startsWord(text: string, at: number): boolean {
  SCRIPT_START.lastIndex = at;
  return SCRIPT_START.test(text);
}

function startsJsx(next: string | undefined, previous: string): boolean {
  return next === "/" || (JSX_BEFORE.has(previous) && /[A-Za-z>]/.test(next ?? ""));
}

function isUpdate(char: string, next: string | undefined): boolean {
  return (char === "+" || char === "-") && next === char;
}

// A property such as `row.case` is no keyword. The parentheses of `for await` still head a statement.
function wordToken(word: string, previous: string): string {
  if (previous === ".") {
    return `.${word}`;
  }

  return previous === "for" && word === "await" ? previous : word;
}

// The same tokens decide whether a slash divides in a script and when looking for its closing brace.
function symbolToken(char: string, previous: string, open: string[]): string {
  if ("{([".includes(char)) {
    open.push(char === "(" && HEADED.has(previous) ? HEAD_END : char);
  } else if ("})]".includes(char) && open.pop() === HEAD_END) {
    return HEAD_END;
  } else if (char === "!" && !REGEX_BEFORE.has(previous)) {
    // TypeScript's postfix non-null assertion, as in `count! / 2`.
    return "postfix";
  }

  return isSpace(char) ? previous : char;
}

function* readScript(text: string, piece: Piece, reading: Reading): Reads {
  // The brackets open where `i` stands, so a shorthand key is told from an argument or an array item.
  const open: string[] = [];
  const jsx: JsxPass = { piece, unclosed: new Map() };
  // The transitions being set where `i` stands, each with the brackets open around it.
  const transitions: { readonly depth: number; readonly ends: readonly string[] }[] = [];
  const startTransition = (depth: number) => {
    addDerived(VUE_TRANSITION.fallback, VUE_ENDS, reading);
    transitions.push({ depth, ends: VUE_ENDS });
  };
  const nameTransition = (name: string) => {
    const transition = transitions.at(-1);

    if (transition !== undefined && TRANSITION_NAME.test(name)) {
      addDerived(name, transition.ends, reading);
    }
  };
  // The token before `i`: a character, a word, with its `.` when it is a property, or a name for what it ends.
  let previous = "";
  let i = 0;

  while (i < text.length) {
    const char = text[i]!;

    if (text.startsWith("//", i)) {
      i = endOf(text, "\n", i);
    } else if (text.startsWith("/*", i)) {
      i = endOf(text, "*/", i + 2);
    } else if (char === "/" && REGEX_BEFORE.has(previous)) {
      // A regular expression, where an expression starts: `/` there cannot divide.
      i = endOfRegex(text, i);
      previous = "regex";
    } else if (char === '"' || char === "'" || char === "`") {
      const end = char === "`" ? yield* readTemplateLiteral(text, i, { reading, piece }) : endOfString(text, i);
      const value = text.slice(i + 1, end - 1);

      if (char !== "`") {
        readWords(value, reading);

        const plus = afterSpaces(text, end, end + 64);

        if (plus < end + 64 && text[plus] === "+") {
          // A string the code adds to, as `"btn-" + kind`.
          notePrefix(value, reading);
        }
      }
      nameTransition(value);
      if (TRANSITION_SETTING.test(value)) {
        const after = text.slice(end);

        if ((previous === "{" || previous === ",") && /^\s*:/.test(after)) {
          startTransition(open.length);
        } else if (previous === "[") {
          // `to.meta["pageTransition"].name = "page"` belongs to the scope outside the brackets.
          const close = /^\s*\]/.exec(after);

          if (close !== null && SETS_TRANSITION.test(after.slice(close[0].length))) {
            startTransition(open.length - 1);
          }
        }
      }
      i = end;
      previous = "string";
    } else if (char === "<" && startsJsx(text[i + 1], previous)) {
      i = yield* readJsx(text, i, reading, jsx);
      previous = ">";
    } else if (startsWord(text, i)) {
      SCRIPT_WORD.lastIndex = i;

      const word = SCRIPT_WORD.exec(text)![0];
      const after = text.slice(i + word.length);
      const added = ADDED_CLASSES.get(word);

      if (added !== undefined) {
        // As `NavLink` in an import that renames it, or in `styled(NavLink)`.
        reading.classText.push(added);
      }

      if (word === "dataset") {
        // `dataset.state`, or `dataset["state"]` with the name quoted in brackets.
        const match =
          /^\s*(?:\.\s*([\p{ID_Continue}$\u200c\u200d]+)|\[\s*(["'`])([\p{ID_Continue}$\u200c\u200d]+)\2\s*\])/u.exec(
            after,
          );
        const property = match?.[1] ?? match?.[3];

        if (property !== undefined) {
          reading.attributes.add(`data-${property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`);
        }
      } else if (
        previous === "." ||
        ((previous === "{" || previous === ",") &&
          (/^\s*:(?!:)/.test(after) || (open.at(-1) === "{" && /^\s*(?:[,}]|$)/.test(after))))
      ) {
        /* A property, as a CSS module's `styles.card` or an element's `el.hidden`, or an object
           key, as `switch` in `clsx({ switch: isOn })`, `disabled` in `h("button", { disabled: on })`,
           or the shorthand `disabled` in `clsx({ active: on, disabled })`. */
        reading.attributes.add(reflectedAttribute(word));
        reading.classText.push(word);
      }
      for (const element of madeElements(word, previous)) {
        reading.elements.add(element);
      }
      i += word.length;
      if (TRANSITION_SETTING.test(word) && SETS_TRANSITION.test(after)) {
        startTransition(open.length);
      }

      const component = previous === "(" ? TRANSITION_COMPONENT.exec(word) : null;
      const next = component === null ? undefined : /^\s*([,)])/.exec(after);

      if (component !== null && next) {
        const { fallback, ends } = component[1] === undefined ? VUE_TRANSITION : VUE_TRANSITION_GROUP;

        addDerived(fallback, ends, reading);
        if (next[1] === ",") {
          // Its props, the next argument, name it.
          transitions.push({ depth: open.length, ends });
          i += next[0].length;
          previous = ",";
          continue;
        }
      }
      previous = wordToken(word, previous);
    } else if (isUpdate(char, text[i + 1])) {
      previous = char + char;
      i += 2;
    } else {
      previous = symbolToken(char, previous, open);
      const lowest = char === "," || char === ";" ? open.length : open.length + 1;

      while (transitions.length > 0 && transitions.at(-1)!.depth >= lowest) {
        transitions.pop();
      }
      i++;
    }
  }
}

/* What reading the JSX of one text reuses: where the text stands in its file,
   and for each `<` that children read to the end without closing passed, how
   many of the elements open there the code from it on closes at most. Children
   that reach that `<` with more open never close either, so what follows is
   not read again. */
interface JsxPass {
  readonly piece: Piece;
  readonly unclosed: Map<number, number>;
}

/* Reads the JSX tag at `start` and, for an opening one, its children to the
   tag that closes it, reading their text as nothing and the code in each `{…}`
   as script. Returns the index past what it read. An opening tag never closed,
   as TypeScript's `<T,>(x: T) => x` or `<Foo>bar`, is read alone, and the code
   after it is read as script, so its children are read only once the tag that
   closes it is found: read before, each unclosed tag in their code would read
   the code after it twice, and tags nested so would take exponential time. */
function* readJsx(text: string, start: number, reading: Reading, pass: JsxPass): Reads<number> {
  const isFragment = text[start + 1] === ">";
  const { piece } = pass;
  const tagEnd = isFragment ? start + 2 : yield* readTag(text, start, { reading, syntax: JSX, piece });

  if (!isFragment && (text[start + 1] === "/" || text[tagEnd - 2] === "/")) {
    return tagEnd;
  }

  // Where each child tag and `{…}` starts, and the index past it.
  const parts: [number, number][] = [];
  // Each `<` the children pass, with the depth there.
  const passed: [number, number][] = [];
  let depth = 1;
  let lowest: number | undefined;
  let i = tagEnd;

  while (i < text.length) {
    if (text[i] === "<") {
      const closes = pass.unclosed.get(i);

      if (closes !== undefined && closes < depth) {
        // What follows was read before and closes too few elements to close this one.
        lowest = depth - closes;
        break;
      }
      passed.push([i, depth]);
    }
    if (text[i] === "{") {
      const end = skipBraces(text, i, piece);

      parts.push([i, end]);
      i = end;
    } else if (text.startsWith("<>", i)) {
      depth++;
      i += 2;
    } else if (text.startsWith("</>", i)) {
      depth--;
      i += 3;
    } else if (text[i] === "<" && /[A-Za-z/]/.test(text[i + 1] ?? "")) {
      const end = endOfTag(text, i, piece);

      parts.push([i, end]);
      if (text[i + 1] === "/") {
        depth--;
      } else if (text[end - 2] !== "/") {
        depth++;
      }
      i = end;
    } else {
      i++;
    }
    if (depth === 0) {
      const children = emptyReading(reading.prefixes, reading.components);

      for (const [at, end] of parts) {
        if (text[at] === "{") {
          yield { text: text.slice(at + 1, end - 1), piece: within(piece, at + 1), reading: children };
        } else {
          yield* readTag(text, at, { reading: children, syntax: JSX, piece });
        }
      }
      for (const part of children.classText) {
        reading.classText.push(part);
      }
      for (const role of ["elements", "ids", "attributes"] as const) {
        for (const name of children[role]) {
          reading[role].add(name);
        }
      }

      return i;
    }
  }

  lowest ??= depth;
  for (const [at, depthAt] of passed.toReversed()) {
    lowest = Math.min(lowest, depthAt);
    pass.unclosed.set(at, depthAt - lowest);
  }

  return tagEnd;
}

// The index past the JSX tag at `start`, as `readTag` reads it, reading nothing.
function endOfTag(text: string, start: number, piece: Piece): number {
  const reads = readTag(text, start, { reading: emptyReading(), syntax: JSX, piece });
  let step = reads.next();

  while (!step.done) {
    step = reads.next();
  }

  return step.value;
}

// Reads a template literal's text as words and the code in each `${…}`, and returns the index past it.
function* readTemplateLiteral(text: string, start: number, into: { reading: Reading; piece: Piece }): Reads<number> {
  const { reading, piece } = into;
  let i = start + 1;
  let from = i;

  while (i < text.length && text[i] !== "`") {
    if (text[i] === "\\") {
      i += 2;
    } else if (text.startsWith("${", i)) {
      readWords(text.slice(from, i), reading);
      notePrefix(text.slice(from, i), reading);

      const end = skipBraces(text, i + 1, piece);

      yield { text: text.slice(i + 2, end - 1), piece: within(piece, i + 2), reading };
      i = end;
      from = i;
    } else {
      i++;
    }
  }
  readWords(text.slice(from, i), reading);

  return i + 1;
}

/* The index past the string at `start`. A string ends at a newline too, as
   no JavaScript string spans lines unescaped, so an apostrophe in JSX text,
   as in `don't`, reads to the end of its line, not of the file. */
function endOfString(text: string, start: number): number {
  const quote = text[start];

  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "\\") {
      i++;
    } else if (text[i] === quote || text[i] === "\n") {
      return i + 1;
    }
  }

  return text.length;
}

/* The index past the `}` that closes the `{` at `start`, past strings, template
   literals, regular expressions, and comments inside, and the code in each
   template literal's `${…}`.
   What is open nests on a stack of its own, so code nested deep reads without
   deepening the call stack. Where each `{` read as code closes is kept in the
   file's memo, so a `{` inside, read again as the piece it opens, and a `{`
   read before, passed, are told at once: code nested deep is searched once,
   not once for each level. */
function skipBraces(text: string, start: number, piece: Piece): number {
  const known = knownEnd(text, start, piece);

  if (known !== undefined) {
    return known;
  }

  const { braceEnds } = piece.file;
  // What is open around the code being read, innermost last: each `{` by its index, or a template literal.
  const open: number[] = [];
  // Up to where a `/` starts no regular expression, as one before it found nothing that closes it.
  let dividesTo = 0;
  let previous = "";
  const groups: string[] = [];
  let inTag = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i]!;

    if (open.at(-1) === TEMPLATE_LITERAL) {
      if (char === "\\") {
        i++;
      } else if (char === "$" && text[i + 1] === "{") {
        // Braces, whose `{` comes next and is read as code.
        i = openBrace(text, i + 1, { piece, open });
        previous = "{";
      } else if (char === "`") {
        open.pop();
        previous = "string";
      }
    } else if (char === '"' || char === "'") {
      i = endOfString(text, i) - 1;
      previous = "string";
    } else if (char === "/" && text[i + 1] === "/") {
      i = endOf(text, "\n", i) - 1;
    } else if (char === "/" && text[i + 1] === "*") {
      i = endOf(text, "*/", i + 2) - 1;
    } else if (char === "/" && i >= dividesTo && REGEX_BEFORE.has(previous)) {
      const end = endOfRegex(text, i);

      if (text[end - 1] === "/" && end > i + 1) {
        i = end - 1;
        previous = "regex";
      } else {
        dividesTo = end;
      }
    } else if (char === "`") {
      open.push(TEMPLATE_LITERAL);
    } else if (char === "{") {
      i = openBrace(text, i, { piece, open });
      previous = text[i]!;
    } else if (char === "}" && open.length > 0) {
      braceEnds.set(piece.at + open.pop()!, piece.at + i + 1);
      if (open.length === 0) {
        return i + 1;
      }
      previous = "}";
    } else if (char === "<" && startsJsx(text[i + 1], previous)) {
      // A slash in `</b>` or text after `<b>` belongs to the markup.
      inTag = true;
      previous = "tag";
    } else if (char === ">" && inTag) {
      inTag = false;
      previous = "tag";
    } else if (isUpdate(char, text[i + 1])) {
      previous = char + char;
      i++;
    } else if (startsWord(text, i) || (char >= "0" && char <= "9")) {
      SCRIPT_WORD.lastIndex = i;
      const word = SCRIPT_WORD.exec(text)![0];

      previous = wordToken(word, previous);
      i += word.length - 1;
    } else {
      previous = symbolToken(char, previous, groups);
    }
  }

  // None of what is open closes before the end of this piece.
  for (const at of open) {
    if (at !== TEMPLATE_LITERAL) {
      braceEnds.set(piece.at + at, ~(piece.at + text.length));
    }
  }

  return text.length;
}

// What `open` holds for a template literal; a `{` is held by its index.
const TEMPLATE_LITERAL = -1;

/* Reads the `{` at `at`, as code: where it closes when the memo knows, or else
   opened. Returns the index of the last character read. */
function openBrace(text: string, at: number, into: { piece: Piece; open: number[] }): number {
  const known = knownEnd(text, at, into.piece);

  if (known === undefined) {
    into.open.push(at);

    return at;
  }

  return known - 1;
}

/* Where the `{` at `start` closes in `text`, when the memo knows: the index past
   its `}`, or the end of the text when it closes past it or none closes it. */
function knownEnd(text: string, start: number, piece: Piece): number | undefined {
  const end = piece.file.braceEnds.get(piece.at + start);

  if (end === undefined) {
    return undefined;
  }

  const textEnd = piece.at + text.length;

  if (end >= 0) {
    return end <= textEnd ? end - piece.at : text.length;
  }

  return ~end >= textEnd ? text.length : undefined;
}

// The index past the regular expression at `start`, whose `/` inside a `[…]` class ends nothing.
function endOfRegex(text: string, start: number): number {
  let inClass = false;

  for (let i = start + 1; i < text.length; i++) {
    const char = text[i];

    if (char === "\\") {
      i++;
    } else if (char === "\n") {
      return i;
    } else if (char === "[") {
      inClass = true;
    } else if (char === "]") {
      inClass = false;
    } else if (char === "/" && !inClass) {
      return i + 1;
    }
  }

  return text.length;
}

// The index past the first `close` from `from`, or the end of the text.
function endOf(text: string, close: string, from: number): number {
  const at = text.indexOf(close, from);

  return at === -1 ? text.length : at + close.length;
}
