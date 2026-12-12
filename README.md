# fast-ulid

Generate sortable 26-character [ULIDs](https://github.com/ulid/spec) with Web Crypto and zero dependencies.

```sh
npm install fast-ulid
```

```ts
import { createUlid, timestamp, ulid } from 'fast-ulid'

const ms = timestamp(ulid())

const generate = createUlid()
const ids = generate.batch(256) // one clock read, fresh randomness per ID

const ordered = createUlid({ monotonic: true })
const first = ordered()
const next = ordered.batch(10) // continues the same sequence
```

Reuse a factory for an independent sequence or call `ulid({ monotonic: true })` for shared ordering.

ES modules for Node.js 20+, Bun, Deno and modern browsers.

[API and error handling](https://github.com/ShaulLavo/fast-ulid/blob/main/docs/api.md) ·
[Benchmarks and checks](https://github.com/ShaulLavo/fast-ulid/blob/main/docs/performance.md) · MIT
