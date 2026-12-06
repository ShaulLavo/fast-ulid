# fast-ulid

Fast ULID generator for JavaScript. Zero dependencies.

> **ULID** = timestamp + randomness in a single 26-char, URL-safe, sortable string.
>
> ```
> 01ARZ3NDEKTSV4RRFFQ69G5FAV   ← ULID (sortable, no dashes, encodes time)
> 550e8400-e29b-41d4-a716-44…  ← UUID (random, dashes, no ordering)
> ```

## Install

```bash
npm install fast-ulid
```

## Benchmark

Reproducible measurements via `bun run build && bun run bench` (`node scripts/bench.ts`, `bun scripts/bench.ts`, `deno run --allow-read --allow-sys scripts/bench.ts`) on Intel Core i7-14700K, Linux x64 (median of 7 rounds × 200,000 ops after 40,000 warmup, real clock):

| Workload                          | Node v26.14.0 | Bun 1.4.4 | Deno 2.9.8 |
| --------------------------------- | ------------: | --------: | ---------: |
| Non-monotonic (consume last char) |       57.4 ns |   40.0 ns |    54.6 ns |
| Monotonic (consume last char)     |       50.7 ns |   36.3 ns |    48.4 ns |
| Non-monotonic (`retain-1k`)       |       59.7 ns |   41.6 ns |    58.7 ns |
| Monotonic (`retain-1k`)           |       52.3 ns |   37.3 ns |    50.9 ns |
| Non-monotonic (`JSON.stringify`)  |       78.3 ns |   64.3 ns |    78.4 ns |
| Monotonic (`JSON.stringify`)      |       70.7 ns |   54.7 ns |    69.8 ns |
| `timestamp()` decode              |       13.0 ns |    0.4 ns |    12.8 ns |

Memory delta for 1,000 `createUlid()` factories on Node v26.14.0 (`process.memoryUsage().arrayBuffers`): **0 bytes** unused, **4.09 MB** active monotonic (`4,090`-byte lazy pool each), **16.38 MB** active non-monotonic (`16,380`-byte lazy pool each). `scripts/bench.ts` calibrates `arrayBuffers` with a 1 MiB `Uint8Array` probe before measuring and reports `unavailable` on runtimes (such as Bun 1.4.4 and Deno 2.9.8) where that counter does not track `Uint8Array` allocations.

## Usage

```ts
import { ulid, createUlid, timestamp } from 'fast-ulid'

// Generate a ULID (non-monotonic, fastest)
const id = ulid()

// Monotonic ULID (same-ms IDs are lexicographically increasing)
const id2 = ulid({ monotonic: true })

// Extract the timestamp from any ULID
const ms = timestamp(id)

// Create an isolated generator (useful for Workers)
const generate = createUlid() // non-monotonic
const generateMono = createUlid({ monotonic: true }) // monotonic
```

## API

### `ulid(opts?): string`

Generate a ULID. Returns a 26-character Crockford Base32 string.

By default, generates a non-monotonic ULID (fresh random bytes each call). Pass `{ monotonic: true }` for same-millisecond lexicographic ordering.

### `createUlid(opts?): () => string`

Create an isolated generator with its own state for an independent ordering stream.
Create it once and reuse it: random pools are allocated lazily on first generation
(`16,380` bytes for non-monotonic, `4,090` bytes for monotonic), and the module's
shared `ulid()` generators are also created lazily on first use. Importing only
`timestamp()` allocates zero random pools.
Workers already have separate module state; the factory is also useful for
isolating generators within one runtime.

Pass `{ monotonic: true }` for a monotonic generator.

Both modes validate `Date.now()` before seeding or updating state and throw
`RangeError('ULID timestamp must be an integer between 0 and 2^48 - 1')` on
negative, fractional, non-finite, or `>= 2 ** 48` clock values.
Monotonic generators throw `RangeError('ULID random component overflow')` when
the random suffix is exhausted. They do not wait for the clock or wrap the suffix.
Further calls at the same or an earlier timestamp continue to throw; generation
resumes once the clock advances past the last emitted timestamp.
Random-source errors propagate without committing a new timestamp or emitting
an unseeded ID. These guarantees also apply to `ulid({ monotonic: true })`.

