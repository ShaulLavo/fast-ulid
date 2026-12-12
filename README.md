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

Median ns per ID in default mode. Node, Bun and Deno ran on Linux x64 and browsers on macOS ARM64.

| Runtime     | Single call | Batch of 256 |
| ----------- | ----------: | -----------: |
| Node 26     |        53.1 |         30.2 |
| Bun 1.4     |        39.8 |         26.3 |
| Deno 2      |        50.1 |         30.3 |
| Chrome 158  |        57.6 |         38.2 |
| Firefox 162 |         104 |           70 |
| Safari 27.2 |          76 |           57 |

[API](https://github.com/ShaulLavo/fast-ulid/blob/main/docs/api.md) ·
[Benchmarks and tradeoffs](https://github.com/ShaulLavo/fast-ulid/blob/main/docs/performance.md)
