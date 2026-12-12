import { describe, it, expect } from 'bun:test'
import { ulid, createUlid, timestamp } from '../src'
import { expectRollbackMonotonic, expectStrictlyIncreasing, withMockNow } from './helpers'

const GET_RANDOM_VALUES_MAX_BYTES = 65_536

describe('ulid (non-monotonic, default)', () => {
  it('returns a 26-character string', () => {
    const id = ulid()
    expect(typeof id).toBe('string')
    expect(id.length).toBe(26)
  })

  it('only contains Crockford Base32 characters', () => {
    const valid = /^[0-9A-HJKMNP-TV-Z]+$/
    for (let i = 0; i < 100; i++) {
      expect(ulid()).toMatch(valid)
    }
  })

  it('generates unique IDs (1000 IDs)', () => {
    const ids = new Set<string>()
    for (let i = 0; i < 1000; i++) {
      ids.add(ulid())
    }
    expect(ids.size).toBe(1000)
  })

  it('is time-sortable: later IDs sort after earlier ones', async () => {
    const id1 = ulid()
    await new Promise((r) => setTimeout(r, 2))
    const id2 = ulid()
    expect(id2 > id1).toBe(true)
  })

  it('stays unique under high volume (8200 IDs)', () => {
    const count = 8200
    const ids = new Set<string>()
    for (let i = 0; i < count; i++) {
      ids.add(ulid())
    }
    expect(ids.size).toBe(count)
  })

  it('timestamp() extracts correct ms from a ULID', () => {
    const before = Date.now()
    const id = ulid()
    const after = Date.now()

    const ts = timestamp(id)
    expect(ts).toBeGreaterThanOrEqual(before)
    expect(ts).toBeLessThanOrEqual(after)
  })

  it('timestamp() roundtrips a known value', () => {
    const gen = createUlid()
    const originalNow = Date.now
    Date.now = () => 1_700_000_000_000

    try {
      const id = gen()
      expect(timestamp(id)).toBe(1_700_000_000_000)
    } finally {
      Date.now = originalNow
    }
  })

  it('first 10 chars encode timestamp, last 16 are random', () => {
    const ids: string[] = []
    for (let i = 0; i < 100; i++) {
      ids.push(ulid())
    }

    const byPrefix = new Map<string, string[]>()
    for (const id of ids) {
      const prefix = id.slice(0, 10)
      const group = byPrefix.get(prefix) ?? []
      group.push(id)
      byPrefix.set(prefix, group)
    }

    const hasCollision = [...byPrefix.values()].some((g) => g.length > 1)
    expect(hasCollision).toBe(true)

    for (const group of byPrefix.values()) {
      if (group.length > 1) {
        const suffixes = group.map((id) => id.slice(10))
        const uniqueSuffixes = new Set(suffixes)
        expect(uniqueSuffixes.size).toBe(suffixes.length)
      }
    }
  })

  it('keeps random refills within the Web Crypto byte limit', () => {
    const maxBytes = withBrowserCryptoLimit(() => {
      createUlid()()
      createUlid({ monotonic: true })()
    })

    expect(maxBytes).toBeGreaterThan(0)
    expect(maxBytes).toBeLessThanOrEqual(GET_RANDOM_VALUES_MAX_BYTES)
  })
})

describe('ulid({ monotonic: true })', () => {
  it('returns a 26-character Crockford Base32 string', () => {
    const valid = /^[0-9A-HJKMNP-TV-Z]{26}$/
    for (let i = 0; i < 100; i++) {
      expect(ulid({ monotonic: true })).toMatch(valid)
    }
  })

  it('is monotonic within the same millisecond', () => {
    const generator = createUlid({ monotonic: true })
    const originalNow = Date.now
    Date.now = () => 1_700_000_000_000

    try {
      let previous = generator()
      for (let i = 1; i < 300; i++) {
        const current = generator()
        expect(current > previous).toBe(true)
        previous = current
      }
    } finally {
      Date.now = originalNow
    }
  })

  it('stays monotonic when system clock moves backwards', () => {
    const generator = createUlid({ monotonic: true })
    expectRollbackMonotonic(generator, 5_000, 1)
  })

  it('generates unique IDs (10,000)', () => {
    const ids = new Set<string>()
    for (let i = 0; i < 10_000; i++) {
      ids.add(ulid({ monotonic: true }))
    }
    expect(ids.size).toBe(10_000)
  })
})

function withBrowserCryptoLimit(run: () => void): number {
  const originalCrypto = globalThis.crypto
  let maxBytes = 0
  const fakeCrypto = {
    getRandomValues<T extends ArrayBufferView>(array: T): T {
      maxBytes = Math.max(maxBytes, array.byteLength)
      if (array.byteLength > GET_RANDOM_VALUES_MAX_BYTES)
        throw new Error('getRandomValues byte limit exceeded')
      return originalCrypto.getRandomValues(array)
    },
  } as Crypto

  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: fakeCrypto,
  })

  try {
    run()
    return maxBytes
  } finally {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: originalCrypto,
    })
  }
}

