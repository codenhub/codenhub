import { describe, expect, it } from "vitest";

import { growth, MAX_GROWTH } from "./test-utils.ts";
import { dropUnreferenced, kindsOf, MentionIndex, Mentions, mentionsIn, wordSearch } from "./unreferenced.ts";

const none = new Set<string>();

describe("dropUnreferenced", () => {
  it("keeps the animations and fonts only a live registration's initial value names", () => {
    const live =
      '@property --motion{syntax:"<custom-ident>";inherits:false;initial-value:swivel}' +
      '@property --family{syntax:"*";inherits:true;INITIAL-VALUE/**/:"Example Sans"}' +
      "@keyframes swivel{to{color:var(--accent)}}:root{--accent:red}" +
      '@font-face{font-family:"Example Sans";src:url(brand.woff)}';
    const unused = '@property --idle{syntax:"*";inherits:false;initial-value:fade}@keyframes fade{to{opacity:0}}';
    const use = ".card{animation:var(--motion) 1s;font-family:var(--family)}";

    expect(dropUnreferenced([live + unused, use], none, [])).toEqual({
      sheets: [live, use],
      dropped: [
        { kind: "property", name: "--idle" },
        { kind: "keyframes", name: "fade" },
      ],
    });
  });

  it("removes the properties reported dropped in nested groups and animation steps", () => {
    const css =
      ".card{@media print{--gone:red;color:blue}@supports (display:grid){--gone:red}animation:move 1s}" +
      "@keyframes move{to{--gone:blue;opacity:0}}";

    expect(dropUnreferenced([css], none, [])).toEqual({
      sheets: [".card{@media print{color:blue}animation:move 1s}@keyframes move{to{opacity:0}}"],
      dropped: [{ kind: "property", name: "--gone" }],
    });
  });

  it("drops a custom property nothing reads and keeps one a kept rule reads", () => {
    const { sheets, dropped } = dropUnreferenced([":root{--used:1px;--unused:2px}.a{margin:var(--used)}"], none, []);

    expect(sheets).toEqual([":root{--used:1px}.a{margin:var(--used)}"]);
    expect(dropped).toEqual([{ kind: "property", name: "--unused" }]);
  });

  it("keeps what a kept custom property reads, however deep, and drops a rule left empty", () => {
    const { sheets } = dropUnreferenced(
      [":root{--a:var(--b);--b:var(--c);--c:red}.x{--lone:1}.y{color:var(--a)}"],
      none,
      [],
    );

    expect(sheets).toEqual([":root{--a:var(--b);--b:var(--c);--c:red}.y{color:var(--a)}"]);
  });

  it("keeps a custom property a container style query reads", () => {
    const css = ":root{--theme:dark;--gone:1}@container style(--theme: dark){.card{color:red}}";

    expect(dropUnreferenced([css], none, []).sheets).toEqual([
      ":root{--theme:dark}@container style(--theme: dark){.card{color:red}}",
    ]);
  });

  it("keeps an escaped custom property read only by a container style query", () => {
    const css = String.raw`:root{--theme\.color:red}@container style(\2d -theme\.color:red){.card{color:red}}`;

    expect(dropUnreferenced([css], none, [])).toEqual({ sheets: [css], dropped: [] });
  });

  it("judges every sheet together, so one sheet's rule keeps another's property", () => {
    const { sheets } = dropUnreferenced([":root{--brand:navy}", ".ic{color:var(--brand)}"], none, []);

    expect(sheets).toEqual([":root{--brand:navy}", ".ic{color:var(--brand)}"]);
  });

  it("keeps what the project's files mention, and what keep names or matches", () => {
    const css = ":root{--from-script:1;--kept:2;--theme-x:3;--gone:4}";
    const names = mentionsIn('el.style.setProperty("--from-script", "2")', new Set(["--kept"]));

    expect(dropUnreferenced([css], names, [/^--theme-/]).sheets).toEqual([
      ":root{--from-script:1;--kept:2;--theme-x:3}",
    ]);
  });

  it("drops keyframes no animation names, and keeps those a kept rule or a file names", () => {
    const css =
      "@keyframes spin{to{transform:rotate(1turn)}}@keyframes pulse{50%{opacity:.5}}@keyframes fade{to{opacity:0}}.s{animation:spin 1s}";
    const { sheets, dropped } = dropUnreferenced([css], mentionsIn('<div style="animation: fade 1s">'), []);

    expect(sheets).toEqual([
      "@keyframes spin{to{transform:rotate(1turn)}}@keyframes fade{to{opacity:0}}.s{animation:spin 1s}",
    ]);
    expect(dropped).toEqual([{ kind: "keyframes", name: "pulse" }]);
  });

  it("reads a keyframes name without the spaces around it", () => {
    const css = `@keyframes spin   {to{opacity:0}}@keyframes\t"fade" \t{to{opacity:1}}@keyframes pulse\n{50%{opacity:.5}}.s{animation:spin 1s,fade 2s}`;
    const { sheets, dropped } = dropUnreferenced([css], none, []);

    expect(sheets).toEqual([
      `@keyframes spin   {to{opacity:0}}@keyframes\t"fade" \t{to{opacity:1}}.s{animation:spin 1s,fade 2s}`,
    ]);
    expect(dropped).toEqual([{ kind: "keyframes", name: "pulse" }]);
  });

  it.each([
    ['"fade in"', "'fade in'"],
    ['"fade.in"', String.raw`fade\.in`],
    [String.raw`fade\ in`, '"fade in"'],
    [String.raw`\66 ade`, "fade"],
    ["fade /* entrance */", "fade"],
    ['/* name */ "fade/*in*/"', '"fade/*in*/"'],
  ])("keeps keyframes named %s and the properties they read", (name, reference) => {
    const live = `:root{--opacity:1}@keyframes ${name}{to{opacity:var(--opacity)}}.a{animation:${reference} 1s}`;

    expect(dropUnreferenced([`${live}@keyframes "fade out" /* unused */{to{opacity:0}}`], none, [])).toEqual({
      sheets: [live],
      dropped: [{ kind: "keyframes", name: "fade out" }],
    });
  });

  it("reads escaped animation and property references in the stylesheet", () => {
    const sheet = ':root{--Brand:red}@keyframes "fade in"{to{opacity:1}}';
    const text = String.raw`.a{animation:\66 ade\ in 1s;color:var(--\42 rand)}`;

    expect(dropUnreferenced([sheet, text], none, [])).toEqual({ sheets: [sheet, text], dropped: [] });
  });

  it("reads a font family past comments, leaving comments inside strings alone", () => {
    const live = '@font-face{font-family:"Open Sans" /* body */;src:url(a.woff2)}body{font-family:"Open Sans"}';
    const unused = '@font-face{font-family/**/:"Open/*display*/" /* note */;src:url(b.woff2)}';

    expect(dropUnreferenced([live + unused], none, [])).toEqual({
      sheets: [live],
      dropped: [{ kind: "font-face", name: "Open/*display*/" }],
    });
  });

  it("reads through comments on custom properties and their registrations", () => {
    const registration = '@property --Brand/**/{syntax:"<color>";inherits:true;initial-value:red}';
    const css = ":root{--Brand/**/:blue;--gone/*:*/:red}.a{color:var(--Brand)}";

    expect(dropUnreferenced([registration + css], none, [])).toEqual({
      sheets: [registration + ":root{--Brand/**/:blue}.a{color:var(--Brand)}"],
      dropped: [{ kind: "property", name: "--gone" }],
    });
  });

  it("reads a keyframes name past a long run of whitespace in linear time", async () => {
    for (const space of [" ", "\t"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth((scale) => {
        const spaces = space.repeat(6250 * scale);
        const { sheets } = dropUnreferenced(
          [`@keyframes spin${spaces}x{to{opacity:0}}.s{animation:spin 1s}`],
          none,
          [],
        );

        expect(sheets).toEqual([".s{animation:spin 1s}"]);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 30_000);

  it("keeps a property only a kept keyframes rule reads, and drops one only a dropped rule reads", () => {
    const css =
      ":root{--turn:1turn;--fade:0}@keyframes spin{to{transform:rotate(var(--turn))}}@keyframes fade{to{opacity:var(--fade)}}.s{animation:spin 1s}";

    expect(dropUnreferenced([css], none, []).sheets).toEqual([
      ":root{--turn:1turn}@keyframes spin{to{transform:rotate(var(--turn))}}.s{animation:spin 1s}",
    ]);
  });

  it("drops a font face whose family nothing uses, matching a family of several words by each", () => {
    const css =
      '@font-face{font-family:"Open Sans";src:url(a.woff2)}@font-face{font-family:Lobster;src:url(b.woff2)}body{font-family:"Open Sans",sans-serif}';

    expect(dropUnreferenced([css], none, []).sheets).toEqual([
      '@font-face{font-family:"Open Sans";src:url(a.woff2)}body{font-family:"Open Sans",sans-serif}',
    ]);
  });

  it("reads a font face's family without the spaces around it", () => {
    const css =
      '@font-face{font-family: "Open Sans"  ;src:url(a.woff2)}@font-face{font-family:Lobster \t\n;src:url(b.woff2)}body{font-family:"Open Sans",sans-serif}';
    const { sheets, dropped } = dropUnreferenced([css], none, []);

    expect(sheets).toEqual([
      '@font-face{font-family: "Open Sans"  ;src:url(a.woff2)}body{font-family:"Open Sans",sans-serif}',
    ]);
    expect(dropped).toEqual([{ kind: "font-face", name: "Lobster" }]);
  });

  it("reads a font face's family past a long run of whitespace in linear time", async () => {
    for (const space of [" ", "\t", "\n"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth((scale) => {
        const spaces = space.repeat(12_500 * scale);
        const { sheets } = dropUnreferenced(
          [`@font-face{font-family:Gone${spaces}x;src:url(a.woff2)}.a{color:red}`],
          none,
          [],
        );

        expect(sheets).toEqual([".a{color:red}"]);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 30_000);

  it("drops an @property nothing reads", () => {
    const css =
      '@property --angle{syntax:"<angle>";inherits:false;initial-value:0deg}@property --spare{syntax:"*";inherits:true}.a{rotate:var(--angle)}';

    expect(dropUnreferenced([css], none, []).sheets).toEqual([
      '@property --angle{syntax:"<angle>";inherits:false;initial-value:0deg}.a{rotate:var(--angle)}',
    ]);
  });

  it("works inside layers and media, keeping an emptied layer where it stands", () => {
    const css = "@layer theme{:root{--gone:1}}@media (min-width:1px){.a{--gone2:1;color:red}}";

    expect(dropUnreferenced([css], none, []).sheets).toEqual(["@layer theme{}@media (min-width:1px){.a{color:red}}"]);
  });

  it("drops a custom property in a nested rule, keeping the rest of it", () => {
    const css = ".card{--x:1;color:red;.title{--y:2;margin:var(--x)}}";

    expect(dropUnreferenced([css], none, []).sheets).toEqual([".card{--x:1;color:red;.title{margin:var(--x)}}"]);
  });

  it("returns the sheets unchanged when nothing goes", () => {
    const css = ":root { --a: 1px; }\n.a { margin: var(--a); }\n";

    expect(dropUnreferenced([css], none, [])).toEqual({ sheets: [css], dropped: [] });
  });

  it.each([
    [
      "property",
      ":root{--used:1px}@keyframes spin{to{opacity:0}}@font-face{font-family:Gone}.a{margin:var(--used)}",
      [
        { kind: "property", name: "--unused" },
        { kind: "property", name: "--gone" },
      ],
    ],
    [
      "keyframes",
      ':root{--used:1px;--unused:2px}@property --gone{syntax:"*";inherits:false}@font-face{font-family:Gone}.a{margin:var(--used)}',
      [{ kind: "keyframes", name: "spin" }],
    ],
    [
      "font-face",
      ':root{--used:1px;--unused:2px}@property --gone{syntax:"*";inherits:false}@keyframes spin{to{opacity:0}}.a{margin:var(--used)}',
      [{ kind: "font-face", name: "Gone" }],
    ],
  ] as const)("drops only %s when that is the one kind listed", (kind, sheet, dropped) => {
    const css =
      ':root{--used:1px;--unused:2px}@property --gone{syntax:"*";inherits:false}@keyframes spin{to{opacity:0}}@font-face{font-family:Gone}.a{margin:var(--used)}';

    expect(dropUnreferenced([css], none, [], new Set([kind]))).toEqual({ sheets: [sheet], dropped });
  });

  it("keeps what a custom property it keeps reads, when it drops no custom property", () => {
    const css = ":root{--motion:spin 1s}@keyframes spin{to{opacity:0}}@keyframes fade{to{opacity:1}}";

    expect(dropUnreferenced([css], none, [], new Set(["keyframes"])).sheets).toEqual([
      ":root{--motion:spin 1s}@keyframes spin{to{opacity:0}}",
    ]);
  });
});

describe("kindsOf", () => {
  it("reads true as every kind, false or nothing as none, and a list as its kinds", () => {
    expect([...kindsOf(true)]).toEqual(["property", "keyframes", "font-face"]);
    expect([...kindsOf(false)]).toEqual([]);
    expect([...kindsOf(undefined)]).toEqual([]);
    expect([...kindsOf(["font-face", "property"])]).toEqual(["font-face", "property"]);
  });
});

describe("mentionsIn", () => {
  it("marks each custom property and each word, in lowercase", () => {
    expect([...mentionsIn("Spin var(--Brand)")].toSorted()).toEqual(["--Brand", "~--brand", "~spin", "~var"]);
  });
});

describe("Mentions", () => {
  // Texts where finding a word in the lowered text could differ from reading each word.
  const texts = [
    'Spin <div class="Fade-In" style="animation: fade-in 1s">spinner</div>',
    "a\\.spin \\spin spin\\ x spin\\\nnext --Brand a--b",
    "ΟΔΟΣ.spin, ΟΔΟΣ spin",
    "İnter Kelvin \u212Aelvin café-au-lait 🙂spin spin🙂",
    "x-spin spin_ -spin spin- spin",
    "",
  ];
  const words = [
    "spin",
    "fade-in",
    "fade",
    "in",
    "inter",
    "i̇nter",
    "kelvin",
    "café-au-lait",
    "οδος",
    "οδοσ",
    "next",
    "a--b",
    "--brand",
    "x",
    "spin🙂",
    "fade in",
    "",
  ];

  it.each(texts)("finds each word and custom property as mentionsIn marks them, in %j", (text) => {
    const marked = mentionsIn(text);
    const mentioned = words.filter((word) => marked.has(`~${word}`));

    const warmed = new Mentions(text);

    warmed.names();
    // Each word alone, and all together, before and after the text is read for every name.
    for (const mentions of [new Mentions(text), warmed]) {
      expect(words.filter((word) => new Set(mentions.wordsOf(wordSearch([word]))).size > 0)).toEqual(mentioned);
      expect(new Set(mentions.wordsOf(wordSearch(words)))).toEqual(new Set(mentioned));
      expect(new MentionIndex([["a.html", mentions]]).has("--Brand")).toBe(marked.has("--Brand"));
      expect([...mentions.names()].toSorted()).toEqual([...marked].toSorted());
    }
  });

  it("finds words that start alike, each only whole", () => {
    const mentions = new Mentions("spin spinner-x fade-in-up x-fade");
    const search = wordSearch(["spin", "spinner", "spinner-x", "fade", "fade-in", "fade-in-up", "x"]);

    expect(new Set(mentions.wordsOf(search))).toEqual(new Set(["spin", "spinner-x", "fade-in-up"]));
  });

  it("searches for more words than one search holds", () => {
    const words = Array.from({ length: 600 }, (_, index) => `w${index}`);
    const mentions = new Mentions("w0 w299 w599 w600");

    expect(new Set(mentions.wordsOf(wordSearch(words)))).toEqual(new Set(["w0", "w299", "w599"]));
  });

  it("finds a word or a custom property in any of several files, but those it does not count", () => {
    const files = [
      ["a.html", new Mentions("<p>Spin</p>")],
      ["b.js", new Mentions("var(--brand)")],
      ["own.css", new Mentions(".fade{animation:fade;color:var(--own)}")],
    ] as const;
    const asked: string[] = [];
    const index = new MentionIndex(files, (file) => {
      asked.push(file);

      return file !== "own.css";
    });
    const names = ["~spin", "~--brand", "~brand", "~fade", "--brand", "--spin", "--own"];

    expect(names.filter((name) => index.has(name))).toEqual(["~spin", "~--brand", "--brand"]);
    // Asked once for each file that holds what was asked about.
    expect(asked.toSorted()).toEqual(["a.html", "b.js", "own.css"]);
  });

  it("answers words it was told of before as it does those it was not", () => {
    const files = [
      ["a.html", new Mentions("<p>Spin, then fade</p>")],
      ["own.css", new Mentions("@keyframes pulse{}")],
      ["b.md", new Mentions("A \\pulse")],
    ] as const;
    const told = new MentionIndex(files, (file) => file !== "own.css");
    const words = ["spin", "fade", "pulse", "glow", "", "fade in"];

    told.ask(words);

    const untold = new MentionIndex(files, (file) => file !== "own.css");

    expect(words.map((word) => told.has(`~${word}`))).toEqual(words.map((word) => untold.has(`~${word}`)));
    expect(words.filter((word) => told.has(`~${word}`))).toEqual(["spin", "fade"]);
  });
});
