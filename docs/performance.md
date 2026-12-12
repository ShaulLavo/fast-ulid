# Measuring fast-ulid

```sh
bun install --frozen-lockfile
bun run check
bun run verify:runtimes
bun run bench
bun scripts/bench.ts
deno run --allow-read --allow-sys scripts/bench.ts
```

The checks require Bun 1.4.4 and Node 24+ to run TypeScript directly.
They include the source tests, one build and a Node suite that installs the
packed tarball in a fresh consumer. The runtime smoke test uses Deno and
headless Chromium when installed.

## Generating an array of 256 IDs

The benchmark compares a loop calling the previous generator with
`generate.batch(256)`. Both paths allocate an array and read the last
character of every ID. The batch reads the real clock once per array.
Times are nanoseconds per ID. Throughput gain is the old time divided by
the new time, minus one.

| Runtime      | Mode      | Previous loop | Current loop | Batch | Gain vs previous loop |
| ------------ | --------- | ------------: | -----------: | ----: | --------------------: |
| Node 26.14.0 | Default   |          55.6 |         53.8 |  31.0 |                   79% |
| Node 26.14.0 | Monotonic |          49.9 |         48.7 |  26.4 |                   89% |
| Bun 1.4.4    | Default   |          43.6 |         45.3 |  27.2 |                   60% |
| Bun 1.4.4    | Monotonic |          38.5 |         41.2 |  22.8 |                   69% |
| Deno 2.9.8   | Default   |          54.7 |         50.1 |  31.1 |                   76% |
| Deno 2.9.8   | Monotonic |          48.8 |         45.5 |  23.4 |                  109% |

## Single calls

The table shows previous → current ns per ID with a real clock.
Improvements depend on the workload. Bun took 1.4 ns longer per default
call and 2.7 ns longer to generate and serialize a monotonic ID.

| Workload                  |        Node |         Bun |        Deno |
| ------------------------- | ----------: | ----------: | ----------: |
| Default                   | 54.7 → 52.5 | 40.2 → 41.6 | 53.1 → 50.6 |
| Monotonic                 | 47.5 → 47.5 | 37.3 → 37.5 | 46.1 → 43.9 |
| Retain 1,024, default     | 56.9 → 55.3 | 42.1 → 42.7 | 56.2 → 52.5 |
| Retain 1,024, monotonic   | 50.1 → 50.2 | 38.6 → 38.5 | 48.9 → 46.7 |
| JSON, default             | 77.1 → 75.4 | 65.9 → 66.7 | 75.2 → 72.2 |
| JSON, monotonic           | 66.9 → 67.3 | 54.4 → 57.1 | 68.5 → 65.0 |
| Decode alternating inputs | 13.7 → 13.4 |  10.1 → 8.8 | 13.1 → 11.7 |

## Method

The baseline is commit `7632db4`. To compare another build, pass its
absolute JavaScript path after `scripts/bench.ts`. Each result is the
median of three runs on one logical CPU of a Core i7-14700K running Linux
x64. The second pair ran in reverse order. Each run reports the median
of seven rounds after 40,000 warmup operations. Generation uses 200,000
IDs per round, rounded up to whole arrays for the batch comparison.
Decoding uses one million calls on rotating inputs.

Median wall and CPU seconds for the full script include two extra batch
workloads on the new build. Node measured 1.753/1.750 → 1.793/1.789,
Bun 1.356/1.352 → 1.377/1.374 and Deno 1.650/1.644 → 1.637/1.631.

Unused factories allocated no array buffers on Node. An active generator
uses a 26-byte output buffer with two views and a lazy random pool.
`process.memoryUsage().arrayBuffers` can include GC effects. The benchmark
checks that the runtime tracks typed arrays before reporting deltas.

## Distribution

The ESM file went from 11,548 to 3,186 bytes, or 3,392 to 1,480 bytes
gzipped. The npm tarball went from 8,012 to 3,982 bytes. The build minifies
the ESM file. Detailed documentation moved from the packaged README to
this directory. Bundlers that already minify code will see a smaller saving.
