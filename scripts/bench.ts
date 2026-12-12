import { existsSync, readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'

interface Generator {
  (): string
  batch?: (count: number) => string[]
}

interface UlidModule {
  readonly ulid: (opts?: { monotonic?: boolean }) => string
  readonly createUlid: (opts?: { monotonic?: boolean }) => Generator
  readonly timestamp: (id: string) => number
}

type Workload = 'consume-last-char' | 'retain-1k' | 'json-stringify'
type ClockMode = 'same-ms' | 'real-clock' | 'advancing-ms'

interface Timing {
  readonly label: string
  readonly medianNs: number
  readonly minNs: number
  readonly maxNs: number
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ROUNDS = 7
const WARMUP = 40_000
const COUNT = 200_000
const RETAIN_SIZE = 1024
const START_TS = 1_700_000_000_123

let sink = 0
const ring: string[] = Array.from({ length: RETAIN_SIZE }, () => '')

function runtimeInfo(): string {
  const globals = globalThis as {
    Bun?: { version: string }
    Deno?: { version: { deno: string } }
  }
  if (globals.Bun) return `bun ${globals.Bun.version}`
  if (globals.Deno) return `deno ${globals.Deno.version.deno}`
  return `node ${process.version}`
}

function packageVersion(): string {
  const raw = readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
    return String(parsed.version)
  }
  return 'unknown'
}

function runWorkload(gen: () => string, count: number, workload: Workload): void {
  let sum = 0
  if (workload === 'consume-last-char') {
    for (let i = 0; i < count; i++) sum += gen().charCodeAt(25)
    sink ^= sum
    return
  }
  if (workload === 'retain-1k') {
    for (let i = 0; i < count; i++) ring[i & (RETAIN_SIZE - 1)] = gen()
    for (let i = 0; i < RETAIN_SIZE; i++) sum += ring[i]!.charCodeAt(25)
    sink ^= sum
    return
  }
  for (let i = 0; i < count; i++) sum += JSON.stringify(gen()).length
  sink ^= sum
}

function measureRounds(label: string, run: () => void, ops: number): Timing {
  const samples: number[] = []
  for (let r = 0; r < ROUNDS; r++) {
    const start = performance.now()
    run()
    samples.push(((performance.now() - start) * 1e6) / ops)
  }
  samples.sort((a, b) => a - b)
  const mid = Math.floor(samples.length / 2)
  return {
    label,
    medianNs: samples[mid]!,
    minNs: samples[0]!,
    maxNs: samples[samples.length - 1]!,
  }
}

function installClock(clock: ClockMode, origNow: () => number): void {
  if (clock === 'same-ms') {
    Date.now = () => START_TS
    return
  }
  if (clock === 'advancing-ms') {
    let t = START_TS
    Date.now = () => t++
    return
  }
  Date.now = origNow
}

function measureClock(
  mod: UlidModule,
  workload: Workload,
  clock: ClockMode,
  origNow: () => number,
): Timing[] {
  installClock(clock, origNow)
  const entries: readonly [string, () => string][] = [
    ['non-monotonic', mod.createUlid()],
    ['monotonic', mod.createUlid({ monotonic: true })],
  ]
  return entries.map(([mode, gen]) => {
    runWorkload(gen, WARMUP, workload)
    return measureRounds(
      `${mode} / ${workload} / ${clock}`,
      () => runWorkload(gen, COUNT, workload),
      COUNT,
    )
  })
}

function measureGeneration(mod: UlidModule): Timing[] {
  const origNow = Date.now
  const clocks: readonly ClockMode[] = ['same-ms', 'real-clock', 'advancing-ms']
  const workloads: readonly Workload[] = ['consume-last-char', 'retain-1k', 'json-stringify']

  try {
    return workloads.flatMap((workload) =>
      clocks.flatMap((clock) => measureClock(mod, workload, clock, origNow)),
    )
  } finally {
    Date.now = origNow
  }
}

const BATCH_SIZE = 256

function singles(gen: Generator, count: number): string[] {
  const result: string[] = []
  result.length = count
  for (let i = 0; i < count; i++) result[i] = gen()
  return result
}

function timeArrays(label: string, make: (count: number) => string[]): Timing {
  const batches = Math.ceil(COUNT / BATCH_SIZE)
  function run(count: number): void {
    let sum = 0
    for (let i = 0; i < count; i++) {
      const ids = make(BATCH_SIZE)
      for (const id of ids) sum += id.charCodeAt(25)
    }
    sink ^= sum
  }
  run(Math.ceil(WARMUP / BATCH_SIZE))
  return measureRounds(label, () => run(batches), batches * BATCH_SIZE)
}

function measureArrays(mod: UlidModule): Timing[] {
  const rows: Timing[] = []
  for (const monotonic of [false, true]) {
    const gen = mod.createUlid({ monotonic })
    const label = (monotonic ? 'monotonic' : 'non-monotonic') + ' / array-' + BATCH_SIZE
    rows.push(timeArrays(label + ' / singles', (n) => singles(gen, n)))
    if (gen.batch) rows.push(timeArrays(label + ' / batch', gen.batch))
  }
  return rows
}

function measureTimestamp(mod: UlidModule): Timing {
  // Rotate inputs so a JIT cannot hoist a constant decode out of the loop.
  const samples = Array.from({ length: RETAIN_SIZE }, () => mod.ulid())
  const decodeOps = COUNT * 5
  const run = (): void => {
    let sum = 0
    for (let i = 0; i < decodeOps; i++) sum += mod.timestamp(samples[i & (RETAIN_SIZE - 1)]!)
    sink ^= sum
  }
  run()
  return measureRounds('timestamp() decode', run, decodeOps)
}

const MEMORY_PROBE_BYTES = 1024 * 1024

function arrayBuffersBytes(): number | null {
  if (typeof process === 'undefined' || typeof process.memoryUsage !== 'function') return null
  return process.memoryUsage().arrayBuffers
}

function calibrateArrayBuffersCounter(): Uint8Array | null {
  const before = arrayBuffersBytes()
  if (before === null) return null
  const probe = new Uint8Array(MEMORY_PROBE_BYTES)
  probe[0] = 1
  const after = arrayBuffersBytes()
  sink ^= probe[0]!
  if (after === null || after - before < MEMORY_PROBE_BYTES) return null
  return probe
}

function measureFactories(mod: UlidModule): Record<string, number> {
  const count = 1000
  const beforeUnused = arrayBuffersBytes()!
  const unused: (() => string)[] = []
  for (let i = 0; i < count; i++) unused.push(mod.createUlid())
  const unusedDelta = arrayBuffersBytes()! - beforeUnused

  const beforeActiveMono = arrayBuffersBytes()!
  const activeMono: (() => string)[] = []
  for (let i = 0; i < count; i++) {
    const gen = mod.createUlid({ monotonic: true })
    sink ^= gen().charCodeAt(0)
    activeMono.push(gen)
  }
  const activeMonoDelta = arrayBuffersBytes()! - beforeActiveMono

  const beforeActiveNonMono = arrayBuffersBytes()!
  const activeNonMono: (() => string)[] = []
  for (let i = 0; i < count; i++) {
    const gen = mod.createUlid()
    sink ^= gen().charCodeAt(0)
    activeNonMono.push(gen)
  }
  const activeNonMonoDelta = arrayBuffersBytes()! - beforeActiveNonMono

  void unused.length
  void activeMono.length
  void activeNonMono.length

  return {
    unusedNonMono1000Bytes: unusedDelta,
    activeMono1000Bytes: activeMonoDelta,
    activeNonMono1000Bytes: activeNonMonoDelta,
  }
}

async function main(): Promise<void> {
  const targetArg = process.argv[2]
  const modulePath = targetArg ? resolve(targetArg) : join(REPO_ROOT, 'dist/index.js')
  if (!existsSync(modulePath)) {
    throw new Error(`Missing module ${modulePath}. Run "bun run build" first.`)
  }
  const mod = (await import(pathToFileURL(modulePath).href)) as UlidModule
  const cpuModel = cpus()[0]?.model ?? 'unknown'
  const runtime = runtimeInfo()

  console.log(`fast-ulid@${packageVersion()} benchmark (${runtime})`)
  console.log(`CPU: ${cpuModel} | ${process.platform}/${process.arch}`)
  console.log(`Config: warmup=${WARMUP}, ops=${COUNT}, rounds=${ROUNDS}\n`)

  const timings = measureGeneration(mod).concat(measureTimestamp(mod), measureArrays(mod))
  for (const row of timings) {
    const med = row.medianNs.toFixed(1).padStart(6)
    const min = row.minNs.toFixed(1).padStart(6)
    const max = row.maxNs.toFixed(1).padStart(6)
    console.log(`${row.label.padEnd(46)} median=${med} ns  (min=${min}, max=${max})`)
  }

  console.log('\nMemory (arrayBuffers delta for 1,000 factories):')
  const probe = calibrateArrayBuffersCounter()
  if (probe === null) {
    console.log(
      `unavailable (process.memoryUsage().arrayBuffers does not report Uint8Array allocations on ${runtime})`,
    )
  } else {
    console.log(JSON.stringify(measureFactories(mod), null, 2))
    sink ^= probe[0]!
  }
  if (sink === Number.MIN_SAFE_INTEGER) console.log(sink)
}

await main()
