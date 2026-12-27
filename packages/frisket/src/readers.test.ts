import { describe, expect, expectTypeOf, it } from "vitest";

import { findClasses, findWords } from "./classes.ts";
import {
  LANGUAGES,
  type LanguageName,
  languageOf,
  languagesOf,
  type Reader,
  type Reading,
  readByLanguage,
  readWith,
} from "./readers.ts";
import type { Config } from "./source.ts";
import { growth, MAX_GROWTH, seeded } from "./test-utils.ts";

// What `text`, as the file `file`, shows in each role; class-role text is split into its words.
function shown(file: string, text: string) {
  return rolesOf(readByLanguage(file, text));
}

function rolesOf(read: Reading) {
  return {
    classes: new Set(read.classText.flatMap((part) => [...findWords(part)])),
    elements: read.elements,
    ids: read.ids,
    attributes: read.attributes,
  };
}

describe("markup", () => {
  it.each(["svelte", "astro"])("reads shorthand attributes in .%s", (extension) => {
    const { attributes } = shown("page." + extension, "<button {disabled} { hidden } {readOnly}>Save</button>");

    expect(attributes).toEqual(new Set(["disabled", "hidden", "readOnly", "readonly"]));
  });

  it("reads class:list as a class in Svelte and as a list of classes in Astro", () => {
    expect(shown("page.svelte", "<p class:list={visible}>").classes).toEqual(new Set(["list"]));
    expect(shown("page.astro", '<p class:list={["card"]}>').classes).toEqual(new Set(["card"]));
  });

  it("reads non-ASCII properties and object keys as whole classes", () => {
    const read = readByLanguage("page.ts", "styles.café; clsx({ ação: active, 按钮 });");

    expect(read.classText).toEqual(["café", "ação", "按钮"]);
  });

  it.each(["html", "vue", "blade.php", "cshtml", "jsp", "svelte", "astro", "heex"])(
    "reads literal classes in .%s the same way with spaces around the equals sign",
    (extension) => {
      const page = "<section><h2 class='lead md:mt-2'>Title</h2><input class=\"w-1/2\" /></section>";
      const file = `page.${extension}`;
      const plain = readByLanguage(file, page);
      const spaced = readByLanguage(file, page.replaceAll(" class=", " class = "));

      expect(plain).toEqual(spaced);
      expect(plain.classText).toEqual(["lead md:mt-2", "w-1/2"]);
    },
  );

  it("shows a tag as an element, its attributes, its id, and its classes", () => {
    const read = shown("page.html", `<TABLE id="main" class="data striped" data-state="open"></TABLE>`);

    expect([...read.elements]).toEqual(["table"]);
    expect(read.ids.has("main")).toBe(true);
    expect(read.attributes).toEqual(new Set(["id", "class", "data-state"]));
    expect(read.classes).toEqual(new Set(["data", "striped", "open"]));
  });

  it.each([
    [`<table><tr><td>1</td></tr></table>`, ["table", "tr", "td", "tbody"]],
    [`<table><th>Name</th></table>`, ["table", "th", "tr", "tbody"]],
    [`<table><col span="2"><tr><td>1</td></tr></table>`, ["table", "col", "colgroup", "tr", "td", "tbody"]],
  ])("shows the element the browser adds around a table's rows in %s", (html, elements) => {
    expect(shown("page.html", html).elements).toEqual(new Set(elements));
  });

  it("shows the element the browser adds around a JSX table's rows", () => {
    expect(shown("table.jsx", `const t = <table><tr><td>{x}</td></tr></table>;`).elements).toEqual(
      new Set(["table", "tr", "td", "tbody"]),
    );
  });

  it.each([
    ["app.js", `body.innerHTML = "<table><tr><td>1</td></tr></table>";`, ["tbody"]],
    ["app.js", "body.innerHTML = `<table><th>${name}</th></table>`;", ["tr", "tbody"]],
    ["page.php", `<?php echo "<table><col><tr></tr></table>"; ?>`, ["colgroup", "tbody"]],
    ["app.js", "const row = table.insertRow();", ["tr", "tbody"]],
    ["app.js", "row.insertCell(0).textContent = name;", ["td"]],
    ["app.js", "table.createTHead(); table.createTBody(); table.createTFoot();", ["thead", "tbody", "tfoot"]],
    ["app.js", `table.createCaption().textContent = "Orders";`, ["caption"]],
    ["app.js", "const photo = new Image(40, 40);", ["img"]],
    ["app.js", "select.add(new Option(name, id));", ["option"]],
    ["app.js", "const sound = new Audio(url);", ["audio"]],
  ])("shows in %s the elements the browser makes from %s", (file, text, elements) => {
    const read = shown(file, text);

    expect(elements.filter((element) => !read.elements.has(element))).toEqual([]);
  });

  it("shows no element for a name that only looks like one that makes elements", () => {
    expect(shown("app.js", "const insertRow = 1; Image.name; f(Option);").elements).toEqual(new Set());
  });

  it("shows nothing for the text between tags, a comment, or a stylesheet", () => {
    const read = shown(
      "page.html",
      `<p>a table of surface switch</p><!-- <table class="hidden"> --><style>.card{border:1px solid}</style>`,
    );

    expect([...read.elements].toSorted()).toEqual(["p", "style"]);
    expect(read.classes.size).toBe(0);
  });

  it.each([
    ["a block of its own", `<!-- wp:post-title {"className":"big-title"} /-->`, "big-title"],
    ["a block that holds others", `<!-- wp:group {"className":"hero"} --><p>x</p><!-- /wp:group -->`, "hero"],
    ["settings on several lines", `<!--\n  wp:shop/card {\n    "className" : "card"\n  }\n-->`, "card"],
    ["a setting inside another", `<!-- wp:shop/card {"title":{"className":"card-title"}} /-->`, "card-title"],
    ["the last of several", `<!-- wp:shop/card {"a":{"className":"x"},"className":"lead md:mt-2"} /-->`, "md:mt-2"],
    ["an ampersand as WordPress writes it", `<!-- wp:group {"className":"[\\u0026_p]:mt-0"} -->`, "[&_p]:mt-0"],
    ["dashes as WordPress writes them", `<!-- wp:group {"className":"m-(\\u002d\\u002dgap)"} -->`, "m-(--gap)"],
    ["a quote a person escaped", `<!-- wp:group {"className":"content-[\\"x\\"] lead"} -->`, "lead"],
    ["PHP that writes quotes", `<!-- wp:group {"className":"<?php echo $on ? "open" : "shut"; ?> lead"} -->`, "lead"],
    ["a class PHP writes", `<!-- wp:group {"className":"<?php echo $on ? "open" : "shut"; ?> lead"} -->`, "shut"],
  ])("reads a class in the settings of a WordPress block: %s", (_, text, name) => {
    const { classText, attributes } = readByLanguage("pattern.php", text);

    expect(new Set(findClasses(classText.join("\n"), new Set([name])))).toEqual(new Set([name]));
    expect(attributes).toContain("class");
  });

  it("reads the start of a class PHP finishes in a WordPress block's settings", () => {
    const text = `<!-- wp:group {"className":"tone-<?php echo $tone; ?>"} -->`;

    expect([...readByLanguage("pattern.php", text).prefixes]).toEqual([
      ...readByLanguage("pattern.php", `<div class="tone-<?php echo $tone; ?>">`).prefixes,
    ]);
    expect(readByLanguage("pattern.php", text).prefixes.size).toBe(1);
  });

  it.each([
    ["a setting that is no class", `<!-- wp:cover {"align":"wide","textColor":"primary"} /-->`],
    ["a comment that only names a block", `<!-- the wp:group {"className":"hero"} went here -->`],
    ["a comment WordPress takes for no block", `<!--wp:group {"className":"hero"} -->`],
    ["a block whose comment never ends", `<!-- wp:group {"className":"hero"}`],
    ["what a block's text says", `<!-- wp:group {"alt":"className: hero"} -->`],
  ])("shows nothing for %s", (_, text) => {
    const read = shown("page.html", text);

    expect(read.classes).toEqual(new Set());
    expect(read.elements).toEqual(new Set());
  });

  it("goes on after a WordPress block whose settings are cut short", () => {
    const text = `<!-- wp:group {"className":"hero {{ --><p class="lead"></p>`;

    expect(shown("page.html", text).classes).toContain("lead");
  });

  it("reads a class attribute in any case", () => {
    expect(shown("page.html", `<DIV CLASS="badge"></DIV>`).classes).toEqual(new Set(["badge"]));
  });

  it.each([
    ["an ampersand by name", "page.html", `<p class="[&amp;_p]:mt-0 [&amp;:hover]:a">`, "[&_p]:mt-0"],
    ["an angle bracket by name", "page.vue", `<p class="[&amp;&gt;p]:mt-0">`, "[&>p]:mt-0"],
    ["a quote by number", "page.html", `<p class="content-[&#39;x&#39;]">`, "content-['x']"],
    ["an ampersand by hex number in JSX", "page.tsx", `const a = <p className="[&#x26;_p]:mt-0" />;`, "[&_p]:mt-0"],
    ["one in an attribute that may hold classes", "page.html", `<p data-on="[&amp;_p]:mt-0">`, "[&_p]:mt-0"],
    ["one in a bound class", "page.vue", `<p :class="{ '[&amp;_p]:mt-0': on }">`, "[&_p]:mt-0"],
  ])("reads a class with %s as the browser does", (_, file, text, name) => {
    const { classText } = readByLanguage(file, text);

    expect([...findClasses(classText.join("\n"), new Set([name]))]).toEqual([name]);
  });

  it("reads an id with a character reference, and leaves one no character has as written", () => {
    expect(shown("page.html", `<p id="a&amp;b">`).ids).toEqual(new Set(["a&b"]));
    expect(shown("page.html", `<p id="a&#x110000;">`).ids).toEqual(new Set(["a&#x110000;"]));
  });

  it("names no element for a component", () => {
    expect([...shown("page.vue", `<DataTable :rows="rows" />`).elements]).toEqual([]);
  });

  it.each([
    ["Page.razor", "InputText"],
    ["form.heex", ".input"],
    ["form.heex", "Form.input"],
  ])("reads attributes in %s on <%s> without naming an element", (file, tag) => {
    const read = shown(file, `<${tag} class="field" value="search" />`);

    expect(read.classes.has("field")).toBe(true);
    expect(read.attributes.has("value")).toBe(true);
    expect(read.elements.size).toBe(0);
  });

  it.each([
    ["Vue's :class", "page.vue", `<div :class="{ active: isOn, 'is-big': big }">`, ["active", "is-big"]],
    ["Vue's v-bind:class", "page.vue", `<div v-bind:class="['card', size]">`, ["card"]],
    ["Astro's class:list", "page.astro", `<div class:list={["card", { active: on }]}>`, ["card", "active"]],
    ["Angular's [ngClass]", "page.html", `<div [ngClass]="{ active: on }">`, ["active"]],
    ["Angular's [class.name]", "page.html", `<div [class.active]="on">`, ["active"]],
    ["Angular's bind-class.name", "page.html", `<div bind-class.active="on">`, ["active"]],
    ["Svelte's class:name", "page.svelte", `<div class:active={on}>`, ["active"]],
    [
      "a class value holding an expression",
      "page.svelte",
      `<div class="btn {on ? 'primary' : ''}">`,
      ["btn", "primary"],
    ],
  ])("reads %s as classes", (_case, file, text, classes) => {
    const read = shown(file, text);

    for (const name of classes) {
      expect(read.classes.has(name)).toBe(true);
    }
  });

  it.each([
    [
      "Vue's <Transition> props",
      "page.vue",
      `<Transition enter-active-class="transition duration-300" leave-to-class="opacity-0">`,
      ["transition", "duration-300", "opacity-0"],
    ],
    ["Vue Router's active-class", "page.vue", `<RouterLink to="/" active-class="router-active">`, ["router-active"]],
    [
      "Headless UI's <Transition> props in JSX",
      "menu.tsx",
      `const m = <Transition enter="transition ease-out" enterFrom="opacity-0 scale-95" />;`,
      ["transition", "ease-out", "opacity-0", "scale-95"],
    ],
    [
      "Alpine's x-transition modifiers",
      "page.html",
      `<div x-show="open" x-transition:enter="transition duration-300" x-transition:enter-start="opacity-0">`,
      ["transition", "duration-300", "opacity-0"],
    ],
    ["Livewire's wire:loading.class", "page.blade.php", `<div wire:loading.class="opacity-50">`, ["opacity-50"]],
    ["Angular's static ngClass", "page.html", `<div ngClass="text-red active">`, ["text-red", "active"]],
    ["a data attribute", "page.html", `<div data-active-class="is-active">`, ["is-active"]],
  ])("reads the classes in %s", (_case, file, text, classes) => {
    const read = shown(file, text);

    for (const name of classes) {
      expect(read.classes.has(name)).toBe(true);
    }
  });

  it.each([
    [
      "Vue's named <Transition>",
      "page.vue",
      `<Transition name="fade"><p v-if="on">Hi</p></Transition>`,
      [
        "fade-enter-from",
        "fade-enter-active",
        "fade-enter-to",
        "fade-leave-from",
        "fade-leave-active",
        "fade-leave-to",
      ],
    ],
    ["Vue's <Transition> with no name", "page.vue", `<Transition><p v-if="on">Hi</p></Transition>`, ["v-enter-active"]],
    ["Vue's <TransitionGroup>", "page.vue", `<TransitionGroup name="list" tag="ul">`, ["list-move", "list-leave-to"]],
    ["Vue's <transition> in a page", "page.html", `<transition name="slide">`, ["slide-enter-active", "slide-enter"]],
    [
      "React Transition Group's <CSSTransition>",
      "alert.jsx",
      `const a = <CSSTransition in={show} classNames="alert" timeout={300}><div /></CSSTransition>;`,
      ["alert-enter", "alert-enter-active", "alert-enter-done", "alert-exit-active", "alert-appear"],
    ],
    [
      "Vue's <Transition> whose name code picks",
      "page.vue",
      `<Transition :name="back ? 'slide-right' : 'slide-left'"><p /></Transition>`,
      ["slide-right-enter-from", "slide-left-leave-to"],
    ],
    [
      "Vue's <Transition> whose names hold any character a class may",
      "page.vue",
      `<Transition :name="back ? 'slide/right' : 'v1.5'"><p /></Transition><Transition name="slide/in"><p /></Transition>`,
      ["slide/right-enter-from", "v1.5-leave-to", "slide/in-enter-active"],
    ],
    [
      "Vue's <TransitionGroup> whose name v-bind picks",
      "page.vue",
      '<TransitionGroup v-bind:name="sorted ? `list` : none">',
      ["list-move"],
    ],
    [
      "<CSSTransition> whose classNames code picks",
      "alert.jsx",
      `const a = <CSSTransition classNames={back ? "right" : 'left'}><div /></CSSTransition>;`,
      ["right-enter-active", "left-exit-done"],
    ],
  ])("reads the classes %s adds", (_case, file, text, classes) => {
    const read = shown(file, text);

    for (const name of classes) {
      expect(read.classes.has(name)).toBe(true);
    }
  });

  it.each([
    ["a name code sets", `<Transition :name="kind"><p /></Transition>`],
    ["a name bound with v-bind", `<Transition v-bind:name="kind"><p /></Transition>`],
    ["another component's name prop", `<Field name="fade" />`],
  ])("adds no transition classes for %s", (_case, text) => {
    const read = shown("page.vue", text);

    expect([...read.classes].filter((name) => /-(?:enter|leave)/.test(name))).toEqual([]);
  });

  it.each([
    ["role", `<div role="alert">`],
    ["aria-*", `<button aria-label="Close menu">`],
    ["type", `<button type="button">`],
    ["href", `<a href="/table/card">`],
    ["src and alt", `<img src="card.png" alt="A table">`],
    ["title", `<abbr title="Table">`],
    ["name and value", `<input name="table" value="card">`],
    ["placeholder", `<input placeholder="Search a table">`],
    ["style", `<div style="border: 1px solid">`],
    ["content", `<meta name="viewport" content="width=device-width">`],
    ["an SVG path", `<path d="M0 0L10 10" fill="none">`],
    ["an ASP.NET tag helper", `<a asp-controller="Home" asp-action="Index">`],
  ])("shows no class for the value of %s, which holds none", (_case, html) => {
    expect(shown("page.html", html).classes).toEqual(new Set());
  });

  it("reads a bound attribute as the attribute it sets", () => {
    expect(shown("page.vue", `<div :data-state="state">`).attributes.has("data-state")).toBe(true);
  });

  it.each([
    ["[disabled]", "disabled"],
    ["[hidden]", "hidden"],
    ["[id]", "id"],
    ["[ariaDisabled]", "aria-disabled"],
    ["[class]", "class"],
    ["[class.active]", "class"],
    ["[className]", "class"],
    ["[ngClass]", "class"],
    ["[style.color]", "style"],
    ["[ngStyle]", "style"],
    ["ngClass", "class"],
    ["ngStyle", "style"],
    ["bind-disabled", "disabled"],
    ["bind-attr.data-state", "data-state"],
    ["bind-class.active", "class"],
    [":disabled.prop", "disabled"],
    ["v-bind:ariaDisabled.prop", "aria-disabled"],
    ["x-bind:disabled", "disabled"],
    ["class:active", "class"],
    ["class:list", "class"],
    ["style:color", "style"],
  ])("shows the DOM attribute that %s sets", (binding, attribute) => {
    expect(shown("page.html", `<button ${binding}="busy">Save</button>`).attributes).toContain(attribute);
  });

  it.each([
    ["a Django template's code", "page.html", `{% if on %}<div>{{ "table" }}</div>{% endif %}`],
    ["ERB", "page.erb", `<%= tag.table class: "card" %>`],
    ["PHP", "page.php", `<?php echo '<table class="card">'; ?>`],
    ["Svelte's {…}", "page.svelte", `{#if on}<p>{"table"}</p>{/if}{#each rows as card}{/each}`],
  ])("reads %s as words in every role", (_case, file, text) => {
    const read = shown(file, text);

    expect(read.elements.has("table")).toBe(true);
    expect(read.ids.has("table")).toBe(true);
    expect(read.classes.has("table") || read.classes.has("card")).toBe(true);
  });

  it("reads a <script> with the script reader, and one of another type as words", () => {
    const read = shown(
      "page.html",
      `<script>// a switch\nel.classList.add("open")</script><script type="text/template"><table></table></script>`,
    );

    expect(read.classes.has("open")).toBe(true);
    expect(read.classes.has("switch")).toBe(false);
    expect(read.elements.has("table")).toBe(true);
  });

  it("ends a <script> or <style> element at its closing tag in any case", () => {
    const read = shown(
      "page.html",
      `<SCRIPT>el.classList.add("open")</SCRIPT><p class="a">x</p><Style>.b{}</STYLE><i class="c"><script>f("d")</Script ><b class="e">`,
    );

    expect(read.classes).toEqual(new Set(["classList", "add", "open", "a", "c", "d", "e"]));
    expect(read.elements).toEqual(new Set(["script", "open", "p", "style", "i", "d", "b"]));
  });

  // `İ` is two characters in lower case, which once moved the closing tag found in the text lowered.
  it("ends a <script> at its closing tag after characters whose lower case is longer", () => {
    expect(shown("page.html", `<script>"${"İ".repeat(10)}"</script><a class="after"></a>`).classes).toContain("after");
  });

  it("reads many <script> elements in linear time", async () => {
    const grown = await growth((scale) =>
      expect(shown("page.html", `${"<script></script>".repeat(6000 * scale)}<p class="last">`).classes).toEqual(
        new Set(["last"]),
      ),
    );

    expect(grown).toBeLessThan(MAX_GROWTH);
  }, 30_000);

  it.each([
    [
      "Blade's @php block",
      "nav.blade.php",
      `@php\n$c = $on ? 'is-on' : 'is-off';\n@endphp\n<a {{ $c }} class="after">`,
    ],
    ["a Blade @php block that opens with a parenthesis", "a.blade.php", `@php ($a = 1); $c = 'is-on is-off'; @endphp`],
    ["Blade's @php block after an inline @php", "a.blade.php", `@php($a = 1) <p> @php $c = 'is-on is-off'; @endphp`],
    ["Angular's @let", "a.component.html", `@let c = on ? "is-on" : 'is-off';\n<p [class]="c" class="after">`],
    ["Angular's @let whose string holds a semicolon", "a.component.html", `@let c = "a;b" + "is-on is-off";`],
    ["Angular's @let whose template literal holds a semicolon", "a.component.html", "@let c = `a;b` + 'is-on is-off';"],
    ["Razor's @code block", "a.razor", `<p class="after">@code { string C => On ? "is-on" : "is-off"; }`],
    ["Razor's @functions block", "a.cshtml", `@functions {\n string C() { return "is-on is-off"; }\n}`],
  ])("reads the code of %s", (_case, file, text) => {
    const read = shown(file, text);

    expect(["is-on", "is-off"].filter((name) => !read.classes.has(name))).toEqual([]);
    expect(read.classes.has("after")).toBe(text.includes("after"));
  });

  it.each([
    ["the text after Blade's @endphp", "a.blade.php", "@php $a = 1; @endphp prose-word"],
    ["the text after an inline @php", "a.blade.php", "@php($a = 1) prose-word"],
    ["the text after Angular's @let", "a.html", "@let a = 1; prose-word"],
    ["an address that ends in @php", "a.blade.php", "me@php prose-word"],
    ["a word that starts with @php", "a.blade.php", "@phpunit prose-word"],
    ["an address in prose", "a.html", "me@let.example = prose-word;"],
    ["an at-word in prose", "a.html", "<p>@let prose-word be</p>"],
  ])("shows nothing for %s", (_case, file, text) => {
    expect(shown(file, text).classes).not.toContain("prose-word");
  });

  it.each([
    ["Vue", "a.vue"],
    ["Svelte", "a.svelte"],
  ])("reads a %s <template> in another language as words, and goes on after it", (_name, file) => {
    const read = shown(
      file,
      `<template lang="pug">\nul.list\n  li#first.item(:class="{ active: a < b }") Hi\n</template>\n<script>const a = "after";</script>`,
    );

    expect(["list", "item", "active", "after"].filter((name) => !read.classes.has(name))).toEqual([]);
    expect(["ul", "li"].filter((name) => !read.elements.has(name))).toEqual([]);
    expect(read.ids).toContain("first");
  });

  it.each([
    ["no lang", "a.vue", "<template>"],
    ["another language in a file of its own", "a.vue", `<template lang="pug" src="./a.pug" /><template>`],
    ["lang html", "a.vue", `<template lang="html">`],
    ["a human language, in HTML", "a.html", `<template lang="en">`],
    ["a human language, in Astro", "a.astro", `<template lang="en">`],
  ])("reads a <template> with %s as markup", (_case, file, open) => {
    const read = shown(file, `${open}<p class="lead">prose-word</p></template>`);

    expect(read.classes).toContain("lead");
    expect(read.classes).not.toContain("prose-word");
  });

  it("keeps EJS trim markers out of the words they touch", () => {
    const read = shown("page.ejs", `<%=size_%><%-badge-%>`);

    expect(read.classes).toEqual(new Set(["size", "badge"]));
  });

  it("reads an explicit Razor expression immediately after literal text", () => {
    const read = shown(
      "Page.razor",
      `<a title="Total@(Order.Count)" class="link@(Count > 1 ? " many" : " single") item">table</a>`,
    );

    expect(read.classes.has("Order")).toBe(true);
    expect(read.elements.has("many")).toBe(true);
    expect(read.classes.has("item")).toBe(true);
    expect(read.classes.has("table")).toBe(false);
  });

  it("reads Astro's front matter as script", () => {
    expect(shown("page.astro", `---\nconst kind = "warning";\n---\n<p>Hi</p>`).classes.has("warning")).toBe(true);
  });

  it("reads an event handler and a directive as script", () => {
    const read = shown("page.html", `<button onclick="this.classList.toggle('open')" x-data="{ expanded: false }">`);

    expect(read.classes.has("open")).toBe(true);
    expect(read.classes.has("expanded")).toBe(true);
  });
});

