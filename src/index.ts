// fast-ulid — Fast ULID generator
// - Monotonic mode: lexicographically increasing even within the same millisecond
// - Non-monotonic mode (default): fresh random bytes every call, maximum throughput
// - `createUlid()` provides isolated state for Worker threads
// - Zero dependencies, works in Node, Bun, Deno, and browsers

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const RANDOM_DIGITS = 16
const RANDOM_BYTES = 10
const MAX_DIGIT = 31
const MAX_TIME = 281_474_976_710_655 // 2^48 - 1

// Packed 10-byte seeds (80 random bits each), well under Web Crypto's 65,536-byte limit.
// Monotonic generators only consume a seed when the millisecond advances, so a 4 KiB pool suffices.
const MONO_POOL_BYTES = 4090 // 409 seeds
const NON_MONO_POOL_BYTES = 16_380 // 1,638 seeds

const ENC = new Uint8Array(32)
for (let i = 0; i < 32; i++) ENC[i] = ENCODING.charCodeAt(i)

// On Bun (JavaScriptCore), a single shared TextDecoder uses a native SIMD ASCII path that beats
// 26-argument String.fromCharCode; on V8 (Node, Deno, Chromium), unrolled String.fromCharCode wins.
const BUN_DECODER =
  typeof (globalThis as { Bun?: unknown }).Bun === 'object' && typeof TextDecoder === 'function'
    ? new TextDecoder()
    : null

// ── Shared internal helpers ─────────────────────────────────────────

function readTimestamp(): number {
  const t = Date.now()
  if (t < 0 || t > MAX_TIME || !Number.isInteger(t)) {
    throw new RangeError('ULID timestamp must be an integer between 0 and 2^48 - 1')
  }
  return t
}

function writeTimestamp(out: Uint8Array, t: number): void {
  out[0] = ENC[Math.floor(t / 35184372088832) & MAX_DIGIT]! // 2^45
  out[1] = ENC[Math.floor(t / 1099511627776) & MAX_DIGIT]! // 2^40
  out[2] = ENC[Math.floor(t / 34359738368) & MAX_DIGIT]! // 2^35
  out[3] = ENC[Math.floor(t / 1073741824) & MAX_DIGIT]! // 2^30
  out[4] = ENC[Math.floor(t / 33554432) & MAX_DIGIT]! // 2^25
  out[5] = ENC[Math.floor(t / 1048576) & MAX_DIGIT]! // 2^20
  out[6] = ENC[Math.floor(t / 32768) & MAX_DIGIT]! // 2^15
  out[7] = ENC[Math.floor(t / 1024) & MAX_DIGIT]! // 2^10
  out[8] = ENC[Math.floor(t / 32) & MAX_DIGIT]! // 2^5
  out[9] = ENC[t & MAX_DIGIT]! // 2^0
}

function fromTimestampAndRandomChars(
  out: Uint8Array,
  c10: number,
  c11: number,
  c12: number,
  c13: number,
  c14: number,
  c15: number,
  c16: number,
  c17: number,
  c18: number,
  c19: number,
  c20: number,
  c21: number,
  c22: number,
  c23: number,
  c24: number,
  c25: number,
): string {
  return String.fromCharCode(
    out[0]!,
    out[1]!,
    out[2]!,
    out[3]!,
    out[4]!,
    out[5]!,
    out[6]!,
    out[7]!,
    out[8]!,
    out[9]!,
    c10,
    c11,
    c12,
    c13,
    c14,
    c15,
    c16,
    c17,
    c18,
    c19,
    c20,
    c21,
    c22,
    c23,
    c24,
    c25,
  )
}

function decodeOut(out: Uint8Array): string {
  if (BUN_DECODER !== null) return BUN_DECODER.decode(out)
  return fromTimestampAndRandomChars(
    out,
    out[10]!,
    out[11]!,
    out[12]!,
    out[13]!,
    out[14]!,
    out[15]!,
    out[16]!,
    out[17]!,
    out[18]!,
    out[19]!,
    out[20]!,
    out[21]!,
    out[22]!,
    out[23]!,
    out[24]!,
    out[25]!,
  )
}

/** Unpack 10 random bytes (80 bits) into 16 5-bit Crockford digits (0..31). */
function unpackDigits(dst: Uint8Array, pool: Uint8Array, off: number): void {
  for (let half = 0; half < 2; half++) {
    const src = off + half * 5
    const dstOff = half * 8
    const b0 = pool[src]!
    const b1 = pool[src + 1]!
    const b2 = pool[src + 2]!
    const b3 = pool[src + 3]!
    const b4 = pool[src + 4]!
    dst[dstOff] = b0 >>> 3
    dst[dstOff + 1] = ((b0 & 7) << 2) | (b1 >>> 6)
    dst[dstOff + 2] = (b1 >>> 1) & MAX_DIGIT
    dst[dstOff + 3] = ((b1 & 1) << 4) | (b2 >>> 4)
    dst[dstOff + 4] = ((b2 & 15) << 1) | (b3 >>> 7)
    dst[dstOff + 5] = (b3 >>> 2) & MAX_DIGIT
    dst[dstOff + 6] = ((b3 & 3) << 3) | (b4 >>> 5)
    dst[dstOff + 7] = b4 & MAX_DIGIT
  }
}

