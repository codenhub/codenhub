export const applications = { signup: "optimize/signup.mjs", "ten-signups": "optimize/multiple.mjs" };

function scenario(id, combination, valid, prepare) {
  return {
    id,
    combination,
    entry: ".",
    budget: { frequency: "frequent" },
    prepare(module) {
      const run = prepare(module);
      const check = (result) => {
        if (result.ok !== valid) {
          throw new Error("Unexpected validation outcome.");
        }
      };
      return {
        run,
        check,
        inspect(result) {
          check(result);
          return result;
        },
      };
    },
  };
}

function form(emailValue) {
  const input = { name: "example", age: 1, email: emailValue };
  return ({ object, string, number, optional, email }) => {
    let schema;
    return () => {
      schema ??= object({ name: string(), age: optional(number()), email: email() });
      return schema(input);
    };
  };
}

const invalidCollection = Array.from({ length: 256 }, () => false);

export const fixtures = [
  scenario("string-number", "string-number", true, ({ string, number }) => {
    let text;
    let count;
    return () => {
      text ??= string();
      count ??= number();
      const first = text("example");
      return first.ok ? count(first.value.length) : first;
    };
  }),
  scenario("signup-valid", "signup", true, form("example@example.com")),
  scenario("signup-invalid", "signup", false, form("invalid")),
  scenario("collection-invalid", "collection", false, ({ array, string }) => {
    let schema;
    return () => {
      schema ??= array(string(), { max: 32 });
      return schema(invalidCollection);
    };
  }),
];
