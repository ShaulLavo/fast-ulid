# Smaller ULID encoding

The current generator caches ten timestamp bytes and consumes ten bytes of
entropy per seed. It unpacks those seeds three ways. Bun writes pairs of
characters, V8 passes single characters to String.fromCharCode, and monotonic
mode keeps both digits and ASCII. The duplication costs code and extra work
on every monotonic reseed.

## Decision and ownership

Each factory owns its clock state, output and lazy Web Crypto pool. Encode
the timestamp and random suffix in pairs. Keep the encoded suffix as the
monotonic counter. Derive a successor table from the alphabet so an
increment needs one lookup. Choose the single-call generator at factory
creation. Validate each new clock reading and reuse the validation when
the clock matches the last committed time.
On V8, read a default seed in three chunks and pass the digits directly to
String.fromCharCode. This avoids writing and reloading the suffix. Remove
the separate monotonic digit array, seed unpacker and shared Bun scratch
buffers. Build ESM with Bun's minifier and keep TypeScript
responsible for declarations and their maps.

## Threat Model & Non-Goals

Callers can supply malformed strings. The clock can jump backwards or return
an invalid value. Entropy refills can fail. Check time before using entropy,
commit the new timestamp only after a successful refill and leave an exhausted
counter intact on every retry. Preserve all 80 random bits. Trust Web Crypto
and the runtime. Ordering across factories, full suffix validation and
protection against compromised globals are outside the contract.

## Prior art

[ulid](https://github.com/ulid/javascript/blob/master/source/ulid.ts)
keeps time and suffix together in a factory. We also cache encoded time.
[Nano ID](https://github.com/ai/nanoid/blob/main/index.js) amortizes random
fills and slices IDs from a string pool. A live clock and a rollback-safe
counter make speculative IDs costly here. Neither package replaces the
packed seed format and error guarantees. Web Crypto supplies the randomness.

## Delivery and checks

In one change, replace the duplicate encoding paths, update the build and
verify the installed package. Compare the same benchmark on main and the
new build on Node, Bun and Deno. Measure real clocks, repeated and advancing
timestamps, retained IDs, JSON, decoding and factory memory. Report raw and
gzipped ESM and the npm tarball. Run `bun run check` and `bun run verify:runtimes`. Keep the packed overflow
retry, every carry length and failed refill rollback cases green. Check the
minified browser ESM on Node 20 too. As before, only declarations have maps.

## Batch calls

Add `generate.batch(count)` to the existing callable factory result if it
delivers at least 50% more IDs per second than repeated calls for arrays of
256 on Node. Report Bun and Deno separately. Measure both
paths returning arrays, including allocation. Each nonempty batch samples the
clock once and uses the same generator as single calls. An empty batch
returns an empty array without touching the clock or pool. Reject invalid
array lengths. A later error discards the result and leaves consumed seeds
and increments consumed. Callers choose a count that fits available memory.