describe("script", () => {
  it("shows a string in every role", () => {
    const read = shown("app.js", `document.createElement("table"); el.id = 'main'; el.setAttribute("data-x", 1);`);

    expect(read.elements.has("table")).toBe(true);
    expect(read.ids.has("main")).toBe(true);
    expect(read.attributes.has("data-x")).toBe(true);
    expect(read.classes.has("table")).toBe(true);
  });

  it("shows an object key as a class", () => {
    expect(shown("app.ts", `clsx({ switch: isOn, "is-big": big })`).classes).toEqual(new Set(["switch", "is-big"]));
  });

  it.each([
    [`clsx("btn", { active: on, disabled })`, ["btn", "active", "disabled"]],
    [`clsx({ disabled, active: on })`, ["active", "disabled"]],
    [`cx({\n  open,\n  "is-big": big,\n})`, ["open", "is-big"]],
    [`clsx({ open })`, ["open"]],
  ])("shows a shorthand object key as a class in %s", (code, classes) => {
    expect(shown("app.ts", code).classes).toEqual(new Set(classes));
  });

  it("shows no class for an argument or an array item written as an identifier", () => {
    expect(shown("app.ts", `call(first, progress, last); const list = [card, table];`).classes).toEqual(new Set());
  });

  it("shows a property as a class, as a CSS module's", () => {
    expect(shown("app.jsx", `<div className={styles.card} />`).classes).toEqual(new Set(["card"]));
  });

  it("shows the attribute a dataset property sets", () => {
    expect(shown("app.js", `root.dataset.motionLevel = "reduce";`).attributes.has("data-motion-level")).toBe(true);
  });

  it.each([
    [`root.dataset["theme"] = "dark";`, "data-theme"],
    [`root.dataset['motionLevel'] = "reduce";`, "data-motion-level"],
    ["root.dataset[ `theme` ] = mode;", "data-theme"],
  ])("shows the attribute a dataset property in brackets sets in %s", (code, attribute) => {
    expect(shown("app.js", code).attributes.has(attribute)).toBe(true);
  });

  it.each([
    ["el.hidden = true;", "hidden"],
    ["dialog.inert = false;", "inert"],
    ['button.ariaDisabled = "true";', "aria-disabled"],
    ["bar.ariaValueNow = 3;", "aria-valuenow"],
    ["input.ariaActiveDescendantElement = option;", "aria-activedescendant"],
    ["tab.ariaControlsElements = [panel];", "aria-controls"],
    ['icon.className = "ic-home";', "class"],
    ['icon.classList.add("ic-home");', "class"],
    ["input.readOnly = locked;", "readonly"],
    ['toast.popover = "manual";', "popover"],
  ])("shows the attribute a property sets in %s", (code, attribute) => {
    expect(shown("app.js", code).attributes.has(attribute)).toBe(true);
  });

  it.each([
    [`document.documentElement.dir = "rtl";`, "dir"],
    ["button.disabled = true;", "disabled"],
    ["card.draggable = true;", "draggable"],
    [`link.target = "_blank";`, "target"],
    ["cell.colSpan = 2;", "colspan"],
    ["menu.tabIndex = -1;", "tabindex"],
    ["panel.variant = kind;", "variant"],
    ["label.htmlFor = id;", "for"],
    ["input.defaultValue = name;", "value"],
    ["box.defaultChecked = true;", "checked"],
    ["option.defaultSelected = true;", "selected"],
    ["video.defaultMuted = true;", "muted"],
    [`link.relList.add("external");`, "rel"],
    [`form.acceptCharset = "utf-8";`, "accept-charset"],
    [`meta.httpEquiv = "refresh";`, "http-equiv"],
    [`Object.assign(document.documentElement, { lang, dir: "rtl" });`, "dir"],
    [`Object.assign(document.documentElement, { lang, dir: "rtl" });`, "lang"],
    ["h('button', { disabled: busy }, 'Save')", "disabled"],
    ["h('label', { htmlFor: id }, 'Name')", "for"],
    ["h('div', { ariaBusy: busy })", "aria-busy"],
  ])("shows the attribute the element gets in %s", (code, attribute) => {
    const names = [...shown("app.js", code).attributes].map((name) => name.toLowerCase());

    expect(names).toContain(attribute);
  });

  it("shows no attribute for a variable named as such a property", () => {
    expect(shown("app.js", "const hidden = 1; let ariaLabel;").attributes).toEqual(new Set());
  });

  it("reads a template literal's text, and the code in it", () => {
    const read = shown("app.js", "const c = `btn btn-${size} ${on ? 'primary' : ''}`;");

    expect(read.classes).toEqual(new Set(["btn", "btn-", "primary"]));
  });

  it("shows nothing for a comment, a keyword, or another identifier", () => {
    const read = shown("app.js", `/* table */ // card\nswitch (progress) { case surface: break; }\nlet table = 1;`);

    expect(read.classes.size).toBe(0);
    expect(read.elements.size).toBe(0);
  });

  it("reads a JSX tag with the markup reader, in a .jsx file or a .js one", () => {
    for (const file of ["app.jsx", "app.js", "app.tsx"]) {
      const read = shown(
        file,
        `export const A = () => (<table className="data">{rows.map((r) => <tr key={r}></tr>)}</table>);`,
      );

      expect(read.elements).toEqual(new Set(["table", "tr", "tbody"]));
      expect(read.classes.has("data")).toBe(true);
    }
  });

  it("reads a JSX prop as the attribute it renders", () => {
    const read = shown("app.jsx", `const A = () => <label className="x" htmlFor="a"><input readOnly /></label>;`);

    expect(read.attributes).toEqual(new Set(["className", "class", "htmlFor", "for", "readOnly", "readonly"]));
  });

  it("reads a comparison and a type argument as no tag", () => {
    expect(shown("app.ts", `if (a < b && c<d) useState<string>("");`).elements.size).toBe(0);
  });

  it("keeps reading after an apostrophe in JSX text", () => {
    const read = shown("app.jsx", `const A = () => <p>don't</p>;\nconst B = () => <table></table>;`);

    expect(read.elements.has("table")).toBe(true);
  });

  it("reads JSX children as text, so an apostrophe hides no tag on its line", () => {
    for (const file of ["app.jsx", "app.tsx"]) {
      const read = shown(
        file,
        `const A = () => <p>Don't <span className='badge'>miss</span> {n > 1 ? "many" : 'one'}</p>; f("x");`,
      );

      expect(read.classes).toEqual(new Set(["badge", "many", "one", "x"]));
      expect(read.elements.has("p") && read.elements.has("span")).toBe(true);
    }
    expect(shown("app.jsx", `const A = <>Don't <b className="bold" /></>; f("x");`).classes).toEqual(
      new Set(["bold", "x"]),
    );
  });

  it("reads a generic arrow function and a type assertion as script, not as an unclosed tag", () => {
    expect(shown("app.ts", `const f = <T,>(x: T) => x; const y = <Foo>bar; g("badge");`).classes).toEqual(
      new Set(["badge"]),
    );
  });

  it("reads the element a generic arrow function returns", () => {
    for (const file of ["app.ts", "app.tsx"]) {
      const read = shown(file, `const f = <T,>(x: T) => <div className="a">x</div>;`);

      expect(read.classes).toEqual(new Set(["a"]));
      expect(read.elements).toEqual(new Set(["div"]));
    }
  });

  it("reads an element to the tag that closes it, in code an unclosed tag before it ran across", () => {
    const read = shown("app.tsx", `x = <A,>(y) => y; z = <p><b className="k"></b></p>;`);

    expect(read.classes).toEqual(new Set(["k"]));
    expect(read.elements).toEqual(new Set(["p", "b"]));
    expect(shown("app.tsx", `f = <A,>(x) => x; g = <B,>(y) => "text"; </b> h("code");`).classes).toEqual(
      new Set(["code"]),
    );
  });

  it("reads tags that never close in linear time", async () => {
    const grown = await growth((scale) =>
      expect(shown("app.tsx", `${"(<a>".repeat(2048 * scale)} f("badge");`).classes).toEqual(new Set(["badge"])),
    );

    expect(grown).toBeLessThan(MAX_GROWTH);
  }, 30_000);

  it("reads generic arrow functions in linear time", async () => {
    const grown = await growth((scale) =>
      expect(shown("app.ts", `${"const f = <T,>(x: T) => x;\n".repeat(2000 * scale)}g("badge");`).classes).toEqual(
        new Set(["badge"]),
      ),
    );

    expect(grown).toBeLessThan(MAX_GROWTH);
  }, 30_000);

  it("reads components among many generic arrow functions in linear time", async () => {
    const component = `export function Card() {\n  return <div className="card">{label}</div>;\n}\n`;
    const grown = await growth((scale) =>
      expect(shown("app.tsx", `const f = <T,>(x: T) => x;\n${component.repeat(9)}`.repeat(64 * scale)).classes).toEqual(
        new Set(["card"]),
      ),
    );

    expect(grown).toBeLessThan(MAX_GROWTH);
  }, 30_000);

  it("reads slashes that no regular expression closes in linear time", async () => {
    const grown = await growth((scale) =>
      expect(shown("app.jsx", `<p title={${"(/[".repeat(2000 * scale)}} />`).attributes).toContain("title"),
    );

    expect(grown).toBeLessThan(MAX_GROWTH);
  }, 30_000);

  it("skips a regular expression, so a quote in it opens no string", () => {
    expect(shown("app.js", `const re = /["'\\/]/g; const cls = "badge"; a = b / c; d("x");`).classes).toEqual(
      new Set(["badge", "x"]),
    );
    expect(shown("app.js", `if (/[/"]/.test(s)) f("badge");`).classes.has("badge")).toBe(true);
  });

  it.each([
    ["an if", `if (x) /["]/.test(y); const a = "badge";`],
    ["a while with parentheses in it", `while (f(x)) /["]/.test(y); const a = "badge";`],
    ["a for", `for (const x of xs) /["]/.test(x); const a = "badge";`],
    ["a for await", `for await (const x of xs) /["]/.test(x); const a = "badge";`],
    ["an else", `if (x) y(); else /["]/.test(y); const a = "badge";`],
    ["a case", `switch (true) { case /["]/.test(y): f("badge"); }`],
    ["a typeof", `typeof /["]/; const a = "badge";`],
  ])("skips a regular expression after %s, so a quote in it opens no string", (_case, text) => {
    expect(shown("app.js", text).classes).toContain("badge");
  });

  it.each([
    ["a call", `f(x) / 2; const a = "badge"; b = c / d;`],
    ["a method named if", `a.if(x) / 2; const a = "badge"; b = c / d;`],
    ["a property named case", `a.case / 2; const a = "badge"; b = c / d;`],
    ["a postfix increment", `x++ / 2; const a = "badge"; b = c / d;`],
    ["a postfix decrement", `x-- / 2; const a = "badge"; b = c / d;`],
  ])("reads a / after %s as a division", (_case, text) => {
    expect(shown("app.js", text).classes).toContain("badge");
  });

  it("distinguishes a TypeScript non-null assertion from logical negation", () => {
    const read = shown("app.ts", `const a = !/"/.test(s); const b = count! / 2; const cls = "badge";`);

    expect(read.classes).toContain("badge");
  });

  it.each(["+", "-", "*", "**", "%", "^", "<", "/", "~", "delete"])(
    "skips a regular expression following %s in a script",
    (operator) => {
      const before = operator === "~" || operator === "delete" ? operator : `x ${operator}`;

      expect(shown("app.js", `const a = ${before} /"/.test(s); el.classList.add("badge");`).classes).toContain("badge");
    },
  );

  it.each([
    ["a template literal", "app.js", 'const a = `card ${x.replace(/"/g, "")} badge`;'],
    ["a template literal whose code returns it", "app.js", 'const a = `card ${f(() => { return /["}]/; })} badge`;'],
    ["a JSX attribute", "app.jsx", `const a = <p title={x.replace(/"/g, "")} className="badge" />;`],
    ["a JSX child", "app.jsx", `const a = <div>{x.split(/'/)[0]}<p className="badge" /></div>;`],
    ["an arrow function in JSX", "app.jsx", `const a = <p title={f(() => /"/)} className="badge" />;`],
    ["a sum in JSX", "app.jsx", `const a = <p title={"Quoted: " + /"/.test(s)} className="badge" />;`],
    ["a keyword in a template literal", "app.js", 'const a = `card ${await /"/.test(s)} badge`;'],
    ["a comparison in JSX", "app.jsx", `const a = <p title={x < /"/.test(s)} className="badge" />;`],
    ["a comparison in a template literal", "app.js", 'const a = `card ${x > /"/.test(s)} badge`;'],
    ["an if in a template literal", "app.js", 'const a = `card ${f(() => { if (ok) /"/.test(s) })} badge`;'],
  ])("skips a regular expression in %s, so a quote in it hides no brace", (_case, file, text) => {
    expect(shown(file, text).classes).toContain("badge");
  });

  it.each([
    ["a closing tag", `const a = <div>{on && <b>x</b>}<p className="badge" /></div>;`],
    ["a slash in text", `const a = <div>{on && <b>a / {b} / c</b>}<p className="badge" /></div>;`],
    ["a slash that starts a tag's text", `const a = <div>{on && <b>/{\nb}</b>}<p className="badge" /></div>;`],
    ["a slash after a semicolon", `const a = <div>{on && <b>a; / {\nb}</b>}<p className="badge" /></div>;`],
  ])("reads %s inside a JSX expression as no regular expression", (_case, text) => {
    expect(shown("app.jsx", text).classes).toContain("badge");
  });

  it.each([
    ["after a colon", "{on && <b>a: / {\nb}</b>}"],
    ["at its start", "{on && <b>/{a/b}</b>}"],
  ])("reads a slash in JSX text as text %s", (_case, child) => {
    expect(shown("app.jsx", `const a = <div>${child} don't prose-word</div>;`).classes).not.toContain("prose-word");
  });

  it("skips a comment in an expression, so a brace in it closes nothing", () => {
    expect(shown("app.jsx", `const A = () => <div className={/* } */ 'badge'} />;`).classes).toEqual(
      new Set(["badge"]),
    );
    expect(shown("app.jsx", `const A = () => <div className={a // }\n ? 'badge' : ''} />;`).classes).toEqual(
      new Set(["badge"]),
    );
  });
});

