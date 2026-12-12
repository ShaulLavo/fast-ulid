# fast-ulid verification map

This directory is the maintained source for verifying the user-facing behavior of `fast-ulid`. Read this index before driving the library, then use the matching feature file as the recipe.

## Baseline preconditions

- Build once from the repository root with `bun run build`.
- Create isolated `$VERIFY_TMP` (scratch consumer) and `$VERIFY_EVIDENCE` (kept proof artifacts) directories for the run.
- Run the Doctor checks in `SKILL.md` and require Node 24+, Bun 1.4.4, built `dist/` files, and `standards doctor` passing.
- Pack once with `npm pack --ignore-scripts --pack-destination "$VERIFY_TMP/pack"` and install the resulting `.tgz` into `$VERIFY_TMP/consumer`.
- Always execute consumer commands with `cwd` inside `$VERIFY_TMP/consumer` so `'fast-ulid'` resolves from `node_modules/fast-ulid/dist/index.js`.

## Driving conventions

- Start every recipe from the installed `$VERIFY_TMP/consumer` baseline unless its preconditions say otherwise.
- Run the automated suite via `bun run verify:package` or individual consumer probes via `node --input-type=module -e ...` inside `$VERIFY_TMP/consumer`.
- Keep quoted commands and assertions literal.
- Clean up `$VERIFY_TMP` after every run (pass or fail). Never delete `$VERIFY_EVIDENCE` during cleanup.

## Proof and skip reporting

- Capture the command, stdout, stderr, and exit code for every check.
- Record `import.meta.resolve('fast-ulid')` alongside behavioral output so proof confirms the packed artifact was imported.
- Record the feature ID with every proof artifact.
- Report a missing runtime or build failure as blocked with the exact failed command and error output; never report a skipped check as verified.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with node` starts with `Preconditions:` and pairs each action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Packed package install and metadata](./packed-install.md) covers tarball contents, `standards publint`, ESM resolution, and the full packed Node regression suite.
- [ULID generation and monotonicity](./ulid-generation.md) covers default and monotonic calls, `createUlid().batch(count)`, same-ms ordering, overflow errors, and Web Crypto pool limits.
- [Timestamp decoding and validation](./timestamp-decoding.md) covers `timestamp()` roundtrips, case-insensitivity, 48-bit boundary checks, and malformed input rejection.
