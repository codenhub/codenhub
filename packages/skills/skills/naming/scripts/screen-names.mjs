// Builds fusion names from roots and particles, then flags mechanical traits of those and any names given.
// Usage: node screen-names.mjs [--roots remote,peer] [--particles in,on,it] [--avoid deskin,anydesk] [--json] [name ...]
// Needs Node.js 18 or newer. Fusions are root+particle, particle+root, and root+root, plus blends of two roots
// that overlap by at least two letters (pin + interest -> pinterest).
// Flags are traits to weigh, not reasons to drop a name: "askin" reads as "asking" and may still be the best name.
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    roots: { type: "string", default: "" },
    particles: { type: "string", default: "" },
    avoid: { type: "string", default: "" },
    json: { type: "boolean", default: false },
  },
});
const list = (value) =>
  value
    .split(",")
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean);
const roots = list(values.roots);
const particles = list(values.particles);
const avoid = list(values.avoid);
if (roots.length === 0 && positionals.length === 0) {
  throw new Error(
    "Usage: node screen-names.mjs [--roots a,b] [--particles in,on] [--avoid name,...] [--json] [name ...]",
  );
}

const MIN_OVERLAP = 2; // a one-letter overlap joins almost any pair and rarely reads as a blend
const LONG_LETTERS = 10; // the skill's length gate: about ten letters or three syllables needs a strong reason
const LONG_SYLLABLES = 3;
const NEAR = 2; // edit distance at which a name is easily misheard or mistyped as another

const candidates = new Map(); // name -> { source, parts }; parts are the pieces a fusion was joined from
const add = (name, source, parts = [name]) => candidates.has(name) || candidates.set(name, { source, parts });
// Joins two pieces, and also without the first one's final "e" before a vowel, as remote + in -> remotin.
const join = (a, b) => {
  add(a + b, `${a} + ${b}`, [a, b]);
  if (/[^aeiouy]e$/.test(a) && /^[aeiouy]/.test(b)) {
    add(a.slice(0, -1) + b, `${a} + ${b}`, [a.slice(0, -1), b]);
  }
};
for (const name of positionals) {
  add(name.toLowerCase(), "given");
}
for (const root of roots) {
  for (const particle of particles) {
    join(root, particle);
    join(particle, root);
  }
  for (const other of roots) {
    if (other === root) {
      continue;
    }
    join(root, other);
    for (let size = Math.min(root.length, other.length) - 1; size >= MIN_OVERLAP; size--) {
      if (root.endsWith(other.slice(0, size))) {
        add(root + other.slice(size), `${root} ~ ${other} (blend)`, [root, other.slice(size)]);
      }
    }
  }
}

// Vowel groups approximate syllables; a final "e" after a consonant is silent ("make"), except in a
// consonant + "le" ending, which is its own syllable ("maple").
const syllables = (name) =>
  Math.max(1, (name.replace(/(?<=[^aeiouy])(?<![^aeiouy]l)e$/, "").match(/[aeiouy]+/g) ?? []).length);

const distance = (a, b) => {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
};

const flags = (name, parts, count) => {
  const found = [];
  if (name.length > LONG_LETTERS) {
    found.push(`${name.length} letters`);
  }
  if (count > LONG_SYLLABLES) {
    found.push(`about ${count} syllables`);
  }
  if (/[^aeiouy]in$/.test(name)) {
    found.push(`may read as "${name}g"`);
  }
  const cluster = name.match(/[^aeiouy]{3,}/)?.[0];
  if (cluster) {
    found.push(`consonant cluster "${cluster}"`);
  }
  const seams = parts.slice(1).map((part, index) => [parts[index].at(-1), part[0]]);
  if (seams.some(([end, start]) => end === start)) {
    found.push("double letter where the parts meet");
  }
  const digraph = name.match(/th|ph|gh/)?.[0];
  if (digraph) {
    found.push(`"${digraph}", often misspelled or misread outside English`);
  }
  for (const other of avoid) {
    if (other !== name && distance(name, other) <= NEAR) {
      found.push(`${distance(name, other)} edit(s) from ${other}`);
    }
  }
  return found;
};

const rows = [...candidates]
  .map(([name, { source, parts }]) => {
    const count = parts.reduce((total, part) => total + syllables(part), 0);
    return { name, source, letters: name.length, syllables: count, flags: flags(name, parts, count) };
  })
  .sort((a, b) => a.letters - b.letters || a.name.localeCompare(b.name));

if (values.json) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  const width = Math.max(4, ...rows.map((row) => row.name.length));
  for (const row of rows) {
    const shape = `${row.letters}L ${row.syllables}S`;
    console.log(
      `${row.name.padEnd(width)}  ${shape.padEnd(7)} ${row.source}${row.flags.length ? `  [${row.flags.join("; ")}]` : ""}`,
    );
  }
}
