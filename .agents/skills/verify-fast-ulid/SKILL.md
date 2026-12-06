---
name: verify-fast-ulid
description: Verify the fast-ulid npm library surface by building dist/, packing the tarball once, checking package metadata with publint, installing the tarball into an isolated temporary Node consumer, and exercising public exports (ulid, createUlid, timestamp). Use when proving library behavior, packaging changes, export maps, or runtime regressions in fast-ulid.
---

# Verify fast-ulid

`fast-ulid` is a zero-dependency ESM TypeScript library. Its real user path is installing the packed `.tgz` in a separate consumer project and importing `{ ulid, createUlid, timestamp }` from `'fast-ulid'`.

## Launch

`fast-ulid` has no server or long-lived process. Launch means building `dist/` once and preparing an isolated temporary consumer directory plus a separate evidence directory so teardown never deletes proof artifacts:

```bash
export RUN_ID="fast-ulid-$(date +%s)-$$"
export VERIFY_TMP="$(mktemp -d "${TMPDIR:-/tmp}/${RUN_ID}-work-XXXXXX")"
export VERIFY_EVIDENCE="$(mktemp -d "${TMPDIR:-/tmp}/${RUN_ID}-evidence-XXXXXX")"
bun install --frozen-lockfile
bun run build
```

Readiness criteria:

- `dist/index.js`, `dist/index.d.ts`, and `dist/index.d.ts.map` exist and are non-empty.
- `VERIFY_TMP` and `VERIFY_EVIDENCE` are distinct directories owned by this run.

## Doctor

Run this read-only check before driving any feature or whenever a run behaves unexpectedly:

```bash
node --version
bun --version
test -s dist/index.js && test -s dist/index.d.ts && test -s dist/index.d.ts.map
./node_modules/.bin/standards doctor
```

Expected healthy output:

- `node --version` reports `v20` or later (Node 24+ is required to run `scripts/test-node.ts` directly via type-stripping).
- `bun --version` reports `1.4.4`.
- All three `dist/` artifacts exist and are non-empty.
- `standards doctor` exits `0` and prints `standards doctor: 17 checks passed.`

If Node, Bun, or `dist/` is missing, stop and report an honest blocked result naming the missing prerequisite and the exact command that failed.

## Drive

Read [`features/README.md`](./features/README.md) first, then follow the matching feature file.

For full automated packed-tarball verification (packs once with `--ignore-scripts`, runs `standards publint` on the tarball, installs the tarball into a fresh temp consumer, and runs all 20 Node regressions in `scripts/test-node.ts`):

```bash
set -euo pipefail
bun run verify:package 2>&1 | tee "$VERIFY_EVIDENCE/verify-package.log"
```

For targeted manual driving of individual features against the installed tarball in `$VERIFY_TMP/consumer`:

```bash
set -euo pipefail
mkdir -p "$VERIFY_TMP/pack" "$VERIFY_TMP/consumer"
npm pack --ignore-scripts --pack-destination "$VERIFY_TMP/pack" | tee "$VERIFY_EVIDENCE/pack.log"
TARBALL="$(find "$VERIFY_TMP/pack" -maxdepth 1 -name '*.tgz' | head -n 1)"
./node_modules/.bin/standards publint "$TARBALL" 2>&1 | tee "$VERIFY_EVIDENCE/publint.log"
printf '{"name":"fast-ulid-consumer","private":true,"type":"module","dependencies":{"fast-ulid":"file:%s"}}\n' "$TARBALL" > "$VERIFY_TMP/consumer/package.json"
npm --prefix "$VERIFY_TMP/consumer" install --no-audit --no-fund --ignore-scripts 2>&1 | tee "$VERIFY_EVIDENCE/install.log"
```

Then run Node expressions or `node --test` from `$VERIFY_TMP/consumer` so ESM resolves `'fast-ulid'` from `$VERIFY_TMP/consumer/node_modules/fast-ulid/dist/index.js`.

## Evidence

Store proof artifacts in `$VERIFY_EVIDENCE` (outside `$VERIFY_TMP`):

- `verify-package.log` (or `pack.log`, `publint.log`, `install.log`, and per-feature stdout/stderr + exit codes).
- Every proof records:
  - the feature ID from `features/`;
  - the exact command executed and its exit code;
  - the resolved module URL from `import.meta.resolve('fast-ulid')` proving the installed tarball ran, not `src/index.ts`;
  - both the input/action and the observed output or thrown error.
- Never import `../src` as a substitute for packed-tarball verification.
- Never pass a skipped or blocked path as verified.

## Cleanup

Remove only the scratch workspace created for this run; never remove `$VERIFY_EVIDENCE`:

```bash
rm -rf "$VERIFY_TMP"
ls -la "$VERIFY_EVIDENCE"
```

Confirm `$VERIFY_TMP` no longer exists and the captured evidence files in `$VERIFY_EVIDENCE` remain intact after cleanup.
