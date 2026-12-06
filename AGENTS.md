# Working in this repository

- Hand-written code is TypeScript. Keep nesting at three levels or fewer, avoid nested ternaries, and omit `else` after an early return.
- Shared lint, format, type, unused-code, duplicate, structure, workflow, and package-metadata gates come from `@shaulavo/standards`. Extend the shared presets instead of copying rules, and never add direct analyzer devDependencies (`oxlint`, `oxfmt`, `knip`, `jscpd`, `publint`, `unknot`).
- Keep `src/index.ts` dependency-free and hot-path allocations minimal; `dist/` is built once per verification run and must remain compatible with Node 20+, Bun, Deno, and browsers.

## Verification map

- **Routine:** `bun run check` before every commit. It runs all `@shaulavo/standards` gates (`oxfmt`, `oxlint`, `suppressions`, `source`, `dupes`, `structure`, `actionlint`, `knip`, `tsc`, `doctor`), runs the Bun unit and spec suite (`bun test`), builds `dist/` once (`bun run build`), packs that build without re-building, runs `standards publint` on the tarball, installs the tarball into an isolated temp consumer, and runs the Node regression suite (`scripts/test-node.ts`) against the installed package.
- **Library verification:** this package's real user path is the packed npm tarball installed in an external consumer. Use `.agents/skills/verify-fast-ulid/SKILL.md` (backed by `bun run verify:package` and `scripts/test-node.ts`) to exercise the packed artifact, verify `publint` metadata and public exports (`ulid`, `createUlid`, `timestamp`), capture proof artifacts, and clean up scratch state. A change to `src/`, `package.json` (`exports`, `main`, `types`, `files`), or `tsconfig.build.json` must be verified against the packed tarball, not only `src/` via `bun test`.
- **Verification skills:** `.agents/skills/verify-fast-ulid/` holds the verification procedure and feature map for the library surface. Use `maintain-verification-skill` whenever a public export, packaging contract, or runtime guarantee changes so the map stays current, and `create-verification-skill` if a new user-facing surface (such as a CLI or browser harness) is added.

## Tests

Keep the smallest set of tests that tells correct behavior apart from a plausible wrong implementation. Every added test protects a named behavior, contract, or reproduced regression. Extend a focused existing test when it covers the same behavior, assert observable outcomes rather than internal implementation details, and keep `scripts/test-node.ts` running against the installed packed tarball in Node.