describe("the classes a framework adds from its own code", () => {
  const VUE_LINK = ["router-link-active", "router-link-exact-active"];
  const REACT_LINK = ["active", "pending", "transitioning"];
  const HTMX = ["htmx-request", "htmx-swapping", "htmx-settling", "htmx-added"];
  const LIVE_VIEW = ["phx-submit-loading", "phx-click-loading", "phx-change-loading", "phx-connected", "phx-error"];
  const NG = ["pristine", "dirty", "touched", "untouched", "valid", "invalid", "pending", "submitted"].map(
    (state) => `ng-${state}`,
  );
  const DJANGO = ["errorlist", "nonfield", "nonform", "helptext"];

  it.each([
    ["Vue Router's <RouterLink>", "App.vue", `<template><RouterLink to="/">Home</RouterLink></template>`, VUE_LINK],
    ["Vue Router's <router-link>", "page.html", `<router-link to="/">Home</router-link>`, VUE_LINK],
    ["Vue Router's h(RouterLink)", "nav.ts", `h(RouterLink, { to: "/" }, () => "Home");`, VUE_LINK],
    ["a <component> given RouterLink", "App.vue", `<component :is="to ? RouterLink : 'a'" :to="to" />`, VUE_LINK],
    ["a link resolved by name", "nav.ts", `const Link = resolveComponent("RouterLink");`, VUE_LINK],
    ["a link in Pug", "App.vue", `<template lang="pug">\nrouter-link(to="/") Home\n</template>`, VUE_LINK],
    ["Nuxt's <NuxtLink>", "app.vue", `<template><NuxtLink to="/">Home</NuxtLink></template>`, VUE_LINK],
    ["Nuxt's <nuxt-link>", "app.vue", `<template><nuxt-link to="/">Home</nuxt-link></template>`, VUE_LINK],
    ["React Router's <NavLink>", "nav.jsx", `const a = <NavLink to="/" className="link">Home</NavLink>;`, REACT_LINK],
    [
      "a <NavLink> inside another element",
      "nav.jsx",
      `const a = <nav><NavLink to="/">Home</NavLink></nav>;`,
      REACT_LINK,
    ],
    [
      "a NavLink imported under another name",
      "nav.jsx",
      `import { Link, NavLink as Item } from "react-router"; const a = <Item to="/">Home</Item>;`,
      REACT_LINK,
    ],
    ["TanStack Router's <Link>", "nav.tsx", `import { Link } from "@tanstack/react-router";`, ["active"]],
    ["TanStack Router for Solid", "nav.tsx", `import { Link } from "@tanstack/solid-router";`, ["active"]],
    ["TanStack Router for Vue", "nav.ts", `import { Link } from "@tanstack/vue-router";`, ["active"]],
    ["Solid Router's <A>", "nav.tsx", `import { A } from "@solidjs/router";`, ["active", "inactive"]],
    ["htmx in a page", "page.html", `<button hx-post="/like">Like</button>`, HTMX],
    ["htmx with its data- names", "page.html", `<button data-hx-post="/like">Like</button>`, HTMX],
    ["htmx in JSX", "like.tsx", `const a = <button hx-post="/like">Like</button>;`, HTMX],
    ["htmx in a Django widget", "forms.py", `widget = TextInput(attrs={"hx-get": "/check"})`, HTMX],
    ["Phoenix LiveView in HEEx", "form.heex", `<.form for={@form} phx-submit="save">`, LIVE_VIEW],
    ["Phoenix LiveView in Elixir", "live.ex", `~H"<button phx-click='go'>Go</button>"`, LIVE_VIEW],
    ["Angular's ngModel", "form.html", `<input name="email" [(ngModel)]="email" />`, NG],
    ["Angular's formControlName", "form.html", `<input formControlName="email" />`, NG],
    ["Angular's [formControl]", "form.html", `<input [formControl]="email" />`, NG],
    ["Angular's [formGroup]", "form.html", `<form [formGroup]="login"></form>`, NG],
    ["Angular's inline template", "form.ts", '@Component({ template: `<input [formControl]="email" />` })', NG],
    ["a Django project", "manage.py", "from django.core.management import execute_from_command_line", DJANGO],
    ["Rails's form_with", "new.html.erb", `<%= form_with model: @post do |form| %>`, ["field_with_errors"]],
    ["Rails's form_for in Haml", "new.html.haml", `= form_for @post do |f|`, ["field_with_errors"]],
  ])("shows those of %s", (_case, file, text, classes) => {
    const read = shown(file, text);

    expect(classes.filter((name) => !read.classes.has(name))).toEqual([]);
  });

  it("shows those of what a project's own reader finds", async () => {
    const read = await readWith(
      languagesOf({ ".tpl": () => ({ classes: [], elements: [], ids: [], attributes: ["hx-get"] }) }, "test"),
      "page.tpl",
      "",
    );

    expect(rolesOf(read).classes).toEqual(new Set(HTMX));
  });

  it.each([
    ["another router's <Link>", "nav.jsx", `import { Link } from "react-router"; const a = <Link to="/">Home</Link>;`],
    ["a link that only starts with a known name", "nav.jsx", `const a = <NavLinks to="/">Home</NavLinks>;`],
    ["TanStack's other packages", "nav.tsx", `import { useQuery } from "@tanstack/react-query";`],
    ["Rails's form_tag, which has no model", "new.html.erb", `<%= form_tag "/search" do %>`],
    ["an attribute that holds hx- inside", "page.html", `<p data-ahx-get="a">`],
  ])("shows none for %s", (_case, file, text) => {
    const { classes } = shown(file, text);

    expect(
      [...REACT_LINK, ...VUE_LINK, ...HTMX, ...NG, "inactive", "field_with_errors"].filter((name) => classes.has(name)),
    ).toEqual([]);
  });
});

