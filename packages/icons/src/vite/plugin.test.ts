import { describe, expect, it } from "vitest";

import { IconRegistry } from "../core/registry.js";
import type { IconAttribution, IconFamilyData } from "../core/types.js";
import { viteIcons, type ViteIconsOptions, viteIconsPlugin } from "./plugin.js";

function createFamily(attribution: IconAttribution = "notice"): IconFamilyData {
  return {
    aliases: { cancel: { parent: "x" } },
    icons: {
      user: { body: '<g stroke-width="2"><path d="user" /></g>' },
      x: { body: '<g stroke-width="2"><path d="x" /></g>' },
    },
    info: {
      attribution,
      author: { name: "Test Authors", url: "https://test.example" },
      license: { spdx: "ISC", title: "ISC License", url: "https://test.example/license" },
      name: "Test Family",
      strokeWidth: 2,
      tier: attribution === "credit" ? "extended" : "core",
      total: 2,
      upstream: { package: "test-icons", version: "1.0.0" },
    },
    prefix: "test",
  };
}

/**
 * Builds the plugin as Vite resolves it beside the named plugins, React's by
 * default, since svg mode writes JSX for the runtime it finds.
 */
function createPlugin(options: Partial<ViteIconsOptions> = {}, vitePlugins: string[] = ["vite:react-babel"]) {
  const plugin = viteIcons({ defaultPrefix: "test", families: [createFamily()], mode: "svg", ...options });
  (plugin.configResolved as (config: object) => void)({ plugins: vitePlugins.map((name) => ({ name })) });
  return {
    generateBundle(this: unknown) {
      (plugin.generateBundle as (this: unknown, options: object, bundle: object) => void).call(this, {}, {});
    },
    load: plugin.load as (id: string) => string | null,
    plugin,
    resolveId: plugin.resolveId as (id: string) => string | null,
    transform: (plugin.transform as { handler: (code: string, id: string) => { code: string } | null }).handler,
    transformIndexHtml: plugin.transformIndexHtml as (
      html: string,
      ctx: { filename?: string; server?: unknown },
    ) => unknown,
  };
}

interface EmittedFile {
  fileName: string;
  source: string;
  type: string;
}

function createBundleContext() {
  const files: EmittedFile[] = [];
  const warnings: string[] = [];
  return {
    context: {
      emitFile: (file: EmittedFile) => files.push(file),
      warn: (message: string) => warnings.push(message),
    },
    files,
    warnings,
  };
}