// ── Monotonic generator ─────────────────────────────────────────────

interface MonoState {
  lastTimestamp: number
  lastRandom: Uint8Array
  pool: Uint8Array<ArrayBuffer> | null
  poolPos: number
  out: Uint8Array
}

function monoSetRandom(s: MonoState): void {
  if (s.poolPos >= MONO_POOL_BYTES) {
    s.pool ??= new Uint8Array(MONO_POOL_BYTES)
    crypto.getRandomValues(s.pool)
    s.poolPos = 0
  }
  const off = s.poolPos
  s.poolPos += RANDOM_BYTES
  unpackDigits(s.lastRandom, s.pool!, off)
  for (let i = 0; i < RANDOM_DIGITS; i++) {
    s.out[10 + i] = ENC[s.lastRandom[i]!]!
  }
}

function monoIncrement(s: MonoState): boolean {
  for (let i = RANDOM_DIGITS - 1; i >= 0; i--) {
    const v = s.lastRandom[i]!
    if (v === MAX_DIGIT) continue
    const next = v + 1
    s.lastRandom[i] = next
    s.out[10 + i] = ENC[next]!
    // Clear carried digits only after finding room to increment.
    // An exhausted suffix must remain exhausted on every retry.
    for (let j = i + 1; j < RANDOM_DIGITS; j++) {
      s.lastRandom[j] = 0
      s.out[10 + j] = ENC[0]!
    }
    return true
  }
  return false
}

function createMonotonic(): () => string {
  const s: MonoState = {
    lastTimestamp: -1,
    lastRandom: new Uint8Array(RANDOM_DIGITS),
    pool: null,
    poolPos: MONO_POOL_BYTES,
    out: new Uint8Array(26),
  }

  return function monotonic(): string {
    const now = readTimestamp()
    const ts = now > s.lastTimestamp ? now : s.lastTimestamp

    if (ts > s.lastTimestamp) {
      // A failed refill must not commit the new timestamp.
      monoSetRandom(s)
      writeTimestamp(s.out, ts)
      s.lastTimestamp = ts
      return decodeOut(s.out)
    }

    if (monoIncrement(s)) {
      return decodeOut(s.out)
    }

    throw new RangeError('ULID random component overflow')
  }
}

// ── Non-monotonic generator ─────────────────────────────────────────

function encodeNonMono(out: Uint8Array, pool: Uint8Array, off: number): string {
  const b0 = pool[off]!
  const b1 = pool[off + 1]!
  const b2 = pool[off + 2]!
  const b3 = pool[off + 3]!
  const b4 = pool[off + 4]!
  const b5 = pool[off + 5]!
  const b6 = pool[off + 6]!
  const b7 = pool[off + 7]!
  const b8 = pool[off + 8]!
  const b9 = pool[off + 9]!

  if (BUN_DECODER !== null) {
    out[10] = ENC[b0 >>> 3]!
    out[11] = ENC[((b0 & 7) << 2) | (b1 >>> 6)]!
    out[12] = ENC[(b1 >>> 1) & MAX_DIGIT]!
    out[13] = ENC[((b1 & 1) << 4) | (b2 >>> 4)]!
    out[14] = ENC[((b2 & 15) << 1) | (b3 >>> 7)]!
    out[15] = ENC[(b3 >>> 2) & MAX_DIGIT]!
    out[16] = ENC[((b3 & 3) << 3) | (b4 >>> 5)]!
    out[17] = ENC[b4 & MAX_DIGIT]!
    out[18] = ENC[b5 >>> 3]!
    out[19] = ENC[((b5 & 7) << 2) | (b6 >>> 6)]!
    out[20] = ENC[(b6 >>> 1) & MAX_DIGIT]!
    out[21] = ENC[((b6 & 1) << 4) | (b7 >>> 4)]!
    out[22] = ENC[((b7 & 15) << 1) | (b8 >>> 7)]!
    out[23] = ENC[(b8 >>> 2) & MAX_DIGIT]!
    out[24] = ENC[((b8 & 3) << 3) | (b9 >>> 5)]!
    out[25] = ENC[b9 & MAX_DIGIT]!
    return BUN_DECODER.decode(out)
  }

  return fromTimestampAndRandomChars(
    out,
    ENC[b0 >>> 3]!,
    ENC[((b0 & 7) << 2) | (b1 >>> 6)]!,
    ENC[(b1 >>> 1) & MAX_DIGIT]!,
    ENC[((b1 & 1) << 4) | (b2 >>> 4)]!,
    ENC[((b2 & 15) << 1) | (b3 >>> 7)]!,
    ENC[(b3 >>> 2) & MAX_DIGIT]!,
    ENC[((b3 & 3) << 3) | (b4 >>> 5)]!,
    ENC[b4 & MAX_DIGIT]!,
    ENC[b5 >>> 3]!,
    ENC[((b5 & 7) << 2) | (b6 >>> 6)]!,
    ENC[(b6 >>> 1) & MAX_DIGIT]!,
    ENC[((b6 & 1) << 4) | (b7 >>> 4)]!,
    ENC[((b7 & 15) << 1) | (b8 >>> 7)]!,
    ENC[(b8 >>> 2) & MAX_DIGIT]!,
    ENC[((b8 & 3) << 3) | (b9 >>> 5)]!,
    ENC[b9 & MAX_DIGIT]!,
  )
}