describe("a transition's name in script", () => {
  it.each([
    [
      "Nuxt's pageTransition",
      "nuxt.config.ts",
      `export default defineNuxtConfig({ app: { pageTransition: { name: "page", mode: "out-in" } } });`,
      ["page-enter-active", "page-leave-to"],
    ],
    [
      "a quoted pageTransition key",
      "nuxt.config.ts",
      `export default defineNuxtConfig({ app: { "pageTransition": { "name": "fade" } } });`,
      ["fade-enter-active", "fade-leave-to"],
    ],
    [
      "a quoted layoutTransition key",
      "index.vue",
      `<script setup>definePageMeta({ 'layoutTransition': { name: 'layout' } });</script>`,
      ["layout-enter-from"],
    ],
    ["a transition set through brackets", "a.ts", `to.meta["pageTransition"].name = "zoom";`, ["zoom-enter-to"]],
    ["a quoted name a middleware sets", "a.ts", `to.meta['layoutTransition']['name'] = "zoom";`, ["zoom-enter-to"]],
    [
      "Nuxt's layoutTransition on a page",
      "index.vue",
      `<script setup lang="ts">definePageMeta({ layoutTransition: { name: 'layout' } });</script>`,
      ["layout-enter-from"],
    ],
    [
      "a pageTransition name a middleware sets",
      "index.vue",
      `<script setup>definePageMeta({ middleware(to) { to.meta.pageTransition.name = back ? "slide-left" : 'slide-right' } });</script>`,
      ["slide-left-enter-active", "slide-right-leave-active"],
    ],
    ["a pageTransition a middleware sets", "a.ts", "to.meta.pageTransition = { name: `zoom` };", ["zoom-enter-to"]],
    ["a pageTransition with no name", "nuxt.config.ts", "const app = { pageTransition: true };", ["v-enter-active"]],
    [
      "a pageTransition with settings and no name",
      "nuxt.config.ts",
      `const app = { pageTransition: { mode: "out-in" } };`,
      ["v-leave-active"],
    ],
    [
      "Vue's h(Transition)",
      "fade.ts",
      `h(Transition, { name: "fade" }, () => slots.default());`,
      ["fade-enter-active", "fade-leave-to"],
    ],
    ["Vue's h(TransitionGroup)", "list.js", `h(TransitionGroup, { name: "list", tag: "ul" }, items);`, ["list-move"]],
    ["Vue's h(Transition) with no props", "a.js", "h(Transition, () => slots.default());", ["v-enter-active"]],
    [
      "a template Vue compiled",
      "a.js",
      `_createVNode(_Transition, { name: "fade" }, { default: f }, 8);`,
      ["fade-enter-active"],
    ],
    ["Vue's h(Transition) alone", "a.js", "h(Transition);", ["v-enter-active"]],
    [
      "one h(Transition) inside another",
      "a.js",
      `h(Transition, { name: "outer" }, () => h(Transition, { name: "inner" }));`,
      ["outer-enter-active", "inner-enter-active"],
    ],
    ["Nuxt's <NuxtPage>", "app.vue", `<NuxtPage :transition="{ name: 'bounce' }" />`, ["bounce-enter-active"]],
    ["Nuxt's <NuxtPage> with no name", "app.vue", `<NuxtPage :transition="{ mode: 'out-in' }" />`, ["v-enter-active"]],
    ["Nuxt's <nuxt-page>", "app.vue", `<nuxt-page :transition="{ name: 'bounce' }" />`, ["bounce-leave-to"]],
  ])("shows the classes of %s", (_case, file, text, classes) => {
    const read = shown(file, text);

    expect(classes.filter((name) => !read.classes.has(name))).toEqual([]);
  });

  it.each([
    ["a string beside the setting", `f({ pageTransition: { name: "page" }, title: "other" });`],
    ["a string after the statement", `to.meta.pageTransition.name = "page"; f("other");`],
    ["a string after two settings at once", `a.pageTransition = a.layoutTransition = { name: "page" }; f("other");`],
    ["a string after the object that holds it", `f({ pageTransition: { name: "page" } }, "other");`],
    ["a child of h(Transition)", `h(Transition, { name: "page" }, () => h("other", { class: "other" }));`],
    ["a string of words", `const a = { pageTransition: { name: "page", title: "other word" } };`],
  ])("shows none for %s", (_case, text) => {
    const { classes } = shown("a.ts", text);

    expect(classes).toContain("page-enter-active");
    expect([...classes].filter((name) => /^(?:other|word)-/.test(name))).toEqual([]);
  });

  it.each([
    ["a comparison", `if (to.meta.pageTransition === "fade") f();`],
    ["a string before a conditional's colon", `const t = x ? "pageTransition" : "fade";`],
    ["a quoted key read in a comparison", `if (to.meta["pageTransition"] === "fade") f();`],
    ["the component in a list", `const a = [KeepAlive, Transition, "fade"];`],
    ["the component listed", `const a = { components: { Transition } }; g("fade");`],
    ["another transition setting", `animate({ transition: { name: "fade" } });`],
  ])("shows none for %s", (_case, text) => {
    expect([...shown("a.ts", text).classes].filter((name) => /-(?:enter|leave)/.test(name))).toEqual([]);
  });
});

