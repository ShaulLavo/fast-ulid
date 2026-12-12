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
| Node 26.14.0 | Default   |          55.5 |         51.0 |  30.2 |                   84% |
| Node 26.14.0 | Monotonic |          50.4 |         46.4 |  26.5 |                   90% |
| Bun 1.4.4    | Default   |          43.9 |         43.3 |  26.3 |                   67% |
| Bun 1.4.4    | Monotonic |          39.1 |         39.3 |  21.2 |                   84% |
| Deno 2.9.8   | Default   |          55.7 |         47.7 |  30.3 |                   84% |
| Deno 2.9.8   | Monotonic |          49.4 |         45.1 |  24.0 |                  106% |

## Single calls

Each cell shows previous → current nanoseconds per ID. With a real clock,
both modes improved on all three runtimes when reading the last character.
On Bun, retaining 1,024 default IDs took 1.1 ns longer per ID. The loop
building a 256-element monotonic array took 0.2 ns longer per ID.

### Real clock

| Workload                       |        Node |         Bun |        Deno |
| ------------------------------ | ----------: | ----------: | ----------: |
| Read last character, default   | 54.9 → 53.1 | 40.7 → 39.8 | 53.1 → 50.1 |
| Read last character, monotonic | 47.8 → 44.9 | 36.1 → 35.2 | 46.0 → 43.6 |
| Retain 1,024, default          | 56.6 → 56.4 | 42.0 → 43.1 | 55.7 → 53.3 |
| Retain 1,024, monotonic        | 50.6 → 47.6 | 37.5 → 36.8 | 48.6 → 46.6 |
| JSON, default                  | 75.3 → 73.6 | 66.1 → 66.0 | 75.9 → 70.5 |
| JSON, monotonic                | 67.1 → 65.3 | 54.6 → 54.2 | 66.5 → 62.5 |
| Decode rotating inputs         | 13.6 → 13.4 |  10.0 → 8.7 | 13.1 → 11.7 |

### Fixed timestamp

A constant clock isolates repeated timestamps and monotonic increments.
Bun took 1.6 ns longer per default call and 0.5 ns longer per monotonic
call in this test. Retaining default IDs on Bun showed the largest slowdown.

| Workload                       |        Node |         Bun |        Deno |
| ------------------------------ | ----------: | ----------: | ----------: |
| Read last character, default   | 29.6 → 27.4 | 25.9 → 27.5 | 28.3 → 27.1 |
| Read last character, monotonic | 25.4 → 22.6 | 20.2 → 20.7 | 21.2 → 20.7 |
| Retain 1,024, default          | 36.4 → 31.7 | 25.5 → 28.7 | 33.4 → 31.3 |
| Retain 1,024, monotonic        | 31.7 → 31.5 | 21.8 → 21.5 | 29.6 → 27.7 |
| JSON, default                  | 55.2 → 48.3 | 48.6 → 51.0 | 49.6 → 46.8 |
| JSON, monotonic                | 50.0 → 50.2 | 46.2 → 47.8 | 46.5 → 43.6 |

### Clock advancing one millisecond per call

This forces every call to encode the timestamp and consume a fresh seed.

| Workload                       |        Node |         Bun |        Deno |
| ------------------------------ | ----------: | ----------: | ----------: |
| Read last character, default   | 47.7 → 39.8 | 33.6 → 32.6 | 46.6 → 39.3 |
| Read last character, monotonic | 58.1 → 50.0 | 45.1 → 35.8 | 55.7 → 45.6 |
| Retain 1,024, default          | 49.0 → 41.8 | 36.0 → 34.3 | 49.6 → 41.7 |
| Retain 1,024, monotonic        | 59.5 → 52.9 | 47.1 → 37.5 | 56.6 → 48.2 |
| JSON, default                  | 67.4 → 59.3 | 54.9 → 53.9 | 64.1 → 58.7 |
| JSON, monotonic                | 80.7 → 72.3 | 66.3 → 57.9 | 72.9 → 70.0 |

## Desktop browsers

The browser test used a real clock on an Apple M1 running macOS 27.2.1
on AC power. Each cell shows nanoseconds per ID. Single calls and loops
show previous → current. The percentage compares a batch with the previous
loop building the same array of 256 IDs.

| Browser     | Mode      | Single call |  Array loop | Batch | Throughput gain |
| ----------- | --------- | ----------: | ----------: | ----: | --------------: |
| Chrome 158  | Default   | 61.5 → 57.6 | 68.4 → 59.1 |  38.2 |             79% |
| Chrome 158  | Monotonic | 62.8 → 61.1 | 66.1 → 62.7 |  35.9 |             84% |
| Firefox 162 | Default   |   100 → 104 |   113 → 108 |    70 |             61% |
| Firefox 162 | Monotonic |     86 → 90 |     92 → 94 |    58 |             59% |
| Safari 27.2 | Default   |     73 → 76 |     76 → 78 |    57 |             33% |
| Safari 27.2 | Monotonic |     67 → 69 |     70 → 68 |    52 |             35% |

Chrome and Firefox ran headless. Safari ran in a background window.
Each browser loaded the two ESM builds from localhost on separate page
loads. The test used the real-clock and array workloads from
`scripts/bench.ts` with 100,000 warmup calls and seven rounds of one million
IDs per build, rounding array runs up to a whole number of batches. Longer
rounds reduced the effect of coarse browser timers. Results are the median
of three runs per build. The page checked timestamp decoding and batch
ordering outside the timed loops.

Compare builds within each browser. Timer precision, foreground activity
and engine warmup can shift these results by a few nanoseconds. In the
longer runs Firefox and Safari took 2–4 ns more per individual call, while
all three browsers generated arrays faster with `batch()`.

## Linux benchmark method

The baseline is commit `7632db4`. To compare another build, pass its
absolute JavaScript path after `scripts/bench.ts`. Each result is the
median of three runs on one logical CPU of a Core i7-14700K running Linux
x64. The second pair ran in reverse order. Each run reports the median
of seven rounds after 40,000 warmup operations. Generation uses 200,000
IDs per round, rounded up to whole arrays for the batch comparison.
Decoding uses one million calls on rotating inputs.

Median wall and CPU seconds for the full script include two extra batch
workloads on the new build. Node measured 1.755/1.751 → 1.728/1.723,
Bun 1.355/1.352 → 1.374/1.371 and Deno 1.665/1.659 → 1.607/1.596.

Each factory uses a 26-byte output buffer with two views. Node reported
26,000 bytes of array buffers for 1,000 unused factories. The random pool
is allocated on first use. `process.memoryUsage().arrayBuffers` can include GC effects. The benchmark
checks that the runtime tracks typed arrays before reporting deltas.

## Distribution

The ESM file went from 11,548 to 3,318 bytes, or 3,392 to 1,557 bytes
gzipped. The npm tarball went from 8,012 to 4,177 bytes. The build minifies
the ESM file. Detailed documentation moved from the packaged README to
this directory. Bundlers that already minify code will see a smaller saving.
