import type { Reuse } from "../cache/reuse.ts";

/** Results kept in memory, named `<package> <script>` in the order they were recorded. */
export function createRememberedResults(): { recorded: string[]; reuse: Reuse } {
  const recorded: string[] = [];
  return {
    recorded,
    reuse: {
      begin:
        async ({ name }, script) =>
        async () => {
          recorded.push(`${name} ${script}`);
        },
      find: async ({ name }, script) => recorded.includes(`${name} ${script}`),
    },
  };
}