describe("viteIcons", () => {
  it("refuses a mode other than svg, naming the route that writes mask rules", () => {
    for (const options of [{}, { mode: "css" }] as never[]) {
      expect(() => viteIcons(options)).toThrow(/mode: "svg".*@codenhub\/icons\/frisket/);
    }
  });

  it("resolves the virtual stylesheet module", () => {
    const { plugin, resolveId } = createPlugin();

    expect(plugin.name).toBe("codenhub-icons");
    expect(resolveId("virtual:icons.css")).toBe("\0virtual:icons.css");
    expect(resolveId("some-other-module.css")).toBeNull();
  });

  it("leaves another plugin's resolved virtual module alone", () => {
    // "\0virtual:" is a generic Vite/Rollup convention for a resolved virtual
    // module id, not something unique to this plugin — Astro's own internal
    // pages module uses it too. `load` must only serve ids this plugin itself
    // resolved, or it corrupts modules it was never asked to handle.
    const { load } = createPlugin();

    expect(load("\0virtual:astro:pages")).toBeNull();
  });

  it("accepts a prepared registry instead of families", () => {
    const registry = new IconRegistry({ defaultPrefix: "test" });
    registry.registerFamily(createFamily());
    const { transformIndexHtml } = createPlugin({ families: [], registry });

    expect(transformIndexHtml('<i class="ic-user"></i>', {})).toContain("<svg");
  });

  it("emits the notice as an asset in file mode too", () => {
    const { generateBundle, transformIndexHtml } = createPlugin({ attribution: "file" });
    transformIndexHtml('<i class="ic-user"></i>', {});

    const { context, files } = createBundleContext();
    generateBundle.call(context);

    expect(files[0]?.fileName).toBe("icons-attribution.txt");
    expect(files[0]?.source).toContain("Test Family");
  });

  it("stays silent when the build owes no notice", () => {
    const { generateBundle, transformIndexHtml } = createPlugin({
      attribution: "off",
      families: [createFamily("none")],
    });
    transformIndexHtml('<i class="ic-user"></i>', {});

    const { context, files, warnings } = createBundleContext();
    generateBundle.call(context);

    expect(files).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

describe("viteIcons virtual icon modules", () => {
  it("resolves a per-icon module id", () => {
    const { resolveId } = createPlugin();

    expect(resolveId("virtual:@codenhub/icons/test/user")).toBe("\0virtual:@codenhub/icons/test/user");
  });

  it("serves the icon and its rendered markup", () => {
    const { load } = createPlugin();

    const code = load("\0virtual:@codenhub/icons/test/user");

    expect(code).toContain('export const icon = {"body"');
    expect(code).toContain("export const svg =");
    expect(code).toContain("export default svg;");
    expect(code).toContain('viewBox=\\"0 0 24 24\\"');
  });

  // codenhub/codenhub#452: the base rules reach an inlined `<svg>` only through
  // its `ic-` class, so without one `--ic-size` and `--ic-color` miss it.
  it("puts the icon's qualified class on its markup, under the configured prefix", () => {
    const { load } = createPlugin({ prefix: "ux" });

    const code = load("\0virtual:@codenhub/icons/cancel") ?? "";

    expect(code).toContain('export const svg = "<svg xmlns=');
    expect(code).toContain('class=\\"ux-test-x\\"');
    expect(code).not.toContain("aria-hidden");
  });

  it("resolves a bare name through aliases and the default prefix", () => {
    const { load } = createPlugin();

    expect(load("\0virtual:@codenhub/icons/cancel")).toContain('"iconName":"x"');
  });

  it("applies the configured stroke width", () => {
    const { load } = createPlugin({ strokeWidth: 1.5 });

    expect(load("\0virtual:@codenhub/icons/test/user")).toContain('stroke-width=\\"1.5\\"');
  });

  it("names the icon it could not resolve", () => {
    const { load } = createPlugin();

    expect(() => load("\0virtual:@codenhub/icons/test/absent")).toThrow('Unknown icon "test/absent"');
  });

  it("counts a family reached only through an icon module toward attribution", () => {
    const { generateBundle, load } = createPlugin({ attribution: "file" });
    load("\0virtual:@codenhub/icons/test/user");

    const { context, files } = createBundleContext();
    generateBundle.call(context);

    expect(files[0]?.source).toContain("Test Family");
  });
});

describe("viteIcons in svg mode", () => {
  it("preserves motion classes and does not warn about utilities left on other elements", () => {
    const { transformIndexHtml, generateBundle } = createPlugin({ mode: "svg" });
    const html = transformIndexHtml(
      '<button class="ic-trigger"><span><i class="ic-anim-spin ic-on-hover ic-user"></i></span></button>',
      {},
    ) as string;
    const { context, warnings } = createBundleContext();

    generateBundle.call(context);

    expect(html).toContain('<svg class="ic-anim-spin ic-on-hover ic-user"');
    expect(warnings).toEqual([]);
  });

  it("replaces an icon tag with inline SVG in markup", () => {
    const { transformIndexHtml } = createPlugin({ mode: "svg" });

    const html = transformIndexHtml('<button><i class="ic-user"></i></button>', {}) as string;

    expect(html).toContain("<svg");
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).not.toContain("<i");
  });

  it("keeps the icon class and the classes beside it on the emitted element", () => {
    const { transformIndexHtml } = createPlugin({ mode: "svg" });

    const html = transformIndexHtml('<i class="ic-user brand-mark"></i>', {}) as string;

    expect(html).toContain('class="ic-user brand-mark"');
  });

  it.each([
    ['<i class="ic-user"></i>', "without a size class"],
    ['<i class="brand-mark ic-user"></i>', "with the icon class written second"],
    ['<i class="ic-user ic-xs"></i>', "with a size class"],
  ])("emits an element the base svg rule matches: %s (%s)", (markup) => {
    const { transformIndexHtml } = createPlugin({ mode: "svg" });

    const html = transformIndexHtml(markup, {}) as string;
    const classValue = /^<svg\b[^>]*\bclass="([^"]*)"/.exec(html)?.[1] ?? "";

    // The base stylesheet reaches an inlined icon through `svg[class^="ic-"]`
    // and `svg[class*=" ic-"]` only.
    expect(classValue.startsWith("ic-") || classValue.includes(" ic-")).toBe(true);
  });

  it("does not read an attribute that only ends in class as the class", () => {
    const { transformIndexHtml } = createPlugin({ mode: "svg" });

    const html = transformIndexHtml('<i data-class="ic-user"></i>', {}) as string;

    expect(html).toBe('<i data-class="ic-user"></i>');
  });

  it("drops the bare prefix class, whose mask rules would paint the svg box", () => {
    const { transformIndexHtml } = createPlugin({ mode: "svg" });

    const html = transformIndexHtml('<i class="ic ic-user"></i>', {}) as string;

    expect(html).toContain('class="ic-user"');
  });

  it("applies the stroke width written as a modifier", () => {
    const { transformIndexHtml } = createPlugin({ mode: "svg" });

    const html = transformIndexHtml('<i class="ic-user/1.5"></i>', {}) as string;

    expect(html).toContain('stroke-width="1.5"');
  });

  it("leaves a tag whose icon does not resolve untouched", () => {
    const { transformIndexHtml } = createPlugin({ mode: "svg" });

    const html = transformIndexHtml('<i class="ic-absent"></i>', {}) as string;

    expect(html).toBe('<i class="ic-absent"></i>');
  });

  it("escapes the markup for the string it is embedded in", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(`const markup = "<i class=\\"ic-user\\"></i>";`, "app.ts");

    expect(result?.code).toContain('<svg class=\\"ic-user\\" xmlns=\\"http://www.w3.org/2000/svg\\"');
  });

  it("keeps a double-quoted SVG intact inside a single-quoted string", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(`const markup = '<i class="ic-user"></i>';`, "app.ts");

    expect(result?.code).toContain(`'<svg class="ic-user" xmlns="http://www.w3.org/2000/svg"`);
  });

  it("keeps an escaped attribute beside the class as written in a string literal", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(`const markup = "<i aria-hidden=\\"true\\" class=\\"ic-user\\"></i>";`, "app.ts");
    const markup = new Function(`${result?.code ?? ""}; return markup;`)() as string;

    expect(markup).toContain('<svg aria-hidden="true" class="ic-user"');
  });

  it.each([
    ['"', `const markup = "<i class=\\"ic-path\\"></i>";`],
    ["'", `const markup = '<i class="ic-path"></i>';`],
    ["`", 'const markup = `<i class="ic-path"></i>`;'],
  ])("keeps a backslash in the artwork inside a %s-quoted string", (_quote, source) => {
    const family = createFamily();
    family.icons.path = { body: String.raw`<text>C:\new</text>` };
    const { transform } = createPlugin({ families: [family], mode: "svg" });

    const result = transform(source, "app.ts");
    const markup = new Function(`${result?.code ?? ""}; return markup;`)() as string;

    expect(markup).toContain(String.raw`<text>C:\new</text>`);
  });

  it.each([
    ['"', `const markup = "<i class=\\"ic-path\\"></i>";`],
    ["'", `const markup = '<i class="ic-path"></i>';`],
    ["`", 'const markup = `<i class="ic-path"></i>`;'],
  ])("keeps line breaks in the artwork inside a %s-quoted string", (_quote, source) => {
    const family = createFamily();
    family.icons.path = { body: "<g>\n<path d='a' />\r\n</g>" };
    const { transform } = createPlugin({ families: [family], mode: "svg" });

    const result = transform(source, "app.ts");
    const markup = new Function(`${result?.code ?? ""}; return markup;`)() as string;

    expect(markup).toContain("<g>\n<path d='a' />\r\n</g>");
  });

  it("keeps a line break in the artwork raw inside a tagged template", () => {
    const family = createFamily();
    family.icons.path = { body: "<g>\n<path d='a' /></g>" };
    const { transform } = createPlugin({ families: [family], mode: "svg" });

    const result = transform('const markup = String.raw`<i class="ic-path"></i>`;', "app.ts");
    const markup = new Function(`${result?.code ?? ""}; return markup;`)() as string;

    expect(markup).toContain("<g>\n<path d='a' /></g>");
  });

  it.each([
    ['"', 'const ok = true; const markup = `<p>${ok ? "<i class=\\"ic-user\\"></i>" : ""}</p>`;'],
    ["'", "const ok = true; const markup = `<p>${ok ? '<i class=\"ic-user\"></i>' : ''}</p>`;"],
    ["`", 'const ok = true; const markup = `<p>${ok ? `<i class="ic-user"></i>` : ``}</p>`;'],
  ])("escapes an icon tag in a %s-quoted string inside a template expression", (_quote, source) => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(source, "app.ts");
    const markup = new Function(`${result?.code ?? ""}; return markup;`)() as string;

    expect(markup).toContain('<p><svg class="ic-user" xmlns="http://www.w3.org/2000/svg"');
  });

  it("escapes icon tags in strings inside, and after, a template expression with nested braces", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const source = [
      'const inner = `<p>${{ a: "<i class=\\"ic-user\\"></i>" }.a}</p>`;',
      'const after = "<i class=\\"ic-x\\"></i>";',
      "const markup = inner + after;",
    ].join("\n");
    const result = transform(source, "app.ts");
    const markup = new Function(`${result?.code ?? ""}; return markup;`)() as string;

    expect(markup).toContain('<p><svg class="ic-user"');
    expect(markup).toContain('</p><svg class="ic-x"');
  });

  it.each([
    [
      "a block comment holding a brace",
      'const markup = `<p>${true /* } */ ? "<i class=\\"ic-user\\"></i>" : ""}</p>`;',
    ],
    [
      "a line comment holding a quote",
      'const markup = `<p>${true // don\'t\n ? "<i class=\\"ic-user\\"></i>" : ""}</p>`;',
    ],
  ])("escapes an icon tag in a string inside a template expression after %s", (_case, source) => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(source, "app.ts");
    const markup = new Function(`${result?.code ?? ""}; return markup;`)() as string;

    expect(markup).toContain('<p><svg class="ic-user"');
  });

  describe("a hyphenated SVG attribute name", () => {
    const stroked: IconFamilyData = {
      ...createFamily(),
      icons: {
        check: {
          body: '<g stroke-width="2" stroke-linecap="round"><path fill-rule="evenodd" d="check" /></g>',
        },
      },
      prefix: "stroked",
    };

    it("is camel-cased in bare JSX, as React names the DOM property", () => {
      const { transform } = createPlugin({ families: [createFamily(), stroked], mode: "svg" });

      const code = transform('export const App = () => <i className="ic-stroked-check" />;', "app.tsx")?.code;

      expect(code).toContain('<g strokeWidth="2" strokeLinecap="round"><path fillRule="evenodd" d="check" /></g>');
      expect(code).not.toMatch(/stroke-|fill-rule/);
    });

    it("is camel-cased when namespaced or spaced before its value, leaving aria-, data-, values, and text alone", () => {
      const marked: IconFamilyData = {
        ...createFamily(),
        icons: {
          mark: {
            body: '<title>stroke-width="2"</title><use xlink:href="#a" aria-hidden="true" data-x="a b-c=1" stroke-width = "2" />',
          },
        },
        prefix: "marked",
      };
      const { transform } = createPlugin({ families: [createFamily(), marked], mode: "svg" });

      const code = transform('export const App = () => <i className="ic-marked-mark" />;', "app.tsx")?.code;

      expect(code).toContain(
        '<title>stroke-width="2"</title><use xlinkHref="#a" aria-hidden="true" data-x="a b-c=1" strokeWidth = "2" />',
      );
    });

    it("is camel-cased for JSX in a .js file", () => {
      const { transform } = createPlugin({ families: [createFamily(), stroked], mode: "svg" });

      const code = transform('export const App = () => <i className="ic-stroked-check" />;', "app.js")?.code;

      expect(code).toContain('strokeWidth="2"');
    });

    it("keeps the passthrough attributes as written", () => {
      const { transform } = createPlugin({ families: [createFamily(), stroked], mode: "svg" });

      const code = transform(
        'export const App = () => <i className="ic-stroked-check" aria-label="Done" data-test-id="ok" />;',
        "app.tsx",
      )?.code;

      expect(code).toContain('aria-label="Done" data-test-id="ok"');
      expect(code).toContain('strokeWidth="2"');
    });

    it("stays hyphenated inside a string literal in a JSX file, which the HTML parser reads", () => {
      const { transform } = createPlugin({ families: [createFamily(), stroked], mode: "svg" });

      const code = transform(`el.innerHTML = '<i class="ic-stroked-check"></i>';`, "app.tsx")?.code;

      expect(code).toContain('stroke-width="2" stroke-linecap="round"');
      expect(code).not.toContain("strokeWidth");
    });

    it("stays hyphenated inside a string continued onto the next line", () => {
      const { transform } = createPlugin({ families: [createFamily(), stroked], mode: "svg" });

      const code = transform(`el.innerHTML = '<i class="ic-stroked-check"></i>\\\n';`, "app.tsx")?.code;

      expect(code).toContain('stroke-width="2" stroke-linecap="round"');
      expect(code).not.toContain("strokeWidth");
    });

    it("stays hyphenated in a template that is not JSX", () => {
      const { transform } = createPlugin({ families: [createFamily(), stroked], mode: "svg" });

      const code = transform('<template><i class="ic-stroked-check"></i></template>', "app.vue")?.code;

      expect(code).toContain('stroke-width="2"');
    });

    it.each([
      ["Solid", ["solid"]],
      ["Preact", ["preact:config", "vite:preact-jsx"]],
      ["Vue JSX", ["vite:vue-jsx"]],
      ["no JSX plugin", []],
    ])("stays hyphenated in JSX rendered by %s, which writes the names into HTML", (_runtime, vitePlugins) => {
      const { transform } = createPlugin({ families: [createFamily(), stroked], mode: "svg" }, vitePlugins);

      const code = transform('export const App = () => <i class="ic-stroked-check" />;', "app.tsx")?.code;

      expect(code).toContain('<g stroke-width="2" stroke-linecap="round"><path fill-rule="evenodd" d="check" /></g>');
      expect(code).not.toContain("strokeWidth");
    });

    it("is camel-cased with React's SWC plugin too", () => {
      const { transform } = createPlugin({ families: [createFamily(), stroked], mode: "svg" }, ["vite:react-swc"]);

      const code = transform('export const App = () => <i className="ic-stroked-check" />;', "app.tsx")?.code;

      expect(code).toContain('strokeWidth="2"');
    });
  });

  describe("quotes in the text around a JSX element", () => {
    const brand: IconFamilyData = {
      ...createFamily(),
      icons: { mark: { body: '<path d="mark" />', color: "#181717" } },
      prefix: "brand",
    };

    it.each([
      [
        "apostrophes on both sides of the tag",
        "export const A = () => <p>Don't <i className=\"ic-brand-mark\" /> won't</p>;",
      ],
      [
        "an apostrophe on an earlier line and one after the tag",
        "export const A = () => <p>Don't panic</p>;\nexport const B = () => <button><i className=\"ic-brand-mark\" /> It's liked</button>;",
      ],
    ])("leave the element JSX with %s", (_case, source) => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform(source, "app.tsx")?.code;

      expect(code).toContain('<svg className="ic-brand-mark"');
      expect(code).toContain('style={{"color":"var(--ic-color, #181717)"}}');
      expect(code).not.toContain('style="');
    });

    it("leave the element unescaped when double quotes surround it", () => {
      const { transform } = createPlugin({ mode: "svg" });

      const code = transform('export const A = () => <p>Press "<i className="ic-user" /> Like"</p>;', "app.tsx")?.code;

      expect(code).toContain('<p>Press "<svg className="ic-user"');
      expect(code).not.toContain("\\");
    });

    it("still escape a tag in a string that follows the text", () => {
      const { transform } = createPlugin({ mode: "svg" });

      const code = transform(
        'export const A = () => <p title="x">Don\'t {"<i class=\\"ic-user\\"></i>"}</p>;',
        "app.tsx",
      )?.code;

      expect(code).toContain('{"<svg class=\\"ic-user\\"');
    });
  });

  it.each([
    ["Svelte", "app.svelte", '<p>Press "<i class="ic-user"></i> Like" to save</p>'],
    ["Vue", "app.vue", '<template><p>Press "<i class="ic-user"></i> Like"</p></template>'],
  ])("leaves %s template markup unescaped when quotes surround a tag", (_framework, id, source) => {
    const { transform } = createPlugin({ mode: "svg" });

    const code = transform(source, id)?.code;

    expect(code).toContain('Press "<svg class="ic-user"');
    expect(code).not.toContain("\\");
  });

  it.each([
    ["Svelte", "app.svelte"],
    ["Vue", "app.vue"],
  ])("escapes a tag in a %s script string", (_framework, id) => {
    const { transform } = createPlugin({ mode: "svg" });

    const code = transform('<script>const markup = "<i class=\\"ic-user\\"></i>";</script><p>Hi</p>', id)?.code;

    expect(code).toContain('const markup = "<svg class=\\"ic-user\\"');
  });

  it.each([
    [
      "an arrow function in a JSX attribute",
      "app.tsx",
      'export const A = () => <i className="ic-user" onClick={() => go()} />;',
      'export const A = () => <svg onClick={() => go()} className="ic-user"',
    ],
    [
      "a nested block in a JSX attribute",
      "app.tsx",
      'export const A = () => <i className="ic-user" onClick={() => { go(); }} />;',
      'export const A = () => <svg onClick={() => { go(); }} className="ic-user"',
    ],
    [
      "a block nested two levels deep in a JSX attribute",
      "app.tsx",
      'export const A = () => <i className="ic-user" onClick={() => { if (x) { go(); } }} />;',
      'export const A = () => <svg onClick={() => { if (x) { go(); } }} className="ic-user"',
    ],
    [
      "a quoted HTML attribute",
      "index.html",
      '<i class="ic-user" title="a > b"></i>',
      '<svg title="a > b" class="ic-user"',
    ],
  ])("reads a > inside %s as part of the tag", (_case, id, source, expected) => {
    const { transform, transformIndexHtml } = createPlugin({ mode: "svg" });

    const code = id.endsWith(".html") ? (transformIndexHtml(source, {}) as string) : transform(source, id)?.code;

    expect(code?.startsWith(expected)).toBe(true);
    expect(code).toMatch(/<\/svg>;?$/);
  });

  it("gives up promptly on many icon tags that never close", () => {
    const { transformIndexHtml } = createPlugin({ mode: "svg" });
    const html = '<i class="x"'.repeat(2000);

    const started = performance.now();
    const result = transformIndexHtml(html, {});

    expect(result).toBe(html);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("rewrites a module with thousands of icons in time linear in their number", () => {
    const { transform } = createPlugin({ mode: "svg" });
    const source = `export const A = () => <div>${'<i className="ic-user" />\n'.repeat(8000)}</div>;`;

    const started = performance.now();
    const code = transform(source, "gallery.tsx")?.code;

    expect(code?.match(/<svg /g)).toHaveLength(8000);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("forgets an unrewritten class once its module is transformed again without it", () => {
    const { generateBundle, transform } = createPlugin({ mode: "svg" });
    transform('export const A = () => <span className="ic-user" />;', "app.tsx");
    const first = createBundleContext();
    generateBundle.call(first.context);

    transform('export const A = () => <i className="ic-user" />;', "app.tsx");
    const second = createBundleContext();
    generateBundle.call(second.context);

    expect(first.warnings.join("\n")).toContain("ic-user in app.tsx");
    expect(second.warnings).toEqual([]);
  });

  it("escapes a tag written with escaped quotes in a Svelte markup expression", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const code = transform('<p>{@html "<i class=\\"ic-user\\"></i>"}</p>', "app.svelte")?.code;

    expect(code).toContain('{@html "<svg class=\\"ic-user\\"');
    expect(code).not.toMatch(/[^\\]"ic-user/);
  });

  it("forgets a deleted module's unrewritten classes", () => {
    const { generateBundle, plugin, transform } = createPlugin({ mode: "svg" });
    transform('export const A = () => <span className="ic-user" />;', "app.tsx");

    (plugin.watchChange as (id: string, change: { event: string }) => void)("app.tsx", { event: "delete" });
    const { context, warnings } = createBundleContext();
    generateBundle.call(context);

    expect(warnings).toEqual([]);
  });

  it("drops a family from the notice once no module uses it", () => {
    const { generateBundle, transform } = createPlugin({ mode: "svg" });
    transform('export const A = () => <i className="ic-user" />;', "app.tsx");
    const first = createBundleContext();
    generateBundle.call(first.context);

    transform("export const A = () => null;", "app.tsx");
    const second = createBundleContext();
    generateBundle.call(second.context);

    expect(first.files.map((file) => file.fileName)).toEqual(["icons-attribution.txt"]);
    expect(second.files).toEqual([]);
  });

  describe("a multicolor icon's paint", () => {
    const logos: IconFamilyData = {
      ...createFamily(),
      icons: { google: { body: '<stop style="stop-color: #fff" /><path fill="#ea4335" d="g" />' } },
      info: { ...createFamily().info, multicolor: true },
      prefix: "logos",
    };

    it("is a camel-cased style object on every element in bare JSX", () => {
      const { transform } = createPlugin({ families: [createFamily(), logos], mode: "svg" });

      const code = transform('export const App = () => <i className="ic-logos-google" />;', "app.tsx")?.code;

      expect(code).toContain('style={{"fill":"var(--ic-color, #ea4335)"}}');
      expect(code).toContain('<stop style={{"stopColor":"#fff"}} />');
      expect(code).not.toContain('style="');
    });

    it("stays a style string in HTML", () => {
      const { transformIndexHtml } = createPlugin({ families: [createFamily(), logos], mode: "svg" });

      const html = transformIndexHtml('<i class="ic-logos-google"></i>', {}) as string;

      expect(html).toContain('style="fill: var(--ic-color, #ea4335)"');
    });
  });

  describe("a brand icon's color", () => {
    const brand: IconFamilyData = {
      ...createFamily(),
      icons: { mark: { body: '<path d="mark" />', color: "#181717" } },
      prefix: "brand",
    };

    it("is a style object in bare JSX, which React requires", () => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform('export const App = () => <i className="ic-brand-mark" />;', "app.tsx")?.code;

      expect(code).toContain('<g color="#181717" style={{"color":"var(--ic-color, #181717)"}}>');
      expect(code).not.toContain('style="');
    });

    it("is a style object after JSX text with an apostrophe, which the quote scanner reads as a string", () => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform(
        'export const App = () => <p>Don\'t <i className="ic-brand-mark" /></p>;',
        "app.tsx",
      )?.code;

      expect(code).toContain('style={{"color":"var(--ic-color, #181717)"}}');
    });

    it("is a style object for JSX in a .js file", () => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform('export const App = () => <i className="ic-brand-mark" />;', "app.js")?.code;

      expect(code).toContain('style={{"color":"var(--ic-color, #181717)"}}');
    });

    it("stays an escaped style string for a className tag inside a string literal", () => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform(`const markup = "<i className='ic-brand-mark' />";`, "app.tsx")?.code;

      expect(code).toContain('style=\\"color: var(--ic-color, #181717)\\"');
      expect(code).not.toContain("style={{");
    });

    it.each([
      ["LF", "\n"],
      ["CRLF", "\r\n"],
    ])("stays a style string inside a string continued onto the next line with %s", (_name, lineBreak) => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform(`const markup = '<i class="ic-brand-mark"></i>\\${lineBreak}';`, "app.tsx")?.code;

      expect(code).toContain('style="color: var(--ic-color, #181717)"');
      expect(code).not.toContain("style={{");
    });

    it("stays a style string inside a string that closes after an escaped backslash", () => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform(`const markup = '<i class="ic-brand-mark"></i>\\\\';`, "app.tsx")?.code;

      expect(code).toContain('style="color: var(--ic-color, #181717)"');
      expect(code).not.toContain("style={{");
    });

    it("stays a style string inside a string literal in a JSX file", () => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform('const markup = `<i class="ic-brand-mark"></i>`;', "app.tsx")?.code;

      expect(code).toContain('style="color: var(--ic-color, #181717)"');
    });

    it("stays a style string in a template that is not JSX", () => {
      const { transform } = createPlugin({ families: [createFamily(), brand], mode: "svg" });

      const code = transform('<template><i class="ic-brand-mark"></i></template>', "app.vue")?.code;

      expect(code).toContain('style="color: var(--ic-color, #181717)"');
    });
  });

  describe("with colorOverride off", () => {
    const brand: IconFamilyData = {
      ...createFamily(),
      icons: { mark: { body: '<path d="mark" />', color: "#181717" } },
      prefix: "brand",
    };
    const logos: IconFamilyData = {
      ...createFamily(),
      icons: { google: { body: '<path fill="#ea4335" d="g" />' } },
      info: { ...createFamily().info, multicolor: true },
      prefix: "logos",
    };
    const options: ViteIconsOptions = { colorOverride: false, families: [createFamily(), brand, logos], mode: "svg" };

    it("inlines brand marks and multicolor logos in HTML without a style attribute", () => {
      const { transformIndexHtml } = createPlugin(options);

      const html = transformIndexHtml('<i class="ic-brand-mark"></i><i class="ic-logos-google"></i>', {}) as string;

      expect(html).toContain('<g color="#181717"><path d="mark" /></g>');
      expect(html).toContain('<g fill="#000"><path fill="#ea4335" d="g" /></g>');
      expect(html).not.toContain("style=");
    });

    it("inlines them in JSX and markup files without a style attribute", () => {
      const { transform } = createPlugin(options);
      const tags = '<i class="ic-brand-mark"></i><i class="ic-logos-google"></i>';

      expect(transform(`---\n---\n${tags}`, "page.astro")?.code).not.toContain("style=");
      expect(transform(`export const App = () => <div>${tags}</div>;`, "app.tsx")?.code).not.toContain("style=");
    });

    it("serves an icon module without a style attribute", () => {
      const { load } = createPlugin(options);

      expect(load("\0virtual:@codenhub/icons/brand/mark")).not.toContain("style=");
    });
  });

  it("replaces an icon tag written inside a template literal", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform('const markup = `<i class="ic-user"></i>`;', "app.tsx");

    expect(result?.code).toContain("<svg");
    expect(result?.code).not.toContain("<i ");
  });

  it("still replaces an icon tag that sits after a line comment", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform('// a note\nconst markup = "<i class=\\"ic-user\\"></i>";', "app.ts");

    expect(result?.code).toContain("<svg");
    expect(result?.code).toContain("// a note");
  });

  it("leaves markup with no icon class untouched in a JS module", () => {
    const { transform } = createPlugin({ mode: "svg" });

    expect(transform('const markup = "<i class=\\"brand\\"></i>";', "app.ts")).toBeNull();
  });

  it("leaves the stylesheet import alone, since it carries the base rules", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform('@import "@codenhub/icons";\n.button { color: red; }', "styles.css");

    expect(result).toBeNull();
  });

  it("replaces an icon tag in an .astro template without escaping it", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(
      ["---", 'const title = "Home";', "---", '<i class="ic-user"></i>'].join("\n"),
      "index.astro",
    );

    expect(result?.code).toContain('<svg class="ic-user" xmlns="http://www.w3.org/2000/svg"');
    expect(result?.code).not.toContain("<i ");
  });

  it("escapes an icon tag written inside an .astro frontmatter string", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(
      ["---", 'const markup = "<i class=\\"ic-user\\"></i>";', "---", "<div></div>"].join("\n"),
      "index.astro",
    );

    expect(result?.code).toContain('<svg class=\\"ic-user\\" xmlns=\\"http://www.w3.org/2000/svg\\"');
  });

  it("escapes each half of an .astro file for what that half is", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(
      ["---", 'const markup = "<i class=\\"ic-user\\"></i>";', "---", '<i class="ic-x"></i>'].join("\n"),
      "index.astro",
    );

    // The frontmatter copy is escaped for the string holding it; the template
    // copy is not, because escaping it would corrupt the rendered markup.
    expect(result?.code).toContain('<svg class=\\"ic-user\\" xmlns=\\"http://www.w3.org/2000/svg\\"');
    expect(result?.code).toContain('<svg class="ic-x" xmlns="http://www.w3.org/2000/svg"');
  });

  it("replaces an icon tag in an .astro file that opens with no frontmatter", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform('<i class="ic-user"></i>', "component.astro");

    expect(result?.code).toContain('<svg class="ic-user" xmlns="http://www.w3.org/2000/svg"');
  });

  it("treats an empty frontmatter fence as frontmatter", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const result = transform(["---", "---", '<i class="ic-user"></i>'].join("\n"), "index.astro");

    expect(result?.code).toContain('<svg class="ic-user" xmlns="http://www.w3.org/2000/svg"');
    expect(result?.code).not.toContain('\\"');
  });

  it("escapes an icon tag in a template script whose end tag has whitespace before its bracket", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const source = ["---", "---", "<script>", '  el.innerHTML = "<i class=\\"ic-user\\"></i>";', "</script >"].join(
      "\n",
    );
    const result = transform(source, "index.astro");

    expect(result?.code).toContain('<svg class=\\"ic-user\\" xmlns=\\"http://www.w3.org/2000/svg\\"');
  });

  it("escapes an icon tag inside an .astro template script block", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const source = ["---", "---", "<script>", '  el.innerHTML = "<i class=\\"ic-user\\"></i>";', "</script>"].join(
      "\n",
    );
    const result = transform(source, "index.astro");

    expect(result?.code).toContain('<svg class=\\"ic-user\\" xmlns=\\"http://www.w3.org/2000/svg\\"');
  });

  it("leaves template markup unescaped while escaping a script beside it", () => {
    const { transform } = createPlugin({ mode: "svg" });

    const source = [
      "---",
      "---",
      '<i class="ic-x"></i>',
      "<script>",
      '  el.innerHTML = "<i class=\\"ic-user\\"></i>";',
      "</script>",
    ].join("\n");
    const result = transform(source, "index.astro");

    expect(result?.code).toContain('<svg class="ic-x" xmlns="http://www.w3.org/2000/svg"');
    expect(result?.code).toContain('<svg class=\\"ic-user\\" xmlns=\\"http://www.w3.org/2000/svg\\"');
  });

  it("keeps a script tag's own attributes out of the JavaScript it escapes", () => {
    const { transform } = createPlugin({ mode: "svg" });

    // The opening tag carries quotes of its own. Handing them to the scan that
    // looks for the string around a match would make it read the body wrong.
    const source = ['<script type="module">', '  el.innerHTML = "<i class=\\"ic-user\\"></i>";', "</script>"].join(
      "\n",
    );
    const result = transform(source, "index.astro");

    expect(result?.code).toContain('<script type="module">');
    expect(result?.code).toContain('<svg class=\\"ic-user\\" xmlns=\\"http://www.w3.org/2000/svg\\"');
  });

  it("warns about an icon class it does not rewrite in an .astro file", () => {
    const { generateBundle, transform } = createPlugin({ mode: "svg" });
    const { context, warnings } = createBundleContext();

    transform(["---", "---", '<button class="btn ic-user">Save</button>'].join("\n"), "index.astro");
    generateBundle.call(context);

    expect(warnings.join("\n")).toContain("ic-user");
  });

  it("warns about an icon class on an element it does not rewrite", () => {
    const { generateBundle, transformIndexHtml } = createPlugin({ mode: "svg" });
    const { context, warnings } = createBundleContext();

    transformIndexHtml('<button class="btn ic-user">Save</button>', { filename: "index.html" });
    generateBundle.call(context);

    expect(warnings.join("\n")).toContain("ic-user");
    expect(warnings.join("\n")).toContain('mode "svg" does not rewrite');
  });

  it("does not warn about a class that is not an icon", () => {
    const { generateBundle, transformIndexHtml } = createPlugin({ mode: "svg" });
    const { context, warnings } = createBundleContext();

    transformIndexHtml('<button class="btn ic-absent">Save</button>', { filename: "index.html" });
    generateBundle.call(context);

    expect(warnings.join("\n")).not.toContain("ic-absent");
  });

  it("does not warn about the icon class it keeps on a tag rewritten in a module", () => {
    const { generateBundle, transform } = createPlugin({ mode: "svg" });
    const { context, warnings } = createBundleContext();

    transform('const markup = "<i class=\\"ic-user\\"></i>";', "app.ts");
    generateBundle.call(context);

    expect(warnings.join("\n")).not.toContain("does not rewrite");
  });

  it("does not warn when every icon class was rewritten", () => {
    const { generateBundle, transformIndexHtml } = createPlugin({ mode: "svg" });
    const { context, warnings } = createBundleContext();

    transformIndexHtml('<i class="ic-user"></i>', { filename: "index.html" });
    generateBundle.call(context);

    expect(warnings.join("\n")).not.toContain("does not rewrite");
  });

  it("serves an empty virtual stylesheet, since the SVG is inlined into markup", () => {
    const { load } = createPlugin({ mode: "svg" });

    expect(load("\0virtual:icons.css")).toBe("");
  });

  it("leaves non-markup and dependency modules untouched", () => {
    const { transform } = createPlugin({ mode: "svg" });

    expect(transform('<i class="ic-user"></i>', "\0virtual:something")).toBeNull();
    expect(transform('<i class="ic-user"></i>', "node_modules/pkg/index.js")).toBeNull();
    expect(transform("const a = 1;", "app.ts")).toBeNull();
  });

  it("emits the license notice as an asset, since inline SVG carries no banner", () => {
    const { generateBundle, transformIndexHtml } = createPlugin({ mode: "svg" });
    transformIndexHtml('<i class="ic-user"></i>', {});

    const { context, files } = createBundleContext();
    generateBundle.call(context);

    expect(files[0]?.fileName).toBe("icons-attribution.txt");
    expect(files[0]?.source).toContain("Test Family");
  });

  it("warns instead of emitting when attribution is off in svg mode", () => {
    const { generateBundle, transformIndexHtml } = createPlugin({ mode: "svg", attribution: "off" });
    transformIndexHtml('<i class="ic-user"></i>', {});

    const { context, files, warnings } = createBundleContext();
    generateBundle.call(context);

    expect(files).toEqual([]);
    expect(warnings[0]).toContain("Test Family");
  });
});

describe("viteIconsPlugin", () => {
  it("is the same plugin factory under its named alias", () => {
    expect(viteIconsPlugin).toBe(viteIcons);
  });
});