describe("class names built at runtime", () => {
  const prefixes = (file: string, text: string) => readByLanguage(file, text).prefixes;

  it.each([
    ["a template literal", "app.tsx", "const a = `card size-${size}`;", ["size-"]],
    ["a JSX attribute", "app.tsx", "<div className={`bg-${tone}-500 md:${layout}`} />", ["bg-", "md:"]],
    ["a string joined with +", "app.js", `el.className = "btn btn-" + kind + ' is_' + state;`, ["btn-", "is_"]],
    ["Vue's bound class", "a.vue", `<div :class="'icon-' + name"></div>`, ["icon-"]],
    ["a Django template", "page.html", `<div class="alert alert-{{ level }}"></div>`, ["alert-"]],
    ["a Blade template", "a.blade.php", `<div class="col-<?php echo $n ?>"></div>`, ["col-"]],
    ["a Svelte attribute", "a.svelte", `<div class="tone-{tone} card"></div>`, ["tone-"]],
    [
      "a name that starts with a digit or a dash",
      "app.tsx",
      "const a = `2xl:${layout} -theme-${tone}`;",
      ["2xl:", "-theme-"],
    ],
    ["a selector", "app.js", "document.querySelector(`.btn-${kind}`);", ["btn-"]],
  ])("finds the start of a class name built in %s", (_, file, text, expected) => {
    expect([...prefixes(file, text)]).toEqual(expected);
  });

  it.each([
    ["a whole name", "app.js", "const a = `card ${open ? 'is-open' : ''}`;"],
    ["a word that does not end in -, _, or :", "app.js", "const a = `size${n}` + 'card' + x;"],
    ["a space before the interpolation", "page.html", `<div class="card {{ extra }}"></div>`],
    ["a comment", "app.js", "// `size-${size}`"],
    ["a dash with no name", "app.js", "const a = `- ${n}` + `--${n}`;"],
  ])("finds none in %s", (_, file, text) => {
    expect(prefixes(file, text).size).toBe(0);
  });
});

describe("components a file renders", () => {
  const components = (file: string, text: string) => [...readByLanguage(file, text).components];

  it.each([
    ["Vue", "a.vue", '<template><div v-html="article" /></template>', "v-html"],
    ["Svelte", "a.svelte", "<div>{@html article}</div>", "{@html}"],
    ["React", "a.tsx", "<div dangerouslySetInnerHTML={{ __html: article }} />", "dangerouslySetInnerHTML"],
    ["Solid", "a.tsx", "<div innerHTML={article} />", "innerHTML"],
    ["Angular", "a.component.html", '<div [innerHTML]="article"></div>', "[innerHTML]"],
    ["Angular, in its other spelling", "a.component.html", '<div [innerHtml]="article"></div>', "[innerHtml]"],
    ["Astro", "a.astro", "<Fragment set:html={article} />", "set:html"],
    ["Alpine", "a.html", '<div x-html="article"></div>', "x-html"],
  ])("counts HTML %s sets from a string", (_, file, text, expected) => {
    expect(components(file, text)).toEqual([expected]);
  });

  it.each([
    ["a script", "a.tsx", '<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: data }} />'],
    ["a style", "a.astro", "<style set:html={css} />"],
    ["a binding with no value", "a.vue", "<template><div v-html /></template>"],
    ["Svelte's other tags", "a.svelte", "<div>{@render children()}{@const a = 1}</div>"],
  ])("does not count HTML set on %s", (_, file, text) => {
    expect(components(file, text)).toEqual([]);
  });

  it.each([
    [
      "Next.js's Link in JSX",
      "app.tsx",
      `export default () => <Link href="/"><Image src="/a.png" /></Link>;`,
      ["Link", "Image"],
    ],
    ["a component inside a JSX expression", "app.jsx", "const a = open && <ChevronDown size={16} />;", ["ChevronDown"]],
    [
      "a component under a namespace",
      "app.tsx",
      "<Dialog.Trigger asChild><button /></Dialog.Trigger>",
      ["Dialog.Trigger"],
    ],
    ["a provider", "layout.tsx", `<ThemeProvider attribute="class">{children}</ThemeProvider>`, ["ThemeProvider"]],
    ["Vue Router's link", "a.vue", `<template><RouterLink to="/">Home</RouterLink></template>`, ["RouterLink"]],
    ["a Svelte component", "a.svelte", "<Icon name={name} />", ["Icon"]],
    ["an Astro component", "a.astro", "---\nimport Card from './Card.astro';\n---\n<Card />", ["Card"]],
    ["an MDX component", "a.mdx", "# Title\n\n<Chart />\n", ["Chart"]],
    [
      "Vue Router's link in lowercase",
      "a.vue",
      `<template><router-link to="/">Home</router-link></template>`,
      ["router-link"],
    ],
    ["a component Vue picks by name", "a.vue", `<template><component :is="icon" /></template>`, ["component"]],
    ["an Angular component", "a.component.html", "<mat-form-field><input /></mat-form-field>", ["mat-form-field"]],
    ["Blade's components", "a.blade.php", "<x-input /><livewire:list />", ["x-input", "livewire:list"]],
    ["a custom element in HTML", "page.html", "<theme-toggle></theme-toggle>", ["theme-toggle"]],
    [
      "a component a framework renders nothing for beside one it does",
      "a.tsx",
      "<Suspense><Nav /></Suspense>",
      ["Nav"],
    ],
  ])("finds %s", (_, file, text, expected) => {
    expect(components(file, text)).toEqual(expected);
  });

  it.each([
    ["plain elements", "app.tsx", `<a href="/"><svg /></a>`],
    ["a fragment", "app.tsx", "<><Fragment key={1}><React.Fragment>a</React.Fragment></Fragment></>"],
    [
      "React's wrappers that render nothing",
      "main.tsx",
      "<StrictMode><Suspense fallback={null}><Profiler id='a' /></Suspense></StrictMode>",
    ],
    [
      "Vue's built-ins that render nothing",
      "a.vue",
      "<template><KeepAlive><Teleport to='body' /></KeepAlive></template>",
    ],
    ["a capitalised tag in HTML, which is an element", "page.html", "<DIV>Hi</DIV>"],
    ["a capitalised word in script outside a tag", "app.ts", `const a = "Link"; type B = Array<Link>;`],
  ])("finds none in %s", (_, file, text) => {
    expect(components(file, text)).toEqual([]);
  });

  it("counts a component's tag name as an element when the browser keeps the tag", () => {
    expect(readByLanguage("a.component.html", "<app-field></app-field>").elements.has("app-field")).toBe(true);
  });

  it.each([
    ["Django's form", "a.html", "<form>{{ form.as_p }}</form>", "{{ }}"],
    ["a Django tag of a package", "a.html", "{% load crispy_forms_tags %}{% crispy form %}", "{% %}"],
    ["Twig's form row", "a.twig", "{{- form_row(form.email) -}}", "{{ }}"],
    ["a Hugo page's content", "a.gohtml", "<main>{{ .Content }}</main>", "{{ }}"],
    ["a Hugo shortcode", "a.md", '{{< figure src="a.png" >}}', "{{ }}"],
    ["Rails's form helper", "a.html.erb", "<%= form_with model: @post do |f| %><% end %>", "<%= %>"],
    ["Phoenix's raw HTML", "a.html.heex", "<main>{raw(@body)}</main>", "{ }"],
    ["EJS's raw HTML", "a.ejs", "<main><%- body %></main>", "<%- %>"],
    ["JSP's expression language", "a.jsp", "<main>${body}</main>", "${ }"],
    ["Blade's pagination links", "a.blade.php", "{{ $users->links() }}", "{{ }}"],
    ["Blade's raw HTML", "a.blade.php", "{!! $post->body !!}", "{!! !!}"],
    ["a Livewire component", "a.blade.php", "@livewire('counter')", "@"],
    ["Razor's HTML helper", "a.cshtml", "<main>@Html.TextBoxFor(m => m.Name)</main>", "@"],
    ["Handlebars's raw HTML", "a.hbs", "<main>{{{body}}}</main>", "{{ }}"],
    ["Mustache's raw HTML", "a.mustache", "<main>{{{body}}}</main>", "{{{ }}}"],
    ["Mustache's raw HTML after an ampersand", "a.mustache", "<main>{{& body}}</main>", "{{& }}"],
    ["PHP's echo", "a.php", "<main><?= $body ?></main>", "<?php ?>"],
    ["a WordPress template tag", "a.php", "<main><?php the_content(); ?></main>", "<?php ?>"],
    ["an echo in Blade's @php block", "a.blade.php", "@php echo $a; @endphp", "@php"],
    [
      "a template in another language",
      "a.vue",
      '<template lang="pug">\nrouter-link(to="/")\n</template>',
      '<template lang="pug">',
    ],
    ["an echo in a condition", "a.php", "<main><?php if ($a) { echo $a; } ?></main>", "<?php ?>"],
  ])("finds the template code that prints %s", (_, file, text, expected) => {
    expect(components(file, text)).toEqual([expected]);
  });

  it.each([
    [
      "Django's tags and comments",
      "a.html",
      "{% extends 'a.html' %}{% load static %}{% block b %}{% if a %}{% trans 'Hi' %}{% else %}{% include 'b.html' %}{% endif %}{% endblock %}{# form #}",
    ],
    ["template code inside a tag", "a.html", '<a href="{{ url }}" class="{% if on %}on{% endif %}" {{ attrs }}>Hi</a>'],
    [
      "Go's blocks",
      "a.gohtml",
      '{{ define "a" }}{{- if .A -}}{{ $x := .B }}{{ else }}{{ end }}{{/* no */}}{{ template "b" . }}{{end}}',
    ],
    ["Handlebars's blocks", "a.hbs", "{{#if a}}{{else}}{{/if}}{{> card}}{{!-- no --}}"],
    ["Mustache's escaped text", "a.mustache", "<p>{{ name }}</p>"],
    ["ERB's statements and comments", "a.html.erb", "<% if a %><%# no %><%- b -%><% end %>"],
    ["EJS's escaped text and includes", "a.ejs", "<%= title %><%- include('header') %><% if (a) { %><% } %>"],
    ["JSP's statements and comments", "a.jsp", "<%-- no --%><% if (a) { %><% } %>"],
    [
      "Blade's directives and comments",
      "a.blade.php",
      "@extends('a')@section('b')@if ($a)@include('c')@endif{{-- no --}}@php $a = 1; @endphp",
    ],
    [
      "Razor's statements",
      "a.cshtml",
      "@{ var a = 1; }@if (a) { <p>Hi</p> }@foreach (var b in c) { <p>Hi</p> }@* no *@",
    ],
    ["PHP's statements", "a.php", '<?xml version="1.0"?><?php if ($a): ?><?php $b = 1; ?><?php endif; ?>'],
    ["Vue's escaped text", "a.vue", "<template><p>{{ name }}</p></template>"],
    ["Svelte's escaped text", "a.svelte", "<p>{name}</p>"],
    [
      "tags a framework renders nothing for",
      "a.html",
      "<ng-container><ng-template><ng-content /></ng-template></ng-container>",
    ],
    [
      "Vue's keep-alive and Svelte's own tags",
      "a.svelte",
      "<svelte:head></svelte:head><svelte:window /><keep-alive></keep-alive>",
    ],
  ])("finds nothing that prints markup in %s", (_, file, text) => {
    expect(components(file, text)).toEqual([]);
  });
});

