import { describe, expect, it } from "vitest";

import { build, css } from "./browser.ts";

/* A project whose files render components keeps the element and attribute
   rules of its own stylesheets, and a package's stylesheet that loses one
   says so (docs/internal/design.md#what-a-selector-needs). */

const NEXT_PAGE = {
  path: "src/app/page.tsx",
  text: `export default () => <nav className="card"><Link href="/">Home</Link><Image src="/a.png" /><ChevronDown /></nav>;`,
};
const PLAIN_PAGE = { path: "src/page.html", text: '<nav class="card">Home</nav>' };

// The browser lays a stylesheet out one declaration to a line; the cases are written without the layout.
const squeezed = (css: string) =>
  css
    .replaceAll(/\s*([{}])\s*/g, "$1")
    .replaceAll(/;\s*/g, ";")
    .replaceAll(";}", "}")
    .replaceAll(/:\s+/g, ":")
    .trim();

const trimmed = async (stylesheet: string, files: { path: string; text: string }[], name = "src/app.css") => {
  const result = await build({ stylesheets: [css(name, { text: stylesheet })] }, { files });

  return { ...result, css: squeezed(result.css.replace(/^\/\*! frisket \*\/\n/, "")) };
};

describe("a project whose files render components", () => {
  it.each([
    ["an element rule", "a{color:inherit}", "a{color:inherit}"],
    ["an attribute rule", "[data-theme=dark] .card{color:#fff}", "[data-theme=dark] .card{color:#fff}"],
    ["an element after a class found", ".card a{color:red}", ".card a{color:red}"],
    [
      "an element and an attribute together",
      "a[aria-current=page]{font-weight:700}",
      "a[aria-current=page]{font-weight:700}",
    ],
    [
      "an element inside :is() beside a class not found",
      ":is(.nope,svg) path{fill:red}",
      ":is(.nope,svg) path{fill:red}",
    ],
    ["a nested element rule", ".card{&>img{max-width:100%}}", ".card{&>img{max-width:100%}}"],
    ["an element after a class not found", ".nope a{color:red}", ""],
    ["an element after an id not found", "#nope a{color:red}", ""],
    ["a class not found beside an element", "a.nope{color:red}", ""],
    ["an element that can never match", "a:not(a){color:red}", ""],
  ])("keeps the own stylesheet's %s only when a class or id does not drop it", async (_, stylesheet, expected) => {
    expect((await trimmed(stylesheet, [NEXT_PAGE])).css).toBe(expected);
  });

  it.each([
    ["Django's form", "templates/a.html", '<form class="card">{{ form.as_p }}</form>'],
    ["Rails's form helper", "app/views/a.html.erb", '<div class="card"><%= form_with model: @post %></div>'],
    [
      "Vue Router's link in lowercase",
      "src/a.vue",
      '<template><nav class="card"><router-link to="/" /></nav></template>',
    ],
    ["HTML set from a string", "src/a.vue", '<template><div class="card" v-html="article" /></template>'],
    ["an Angular component", "src/a.component.html", '<div class="card"><mat-form-field /></div>'],
  ])("keeps the own stylesheet's element and attribute rules beside %s", async (_, path, text) => {
    const stylesheet = "input{margin:0}.card [type=email]{margin:0}.nope input{margin:0}";
    const own = await trimmed(stylesheet, [{ path, text }]);

    expect(own.css).toBe("input{margin:0}.card [type=email]{margin:0}");
    expect(own.notices).toEqual([]);
  });

  it("names HTML set from a string in a package's notice as the project writes it", async () => {
    const page = { path: "src/a.vue", text: '<template><Card class="card" v-html="article" /></template>' };
    const { notices } = await trimmed("input{margin:0}.card{margin:0}", [page], "node_modules/kit/kit.css");

    expect(notices[0]).toContain("renders markup frisket does not read, as <Card>, v-html.");
  });

  it("names the template code in a package's notice as the project writes it", async () => {
    const page = { path: "templates/a.html", text: '<c-field class="card" />{{ form.as_p }}{% crispy form %}' };
    const { css: kept, notices } = await trimmed("input{margin:0}.card{margin:0}", [page], "node_modules/kit/kit.css");

    expect(kept).toBe(".card{margin:0}");
    expect(notices).toEqual([
      'node_modules/kit/kit.css lost 1 rule that needs elements or attributes no file shows, as input, though the project renders markup frisket does not read, as <c-field>, {% %}, {{ }}. If they render it, add it to keep, as "input".',
    ]);
  });

  it("still drops an own stylesheet's unused element and attribute rules when no file renders a component", async () => {
    const { css: kept, report } = await trimmed("a{color:inherit}[data-theme=dark] .card{color:#fff}.card{margin:0}", [
      PLAIN_PAGE,
    ]);

    expect(kept).toBe(".card{margin:0}");
    expect(report.selectors.map(({ missing }) => missing)).toEqual([["a"], ["[data-theme]"]]);
  });

  it("reports an own stylesheet's dropped rule by the class or id it lacks alone", async () => {
    const { report, notices } = await trimmed(".nope a{color:red}#gone svg{fill:red}", [NEXT_PAGE]);

    expect(report.selectors.map(({ missing }) => missing)).toEqual([[".nope"], ["#gone"]]);
    expect(notices).toEqual([]);
  });

  it("counts no component a framework renders nothing for", async () => {
    const page = {
      path: "src/main.tsx",
      text: "root.render(<StrictMode><Fragment><nav className='card' /></Fragment></StrictMode>);",
    };

    expect((await trimmed("a{color:inherit}.card{margin:0}", [page])).css).toBe(".card{margin:0}");
  });

  it("keeps a package's stylesheet trimmed, with one notice naming its rules and the keep entries", async () => {
    const stylesheet =
      "a{color:inherit}a:hover{color:red}svg{display:block}[data-state=open]{opacity:1}.nope a{color:red}.card{margin:0}";
    const { css: kept, notices } = await trimmed(stylesheet, [NEXT_PAGE], "node_modules/kit/kit.css");

    expect(kept).toBe(".card{margin:0}");
    expect(notices).toEqual([
      'node_modules/kit/kit.css lost 4 rules that need elements or attributes no file shows, as a, a:hover, svg, though the project renders markup frisket does not read, as <ChevronDown>, <Image>, <Link>. If they render any of them, add those to keep, as "a", "svg", "[data-state]".',
    ]);
  });

  it("gives a package's stylesheet no notice when no file renders a component, or keep brings the rules back", async () => {
    const stylesheet = "a{color:inherit}.card{margin:0}";

    expect((await trimmed(stylesheet, [PLAIN_PAGE], "node_modules/kit/kit.css")).notices).toEqual([]);

    const { css: kept, notices } = await build(
      { stylesheets: [css("node_modules/kit/kit.css", { text: stylesheet })], keep: ["a"] },
      { files: [NEXT_PAGE] },
    );

    expect(kept).toContain("a {");
    expect(notices).toEqual([]);
  });

  it("names a few of many rules and names in the notice, with a count", async () => {
    const elements = ["abbr", "kbd", "dl", "dt", "dd", "sub", "sup", "small", "mark", "legend"];
    const { notices } = await trimmed(
      elements.map((element) => `${element}{margin:0}`).join(""),
      [NEXT_PAGE],
      "node_modules/kit/kit.css",
    );

    expect(notices).toEqual([
      'node_modules/kit/kit.css lost 10 rules that need elements or attributes no file shows, as abbr, kbd, dl, though the project renders markup frisket does not read, as <ChevronDown>, <Image>, <Link>. If they render some of the 10 names the rules need, add those to keep, as "abbr", "kbd", "dl".',
    ]);
  });

  it("names a few of many components, with a count", async () => {
    const page = { path: "src/App.jsx", text: "<><A /><B /><C /><D /><E /></>" };
    const { notices } = await trimmed("img{margin:0}", [page], "node_modules/kit/kit.css");

    expect(notices).toEqual([expect.stringContaining("as <A>, <B>, <C>, and 2 more.")]);
  });
});