function createNonMonotonic(): () => string {
  let pool: Uint8Array<ArrayBuffer> | null = null
  let poolPos = NON_MONO_POOL_BYTES
  let lastT = -1
  const out = new Uint8Array(26)

  return function nonMonotonic(): string {
    const t = readTimestamp()
    if (poolPos >= NON_MONO_POOL_BYTES) {
      pool ??= new Uint8Array(NON_MONO_POOL_BYTES)
      crypto.getRandomValues(pool)
      poolPos = 0
    }

    if (t !== lastT) {
      lastT = t
      writeTimestamp(out, t)
    }

    const off = poolPos
    poolPos += RANDOM_BYTES
    return encodeNonMono(out, pool!, off)
  }
}

// ── Public API ──────────────────────────────────────────────────────

export interface UlidOptions {
  monotonic?: boolean
}

/** Create an isolated ULID generator. Non-monotonic by default. */
export function createUlid(opts?: UlidOptions): () => string {
  return opts?.monotonic ? createMonotonic() : createNonMonotonic()
}

let _shared: (() => string) | undefined
let _sharedMono: (() => string) | undefined

/** Generate a ULID. Non-monotonic by default. Pass `{ monotonic: true }` for same-ms ordering. */
export function ulid(opts?: UlidOptions): string {
  if (opts?.monotonic) {
    _sharedMono ??= createMonotonic()
    return _sharedMono()
  }
  _shared ??= createNonMonotonic()
  return _shared()
}

// ── Timestamp decoder ───────────────────────────────────────────────

const DEC = new Uint8Array(128).fill(0xff)
for (let i = 0; i < 32; i++) {
  DEC[ENCODING.charCodeAt(i)] = i
  // Also map lowercase letters (charCode | 0x20 gives lowercase)
  const lower = ENCODING.charCodeAt(i) | 0x20
  if (lower !== ENCODING.charCodeAt(i)) DEC[lower] = i
}

/**
 * Extract the UNIX-ms timestamp from a 26-character ULID string.
 * Accepts uppercase or lowercase. Validates the length and 48-bit timestamp
 * prefix, but does not validate the random suffix.
 */
export function timestamp(id: string): number {
  if (typeof id !== 'string' || id.length !== 26) throw new Error('Invalid ULID')

  const d0 = DEC[id.charCodeAt(0)] ?? 0xff
  const d1 = DEC[id.charCodeAt(1)] ?? 0xff
  const d2 = DEC[id.charCodeAt(2)] ?? 0xff
  const d3 = DEC[id.charCodeAt(3)] ?? 0xff
  const d4 = DEC[id.charCodeAt(4)] ?? 0xff
  const d5 = DEC[id.charCodeAt(5)] ?? 0xff
  const d6 = DEC[id.charCodeAt(6)] ?? 0xff
  const d7 = DEC[id.charCodeAt(7)] ?? 0xff
  const d8 = DEC[id.charCodeAt(8)] ?? 0xff
  const d9 = DEC[id.charCodeAt(9)] ?? 0xff

  if (d0 > 7 || (d0 | d1 | d2 | d3 | d4 | d5 | d6 | d7 | d8 | d9) === 0xff)
    throw new Error('Invalid ULID')

  return (
    d0 * 35184372088832 + // 2^45
    d1 * 1099511627776 + // 2^40
    d2 * 34359738368 + // 2^35
    d3 * 1073741824 + // 2^30
    d4 * 33554432 + // 2^25
    d5 * 1048576 + // 2^20
    d6 * 32768 + // 2^15
    d7 * 1024 + // 2^10
    d8 * 32 + // 2^5
    d9 // 2^0
  )
}
