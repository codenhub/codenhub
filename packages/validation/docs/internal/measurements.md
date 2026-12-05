---
status: IMPLEMENTED
last_updated: 2026-12-03
scope: How fast and how large the current release is, against the release before it and against zod/mini and valibot, and how to measure it again.
---

# Measurements

## Purpose

This answers two questions with numbers: "is it faster?", against the release before, and "is it fast enough?", against zod/mini, the library the package holds its size to ([The bar for size](dependencies-and-adoption.md#the-bar-for-size)), with valibot beside it for reference. It is internal: [No comparison with other libraries](roadmap.md#no-comparison-with-other-libraries) still holds for what is published.

It holds the current release only. Each minor release replaces the tables when it is cut, so the file stays one release long. The figures of an earlier release are in its changelog, which states what got faster or smaller, in its `size.json` at its release tag, and in this file's history in git. Rejected: a table per release, which grows with every release while only the latest is read; a reader comparing two old releases checks out their tags and runs the method below, which also gives numbers from one machine.

## Method

- **Speed.** The scenarios of `bench/run.mjs`, one whole run per process, each build or library in its own process, alternated round by round, and the median of the rounds taken. A scenario run alone is faster than in a whole run, so only whole runs are compared. Absolute figures belong to one machine and one Node.js version; read the ratios. On the machine below, runs of the same build differ by up to a third, so a ratio between 0.8 and 1.25 is no change unless more rounds narrow it.
- **The previous release.** Its tarball from npm, `npm pack @codenhub/validation@<version>`, against `dist/` of the cut, both run by the same copy of `bench/run.mjs` with the import pointed at each.
- **Other libraries.** The same scenarios written for each, outside the repository, since this package installs neither. Each scenario keeps the whole result, as `bench/run.mjs` does, since a harness that kept only `ok` let the engine skip building the result and inflated every library's figures unevenly.
- **Size.** What `size.json` records for this package. Against other libraries, the typical form of [The bar for size](dependencies-and-adoption.md#the-bar-for-size), bundled with esbuild, minified and gzipped at level 9.

## 0.7.0

Measured on 2026-12-03 on Node.js 26.13.1, Windows 11, in millions of validations a second.

### Against 0.6.0

The median of eight rounds of each.

| Scenario                               | 0.6.0  | 0.7.0  | Ratio |
| -------------------------------------- | ------ | ------ | ----- |
| `string()`                             | 186.9  | 181.5  | 0.97  |
| `number()`, an integer                 | 75.4   | 67.8   | 0.90  |
| `object` of no fields                  | 48.4   | 47.4   | 0.98  |
| `object` of three strings              | 5.79   | 5.43   | 0.94  |
| The same, strict                       | 4.95   | 4.88   | 0.99  |
| The same, with a check                 | 3.72   | 3.96   | 1.07  |
| `object` with a `startsWith` property  | 3.54   | 4.21   | 1.19  |
| `object` with a `transform` property   | 3.10   | 3.92   | 1.27  |
| An `object` in an `object`             | 2.84   | 3.70   | 1.31  |
| `array` of 100 strings                 | 1.01   | 1.19   | 1.17  |
| `tuple` of two numbers                 | 18.2   | 18.6   | 1.02  |
| `record` of ten numbers                | 0.78   | 1.12   | 1.43  |
| `email()`                              | 1.58   | 3.00   | 1.90  |
| `union`, second option                 | 15.3   | 17.7   | 1.15  |
| `tagged`                               | 4.16   | 3.96   | 0.95  |
| `lazy` tree of 127 nodes               | 0.0182 | 0.0168 | 0.92  |
| Signup of three fields, valid          | 1.29   | 1.51   | 1.17  |
| The same, invalid                      | 2.64   | 2.77   | 1.05  |
| `array` of strings, a hundred bad ones | 0.135  | 0.140  | 1.04  |

`email()` and the `record` are faster beyond what the runs differ by. Every other scenario is within it, the nested `object` and the `transform` included. A second set of twelve rounds, of 0.6.0 built from its tag against 0.7.0, put every scenario at or above 0.6.0 (from 1.00 to 1.61), `email()` at 1.61 and the `record` at 1.22: the scenarios under 1 above are the noise, not a regression.

Size, from `size.json`: the bundle of every export is 33.64 kB gzipped, from 32.77 kB. Measured with the same rolldown, 1.3.4, the typical form is 5.92 kB against 5.90 kB.

### Against zod/mini and valibot

zod 4.6.7 and valibot 1.5.0, the median of five rounds of each. The ratio is this package's figure over theirs, so above 1 is faster.

| Scenario                               | 0.7.0  | zod/mini | valibot | Over zod/mini | Over valibot |
| -------------------------------------- | ------ | -------- | ------- | ------------- | ------------ |
| `string()`                             | 195.8  | 114.6    | 73.1    | 1.71          | 2.68         |
| `number()`, an integer                 | 72.4   | 30.4     | 40.6    | 2.38          | 1.78         |
| `object` of no fields                  | 48.5   | 31.4     | 47.6    | 1.55          | 1.02         |
| `object` of three strings              | 5.49   | 6.95     | 9.63    | 0.79          | 0.57         |
| The same, strict                       | 5.44   | 6.04     | 8.25    | 0.90          | 0.66         |
| The same, with a check                 | 4.09   | 5.54     | 7.92    | 0.74          | 0.52         |
| `object` with a `startsWith` property  | 4.82   | 4.77     | 6.69    | 1.01          | 0.72         |
| `object` with a `transform` property   | 4.03   | 4.84     | 7.05    | 0.83          | 0.57         |
| An `object` in an `object`             | 3.92   | 4.01     | 4.82    | 0.98          | 0.81         |
| `array` of 100 strings                 | 1.52   | 1.98     | 0.94    | 0.77          | 1.61         |
| `tuple` of two numbers                 | 18.3   | 13.7     | 18.2    | 1.33          | 1.00         |
| `record` of ten numbers                | 0.99   | 1.31     | 3.58    | 0.76          | 0.28         |
| `email()`                              | 3.54   | 7.98     | 11.5    | 0.44          | 0.31         |
| `union`, second option                 | 19.4   | 10.6     | 8.41    | 1.83          | 2.31         |
| `tagged`                               | 4.83   | 4.17     | 3.07    | 1.16          | 1.58         |
| `lazy` tree of 127 nodes               | 0.0222 | 0.0434   | 0.0544  | 0.51          | 0.41         |
| Signup of three fields, valid          | 1.86   | 2.02     | 3.05    | 0.92          | 0.61         |
| The same, invalid                      | 4.37   | 0.41     | 1.74    | 10.76         | 2.51         |
| `array` of strings, a hundred bad ones | 0.211  | 0.036    | 0.088   | 5.89          | 2.40         |

What to read from it:

- **Under zod/mini beyond the noise:** `email()` and a `lazy` tree, at about half its speed. `email()` checks more than zod/mini's single pattern, such as that the domain is public, which is behavior, as its size is ([The bar for size](dependencies-and-adoption.md#the-bar-for-size)). What holds the `lazy` tree back has not been measured.
- **Level with zod/mini, within the noise:** every `object` that passes, the signup form, `array` and `record`, from 0.74 to 1.01 of its speed. valibot is 1.2 to 1.9 times faster than this package on each `object` and 3.6 times on a `record`, and slower on an `array`.
- **Faster than both:** a leaf alone, by 1.7 to 2.7 times, a `union` past its first option, by 1.8 to 2.3, and input that fails, by 2.4 to 11.

| Bundle, gzipped                     | 0.7.0   | zod/mini | valibot |
| ----------------------------------- | ------- | -------- | ------- |
| The form                            | 6.10 kB | 6.37 kB  | 1.73 kB |
| The form without its email          | 4.75 kB | 6.12 kB  | 1.63 kB |
| With English messages and `flatten` | 8.18 kB | 7.59 kB  | 1.91 kB |
| A lone `boolean()`                  | 1.49 kB | 3.06 kB  | 0.74 kB |

The form stays under the bar. With English messages and `flatten` it is 0.59 kB over zod/mini's with its English locale, which is the English map ([The bar for size](dependencies-and-adoption.md#the-bar-for-size)).
