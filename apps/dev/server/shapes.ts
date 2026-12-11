// Checks for what `hub` prints, so the rest of the server reads only shapes it knows. A branch's `hub`
// can print anything, and a field this app reads without checking crashes it on a later change.

/** Whether a value read from another program has the shape a reader expects. */
export type Check = (value: unknown) => boolean;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const text: Check = (value) => typeof value === "string";
export const boolean: Check = (value) => typeof value === "boolean";
export const count: Check = (value) => typeof value === "number" && Number.isInteger(value) && value >= 0;
export const number: Check = (value) => typeof value === "number" && Number.isFinite(value);
export const bytes: Check = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;

export const nullable =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);

/** For a field a newer `hub` added, which an older one leaves out. */
export const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);

export const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);

export const recordOf =
  (check: Check): Check =>
  (value) =>
    isObject(value) && Object.values(value).every(check);

export const oneOf =
  (...values: readonly unknown[]): Check =>
  (value) =>
    values.includes(value);

/** An object whose named fields pass their checks; fields it does not name are allowed, since a newer `hub` adds some. */
export type Fields = Readonly<Record<string, Check>>;

/**
 * Names the first field of `value` that fails its check.
 * @returns The field's name, `""` when `value` is not an object, or `null` when every field passes.
 */
export function badField(fields: Fields, value: unknown): string | null {
  if (!isObject(value)) {
    return "";
  }
  for (const [name, check] of Object.entries(fields)) {
    if (!check(Object.hasOwn(value, name) ? value[name] : undefined)) {
      return name;
    }
  }
  return null;
}

export const shape =
  (fields: Fields): Check =>
  (value) =>
    badField(fields, value) === null;

const sourceBreakdown = recordOf(shape({ bytes, declarations: optional(recordOf(bytes)) }));

/** What `size.json` records, as `SizeRecord` describes it. */
export const sizeRecord = shape({
  bundler: text,
  entrypoints: recordOf(
    shape({
      exports: optional(recordOf(shape({ files: optional(sourceBreakdown), gzip: bytes, minified: bytes }))),
      files: optional(sourceBreakdown),
      gzip: bytes,
      minified: bytes,
      sha256: optional(text),
    }),
  ),
});

/** One package as `hub info --json` reports it, as `HubPackageInfo` describes it. */
export const PACKAGE_FIELDS: Fields = {
  package: text,
  location: text,
  version: nullable(text),
  isPrivate: boolean,
  status: nullable(text),
  isDocumented: boolean,
  description: optional(nullable(text)),
  homepage: optional(nullable(text)),
  metadata: optional(
    nullable(
      shape({
        demoUrl: optional(text),
        description: optional(text),
        docsVersions: optional(listOf(text)),
        documented: boolean,
        label: text,
        listed: boolean,
        logo: optional(text),
        order: optional(number),
        slug: text,
        status: text,
      }),
    ),
  ),
  documentation: optional(nullable(shape({ missing: listOf(text) }))),
  environments: listOf(text),
  release: nullable(
    shape({
      commits: optional(listOf(shape({ date: text, hash: text, subject: text }))),
      commitsSince: count,
      isVersionRaised: boolean,
      tag: nullable(text),
    }),
  ),
  translations: nullable(
    shape({ count, stale: listOf(text), staleSources: optional(recordOf(text)), unsourced: listOf(text) }),
  ),
  size: nullable(sizeRecord),
  errors: listOf(text),
};

/** What `hub info --json --registry` reports of a package, as far as reading npm's versions goes. */
export const registryEntry = shape({
  isPrivate: boolean,
  package: text,
  registry: optional(nullable(shape({ version: nullable(text) }))),
});

const port: Check = (value) => typeof value === "number" && Number.isInteger(value) && value > 0 && value < 65_536;

/** One server as `hub servers --json` lists it, as `Server` describes it. */
export const server = shape({
  command: text,
  isRegistered: boolean,
  package: nullable(text),
  pid: (value) => typeof value === "number" && Number.isInteger(value) && value > 0,
  ports: listOf(port),
  script: nullable(text),
  startedAt: nullable(text),
  worktree: nullable(text),
});

/** One package as `hub release --skip-verify --json` reports it, as `ReleaseReport` describes it. */
export const REPORT_FIELDS: Fields = {
  package: text,
  version: nullable(text),
  location: text,
  checks: listOf(shape({ detail: text, name: text, status: oneOf("ready", "blocked", "unknown") })),
  size: shape({ measured: nullable(sizeRecord), released: nullable(sizeRecord), releasedTag: nullable(text) }),
  next: shape({ stage: oneOf("cut", "fix", "tag", "unknown"), steps: listOf(text) }),
};
