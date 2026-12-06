import { expect } from 'bun:test'

export function withMockNow<T>(now: () => number, run: () => T): T {
  const originalNow = Date.now
  Date.now = now
  try {
    return run()
  } finally {
    Date.now = originalNow
  }
}

export function expectStrictlyIncreasing(gen: () => string, count: number): string[] {
  const ids: string[] = []
  let previous: string | undefined
  for (let i = 0; i < count; i++) {
    const id = gen()
    if (previous !== undefined) expect(id > previous).toBe(true)
    previous = id
    ids.push(id)
  }
  return ids
}

export function expectRollbackMonotonic(gen: () => string, startMs: number, stepMs: number): void {
  let now = startMs
  const runRollback = (): void => {
    const id1 = gen()
    now = startMs - stepMs
    const id2 = gen()
    now = startMs - stepMs * 2
    const id3 = gen()

    expect(id2 > id1).toBe(true)
    expect(id3 > id2).toBe(true)
    expect(id1.slice(0, 10)).toBe(id2.slice(0, 10))
    expect(id2.slice(0, 10)).toBe(id3.slice(0, 10))
  }
  withMockNow(() => now, runRollback)
}