describe("markdown", () => {
  it("shows every element Markdown can render, and nothing for prose", () => {
    const read = shown("post.md", `# Title\n\nA surface and a switch.\n`);

    expect(read.elements.has("table")).toBe(true);
    expect(read.elements.has("h6")).toBe(true);
    expect(read.classes.size).toBe(0);
  });

  it("reads HTML in it, and front matter as data", () => {
    const read = shown("post.md", `---\nlayout: wide\n---\n<div class="callout">Hi</div>`);

    expect(read.classes.has("callout")).toBe(true);
    expect(read.classes.has("wide")).toBe(true);
  });

  it.each([
    ["an attribute list after a heading", "# Title {.lead}", ["lead"]],
    ["one of several classes", "# Title {.lead .w-1/2 .mt-[10px]}", ["lead", "w-1/2", "mt-[10px]"]],
    [
      "one with an id and an attribute",
      `![Map](map.png){#map .wide width=300 class="tall big"}`,
      ["wide", "tall", "big"],
    ],
    ["Kramdown's list", "Hello\n{: .lead}", ["lead"]],
    ["Kramdown's list with no space", "## Contents\n{:.no_toc.quiet}", ["no_toc", "quiet"]],
    ["a list on a fenced block", "```js {.numbered}\na();\n```", ["numbered"]],
    ["a container", "::: warning\nHot\n:::", ["warning"]],
    ["a container with no space and a title", ":::tip[Read me]\nHi\n:::", ["tip"]],
    ["a container in a quote, with four colons", "> :::: details More\n> Hi\n> ::::", ["details"]],
    ["a container that names its class in braces", "::: {.note}\nHi\n:::", ["note"]],
    ["the classes VitePress adds to a container", "::: warning\r\nHot\r\n:::", ["custom-block", "custom-block-title"]],
  ])("reads the classes of %s", (_case, text, classes) => {
    for (const file of ["post.md", "post.markdown", "post.mdx"]) {
      const { classText } = readByLanguage(file, text);
      const found = [...findClasses(classText.join("\n"), new Set(classes))];

      expect(classes.filter((name) => !found.includes(name))).toEqual([]);
    }
  });

  it.each([
    ["a container", "::: warning\nHot\n:::", ["div"]],
    ["a details container", "::: details More\nHi\n:::", ["details", "summary"]],
  ])("shows the elements VitePress makes of %s", (_case, text, elements) => {
    const { elements: shown } = readByLanguage("post.md", text);

    expect([...shown].filter((name) => ["div", "details", "summary"].includes(name)).toSorted()).toEqual(elements);
  });

  it.each([
    ["a fence's language", "```js\na();\n```", ["language-js"]],
    ["one of tildes with a title", "~~~ c++ title=a\na();\n~~~", ["language-c++"]],
    [
      "one in a list, a quote, and with lines marked",
      "- ```ts{1,3}\n  a();\n  ```\n\n> ```vue:line-numbers\n> a\n> ```",
      ["language-ts", "language-vue"],
    ],
    ["GitHub's alert", "> [!NOTE]\n> Hi", ["markdown-alert", "markdown-alert-note", "markdown-alert-title"]],
    ["an alert in VitePress", "> [!WARNING]\r\n> Hi", ["warning", "custom-block", "custom-block-title"]],
    ["footnotes in remark and GitHub", "Hi[^1]\n\n[^1]: There", ["footnotes", "data-footnote-backref", "sr-only"]],
    [
      "footnotes in markdown-it",
      "Hi[^a]\n\n[^a]: There",
      ["footnote-ref", "footnotes-sep", "footnotes-list", "footnote-item", "footnote-backref"],
    ],
    ["footnotes in kramdown and Python-Markdown", "Hi[^a]\n\n[^a]: There", ["footnote", "reversefootnote"]],
  ])("reads the classes a renderer adds for %s", (_case, text, classes) => {
    for (const file of ["post.md", "post.mdx"]) {
      const { classText } = readByLanguage(file, text);
      const found = [...findClasses(classText.join("\n"), new Set(classes))];

      expect(classes.filter((name) => !found.includes(name))).toEqual([]);
    }
  });

  it("shows the elements, the id, and the attributes of footnotes and alerts, only where a file writes them", () => {
    const notes = shown("post.md", "Hi[^1]\n\n[^1]: There");

    expect(["sup", "section", "div"].filter((name) => !notes.elements.has(name))).toEqual([]);
    expect(notes.ids.has("footnote-label")).toBe(true);
    expect(["data-footnotes", "data-footnote-ref"].filter((name) => !notes.attributes.has(name))).toEqual([]);
    expect(["div", "svg", "path"].filter((name) => !shown("a.md", "> [!TIP]\n> Hi").elements.has(name))).toEqual([]);

    const plain = shown("post.md", "Hi [there](#a) in 2^2^.");

    expect(["sup", "section", "div", "svg"].filter((name) => plain.elements.has(name))).toEqual([]);
  });

  it("shows the id and the attributes of an attribute list", () => {
    const read = shown("post.md", "## Setup {#setup data-level=2}");

    expect(read.ids.has("setup")).toBe(true);
    expect(read.attributes.has("data-level")).toBe(true);
  });

  it.each([
    ["a container's title", "::: warning card\nHot\n:::"],
    ["a bracket at the start of a quote", "> [card] is a word"],
    ["a word on a fence that closes", "```\na\n```\ncard"],
    ["braces that hold no attribute list", "Write {card} or {card, table} here."],
    ["colons inside a line", "Run it ::: card"],
    ["two colons", ":: card"],
  ])("shows no class for %s", (_case, text) => {
    expect(shown("post.md", text).classes.has("card")).toBe(false);
  });

  it.each([
    ["braces", (count: number) => "{.a ".repeat(count)],
    ["an unclosed brace", (count: number) => `{${" .a".repeat(count)}`],
    ["colons", (count: number) => ":".repeat(count)],
    ["quote marks", (count: number) => "> ".repeat(count)],
    ["list marks", (count: number) => "- ".repeat(count)],
    ["fences", (count: number) => "```js\n".repeat(count)],
    ["backticks", (count: number) => "`".repeat(count)],
    ["footnote brackets", (count: number) => "[^".repeat(count)],
    ["alert brackets", (count: number) => "> [!".repeat(count)],
  ])(
    "reads many %s in linear time",
    async (_case, textOf) => {
      const grown = await growth((scale) =>
        expect(shown("post.md", textOf(20_000 * scale)).elements.size).toBeGreaterThan(0),
      );

      expect(grown).toBeLessThan(MAX_GROWTH);
    },
    30_000,
  );

  it("reads JSX in MDX", () => {
    expect(shown("post.mdx", `<Note kind={"warning"} />`).classes.has("warning")).toBe(true);
  });
});

describe("data and other files", () => {
  it.each([
    ["JSON", "data.json", `{ "classes": "card primary" }`],
    ["YAML", "site.yml", `hero: card primary`],
    ["Pug", "page.pug", `table.card#main(data-x)`],
    ["Python", "view.py", `html = '<table class="card">'`],
  ])("reads %s as words in every role", (_case, file, text) => {
    const read = shown(file, text);

    expect(read.classes.has("card")).toBe(true);
  });

  it("reads Pug's tag and class together and apart", () => {
    const read = shown("page.pug", `table.data#main`);

    expect(read.elements.has("table")).toBe(true);
    expect(read.classes.has("data")).toBe(true);
    expect(read.ids.has("main")).toBe(true);
  });
});

/* One page per language, written as projects in it write one: each class,
   element, id, and attribute in `shows` has to be found, and each word in
   `hides`, written only in prose or a comment, must not keep a class. A
   language added to `LANGUAGES` without a page here fails the first test. */
