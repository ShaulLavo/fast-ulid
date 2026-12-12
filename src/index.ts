const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const DIGIT_MASK = 31
const PAIR_MASK = 1023
const LOWERCASE_BIT = 0x20
const INVALID = 0xff
const FIRST_DIGIT_MAX = 7
const TIME_LIMIT = 2 ** 48
const TIME_CHARS = 10
const ID_LENGTH = 26
const MAX_BATCH_SIZE = 2 ** 32 - 1 // Maximum JavaScript array length
const SEED_BYTES = 10
const MONO_POOL_BYTES = 4090
const RANDOM_POOL_BYTES = 16_380
const UNSEEDED = -1
const LOW_TWO_BITS = 3
const LOW_FOUR_BITS = 15
const LOW_SIX_BITS = 63

const DEC = new Uint8Array(128).fill(INVALID)
const ENC = new Uint8Array(ALPHABET.length)
for (let i = 0; i < ALPHABET.length; i++) {
  const code = ALPHABET.charCodeAt(i)
  ENC[i] = code
  DEC[code] = i
  DEC[code | LOWERCASE_BIT] = i
}

// Initialize through the byte view so word writes preserve digit order on either endian.
const PAIRS = new Uint16Array(PAIR_MASK + 1)
const pairBytes = new Uint8Array(PAIRS.buffer)
for (let i = 0; i < PAIRS.length; i++) {
  pairBytes[i * 2] = ENC[i >>> 5]!
  pairBytes[i * 2 + 1] = ENC[i & DIGIT_MASK]!
}

interface BunLatin1Buffer extends Uint8Array {
  latin1Slice(start: number, end: number): string
}

interface BunBufferCtor {
  new (...args: never[]): BunLatin1Buffer
  from(buf: ArrayBuffer): BunLatin1Buffer
  prototype?: { latin1Slice?: unknown }
}

// On Bun (JavaScriptCore), Buffer.prototype.latin1Slice decodes a 26-byte ASCII buffer directly
// to a flat JSC string without TextDecoder or 26-arg String.fromCharCode overhead; on V8 (Node,
// Deno, Chromium), unrolled String.fromCharCode wins.
function detectBunBuffer(): BunBufferCtor | null {
  const bun: unknown = Reflect.get(globalThis, 'Bun')
  const buffer: unknown = Reflect.get(globalThis, 'Buffer')
  if (typeof bun !== 'object' || bun === null || typeof buffer !== 'function') return null
  const bufferCtor = buffer as Partial<BunBufferCtor>
  if (typeof bufferCtor.from !== 'function') return null
  if (typeof bufferCtor.prototype?.latin1Slice !== 'function') return null
  return bufferCtor as BunBufferCtor
}

const BUN_BUFFER = detectBunBuffer()

function writeTimestamp(out: Uint16Array, t: number): void {
  const hi = Math.floor(t / 2 ** 30)
  out[0] = PAIRS[hi >>> 10]!
  out[1] = PAIRS[hi & PAIR_MASK]!
  out[2] = PAIRS[(t >>> 20) & PAIR_MASK]!
  out[3] = PAIRS[(t >>> 10) & PAIR_MASK]!
  out[4] = PAIRS[t & PAIR_MASK]!
}

