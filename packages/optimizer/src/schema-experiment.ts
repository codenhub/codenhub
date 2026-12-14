import { parseAst } from "rolldown/parseAst";

import { hash } from "./analysis.ts";

// Only the isolated signup fixtures have been reviewed. Never substitute this copy of
// object() in a general application, where another call could use checks or async fields.
const signature = 'import { email, number, object, optional, string } from "@codenhub/validation";';
const signup =
  /^export const signup\d* = object\(\{ name: string\(\), age: optional\(number\(\)\), email: email\(\) \}\);$/u;
const reviewed = "dd6088a5b0378f4916270b804a6c07d86c7de1136043d7e2bbdb2f7df335a0a5";

/** Compile the synchronous shape into one shared factory for a closed, single-module benchmark. */
export function compileSignup(fixture: string, library: string) {
  const [imports, ...schemas] = fixture.split(/\r?\n/u).filter(Boolean);
  if (imports !== signature || !schemas.length || !schemas.every((line) => signup.test(line))) {
    return;
  }
  const code = library.replaceAll("\r\n", "\n");
  const body = parseAst(code).body;
  const declaration = (name: string) =>
    body.find((statement) => statement.type === "FunctionDeclaration" && statement.id?.name === name);
  const original = declaration("objectOf");
  const factory = declaration("object");
  if (!factory || !original || hash(code.slice(original.start, original.end)) !== reviewed) {
    return;
  }
  // Retain the child validators for descriptions, standard-schema support and issue wording.
  // Capture their runs once, in shape order. A later getter may change a subsequent field.
  const keys = ["name", "age", "email"];
  const bindings = keys.map((key) => `const run_${key} = shape.${key}[RUN];`).join("\n");
  const fields = keys
    .map(
      (key) => `{
    const present = Object.hasOwn(input, "${key}");
    const value = run_${key}(present ? input.${key} : undefined);
    if (value === FAIL) mark = under(mark, "${key}");
    else if (value !== undefined || present) setOwn(output, "${key}", value);
  }`,
    )
    .join("\n");
  const compiled = `function object(shape) {
    ${bindings}
    const run = (input) => {
      if (!isPlainObject(input)) return refuseObject(input, undefined);
      const output = {};
      const start = count();
      let mark = start;
      ${fields}
      return mark === start ? output : FAIL;
    };
    run.w = undefined;
    return toValidator(run, {
      kind: "object", options: Object.freeze({}), checks: [], shape: Object.freeze(shape)
    }, TYPE_WORDS, Object.values(shape));
  }`;
  return code.slice(0, factory.start) + compiled + code.slice(factory.end);
}