const PAGES: Record<string, { file: string; text: string; shows: string[]; hides?: string[] }> = {
  HTML: {
    file: "index.html",
    text: `<!-- old-card --><nav class="navbar" id="top"><a class="nav-link" data-bs-toggle="dropdown">Menu</a></nav><p>Plain prose-word.</p>
<input {{ 'checked' if on }} class="toggle" {% if a > 1 %}disabled{% endif %}>
{% include "menu.html" with {"cls": "menu-lg"} %}<p class="lead">{{ title }}</p>`,
    shows: [".navbar", ".nav-link", "<nav", "#top", "[data-bs-toggle", ".toggle", ".menu-lg", ".lead", "[disabled"],
    hides: [".old-card", ".prose-word"],
  },
  PHP: {
    file: "single.php",
    text: `<article <?php post_class( 'entry' ); ?>>
  <input type="checkbox" <?php checked( $on ); ?> class="form-check-input">
  <select class="form-select"><option <?php selected( $v, 'a' ); ?> value="a">A</option></select>
  <div class="<?php echo $on ? "is-active" : ""; ?> panel"></div>
</article>`,
    shows: [".entry", ".form-check-input", ".form-select", ".is-active", ".panel", "<option", "[value"],
  },
  Blade: {
    file: "card.blade.php",
    text: `<div @class(['p-4', 'font-bold' => $isActive]) class="card">
  @include('partials.badge', ['class' => 'badge-lg'])
  <span @style(['color: red' => $warn]) class="label">{!! $html !!}</span>
  <input @if($count > 1) checked @endif class="form-input">
</div>`,
    shows: [".p-4", ".font-bold", ".card", ".badge-lg", ".label", ".form-input", "[checked"],
  },
  ERB: {
    file: "show.html.erb",
    text: `<div class="card <%= "is-open" if open? %>" <%= tag.attributes(data: { a: 1 }) %>>
  <%= link_to "Edit", path, class: "btn" %>
  <% if x > 1 %><span class="badge">1</span><% end %>
</div>`,
    shows: [".card", ".is-open", ".btn", ".badge", "<span"],
  },
  EJS: {
    file: "menu.ejs",
    text: `<%_ if (items.length > 1) { _%>
  <button <% if (count > 2) { %>disabled<% } %> class="<%= open ? "active" : "" %> toggle">table</button>
  <%# menu %><%-include("item", { cls: "menu-item" })%>
<% } %>`,
    shows: ["[disabled", ".active", ".toggle", ".menu-item", ".include", "<button"],
    hides: [".table", "<table", ".button"],
  },
  Jinja: {
    file: "base.html.j2",
    text: `{# navigation #}{% set link_class = "nav-link" %}
<nav {% if count > 1 %}data-many{% endif %} class="{{ "dark" if dark_mode else "" }} bar">table</nav>`,
    shows: [".nav-link", "[data-many", ".dark", ".bar", "<nav"],
    hides: [".table", "<table"],
  },
  Razor: {
    file: "Index.cshtml",
    text: `@{ var tone = Model.On ? "success" : "warning"; }
@* badge *@
@if (Model.Count > 1) { var size = "many"; <span class="@size">@Model.Count</span> }
<a asp-controller="Home" asp-action="Index" asp-route-id="@Model.Key"
   class="@(Model.Count > 1 ? "a" : "b") link">@Model.Title</a>
<input @Html.Raw(Model.Count > 1 ? "disabled" : "") class="field">table`,
    shows: [
      ".success",
      ".warning",
      ".badge",
      ".many",
      "[asp-action",
      ".Key",
      ".a",
      ".b",
      ".link",
      ".Title",
      "[disabled",
      ".field",
    ],
    hides: [".table", "<table", ".Home"],
  },
  Mustache: {
    file: "card.mustache",
    text: `{{! card }}<article {{#featured}}data-featured{{/featured}} class="{{kind}} panel">
  {{{body}}}{{> badge}}table
</article>`,
    shows: ["[data-featured", ".kind", ".panel", ".body", ".badge", "<article"],
    hides: [".table", "<table"],
  },
  JSP: {
    file: "item.jsp",
    text: `<%@ page contentType="text/html" %><%-- skip %> here --%>
<input <% if (count > 1) { %>disabled<% } %> class="\${count > 1 ? "many" : "single"} field">
<%= render("badge") %>table`,
    shows: [".contentType", ".here", "[disabled", ".many", ".single", ".field", ".badge"],
    hides: [".table", "<table"],
  },
  Go: {
    file: "list.gohtml",
    text: `{{- $item := "list-item" -}}
<ul {{if gt .Count 1}}data-many{{end}} class="{{if .Open}}{{ "expanded" }}{{end}} list">table</ul>`,
    shows: [".list-item", "[data-many", ".expanded", ".list", "<ul"],
    hides: [".table", "<table"],
  },
  EEx: {
    file: "form.html.eex",
    text: `<input <%= if count > 1, do: "disabled" %> class="<%= if on, do: "active" %> field">
<%= render("button.html", class: "btn") %>table`,
    shows: ["[disabled", ".active", ".field", ".btn"],
    hides: [".table", "<table"],
  },
  HEEx: {
    file: "button.html.heex",
    text: `<button {@rest} title={if @count > 1, do: gettext("many %{items}", items: @count)}
        class={["btn", @active && "active"]} id="save">
  {render_slot(@inner_block, "btn-label")}<%= @label %>table
</button>`,
    shows: [".rest", ".count", ".many", ".btn", ".active", "#save", ".btn-label", ".label"],
    hides: [".table", "<table"],
  },
  Nunjucks: {
    file: "base.njk",
    text: `<body class="{{ 'home' if page.home }} layout" {% if dark %}data-theme="dark"{% endif %}><main class="content"></main></body>`,
    shows: [".home", ".layout", ".content", "[data-theme"],
  },
  Twig: {
    file: "page.html.twig",
    text: `<div class="{{ html_classes('card', { 'card--on': on }) }}" {% if a > 1 %}hidden{% endif %}><p class="text"></p></div>`,
    shows: [".card", ".card--on", ".text", "[hidden"],
  },
  Liquid: {
    file: "product.liquid",
    text: `<div class="product {% if product.available %}in-stock{% endif %}" {% if x > 1 %}data-many{% endif %}><span class="price">{{ product.price | money }}</span></div>`,
    shows: [".product", ".in-stock", ".price", "[data-many"],
  },
  Handlebars: {
    file: "post.hbs",
    text: `<article class="post {{#if featured}}post--featured{{/if}}" {{#if (gt a 1)}}hidden{{/if}}><h2 class="title">{{{title}}}</h2></article>`,
    shows: [".post", ".post--featured", ".title", "[hidden"],
  },
  Vue: {
    file: "Card.vue",
    text: `<template><div class="card" :class="{ 'is-open': open }" @click="toggle"><DataTable /><p v-if="a > 1" class="hint">{{ label }}</p></div></template>
<script setup>const kind = "warning";</script>`,
    shows: [".card", ".is-open", ".hint", ".warning"],
  },
  Svelte: {
    file: "Card.svelte",
    text: `<div class="card {open ? 'is-open' : ''}" class:active={on}>{#if a > 1}<p class="hint">x</p>{/if}</div>`,
    shows: [".card", ".is-open", ".active", ".hint"],
  },
  Astro: {
    file: "Card.astro",
    text: `---\nconst tone = "info";\n---\n<div class:list={["card", { active: on }]}><p class="hint">{a > 1 && "many"}</p></div>`,
    shows: [".card", ".active", ".hint", ".info", ".many"],
  },
  JavaScript: {
    file: "app.js",
    text: `// old-card\nel.classList.add("show"); const v = <div className="card" />;`,
    shows: [".show", ".card", "<div"],
    hides: [".old-card"],
  },
  TypeScript: {
    file: "app.tsx",
    text: `const C = <T,>(x: T) => <div className={cn("btn", on && "active", { "is-x": y })} />;`,
    shows: [".btn", ".active", ".is-x"],
  },
  Markdown: {
    file: "post.md",
    text: `---\nlayout: post\n---\n# Title\n\nSome prose-word.\n\n<div class="note">{% include "x.html" cls: "callout" %}</div>`,
    shows: [".note", ".callout", "<table"],
    hides: [".prose-word"],
  },
  MDX: {
    file: "post.mdx",
    text: `# Title\n\n<Note kind={"warning"} />\n\n<div className="aside" />`,
    shows: [".warning", ".aside"],
  },
};

// Whether `name`, written as a selector writes it (`.card`, `<nav`, `#top`, `[data-x`), is shown in its role.
function isShown(read: ReturnType<typeof shown>, name: string): boolean {
  const bare = name.slice(1);

  return name[0] === "."
    ? read.classes.has(bare)
    : name[0] === "<"
      ? read.elements.has(bare)
      : name[0] === "#"
        ? read.ids.has(bare)
        : read.attributes.has(bare);
}

describe("each language", () => {
  it("has a page for every language", () => {
    expect(Object.keys(PAGES).toSorted()).toEqual(LANGUAGES.map((language) => language.name).toSorted());
  });

  it.each(Object.entries(PAGES))("reads %s by the language its file name says", (name, page) => {
    const read = shown(page.file, page.text);

    expect(page.shows.filter((expected) => !isShown(read, expected))).toEqual([]);
    expect((page.hides ?? []).filter((hidden) => isShown(read, hidden))).toEqual([]);
    expect(languageOf(page.file)?.name).toBe(name);
  });

  it.each(["page.jinja", "page.jinja2", "page.razor", "page.tmpl", "page.html.leex"])("reads %s as markup", (file) => {
    const read = shown(file, "<p class='lead'>table</p>");

    expect(read.classes).toEqual(new Set(["lead"]));
    expect(read.elements).toEqual(new Set(["p"]));
  });

  /* Template code may hold `>`, quotes, and spaces, which a tag otherwise
     ends at or splits on. Wherever a language's code stands, its words count
     and the tag goes on after it. */
  const codeCases = LANGUAGES.flatMap((language) =>
    (language.reader === "script" ? [] : language.syntax.code).map(
      (code) => [language.name, code.example("'code-word' > \"q\", $x"), language] as const,
    ),
  );

  it.each(codeCases)("reads %s's %s wherever it stands", (_name, example, language) => {
    const file = `page${language.extensions[0]}`;
    const places = [
      `<div ${example} class="after">`,
      `<div class="${example} after">`,
      `<div data-x="${example}" class="after">`,
      `<p>${example}</p><div class="after">`,
    ];

    const missed = places.filter((text) => {
      const read = shown(file, text);

      return (
        !read.classes.has("after") ||
        ![read.classes, read.elements, read.ids, read.attributes].every((role) => role.has("code-word"))
      );
    });

    expect(missed).toEqual([]);
  });

  it("reads what a tag holds that no attribute syntax explains as words, and goes on after it", () => {
    const read = shown("page.html", `<div ~weird('a b', "c > d") class="after">`);

    expect(read.classes.has("after")).toBe(true);
    expect(read.classes.has("weird")).toBe(true);
  });

  it("picks the longest file name ending, so Blade is not plain PHP", () => {
    expect(shown("x.blade.php", `@include('p', ['class' => 'badge'])`).classes.has("badge")).toBe(true);
    expect(shown("x.php", `<p>@media print</p>`).classes.has("print")).toBe(false);
  });
});