function increment(out: Uint8Array): void {
  // Find a digit with room before changing anything. Overflow must persist on retry.
  let i = ID_LENGTH - 1
  while (i >= TIME_CHARS && out[i] === ENC[DIGIT_MASK]) i--
  if (i < TIME_CHARS) throw new RangeError('ULID random component overflow')
  out[i] = ENC[DEC[out[i]!]! + 1]!
  while (++i < ID_LENGTH) out[i] = ENC[0]!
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

function emit(out: Uint8Array): string {
  if (BUN_BUFFER !== null) return (out as BunLatin1Buffer).latin1Slice(0, ID_LENGTH)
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

function readTime(): number {
  const t = Date.now()
  if (!Number.isInteger(t) || t < 0 || t >= TIME_LIMIT)
    throw new RangeError('ULID timestamp must be an integer between 0 and 2^48 - 1')
  return t
}

interface State {
  monotonic: boolean
  size: number
  last: number
  pos: number
  pool: Uint8Array<ArrayBuffer>
  view: DataView | null
  out: Uint8Array
  pairs: Uint16Array
}

function createState(monotonic: boolean): State {
  const pool = new Uint8Array(monotonic ? MONO_POOL_BYTES : RANDOM_POOL_BYTES)
  const pairs = new Uint16Array(ID_LENGTH / 2)
  return {
    pairs,
    out: BUN_BUFFER ? BUN_BUFFER.from(pairs.buffer) : new Uint8Array(pairs.buffer),
    monotonic,
    size: pool.length,
    pos: pool.length,
    last: UNSEEDED,
    pool,
    view: BUN_BUFFER || monotonic ? null : new DataView(pool.buffer),
  }
}

function writePairHalf(out16: Uint16Array, pool: Uint8Array, src: number, dst: number): void {
  const b0 = pool[src]!
  const b1 = pool[src + 1]!
  const b2 = pool[src + 2]!
  const b3 = pool[src + 3]!
  const b4 = pool[src + 4]!
  out16[dst] = PAIRS[(b0 << 2) | (b1 >>> 6)]!
  out16[dst + 1] = PAIRS[((b1 & LOW_SIX_BITS) << 4) | (b2 >>> 4)]!
  out16[dst + 2] = PAIRS[((b2 & LOW_FOUR_BITS) << 6) | (b3 >>> 2)]!
  out16[dst + 3] = PAIRS[((b3 & LOW_TWO_BITS) << 8) | b4]!
}

function next(s: State, t: number): string {
  if (s.monotonic && t <= s.last) {
    increment(s.out)
    return emit(s.out)
  }
  // A failed refill leaves both the committed time and the counter intact.
  if (s.pos === s.size) {
    crypto.getRandomValues(s.pool)
    s.pos = 0
  }
  if (t !== s.last) {
    writeTimestamp(s.pairs, t)
    s.last = t
  }
  const offset = s.pos
  s.pos += SEED_BYTES
  if (BUN_BUFFER || s.monotonic) {
    writePairHalf(s.pairs, s.pool, offset, 5)
    writePairHalf(s.pairs, s.pool, offset + 5, 9)
    return emit(s.out)
  }

  // Signed loads keep both words in the 32-bit path. Unsigned shifts below
  // recover all the bits, including the sign bit of each word.
  const view = s.view!
  return emitRandom(
    s.out,
    view.getInt32(offset),
    view.getInt32(offset + 4),
    view.getUint16(offset + 8),
  )
}

// V8 can build a flat string directly without storing the random suffix.
function emitRandom(b: Uint8Array, hi: number, mid: number, lo: number): string {
  return fromTimestampAndRandomChars(
    b,
    ENC[hi >>> 27]!,
    ENC[(hi >>> 22) & DIGIT_MASK]!,
    ENC[(hi >>> 17) & DIGIT_MASK]!,
    ENC[(hi >>> 12) & DIGIT_MASK]!,
    ENC[(hi >>> 7) & DIGIT_MASK]!,
    ENC[(hi >>> 2) & DIGIT_MASK]!,
    ENC[((hi & LOW_TWO_BITS) << 3) | (mid >>> 29)]!,
    ENC[(mid >>> 24) & DIGIT_MASK]!,
    ENC[(mid >>> 19) & DIGIT_MASK]!,
    ENC[(mid >>> 14) & DIGIT_MASK]!,
    ENC[(mid >>> 9) & DIGIT_MASK]!,
    ENC[(mid >>> 4) & DIGIT_MASK]!,
    ENC[((mid & LOW_FOUR_BITS) << 1) | (lo >>> 15)]!,
    ENC[(lo >>> 10) & DIGIT_MASK]!,
    ENC[(lo >>> 5) & DIGIT_MASK]!,
    ENC[lo & DIGIT_MASK]!,
  )
}

export interface UlidOptions {
  monotonic?: boolean
}

export interface UlidGenerator {
  (): string
  /** Generate an array of IDs with one clock read, sharing the single-call sequence. */
  batch(count: number): string[]
}

/** Create an isolated ULID generator. Non-monotonic by default. */
export function createUlid(opts?: UlidOptions): UlidGenerator {
  const monotonic = !!opts?.monotonic
  let state: State | undefined

  function generate(): string {
    const t = readTime()
    state ??= createState(monotonic)
    return next(state, t)
  }
  generate.batch = (count: number): string[] => {
    if (!Number.isInteger(count) || count < 0 || count > MAX_BATCH_SIZE)
      throw new RangeError('Invalid batch size')
    const result: string[] = []
    if (!count) return result
    const t = readTime()
    result.length = count
    state ??= createState(monotonic)
    for (let i = 0; i < count; i++) result[i] = next(state, t)
    return result
  }
  return generate
}

let shared: UlidGenerator | undefined
let ordered: UlidGenerator | undefined

/** Generate a ULID. Pass `{ monotonic: true }` for same-ms ordering. */
export function ulid(opts?: UlidOptions): string {
  if (opts?.monotonic) return (ordered ??= createUlid({ monotonic: true }))()
  return (shared ??= createUlid())()
}

/**
 * Extract the UNIX-ms timestamp from a 26-character ULID string.
 * Accepts uppercase or lowercase. Validates the length and 48-bit timestamp
 * prefix, but does not validate the random suffix.
 */
export function timestamp(id: string): number {
  if (typeof id !== 'string' || id.length !== ID_LENGTH) throw new Error('Invalid ULID')

  const d0 = DEC[id.charCodeAt(0)] ?? INVALID
  const d1 = DEC[id.charCodeAt(1)] ?? INVALID
  const d2 = DEC[id.charCodeAt(2)] ?? INVALID
  const d3 = DEC[id.charCodeAt(3)] ?? INVALID
  const d4 = DEC[id.charCodeAt(4)] ?? INVALID
  const d5 = DEC[id.charCodeAt(5)] ?? INVALID
  const d6 = DEC[id.charCodeAt(6)] ?? INVALID
  const d7 = DEC[id.charCodeAt(7)] ?? INVALID
  const d8 = DEC[id.charCodeAt(8)] ?? INVALID
  const d9 = DEC[id.charCodeAt(9)] ?? INVALID

  if (d0 > FIRST_DIGIT_MAX || (d0 | d1 | d2 | d3 | d4 | d5 | d6 | d7 | d8 | d9) === INVALID)
    throw new Error('Invalid ULID')

  return (
    ((d0 << 15) | (d1 << 10) | (d2 << 5) | d3) * 2 ** 30 +
    ((d4 << 25) | (d5 << 20) | (d6 << 15) | (d7 << 10) | (d8 << 5) | d9)
  )
}
