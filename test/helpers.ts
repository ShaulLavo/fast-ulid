import { expect } from 'bun:test'

export function withMockNow(now: () => number, run: () => void): void {
	const originalNow = Date.now
	Date.now = now
	try {
		run()
	} finally {
		Date.now = originalNow
	}
}

export function expectStrictlyIncreasing(gen: () => string, count: number): string[] {
	const ids: string[] = []
	for (let i = 0; i < count; i++) {
		ids.push(gen())
	}
	for (let i = 1; i < ids.length; i++) {
		expect(ids[i] > ids[i - 1]).toBe(true)
	}
	return ids
}

export function expectRollbackMonotonic(gen: () => string, startMs: number): void {
	let now = startMs
	withMockNow(
		() => now,
		() => {
			const id1 = gen()
			now = startMs - 1
			const id2 = gen()
			now = startMs - 2
			const id3 = gen()

			expect(id2 > id1).toBe(true)
			expect(id3 > id2).toBe(true)
			expect(id1.slice(0, 10)).toBe(id2.slice(0, 10))
			expect(id2.slice(0, 10)).toBe(id3.slice(0, 10))
		}
	)
}