describe("configured languages", () => {
  // What `text`, as the file `file`, shows with `languages` configured.
  async function shownWith(languages: Record<string, unknown>, file: string, text: string) {
    return rolesOf(await readWith(languagesOf(languages, "the config"), file, text));
  }

  const PAGE = `<table class="lead">prose</table>`;

  it("reads a configured ending as the built-in language it names", async () => {
    const read = await shownWith({ ".tpl": "HTML" }, "views/page.tpl", PAGE);

    expect(read.elements).toEqual(new Set(["table"]));
    expect(read.classes).toEqual(new Set(["lead"]));
  });

  it("reads an ending named words as words, in place of the built-in language", async () => {
    const read = await shownWith({ ".html": "words" }, "page.html", PAGE);

    expect(read.classes.has("prose")).toBe(true);
    expect(read.elements.has("prose")).toBe(true);
  });

  it("matches a configured ending without regard to the file name's case", async () => {
    expect((await shownWith({ ".tpl": "HTML" }, "PAGE.TPL", PAGE)).classes).toEqual(new Set(["lead"]));
  });

  it("picks the longest ending, whether configured or built in", async () => {
    // `.blade.php` is longer than a configured `.php`, so a Blade file stays Blade.
    expect((await shownWith({ ".php": "words" }, "x.blade.php", "<p>prose</p>")).classes.has("prose")).toBe(false);
    expect((await shownWith({ ".php": "words" }, "x.php", "<p>prose</p>")).classes.has("prose")).toBe(true);
    // A configured `.page.tpl` is longer than a configured `.tpl`.
    expect((await shownWith({ ".tpl": "HTML", ".page.tpl": "words" }, "x.page.tpl", PAGE)).classes.has("prose")).toBe(
      true,
    );
    expect((await shownWith({ ".tpl": "HTML", ".page.tpl": "words" }, "x.tpl", PAGE)).classes.has("prose")).toBe(false);
  });

  it("leaves a file no configured ending matches to the built-in languages", async () => {
    expect((await shownWith({ ".tpl": "words" }, "page.html", PAGE)).classes).toEqual(new Set(["lead"]));
  });

  it("reads a file with a reader function, given its text and its name, and takes element names in lowercase", async () => {
    const calls: [string, string][] = [];
    const read = await shownWith(
      {
        ".pug": (text: string, file: string) => {
          calls.push([text, file]);

          return { classes: ["card lead"], elements: ["TABLE"], ids: ["main"], attributes: ["data-state"] };
        },
      },
      "views/page.pug",
      "table#main.card.lead",
    );

    expect(calls).toEqual([["table#main.card.lead", "views/page.pug"]]);
    expect(read).toEqual({
      classes: new Set(["card", "lead"]),
      elements: new Set(["table"]),
      ids: new Set(["main"]),
      attributes: new Set(["data-state"]),
    });
  });

  it("waits for a reader that returns a promise", async () => {
    const read = await shownWith(
      { ".pug": async () => ({ classes: ["card"], elements: [], ids: [], attributes: [] }) },
      "page.pug",
      "",
    );

    expect(read.classes).toEqual(new Set(["card"]));
  });

  it("names the file and the ending when a reader fails, keeping its error as the cause", async () => {
    const failure = new Error("unexpected token");
    const reading = shownWith(
      {
        ".pug": async () => {
          throw failure;
        },
      },
      "views/page.pug",
      "",
    );

    await expect(reading).rejects.toThrow('cannot read "views/page.pug" with the reader for ".pug": unexpected token');
    await expect(reading).rejects.toHaveProperty("cause", failure);
  });

  it.each([
    ["nothing", undefined, "it returned undefined"],
    ["a string", "card", "it returned a string"],
    ["a list", [], "it returned a list"],
    ["no ids", { classes: [], elements: [], attributes: [] }, "its ids is not a list of strings"],
    [
      "classes as a string",
      { classes: "card", elements: [], ids: [], attributes: [] },
      "its classes is not a list of strings",
    ],
    [
      "a number among the elements",
      { classes: [], elements: [1], ids: [], attributes: [] },
      "its elements is not a list of strings",
    ],
  ])("names the file and the ending when a reader returns %s", async (_case, result, message) => {
    await expect(shownWith({ ".pug": () => result }, "views/page.pug", "")).rejects.toThrow(
      `cannot read "views/page.pug" with the reader for ".pug": ${message}; return { classes, elements, ids, attributes }, each a list of strings.`,
    );
  });

  it.each([
    ["a list", [".tpl"], "languages is not an object"],
    ["a string", ".tpl", "languages is not an object"],
    ["null", null, "languages is not an object"],
    ["an ending without its dot", { tpl: "HTML" }, 'languages names "tpl", which is not a file name ending'],
    ["a dot alone", { ".": "HTML" }, 'languages names ".", which is not a file name ending'],
    ["an ending in capitals", { ".TPL": "HTML" }, 'languages names ".TPL", which is not a file name ending'],
    ["an ending with a slash", { ".d/x": "HTML" }, 'languages names ".d/x", which is not a file name ending'],
    ["an ending with a space", { ". tpl": "HTML" }, 'languages names ". tpl", which is not a file name ending'],
    ["a name no language has", { ".tpl": "html" }, 'languages maps ".tpl" to "html", which is no language'],
    [
      "a value that is neither a name nor a function",
      { ".tpl": 42 },
      'languages maps ".tpl" to 42, which is no language',
    ],
  ])("refuses languages that hold %s", (_case, languages, message) => {
    expect(() => languagesOf(languages, "the config")).toThrow(`the config: ${message}`);
  });

  it("lists every language name a configured ending may take", () => {
    expect(() => languagesOf({ ".tpl": "Htm" }, "the config")).toThrow(
      `name one of ${LANGUAGES.map((language) => language.name).join(", ")}, or "words", or give a function that reads the file.`,
    );
  });

  it("types an ending's language as a built-in name, still taking any string the config check judges", () => {
    type Value = NonNullable<Config["languages"]>[string];

    // Each name once: a language must have one of these names, and this list must name every language.
    const names = Object.keys({
      HTML: true,
      PHP: true,
      Blade: true,
      ERB: true,
      EJS: true,
      Jinja: true,
      Razor: true,
      Mustache: true,
      JSP: true,
      Go: true,
      EEx: true,
      HEEx: true,
      Nunjucks: true,
      Twig: true,
      Liquid: true,
      Handlebars: true,
      Vue: true,
      Svelte: true,
      Astro: true,
      JavaScript: true,
      TypeScript: true,
      Markdown: true,
      MDX: true,
    } satisfies Record<LanguageName, true>);

    expect(names.toSorted()).toEqual(LANGUAGES.map((language) => language.name).toSorted());
    expectTypeOf<LanguageName>().not.toEqualTypeOf<string>();
    expectTypeOf<LanguageName | "words" | Reader>().toExtend<Value>();
    expectTypeOf<string>().toExtend<Value>();
    // A plain string would swallow the names, and an editor would offer none of them.
    expectTypeOf<Value>().not.toEqualTypeOf<string | Reader>();
  });
});

describe("code nested deep", () => {
  it.each([
    ["template literals, `${, 6000 deep in a .js page", "page.js", "`${", "}`", 6000, ';\nconst c = "after";'],
    ['Vue bindings, <a :class="{, 8000 deep', "page.vue", '<a :class="{', "}", 8000, '\n<b class="after"></b>'],
    ["JSX attributes, (<a b={, 4000 deep", "page.tsx", "(<a b={", "}/>)", 4000, ';\nconst c = "after";'],
    ["JSX children that never close, (<a>{, 8000 deep", "page.tsx", "(<a>{", "", 8000, ';\nconst c = "after";'],
    ["spreads, <a {, 4000 deep in a .tsx page", "page.tsx", "<a {", "}/>", 4000, ';\nconst c = "after";'],
    ["spreads, <a {, 4000 deep in a .vue page", "page.vue", "<a {", "}>", 4000, '\n<b class="after"></b>'],
    ["spreads, <a {, 4000 deep in a .svelte page", "page.svelte", "<a {", "}>", 4000, '\n<b class="after"></b>'],
    ["spreads, <a {, 4000 deep in a .astro page", "page.astro", "<a {", "}>", 4000, '\n<b class="after"></b>'],
  ])("reads %s, and the class after them", (_, file, open, close, depth, after) => {
    expect(shown(file, `${open.repeat(depth)}${close.repeat(depth)}${after}`).classes).toContain("after");
  });

  // Each level used to search the rest of the file for where it closes: 8,000 Vue bindings took a second.
  it.each([
    ["template literals, `${", "page.js", "`${", "}`"],
    ["template literals never closed, `${`${", "page.js", "`${`${", ""],
    ['Vue bindings, <a :class="{', "page.vue", '<a :class="{', "}"],
    ["JSX attributes, (<a b={", "page.tsx", "(<a b={", "}/>)"],
    ["JSX children that never close, (<a>{", "page.tsx", "(<a>{", ""],
    ["scripts in JSX, (<script>{", "page.tsx", "(<script>{", ""],
    ["spreads, <a {, in a .svelte page", "page.svelte", "<a {", "}>"],
  ])("reads %s in time that grows linearly with their depth", async (_, file, open, close) => {
    const depth = 250;

    expect(
      await growth((scale) => readByLanguage(file, `${open.repeat(depth * scale)}${close.repeat(depth * scale)}`)),
    ).toBeLessThan(MAX_GROWTH);
  });

  it.each([
    ["WordPress blocks", "", `<!-- wp:x {"className":"a"} /-->`, ""],
    ["WordPress blocks that never end", "", `<!-- wp:x {"className":"a" `, ""],
    ["classes in one WordPress block", "<!-- wp:x {", `"className":"a",`, "} /-->"],
    ["classes PHP never closes", "<!-- wp:x {", `"className":"<?php `, "} /-->"],
    ["classes with template code never closed", "<!-- wp:x {", `"className":"{{ {% `, "} /-->"],
    ["escaped quotes in a class", `<!-- wp:x {"className":"`, `\\" `, `"} /-->`],
    ["code in one class", `<!-- wp:x {"className":"`, `<?php echo "a"; ?>`, `"} /-->`],
  ])("reads many %s in linear time", async (_, open, unit, close) => {
    for (const file of ["page.php", "page.html"]) {
      // oxlint-disable-next-line no-await-in-loop -- runs at once would slow each other
      const grown = await growth((scale) => readByLanguage(file, `${open}${unit.repeat(250 * scale)}${close}`));

      expect(grown, `in ${file}`).toBeLessThan(MAX_GROWTH);
    }
  });

  it("reads unclosed JSX tags with parentheses in linear time (#1109)", async () => {
    const ratio = await growth((scale) => {
      const text = "(<b>x<a (".repeat(32 * scale);

      expect(shown("page.tsx", text + '; const c = "after";').classes).toContain("after");
    });

    expect(ratio).toBeLessThan(MAX_GROWTH);
  });
});

/* What random markup and script are made of: what starts or ends a tag, a
   value, a string, a comment, template code, or a block in some language. */
const PIECES = [
  "<a ",
  "<A ",
  "<script>",
  "</script>",
  "<style>",
  "</style>",
  "<",
  ">",
  "/>",
  "</a>",
  "<>",
  "</>",
  "{",
  "}",
  "${",
  "`",
  '"',
  "'",
  "(",
  ")",
  "[",
  "]",
  "=",
  ":class=",
  "class=",
  "className=",
  "{{",
  "}}",
  "{%",
  "%}",
  "{#",
  "<%",
  "%>",
  "<?",
  "?>",
  "@{",
  "@(",
  "@if (",
  "@php ",
  "@endphp",
  "@let x =",
  "@code {",
  '<template lang="pug">',
  "if (",
  "pageTransition: {",
  "h(Transition, ",
  "@class([",
  "{!!",
  "<!--",
  "-->",
  "//",
  "/*",
  "*/",
  "\n",
  " ",
  "x",
  "btn-",
  "/",
  "\\",
  "---\n",
  "+",
  "return ",
  ",",
  ":",
  ".",
  "İ",
];
// A file of each language, and one no language claims, read as words.
const FILES = [...LANGUAGES.map((language) => `page${language.extensions[0]}`), "page.txt"];

function randomText(random: ReturnType<typeof seeded>, pieces: number): string {
  let text = "";

  for (let piece = 0; piece < pieces; piece++) {
    text += random.pick(PIECES);
  }

  return text;
}

describe("random markup and script", () => {
  it("reads any of them in every language without failing", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = seeded(seed);
      const text = randomText(random, 1 + random.below(200));

      for (const file of FILES) {
        expect(() => readByLanguage(file, text), `seed ${seed}, ${file}: ${JSON.stringify(text)}`).not.toThrow();
      }
    }
  });

  // A few pieces repeated nest what they open, as code written to slow a build would.
  it("reads a few of them repeated in time that grows linearly with the repeats", async () => {
    for (let seed = 1; seed <= 120; seed++) {
      const random = seeded(seed);
      const unit = randomText(random, 1 + random.below(5));
      const file = random.pick(FILES);
      // oxlint-disable-next-line no-await-in-loop -- runs at once would slow each other
      const grown = await growth((scale) => readByLanguage(file, unit.repeat(200 * scale)));

      expect(grown, `seed ${seed}, ${file}: ${JSON.stringify(unit)}`).toBeLessThan(MAX_GROWTH);
    }
  });
});
