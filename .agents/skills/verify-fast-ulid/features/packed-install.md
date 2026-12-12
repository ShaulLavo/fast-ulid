# Packed package install and metadata

Packed package install verifies that `fast-ulid` packs only its intended distribution files without triggering a second build, passes `standards publint` metadata checks, and installs cleanly into an external ESM Node consumer.

## Sub-features

- `pack-single-build` packs prebuilt `dist/` artifacts without invoking lifecycle build scripts.
- `pack-publint` validates `package.json` exports, `main`, `types`, and files inside the packed `.tgz`.
- `pack-consumer-resolve` installs the `.tgz` in a clean consumer and resolves `'fast-ulid'` from `node_modules/fast-ulid/dist/index.js`.
- `pack-node-regressions` runs all Node regression tests (`scripts/test-node.ts`) against the installed tarball.

## How to get to it (user POV)

- Install the published npm tarball (`npm install fast-ulid` or `file:<tarball>`) in a consumer project with `"type": "module"`.
- Import `{ ulid, createUlid, timestamp }` from `'fast-ulid'`.

## Driving it with node

Preconditions:

- `dist/index.js`, `dist/index.d.ts`, and `dist/index.d.ts.map` exist from `bun run build`.
- `$VERIFY_TMP` and `$VERIFY_EVIDENCE` exist as separate directories.
- `standards doctor` passes.

- **Pack once.** Run `npm pack --ignore-scripts --pack-destination "$VERIFY_TMP/pack" 2>&1 | tee "$VERIFY_EVIDENCE/pack.log"`. Exit code `0`; tarball listing contains only `LICENSE`, `README.md`, `package.json`, `dist/index.js`, `dist/index.d.ts`, and `dist/index.d.ts.map`.
- **Lint package metadata.** Set `TARBALL="$(find "$VERIFY_TMP/pack" -maxdepth 1 -name '*.tgz' | head -n 1)"` and run `./node_modules/.bin/standards publint "$TARBALL" 2>&1 | tee "$VERIFY_EVIDENCE/publint.log"`. Exit code `0` and output reports `no findings`.
- **Install and verify resolution.** Install `$TARBALL` into `$VERIFY_TMP/consumer`, then run `(cd "$VERIFY_TMP/consumer" && node --input-type=module -e "import { ulid, createUlid, timestamp } from 'fast-ulid'; console.log(JSON.stringify({ resolved: import.meta.resolve('fast-ulid'), exports: [typeof ulid, typeof createUlid, typeof timestamp] }))") 2>&1 | tee "$VERIFY_EVIDENCE/pack-resolve.log"`. Exit code `0`, `resolved` ends in `/node_modules/fast-ulid/dist/index.js`, and all three exports are `"function"`.
- **For automated verification instead of manual packing**, run `bun run verify:package 2>&1 | tee "$VERIFY_EVIDENCE/verify-package.log"`. Exit code `0`, `standards publint` reports `no findings`, and `node --test` reports all tests passed with zero failures or skips.

## Gotchas

- Running `node --test scripts/test-node.ts` from the repository root resolves `'fast-ulid'` via self-referencing `package.json` instead of an installed tarball, bypassing `files` and `npm pack`. Always run from `$VERIFY_TMP/consumer` or via `bun run verify:package`.
- Omitting `--ignore-scripts` during `npm pack` risks invoking packaging hooks; always pack with `--ignore-scripts` after building once.