describe('createUlid (non-monotonic, default)', () => {
  it('creates an isolated generator', () => {
    const gen = createUlid()
    const ids = new Set<string>()
    for (let i = 0; i < 1000; i++) {
      ids.add(gen())
    }
    expect(ids.size).toBe(1000)
  })

  it('stays unique across random pool refills (8200+ IDs)', () => {
    const gen = createUlid()
    const count = 8200
    const ids = new Set<string>()
    for (let i = 0; i < count; i++) {
      ids.add(gen())
    }
    expect(ids.size).toBe(count)
  })
})

describe('createUlid({ monotonic: true })', () => {
  it('creates an isolated monotonic generator', () => {
    const gen = createUlid({ monotonic: true })
    withMockNow(
      () => 1_700_000_000_000,
      () => expectStrictlyIncreasing(gen, 100),
    )
  })
})

function encodeBitPattern(value: bigint): { seed: Uint8Array; expected: string } {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  const seed = new Uint8Array(10)
  for (let i = 9, rem = value; i >= 0; i--, rem >>= 8n) seed[i] = Number(rem & 0xffn)
  let expected = ''
  for (let i = 0, rem = value; i < 16; i++, rem >>= 5n) {
    expected = alphabet[Number(rem & 31n)]! + expected
  }
  return { seed, expected }
}

function withSeededCrypto(seed: Uint8Array, run: () => void): void {
  const origCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      getRandomValues(buf: Uint8Array): Uint8Array {
        for (let off = 0; off < buf.length; off += 10) buf.set(seed, off)
        return buf
      },
    },
  })
  try {
    run()
  } finally {
    if (origCrypto) Object.defineProperty(globalThis, 'crypto', origCrypto)
    else Reflect.deleteProperty(globalThis, 'crypto')
  }
}

describe('clock validation and lazy pools', () => {
  it('rejects invalid clock readings in both modes and recovers on valid time', () => {
    const badClocks = [-1, Number.NaN, Infinity, -Infinity, 0.5, 2 ** 48]
    for (const monotonic of [false, true]) {
      const gen = createUlid({ monotonic })
      for (const bad of badClocks) {
        withMockNow(
          () => bad,
          () => expect(gen).toThrow(RangeError),
        )
      }
      const recovered = withMockNow(() => 1_700_000_000_000, gen)
      expect(timestamp(recovered)).toBe(1_700_000_000_000)
    }
  })

  it('does not invoke crypto.getRandomValues until a generator is called', () => {
    const maxBytes = withBrowserCryptoLimit(() => {
      createUlid()
      createUlid({ monotonic: true })
    })
    expect(maxBytes).toBe(0)
  })

  it('packs 10 random bytes into 80 bits across every bit boundary in both modes', () => {
    const patterns: bigint[] = [0n, (1n << 80n) - 1n, 0xaa_aa_aa_aa_aa_aa_aa_aa_aa_aan]
    for (let bit = 0; bit < 80; bit++) patterns.push(1n << BigInt(bit))

    for (const value of patterns) {
      const { seed, expected } = encodeBitPattern(value)
      withSeededCrypto(seed, () => {
        expect(createUlid()().slice(10)).toBe(expected)
        expect(createUlid({ monotonic: true })().slice(10)).toBe(expected)
      })
    }
  })
})

describe('generator batches', () => {
  it('rejects invalid counts and skips the clock and entropy for empty batches', () => {
    const gen = createUlid()
    const unexpected = (): never => {
      throw new Error('Unexpected clock read')
    }
    for (const count of [-1, 0.5, Number.NaN, Infinity, 2 ** 32]) {
      expect(() => withMockNow(unexpected, () => gen.batch(count))).toThrow(RangeError)
    }
    const empty = (): string[] => withMockNow(unexpected, () => gen.batch(0))
    expect(withBrowserCryptoLimit(() => expect(empty()).toEqual([]))).toBe(0)
  })

  it('uses one clock reading across pool refills and samples again for the next call', () => {
    let time = 0
    const gen = createUlid()
    withMockNow(
      () => time++,
      () => {
        const ids = gen.batch(4096)
        expect(new Set(ids).size).toBe(4096)
        expect(ids.every((id) => timestamp(id) === 0)).toBe(true)
        expect(timestamp(gen())).toBe(1)
      },
    )
  })

  it('continues the monotonic sequence across single and batch calls during rollback', () => {
    let time = 100
    const gen = createUlid({ monotonic: true })
    withMockNow(
      () => time--,
      () => {
        const first = gen()
        const ids = gen.batch(128)
        expect(ids.length).toBe(128)
        expect(first < ids[0]!).toBe(true)
        expect(ids.every((id, i) => i === 0 || id > ids[i - 1]!)).toBe(true)
        expect(gen() > ids.at(-1)!).toBe(true)
      },
    )
  })
})