### `timestamp(id: string): number`

Extract the UNIX millisecond timestamp from a 26-character ULID string. Accepts
uppercase or lowercase. Throws `Error('Invalid ULID')` for non-string inputs, an
incorrect length, invalid timestamp characters, or a timestamp above `2 ** 48 - 1`.

This is a timestamp extractor, not a complete ULID validator: it validates the
length and first 10 characters, but does not validate the 16-character random suffix.

## What makes it fast

- **Packed 80-bit entropy batches** — 10 random bytes per ID (1,638 non-monotonic IDs or 409 monotonic ms transitions per `crypto.getRandomValues` refill), 37.5% less CSPRNG consumption and well under Web Crypto's 65,536-byte limit
- **Lazy random pools** — zero pool allocation on module import or unused factory construction
- **Flat ASCII string emission:** unrolled `String.fromCharCode` on V8 (Node, Deno, browsers) and `Buffer.prototype.latin1Slice` with a 2 KiB `Uint16Array` pair table on Bun, avoiding concatenated rope strings and `TextDecoder` overhead
- **Timestamp caching** — skips re-encoding when ms hasn't changed
- **Monotonic increment** — same-ms IDs bump a counter instead of regenerating randomness
- **Reused byte buffers**: no per-call byte-buffer allocation; returned strings are still allocated
- **Fully unrolled** — no loops in encode/decode, all arithmetic inlined

## Spec compliance

Implements the [ULID spec](https://github.com/ulid/spec). The test suites cover:

| Requirement                                                |     |
| ---------------------------------------------------------- | --- |
| 26-char Crockford Base32 string                            | ✅  |
| 48-bit ms timestamp (10 chars)                             | ✅  |
| 80-bit cryptographic randomness (16 chars)                 | ✅  |
| Monotonic: same-ms IDs increment by 1                      | ✅  |
| Overflow throws without blocking or wrapping on retry      | ✅  |
| Random-source failure and recovery                         | ✅  |
| Invalid clock readings (`NaN`, negative, fractional, ≥2⁴⁸) | ✅  |
| Decoder rejects malformed or oversized timestamp prefixes  | ✅  |
| Lexicographic sort = chronological sort                    | ✅  |
| Clock rollback resilience                                  | ✅  |
| Encode/decode roundtrip                                    | ✅  |

## Development checks

Install development dependencies with Bun, then run all checks (requires Bun 1.4.4 and Node.js 24+):

```bash
bun install
bun run check
```

`bun run check` runs the shared `@shaulavo/standards` gates (`oxfmt`, `oxlint`, `suppressions`, `source`, `dupes`, `structure`, `actionlint`, `knip`, TypeScript 7 `tsc`, and `doctor`), the Bun source tests (`bun test`), one TypeScript build (`bun run build`), and packed-tarball verification (`bun run verify:package`).

`bun run verify:package` packs the built `dist/` once without re-building, runs `standards publint` on that tarball, installs the tarball into an isolated temporary consumer directory, and runs the Node regression suite (`scripts/test-node.ts`) against the installed package exports. The Node suite covers packed 80-bit entropy boundaries, lazy pool allocation, invalid clock rejection, malformed timestamp inputs, entropy failures and retries, deterministic carries, full overflow, clock rollback, and random-pool refill boundaries.

Additional scripts:

```bash
bun run bench            # Reproducible throughput and memory benchmark against dist/index.js
bun run verify:runtimes  # Smoke-test dist/index.js in Deno and headless Chromium when installed
```

## Runtime support

ESM-only. Requires global Web Crypto (`crypto.getRandomValues`), `Date.now`, and `Uint8Array`:

- Node.js 20+ (with Web Crypto enabled)
- Bun
- Deno
- Modern browsers

## License

MIT
