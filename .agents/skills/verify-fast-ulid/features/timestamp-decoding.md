# Timestamp decoding and validation

`timestamp(id)` extracts the 48-bit UNIX millisecond timestamp from the first 10 Crockford Base32 characters of a 26-character ULID string, accepting uppercase or lowercase and rejecting invalid inputs.

## Sub-features

- `ts-roundtrip` decodes epoch `0`, typical timestamps, and max 48-bit timestamp (`2 ** 48 - 1`).
- `ts-case-insensitive` accepts uppercase, lowercase, and mixed-case ULID strings.
- `ts-prefix-only` validates length and the 10-character timestamp prefix without validating the 16-character random suffix.
- `ts-reject-invalid` throws `Error('Invalid ULID')` for non-strings, wrong lengths, excluded Crockford characters (`I`, `L`, `O`, `U`), non-ASCII characters, and first digits above `7`.

## How to get to it (user POV)

- Call `timestamp(id)` imported from `'fast-ulid'`.

## Driving it with node

Preconditions:

- `$VERIFY_TMP/consumer` has the packed `fast-ulid` tarball installed.
- `import.meta.resolve('fast-ulid')` in `$VERIFY_TMP/consumer` points to `node_modules/fast-ulid/dist/index.js`.

- **Roundtrip and case insensitivity.** Run `(cd "$VERIFY_TMP/consumer" && node --input-type=module -e "import assert from 'node:assert/strict'; import { ulid, timestamp } from 'fast-ulid'; const id = ulid(); const upper = timestamp(id); assert.equal(timestamp(id.toLowerCase()), upper); assert.equal(timestamp('0'.repeat(26)), 0); assert.equal(timestamp('7' + 'Z'.repeat(25)), 2 ** 48 - 1); console.log(JSON.stringify({ resolved: import.meta.resolve('fast-ulid'), id, upper }))") 2>&1 | tee "$VERIFY_EVIDENCE/ts-roundtrip.log"`. Exit code `0` and stdout prints the decoded millisecond timestamp.
- **Reject malformed and oversized inputs.** Run `(cd "$VERIFY_TMP/consumer" && node --input-type=module -e "import assert from 'node:assert/strict'; import { timestamp } from 'fast-ulid'; for (const bad of ['', 'short', '8' + '0'.repeat(25), 'I' + '0'.repeat(25), '0'.repeat(27)]) { assert.throws(() => timestamp(bad), /Invalid ULID/); } assert.equal(timestamp('0000000000' + '!'.repeat(16)), 0); console.log(import.meta.resolve('fast-ulid'), 'ts-validation-ok')") 2>&1 | tee "$VERIFY_EVIDENCE/ts-validation.log"`. Exit code `0` and stdout prints `ts-validation-ok`.

## Gotchas

- `timestamp()` intentionally does not validate characters 10..25 (the random suffix); do not treat `timestamp()` as a full ULID validator.
- Timestamps above `2 ** 48 - 1` (`7ZZZZZZZZZ`) overflow 48 bits and must throw `Error('Invalid ULID')`.
