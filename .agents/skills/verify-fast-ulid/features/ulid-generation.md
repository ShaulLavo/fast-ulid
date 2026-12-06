# ULID generation and monotonicity

ULID generation lets a consumer create 26-character Crockford Base32 identifiers using either the shared `ulid()` helper or isolated `createUlid()` generators, in non-monotonic (default) or monotonic mode.

## Sub-features

- `gen-default` produces 26-char Crockford Base32 IDs with current ms timestamps via `ulid()` and `createUlid()`.
- `gen-monotonic-order` produces strictly lexicographically increasing IDs within the same millisecond and across clock rollbacks.
- `gen-monotonic-overflow` throws `RangeError('ULID random component overflow')` when same-ms randomness is exhausted, without busy-waiting or wrapping on retry.
- `gen-clock-validation` throws `RangeError` on negative, fractional, non-finite, or `>= 2 ** 48` `Date.now()` values without committing unseeded state or breaking subsequent valid calls.
- `gen-entropy-recovery` propagates `crypto.getRandomValues` errors without committing unseeded state and recovers on subsequent calls.
- `gen-lazy-pools` allocates random pools lazily on first generation (`4,090` bytes monotonic, `16,380` bytes non-monotonic) using 10 packed bytes per 80-bit seed.

## How to get to it (user POV)

- Call `ulid()` or `ulid({ monotonic: true })` imported from `'fast-ulid'`.
- Create an isolated generator with `createUlid()` or `createUlid({ monotonic: true })` and invoke the returned function.

## Driving it with node

Preconditions:

- `$VERIFY_TMP/consumer` has the packed `fast-ulid` tarball installed.
- `import.meta.resolve('fast-ulid')` in `$VERIFY_TMP/consumer` points to `node_modules/fast-ulid/dist/index.js`.

- **Generate default and monotonic IDs.** Run `(cd "$VERIFY_TMP/consumer" && node --input-type=module -e "import assert from 'node:assert/strict'; import { ulid, createUlid, timestamp } from 'fast-ulid'; const re = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/; const ids = [ulid(), ulid({ monotonic: true }), createUlid()(), createUlid({ monotonic: true })()]; for (const id of ids) { assert.match(id, re); assert.ok(timestamp(id) > 0); } console.log(JSON.stringify({ resolved: import.meta.resolve('fast-ulid'), ids }))") 2>&1 | tee "$VERIFY_EVIDENCE/gen-default.log"`. Exit code `0` and stdout prints four valid 26-char ULIDs plus the installed module path.
- **Verify same-ms monotonicity.** Run `(cd "$VERIFY_TMP/consumer" && node --input-type=module -e "import assert from 'node:assert/strict'; import { createUlid } from 'fast-ulid'; Date.now = () => 1_700_000_000_000; const gen = createUlid({ monotonic: true }); let prev = gen(); for (let i = 0; i < 1000; i++) { const next = gen(); assert.ok(next > prev); prev = next; } console.log('monotonic-ok', prev)") 2>&1 | tee "$VERIFY_EVIDENCE/gen-monotonic.log"`. Exit code `0` and stdout prints `monotonic-ok` with a valid ULID.
- **Verify overflow and entropy guarantees.** Copy `scripts/test-node.ts` into `$VERIFY_TMP/consumer/test-node.ts` and run `(cd "$VERIFY_TMP/consumer" && node --test test-node.ts) 2>&1 | tee "$VERIFY_EVIDENCE/gen-regressions.log"`. Exit code `0` with all overflow, rollback, carry, and entropy-failure tests passing.

## Gotchas

- `ulid()` and `ulid({ monotonic: true })` share module-level state; deterministic clock or entropy tests should use `createUlid()` so generators stay isolated.
- `crypto.getRandomValues` is capped at 65,536 bytes per call in Web Crypto environments; verify pool refill size stays within that limit when changing batch constants.
