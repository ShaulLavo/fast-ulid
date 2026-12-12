# fast-ulid

Generate sortable ULIDs with Web Crypto and zero dependencies on Node.js 20+, Bun, Deno and modern browsers.

```sh
npm install fast-ulid
```

```ts
import { createUlid, timestamp, ulid } from 'fast-ulid'

const ms = timestamp(ulid())
const generate = createUlid()
const ids = generate.batch(256) // one timestamp, fresh randomness per ID
```

Use `createUlid({ monotonic: true })` for ordered IDs across single calls and batches.

## Speed

Median nanoseconds per ID in default mode on Linux x64. Lower is faster.

| Runtime | Single call | Batch of 256 |
| ------- | ----------: | -----------: |
| Node 26 |        53.1 |         30.2 |
| Bun 1.4 |        39.8 |         26.3 |
| Deno 2  |        50.1 |         30.3 |

[API](https://github.com/ShaulLavo/fast-ulid/blob/main/docs/api.md) ·
[Benchmarks and tradeoffs](https://github.com/ShaulLavo/fast-ulid/blob/main/docs/performance.md)
